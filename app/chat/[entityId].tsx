import { Ionicons } from '@/components/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { track } from '@/analytics/track';
import { answersApi, replyLabel } from '@/api/answers';
import { AiAnswerOwnerRow, TeachLink } from '@/components/chat/AiAnswerBubble';
import { AiThinking, AiTurn, Aura, ChatWelcome, SentNote } from '@/components/chat/EmpreVoice';
import { lookingLabel, understoodLabel } from '@/lib/chatVoice';
import { useAnswerData } from '@/components/chat/useAnswerData';
import { answer as buildAnswer, asksCommitment, detectIntent, fichaAnswer, isFichaIntent, suggestQuestions, type Action, type Answer, type Intent } from '@/lib/answers';
import { autoAnswerStep, ownerRepliedSince } from '@/lib/chatAutoAnswer';
import { groupAiAnswers, isGreetingOnly, splitQuestions, timelineOrder, unansweredTail, waitNotice } from '@/lib/chatTurns';
import { openingFromHours, statusLine } from '@/lib/placeCard';
import { chatApi, entitiesApi } from '@/api/endpoints';
import type { ChatMessage } from '@/api/types';
import { useAuth } from '@/auth/AuthContext';
import { useChat } from '@/chat/ChatProvider';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { AppointmentCard } from '@/components/agenda/AppointmentCard';
import { ChatItemCard } from '@/components/chat/ChatItemCard';
import { CHAT_MAX_CONTENT_BYTES, CHAT_MAX_CONTENT_CHARS, FEATURES } from '@/config';
import { parseChatItem } from '@/lib/chatItem';
import { formatDayLabel, formatMessageTime } from '@/lib/format';
import { utf8Length } from '@/lib/text';
import { colors, fonts, radius, spacing } from '@/theme';

/** Empre AI ya no responde en el chat (solo en «Pregúntale a Empre»). */
const AI_IN_CHAT = false;

const LOCAL_PREFIX = 'local-';
const PHONE_RE = /^[+\d\s()-]{7,}$/;
const QUICK_REPLIES = ['¿Horario?', '¿Precios?', '¿Hacen envíos?'];

/** Lo que Empre AI agrega a la conversación (3.62, F1). Vive solo en este teléfono hasta F2. */
type AiRow =
  | { id: string; created_at: string; ai: 'answer'; intent: Intent; answer: Answer; serviceId?: string; taughtId?: string }
  | { id: string; created_at: string; ai: 'status'; text: string };
interface PendingQuestion {
  id: string;
  askedAt: string;
  text: string;
  intent: Intent;
  serviceId?: string;
  taughtId?: string;
  answer: Answer;
  /** Llegó desde otra pantalla y se responde al abrir el chat: no se vuelve a clasificar ni a marcar en el servidor. */
  catchUp?: boolean;
  /** Dónde va la respuesta en la conversación: justo después de su pregunta (no al final, con la hora de ahora). */
  anchor?: string;
  /** La pregunta del cliente que se responde (su id en el servidor): la respuesta se guarda atada a ella (3.71). */
  replyTo?: string;
  /** Lo que se preguntó de esto (no todo el mensaje): es lo que lee la ficha del negocio (nivel 3). */
  part?: string;
  /** Pide un compromiso (apartar, rebajar, encargar…): Empre AI no lo responde, le llega al dueño. */
  commitment?: boolean;
}

/** Qué se respondió: la intención y, si habla de algo del catálogo, de qué (igual que el servidor al no repetir). */
const answerKey = (intent: string, serviceId?: string | null, taughtId?: string | null) => `${intent}|${serviceId ?? ''}|${taughtId ?? ''}`;

/** El id guardado de la pregunta (la copia local aún no lo tiene): el mensaje del cliente con ese texto, de ese momento. */
function askedIdOf(msgs: ChatMessage[], q: { text: string; askedAt: string }): string | undefined {
  return msgs.find((m) => !m.sent_by_entity && m.content === q.text && !m.id.startsWith(LOCAL_PREFIX) && Date.parse(m.created_at) >= Date.parse(q.askedAt) - 60_000)?.id;
}

export default function ChatScreen() {
  // `draft`: un mensaje ya escrito (por ejemplo, preguntar por un ítem del catálogo); la persona lo revisa y lo envía.
  // `item`: el producto por el que se pregunta (JSON); va como tarjeta con el primer mensaje.
  const { entityId, userId, name: nameParam, avatar: avatarParam, draft, item: itemParam } = useLocalSearchParams<{ entityId: string; userId?: string; name?: string; avatar?: string; draft?: string; item?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { status: authStatus, user } = useAuth();
  const chat = useChat();
  const { subscribe: subscribeChat, subscribeRead } = chat;

  // Cliente: la conversación es entre yo y el negocio. Dueño: llega ?userId= del cliente.
  const customerId = userId ?? user?.id;
  const sentByEntity = Boolean(userId && userId !== user?.id);
  // Sin nombre ni foto en la ruta (al abrir desde una notificación): se toman de la conversación (2026-11-24).
  const convs = useQuery({ queryKey: ['conversations'], queryFn: chatApi.conversations, enabled: !nameParam && authStatus === 'signedIn', staleTime: 30_000 });
  const convParty = nameParam
    ? undefined
    : (convs.data ?? []).find((c) => c.entity_id === entityId && (sentByEntity ? c.other_party.type === 'user' && c.other_party.id === userId : c.other_party.type === 'entity'))?.other_party;
  const name = nameParam ?? convParty?.name;
  const avatar = avatarParam ?? convParty?.profile_url;

  const [text, setText] = useState(() => (typeof draft === 'string' ? draft.slice(0, 1000) : ''));
  const [error, setError] = useState<string | null>(null);
  // La tarjeta del producto que se va a mandar con el próximo mensaje (se puede quitar).
  const [attached, setAttached] = useState(() => parseChatItem(itemParam));
  // Mensajes nuevos de esta sesión (más nuevo primero): entrantes + los que enviamos nosotros.
  const [live, setLive] = useState<ChatMessage[]>([]);
  // Empre AI (3.62): lo que respondió, las preguntas en espera y qué intenciones ya respondió.
  const [aiRows, setAiRows] = useState<AiRow[]>([]);
  const [pending, setPending] = useState<PendingQuestion[]>([]);
  // «Escribiendo…» (3.68): desde que llega tu pregunta hasta que hay respuesta o se le pasa al negocio.
  const [typing, setTyping] = useState(false);
  // De qué trata la primera pregunta que se está respondiendo: lo que dice «Revisando…» (no cambia mientras se guardan).
  const [about, setAbout] = useState<{ intent: Intent; service?: string }>({ intent: 'unknown' });
  // La hora con que se arman las respuestas guardadas (si una oferta ya venció, no se presenta como vigente).
  const [openedAt] = useState(() => Date.now());

  const history = useQuery({
    queryKey: ['history', entityId, customerId],
    queryFn: () => chatApi.history(entityId, userId),
    enabled: authStatus === 'signedIn' && Boolean(entityId && customerId),
  });

  // Info del negocio (categoría, horario, teléfono): solo aplica cuando YO soy
  // el cliente hablando con un negocio, no cuando soy el dueño viendo a un cliente.
  const business = useQuery({
    queryKey: ['entity', entityId],
    queryFn: () => entitiesApi.get(entityId),
    enabled: !sentByEntity && Boolean(entityId),
  });

  // Si la otra persona de la conversación (el negocio, o el cliente cuando
  // soy el dueño) tiene una sesión abierta ahora mismo. Se repite cada rato
  // mientras el chat está en pantalla para que el estado no quede obsoleto.
  const presence = useQuery({
    queryKey: ['presence', entityId, customerId],
    queryFn: () => chatApi.presence(entityId, userId, business.data?.owner_id),
    enabled:
      authStatus === 'signedIn' &&
      Boolean(entityId && customerId) &&
      (sentByEntity || Boolean(business.data?.owner_id)),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });
  const otherOnline = presence.data?.online ?? false;
  const answerData = useAnswerData(entityId, true, authStatus === 'signedIn');
  const aiOn = Boolean(answerData && !answerData.aiChatOff);
  const replyTime = useQuery({ queryKey: ['reply-time', entityId], queryFn: () => answersApi.replyTime(entityId), enabled: !sentByEntity && Boolean(entityId), staleTime: 30 * 60_000 });
  const replyText = replyTime.data?.minutes ? `Suele responder en ~${replyLabel(replyTime.data.minutes)}` : null;

  const todayHours = useMemo(() => {
    const hours = business.data?.hours;
    if (!hours || hours.length === 0) return null;
    const today = hours.find((h) => h.weekday === new Date().getDay());
    if (!today) return null;
    if (today.closed) return 'Hoy: cerrado';
    if (today.is_24h) return 'Hoy: abierto 24 horas';
    return `Hoy: ${today.open_time} - ${today.close_time}`;
  }, [business.data?.hours]);

  // Cuándo abre, para el aviso de espera («Abre mañana 11:00 am; te avisamos cuando conteste»).
  const opening = useMemo(() => {
    const b = business.data;
    if (!b?.hours?.length) return null;
    return statusLine({ has_hours: true, is_open_now: Boolean(b.is_open_now), ...openingFromHours(b.hours, new Date(), Boolean(b.is_open_now)) });
  }, [business.data]);

  const contact = business.data?.contact_info?.trim();
  const hasPhone = Boolean(contact && PHONE_RE.test(contact));

  const sendQuick = (content: string): boolean => {
    if (!entityId || !customerId || !user || chat.status !== 'open') return false;
    const sent = chat.send({ entity_id: entityId, user_id: customerId, sent_by_entity: sentByEntity, content });
    if (!sent) return false;
    setLive((prev) => [
      {
        id: `${LOCAL_PREFIX}${Date.now()}`,
        sender_id: user.id,
        entity_id: entityId,
        user_id: customerId,
        sent_by_entity: sentByEntity,
        content,
        is_read: false,
        created_at: new Date().toISOString(),
      },
      ...prev,
    ]);
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    return true;
  };

  // Cada vez que el socket (re)conecta mientras esta pantalla está abierta,
  // refrescamos el historial: si estuvimos desconectados un momento (p. ej.
  // la app pasó a segundo plano), esto trae los mensajes que el servidor no
  // pudo entregar en tiempo real.
  useEffect(() => {
    if (chat.status === 'open') {
      void history.refetch();
      void presence.refetch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.status]);

  // Mensajes en tiempo real que pertenecen a esta conversación.
  useEffect(() => {
    return subscribeChat((message) => {
      if (message.entity_id !== entityId || message.user_id !== customerId) return;
      setLive((prev) => {
        if (prev.some((m) => m.id === message.id)) return prev;
        // El servidor devuelve como eco el mensaje que enviamos (ya guardado, con su id real):
        // sustituye a la copia local más antigua con el mismo texto.
        if (message.sender_id === user?.id) {
          const index = prev.map((m) => m.id.startsWith(LOCAL_PREFIX) && m.content === message.content).lastIndexOf(true);
          if (index !== -1) return [...prev.slice(0, index), message, ...prev.slice(index + 1)];
        }
        return [message, ...prev];
      });
    });
  }, [subscribeChat, entityId, customerId, user?.id]);

  // Avisos en vivo de "ya te leyeron": el otro lado acaba de abrir esta
  // conversación, así que todo lo que YO mandé pasa a leído de una, sin
  // esperar a que se vuelva a pedir el historial.
  useEffect(() => {
    return subscribeRead((readEntityId) => {
      if (readEntityId !== entityId || !user?.id) return;
      const markRead = (list: ChatMessage[]) =>
        list.map((m) => (m.sender_id === user.id && !m.is_read ? { ...m, is_read: true } : m));
      setLive((prev) => markRead(prev));
      queryClient.setQueryData<ChatMessage[]>(['history', entityId, customerId], (prev) =>
        prev ? markRead(prev) : prev,
      );
    });
  }, [subscribeRead, entityId, customerId, user?.id, queryClient]);

  const messages = useMemo(() => {
    const seen = new Set<string>();
    const out: ChatMessage[] = [];
    // Si el eco no llegó, al recargar el historial esos mensajes ya vienen de la base de datos: las copias locales
    // anteriores a la recarga no se muestran (antes un efecto las borraba del estado).
    const fresh = live.filter((m) => !(m.id.startsWith(LOCAL_PREFIX) && history.dataUpdatedAt && Date.parse(m.created_at) <= history.dataUpdatedAt));
    for (const message of [...fresh, ...(history.data ?? [])]) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      out.push(message);
    }
    return out; // ya viene más nuevo primero: encaja con FlatList `inverted`
  }, [live, history.data, history.dataUpdatedAt]);

  // Empre AI responde con lo que publicó el negocio (3.62, F1). Las reglas viven en `lib/chatAutoAnswer`.
  const latest = useRef({ messages, otherOnline, aiRows, pending, opening });
  useEffect(() => {
    latest.current = { messages, otherOnline, aiRows, pending, opening };
  }, [messages, otherOnline, aiRows, pending, opening]);
  const answeredIntents = useMemo(() => {
    const today = new Date().toDateString();
    const saved = messages.filter((m) => m.kind === 'ai_answer' && m.ai_intent && new Date(m.created_at).toDateString() === today).map((m) => m.ai_intent!);
    return new Set<string>([...saved, ...aiRows.flatMap((r) => (r.ai === 'answer' ? [r.intent] : []))]);
  }, [aiRows, messages]);

  const resolvePending = useCallback(() => {
    const { messages: msgs, otherOnline: online, aiRows: rows, pending: list, opening: open } = latest.current;
    if (!list.length) return;
    const today = new Date().toDateString();
    const answered = new Set<string>([
      ...msgs.filter((m) => m.kind === 'ai_answer' && m.ai_intent && new Date(m.created_at).toDateString() === today).map((m) => answerKey(m.ai_intent!, m.ai_service_id, m.ai_answer_id)),
      ...rows.flatMap((r) => (r.ai === 'answer' ? [answerKey(r.intent, r.serviceId, r.taughtId)] : [])),
    ]);
    const keep: PendingQuestion[] = [];
    const add: AiRow[] = [];
    // Lo que se hace después, en el orden de las preguntas: guardar la respuesta (reglas y lo enseñado) o leer la ficha.
    const work: { q: PendingQuestion; kind: 'answer' | 'ficha' }[] = [];
    const who = answerData?.name ?? name ?? 'El negocio';
    // Lo que Empre AI no responde: una línea tranquila bajo el mensaje, una por mensaje, sin la Chispa (2026-11-14).
    const quiet = (q: PendingQuestion): AiRow => ({ id: `ai-q-${q.askedAt}`, created_at: q.anchor ?? new Date().toISOString(), ai: 'status', text: waitNotice(who, online, open) });
    for (const q of list) {
      const answerable = !q.answer.unanswered && q.intent !== 'unknown';
      // Sin dato en las reglas ni en lo enseñado: responde el dueño. (Hasta 2026-11-22 Empre AI leía la ficha con IA;
      // ahora la IA solo está en «Pregúntale a Empre».)
      const fichable = false;
      const step = autoAnswerStep({
        answerable: answerable || fichable,
        intent: fichable ? `ficha|${q.id}` : answerKey(q.intent, q.serviceId, q.taughtId),
        ownerOnline: online,
        ownerReplied: ownerRepliedSince(msgs, q.askedAt),
        elapsedMs: Date.now() - Date.parse(q.askedAt),
        answered,
      });
      if (step === 'wait') keep.push(q);
      else if (step === 'answer') {
        if (answerable) answered.add(answerKey(q.intent, q.serviceId, q.taughtId));
        work.push({ q, kind: answerable ? 'answer' : 'ficha' });
      } else if (step === 'status') {
        const askedId = q.replyTo ?? askedIdOf(msgs, q);
        if (askedId) void chatApi.aiUnknown(entityId, askedId).catch(() => undefined);
        const row = quiet(q);
        if (!rows.some((r) => r.id === row.id) && !add.some((r) => r.id === row.id)) add.push(row);
      }
    }
    // Se anota ya (no al volver a dibujar): el reloj de 1 s y el de 1,1 s no pueden procesar dos veces lo mismo.
    latest.current = { ...latest.current, pending: keep, aiRows: add.length ? [...add, ...rows] : rows };
    setPending(keep);
    if (add.length) setAiRows((prev) => [...add, ...prev]);
    if (!work.length) {
      setTyping(false);
      return;
    }
    // Una respuesta por pregunta, en el orden en que se hicieron (2026-11-14). Se guardan una tras otra: en paralelo
    // el servidor les ponía la hora en cualquier orden. «Revisando…» sigue hasta que están todas y aparecen juntas,
    // una sola vez (antes llegaban de a una y la burbuja se borraba y volvía a aparecer con cada una).
    void (async () => {
      const saved: ChatMessage[] = [];
      const local: AiRow[] = [];
      for (const [i, { q, kind }] of work.entries()) {
        // Atada a su pregunta: el servidor no la repite y todos la ven justo debajo de ella (3.71).
        const replyTo = q.replyTo ?? askedIdOf(msgs, q);
        if (kind === 'ficha') {
          // Nivel 3: si su ficha lo dice, el servidor guarda la respuesta (y el dueño la ve). Si no, Empre AI no aparece.
          const r = await chatApi.aiFicha(entityId, q.part || q.text, replyTo).catch(() => null);
          const m = r?.known ? r.message : undefined;
          if (m) {
            if (!saved.some((x) => x.id === m.id)) saved.push(m);
          } else {
            if (replyTo) void chatApi.aiUnknown(entityId, replyTo).catch(() => undefined);
            local.push(quiet(q));
          }
          continue;
        }
        const m = await chatApi.aiAnswer(entityId, q.intent, q.serviceId, q.taughtId, replyTo).catch(() => null);
        if (m && !saved.some((x) => x.id === m.id)) {
          saved.push(m);
          continue;
        }
        // Sin servidor, o el servidor devolvió la misma respuesta de otra pregunta del mensaje (otro producto, la misma
        // intención): se muestra aquí, justo después de la anterior.
        const base = q.anchor ? Date.parse(q.anchor) : Date.now();
        local.push({ id: `ai-${q.id}`, created_at: new Date(base + i).toISOString(), ai: 'answer', intent: q.intent, answer: q.answer, serviceId: q.serviceId, taughtId: q.taughtId });
      }
      setTyping(false);
      if (saved.length) setLive((prev) => [...saved.filter((m) => !prev.some((x) => x.id === m.id)).reverse(), ...prev]);
      if (local.length) setAiRows((prev) => [...local.filter((r) => !prev.some((x) => x.id === r.id)).reverse(), ...prev]);
    })();
  }, [answerData?.name, name, entityId]);

  // Mientras haya preguntas en espera, se revisa cada segundo (el dueño puede contestar o pasar los 45 s).
  useEffect(() => {
    if (!pending.length) return;
    const id = setInterval(resolvePending, 1000);
    return () => clearInterval(id);
  }, [pending.length, resolvePending]);

  /**
   * Después de enviar un mensaje del cliente: Empre AI prepara la respuesta con los datos del negocio. Un mensaje con
   * varias preguntas (3.68) se responde pregunta por pregunta y la pantalla lo junta en una sola burbuja.
   */
  const greeted = useRef(false);
  // Lo que ya se le pasó a Empre AI en esta apertura: al ponerse al día no vuelve a responder lo que se acaba de preguntar.
  const asked = useRef(new Map<string, number>());
  const askEmpreAI = async (content: string, preset?: Intent, opts: { catchUp?: boolean; anchor?: string; replyTo?: string } = {}) => {
    const { catchUp = false, anchor, replyTo } = opts;
    if (sentByEntity || !answerData || answerData.aiChatOff || !entityId) return;
    const askedKey = content.trim().toLocaleLowerCase('es');
    const askedAt = asked.current.get(askedKey);
    if (catchUp && askedAt && Date.now() - askedAt < 120_000) return;
    asked.current.set(askedKey, Date.now());
    // Un saludo solo se contesta con un saludo de Empre AI, una vez por conversación; si ya hablaron, no se repite.
    if (!preset && isGreetingOnly(content)) {
      const already = greeted.current || latest.current.aiRows.some((r) => r.id.startsWith('ai-hola')) || latest.current.messages.some((m) => m.kind === 'ai_answer');
      if (already) return;
      // Se anota ya: dos «Hola» seguidos no alcanzan a saludar dos veces.
      greeted.current = true;
      setTyping(true);
      const at = new Date();
      const greet: Answer = {
        intent: 'unknown',
        unanswered: false,
        source: `con lo que publicó ${answerData.name}`,
        blocks: [{ kind: 'text', title: '¡Hola! Te ayudo mientras tanto', body: `Respondo al instante con lo que publicó ${answerData.name}: toca una pregunta de abajo o escribe la tuya. Lo que no sepa se lo paso al negocio.` }],
        actions: [],
      };
      setTimeout(() => {
        setTyping(false);
        setAiRows((prev) => [{ id: `ai-hola-${at.getTime()}`, created_at: new Date().toISOString(), ai: 'answer', intent: 'unknown', answer: greet }, ...prev]);
      }, 900);
      return;
    }
    type Found = { intent: Intent; services: { id: string }[]; taughtId?: string; part?: string; commitment?: boolean };
    const parts = preset ? [content] : splitQuestions(content);
    // Lo que pide un compromiso (apartar, rebajar, encargar…) no lo responde Empre AI: le llega al dueño (2026-11-14).
    let found: Found[] = preset
      ? [{ intent: preset, services: [] }]
      : parts.map((part) => (asksCommitment(part) ? { intent: 'unknown' as Intent, services: [], part, commitment: true } : { ...detectIntent(part, answerData.services, answerData.taught), part }));
    const onlyCommitments = found.every((f) => f.commitment);
    // Modelo de uso (3.64): de dónde sale la respuesta, para medir cuánto se responde sin IA.
    let source = found.some((f) => f.taughtId) ? 'taught' : 'rule';
    const aboutOf = (f: Found): { intent: Intent; service?: string } => ({ intent: f.intent, service: f.services.length === 1 ? answerData.services.find((s) => s.id === f.services[0].id)?.name : undefined });
    setAbout(aboutOf(found.find((f) => f.intent !== 'unknown') ?? found[0]));
    // F4: si las reglas no entienden nada del mensaje, el servidor lo clasifica una vez (solo la intención).
    // Solo un compromiso: no hay nada que revisar; la línea «Enviado» sale sin «Revisando…».
    if (!onlyCommitments) setTyping(true);
    if (!catchUp && !onlyCommitments && found.every((f) => f.intent === 'unknown')) {
      const open = found.filter((f) => !f.commitment).map((f) => f.part ?? '').join(' ').trim() || content;
      const c = await chatApi.classify(entityId, open).catch(() => null);
      if (c && c.intent !== 'unknown') {
        found = [{ intent: c.intent as Intent, services: [], taughtId: c.answer_id, part: open }, ...found.filter((f) => f.commitment)];
        source = 'classify';
        setAbout(aboutOf(found[0]));
      }
    }
    // Una respuesta por cosa preguntada: la misma intención sobre otro producto sí se responde («¿tienen X? ¿y Y?»).
    const keyOf = (f: Found) => answerKey(f.intent, f.services.length === 1 ? f.services[0].id : undefined, f.taughtId);
    const known = found.filter((f, i) => f.intent !== 'unknown' && found.findIndex((g) => keyOf(g) === keyOf(f)) === i);
    // Lo que las reglas no entienden va junto a la ficha del negocio (nivel 3); los compromisos, aparte, al dueño.
    const open = found.filter((f) => f.intent === 'unknown' && !f.commitment);
    const rest: Found[] = [
      ...(open.length ? [{ intent: 'unknown' as Intent, services: [], part: open.map((f) => f.part ?? '').join(' ').trim() || content }] : []),
      ...(found.some((f) => f.commitment) ? [{ intent: 'unknown' as Intent, services: [], part: found.filter((f) => f.commitment).map((f) => f.part ?? '').join(' '), commitment: true }] : []),
    ];
    const list: Found[] = known.length || rest.length ? [...known, ...rest] : [found[0]];
    const now = new Date();
    const qs: PendingQuestion[] = list.map((f, i) => {
      const serviceId = f.services.length === 1 ? f.services[0].id : undefined;
      const ans = buildAnswer(answerData, f.intent, { serviceId, taughtId: f.taughtId, text: content, weekday: now.getDay(), now: now.getTime() });
      track('question_asked', entityId, { intent: f.intent, answered: !ans.unanswered });
      track('ai_answer_source', entityId, { intent: f.intent, source: ans.unanswered ? 'owner' : source, businesses: 1 });
      return { id: `${now.getTime()}-${Math.random().toString(36).slice(2, 6)}-${i}`, askedAt: now.toISOString(), text: content, intent: f.intent, serviceId, taughtId: f.taughtId, answer: ans, catchUp, anchor, replyTo, part: f.part, commitment: f.commitment };
    });
    latest.current = { ...latest.current, pending: [...latest.current.pending, ...qs] };
    setPending((prev) => [...prev, ...qs]);
    // Un momento de «escribiendo», no un salto instantáneo.
    setTimeout(resolvePending, 1100);
  };

  // Lo que llegó desde otra pantalla («Pregúntales a varios», una oferta) y nadie contestó: Empre AI lo responde al
  // abrir el chat, igual que si se hubiera escrito aquí. Una vez por apertura, sin volver a clasificar en el servidor.
  const caughtUp = useRef(false);
  useEffect(() => {
    if (caughtUp.current || sentByEntity || !user?.id || !answerData || !history.data) return;
    caughtUp.current = true;
    const tail = unansweredTail(history.data, user.id, Date.now()).filter((m) => !isGreetingOnly(m.content));
    if (!tail.length) return;
    // Cada mensaje se responde por su lado y su respuesta queda justo debajo de él (1 ms después de su hora).
    // Fuera del efecto: «escribiendo…» empieza en el siguiente ciclo, no dentro del render.
    setTimeout(() => {
      for (const m of tail) void askEmpreAI(m.content, undefined, { catchUp: true, anchor: new Date(Date.parse(m.created_at) + 1).toISOString(), replyTo: m.id });
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answerData, history.data, sentByEntity, user?.id]);

  const onAiAction = (a: Action) => {
    if (a.kind === 'open_offer') router.push({ pathname: '/offer/[id]', params: { id: a.offerId, entityId } });
    else if (a.kind === 'see_slots') router.push({ pathname: '/business/[id]', params: { id: entityId } });
  };
  const onAiChoose = (intent: Intent) => (serviceId: string) => {
    if (!answerData) return;
    const now = new Date();
    const ans = buildAnswer(answerData, intent, { serviceId, weekday: now.getDay(), now: now.getTime() });
    setAiRows((prev) => [{ id: `ai-${now.getTime()}`, created_at: now.toISOString(), ai: 'answer', intent, answer: ans, serviceId }, ...prev]);
  };

  const rows = useMemo<(ChatMessage | AiRow)[]>(
    // Cada respuesta de Empre AI justo debajo de su pregunta (3.71), para el cliente y para el dueño.
    () => timelineOrder<ChatMessage | AiRow>([...aiRows, ...messages]),
    [aiRows, messages],
  );
  // Respuestas automáticas seguidas: una sola burbuja (3.68).
  const aiGroups = useMemo(
    () => groupAiAnswers(rows.map((r) => ({ id: r.id, created_at: r.created_at, ai: 'ai' in r ? r.ai === 'answer' : r.kind === 'ai_answer' && Boolean(r.ai_intent) }))),
    [rows],
  );
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const businessName = answerData?.name ?? name ?? 'el negocio';

  // Las sugerencias no repiten lo que ya se respondió ni lo que el cliente ya preguntó hoy.
  const meId = user?.id;
  const askedIntents = useMemo(() => {
    const set = new Set<string>(answeredIntents);
    if (!answerData || !meId) return set;
    const today = new Date().toDateString();
    for (const m of messages) {
      if (m.sender_id !== meId || m.sent_by_entity || new Date(m.created_at).toDateString() !== today) continue;
      for (const part of splitQuestions(m.content)) set.add(detectIntent(part, answerData.services, answerData.taught).intent);
    }
    return set;
  }, [answeredIntents, messages, answerData, meId]);
  const suggestions = useMemo(() => (answerData && aiOn ? suggestQuestions(answerData, askedIntents as ReadonlySet<Intent>, 4) : []), [answerData, aiOn, askedIntents]);
  // La entrada (3.70): sin mensajes, Empre AI se presenta con lo que ya puede responder.
  const welcome = authStatus === 'signedIn' && messages.length === 0 && aiRows.length === 0 && !typing && !sentByEntity && !history.isLoading && !history.isError && Boolean(answerData && aiOn) && suggestions.length > 0;
  const teach = (params: { intent?: string; question?: string }) => router.push({ pathname: '/business/teach/[id]', params: { id: entityId, ...params } });

  // Ids del mensaje más antiguo de cada día (separador "Hoy"/"Ayer" arriba de ese mensaje).
  const dayStarts = useMemo(() => {
    const set = new Set<string>();
    const dayKey = (iso: string) => {
      const d = new Date(iso);
      return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    };
    for (let i = 0; i < messages.length; i++) {
      const current = messages[i];
      const next = messages[i + 1];
      if (!next || dayKey(current.created_at) !== dayKey(next.created_at)) {
        set.add(current.id);
      }
    }
    return set;
  }, [messages]);

  const onSend = () => {
    const content = text.trim();
    if (!content || !entityId || !customerId || !user) return;

    if (utf8Length(content) > CHAT_MAX_CONTENT_BYTES) {
      setError('El mensaje es demasiado largo. Divídelo en dos.');
      return;
    }

    const sent = chat.send({ entity_id: entityId, user_id: customerId, sent_by_entity: sentByEntity, content, ...(attached ? { item_id: attached.id } : {}) });
    if (!sent) {
      setError('Sin conexión con el chat. Reintentando…');
      return;
    }

    setLive((prev) => [
      {
        id: `${LOCAL_PREFIX}${Date.now()}`,
        sender_id: user.id,
        entity_id: entityId,
        user_id: customerId,
        sent_by_entity: sentByEntity,
        content,
        is_read: false,
        created_at: new Date().toISOString(),
        ...(attached ? { item_id: attached.id, item: attached } : {}),
      },
      ...prev,
    ]);
    setAttached(null);
    setText('');
    setError(null);
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    void askEmpreAI(content);
  };

  const connected = chat.status === 'open';

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
          style={styles.headerButton}
        >
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <View style={styles.headerAvatarWrap}>
          <Avatar uri={avatar} name={name ?? '?'} size={38} />
        </View>
        <View style={styles.headerTitle}>
          <Text style={styles.title} numberOfLines={1}>
            {name ?? 'Chat'}
          </Text>
          <Text style={[styles.status, connected && (otherOnline || (!sentByEntity && answerData?.isOpenNow === true)) && styles.statusOnline]} numberOfLines={1}>
            {!connected ? 'Conectando…' : otherOnline ? 'En línea' : sentByEntity ? 'Desconectado' : answerData?.isOpenNow === true ? 'Abierto ahora' : answerData?.isOpenNow === false ? 'Cerrado ahora' : 'Te responde por aquí'}
          </Text>
        </View>
        {!sentByEntity && hasPhone ? (
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Llamar"
              hitSlop={8}
              onPress={() => void Linking.openURL(`tel:${contact!.replace(/[^\d+]/g, '')}`)}
              style={styles.headerActionBtn}
            >
              <Ionicons name="call-outline" size={19} color={colors.primary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="WhatsApp"
              hitSlop={8}
              onPress={() => void Linking.openURL(`https://wa.me/${contact!.replace(/[^\d]/g, '')}`)}
              style={styles.headerActionBtn}
            >
              <Ionicons name="logo-whatsapp" size={19} color={colors.success} />
            </Pressable>
          </View>
        ) : null}
      </View>

      {!sentByEntity && (todayHours || replyText) ? (
        <View style={styles.infoBar}>
          <Ionicons name="time-outline" size={13} color={colors.muted} />
          <Text style={styles.infoBarText} numberOfLines={1}>
            {[todayHours, replyText].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ) : null}

      {authStatus !== 'signedIn' ? (
        <View style={styles.center}>
          <Text style={styles.muted}>Inicia sesión para chatear.</Text>
          <Button title="Iniciar sesión" onPress={() => router.push('/(auth)/login')} />
        </View>
      ) : history.isLoading ? (
        <ActivityIndicator style={styles.center} color={colors.primary} />
      ) : (
        <View style={styles.listWrap}>
          <Aura on={typing && !sentByEntity} />
          {welcome && answerData ? (
            <ChatWelcome
              name={businessName}
              replyText={replyText}
              questions={suggestions}
              onAsk={(q) => {
                if (sendQuick(q.label)) void askEmpreAI(q.label, q.intent);
              }}
            />
          ) : messages.length === 0 ? (
            // Texto del estado vacío FUERA del FlatList invertido: antes vivía
            // como ListEmptyComponent con un scaleY(-1) manual para
            // "contrarrestar" el flip de `inverted`, pero en la práctica
            // seguía viéndose al revés (hallazgo de UI confirmado con build
            // nuevo). Renderizarlo como hermano normal, no invertido, evita
            // el problema de raíz en vez de intentar contrarrestarlo.
            <View style={styles.emptyWrap} pointerEvents="none">
              <Text style={styles.muted}>
                {history.isError ? 'No pudimos cargar el historial.' : 'Escribe el primer mensaje.'}
              </Text>
            </View>
          ) : null}
          <FlatList
            style={[styles.messagesList, welcome && styles.hidden]}
            inverted
            data={rows}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.messages}
            ListHeaderComponent={typing && !sentByEntity ? <AiThinking understood={understoodLabel(about.intent, answerData?.noun ?? 'Carta', about.service)} looking={lookingLabel(about.intent, answerData?.noun ?? 'Carta')} /> : null}
            renderItem={({ item: row }) => {
            if ('ai' in row && row.ai === 'status') return <SentNote text={row.text} />;
            if (!('ai' in row) && row.kind === 'ai_answer' && row.ai_intent && sentByEntity) {
              const intent = row.ai_intent as Intent;
              const when = new Date(row.created_at);
              // Lo que respondió leyendo tu ficha se ve tal cual; lo de las reglas se vuelve a armar con tus datos.
              const ficha = isFichaIntent(row.ai_intent);
              const built = answerData ? (ficha ? fichaAnswer(row.content, row.ai_intent, answerData.noun) : buildAnswer(answerData, intent, { serviceId: row.ai_service_id, taughtId: row.ai_answer_id, weekday: when.getDay(), now: openedAt })) : null;
              return <AiAnswerOwnerRow summary={ficha ? 'Empre AI respondió leyendo tu ficha' : row.content} answer={built} onCorrect={() => teach({ intent: intent === 'custom' || ficha ? '' : intent })} />;
            }
            if ('ai' in row || (row.kind === 'ai_answer' && row.ai_intent)) {
              // Una burbuja por grupo (3.68): la fila más nueva la dibuja con todas las respuestas, en orden.
              if (aiGroups.hidden.has(row.id)) return null;
              const seen = new Set<string>();
              const parts = (aiGroups.lead.get(row.id) ?? [row.id]).flatMap((id) => {
                const r = rowById.get(id);
                if (!r) return [];
                // Una sola vez cada cosa respondida, aunque haya quedado guardada y también aquí.
                const key = 'ai' in r ? (r.ai === 'answer' ? answerKey(r.intent, r.serviceId, r.taughtId) : '') : answerKey(r.ai_intent ?? '', r.ai_service_id, r.ai_answer_id);
                if (key && seen.has(key)) return [];
                if (key) seen.add(key);
                if ('ai' in r) return r.ai === 'answer' ? [{ answer: r.answer, intent: r.intent as string }] : [];
                if (r.kind !== 'ai_answer' || !r.ai_intent || !answerData) return [];
                if (isFichaIntent(r.ai_intent)) return [{ answer: fichaAnswer(r.content, r.ai_intent, answerData.noun), intent: r.ai_intent }];
                const when = new Date(r.created_at);
                return [{ answer: buildAnswer(answerData, r.ai_intent as Intent, { serviceId: r.ai_service_id, taughtId: r.ai_answer_id, weekday: when.getDay(), now: openedAt }), intent: r.ai_intent }];
              });
              if (!parts.length) return null;
              return (
                <AiTurn
                  answers={parts}
                  businessName={businessName}
                  alsoSent={Boolean(aiGroups.first && (aiGroups.lead.get(row.id) ?? [row.id]).includes(aiGroups.first))}
                  fresh={Date.parse(row.created_at) >= openedAt - 5_000}
                  onAction={onAiAction}
                  onChoose={(intent, serviceId) => onAiChoose(intent as Intent)(serviceId)}
                  onFeedback={(useful) => track('ai_answer_feedback', entityId, { intent: parts[0].intent, useful })}
                />
              );
            }
            const item = row;
            const mine = item.sender_id === user?.id;
            return (
              <View>
                {dayStarts.has(item.id) ? (
                  <View style={styles.daySeparator}>
                    <Text style={styles.daySeparatorText}>{formatDayLabel(item.created_at)}</Text>
                  </View>
                ) : null}
                {FEATURES.agenda && item.kind === 'appointment' && item.appointment_id ? (
                  <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : styles.bubbleRowTheirs]}>
                    <AppointmentCard appointmentId={item.appointment_id} />
                  </View>
                ) : (
                <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : styles.bubbleRowTheirs]}>
                  {/* El dueño escribe con su nombre: así se distingue de Empre AI sin etiquetas. */}
                  {!mine && !sentByEntity ? <Avatar uri={avatar} name={businessName} size={30} /> : null}
                  <View style={!mine && !sentByEntity ? styles.theirsCol : styles.mineCol}>
                  {!mine && !sentByEntity ? <Text style={styles.ownerName}>{businessName}</Text> : null}
                  <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, item.item && styles.bubbleWithItem, !mine && !sentByEntity && styles.bubbleFull]}>
                    {item.item ? (
                      <ChatItemCard
                        item={item.item}
                        mine={mine}
                        onPress={() => router.push({ pathname: '/business/product', params: { entityId, itemId: item.item!.id } })}
                      />
                    ) : null}
                    <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{item.content}</Text>
                    <View style={styles.bubbleMeta}>
                      <Text style={[styles.time, mine && styles.timeMine]}>{formatMessageTime(item.created_at)}</Text>
                      {mine ? (
                        <Ionicons
                          name={item.id.startsWith(LOCAL_PREFIX) ? 'checkmark' : 'checkmark-done'}
                          size={14}
                          color={
                            item.is_read
                              ? colors.glow
                              : item.id.startsWith(LOCAL_PREFIX)
                                ? 'rgba(255,255,255,0.6)'
                                : '#fff'
                          }
                        />
                      ) : null}
                    </View>
                  </View>
                  </View>
                </View>
                )}
                {/* Empre AI ya no responde en el chat (2026-11-22): sin el aviso de «no supo responder» bajo cada mensaje. */}
                {AI_IN_CHAT && sentByEntity && item.ai_unanswered ? <TeachLink onPress={() => teach({ question: item.content })} /> : null}
              </View>
            );
            }}
          />
        </View>
      )}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {authStatus === 'signedIn' && !sentByEntity && !welcome ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.quickRepliesScroll}
          contentContainerStyle={styles.quickReplies}
        >
          {(suggestions.length ? suggestions : QUICK_REPLIES.map((label) => ({ label, intent: undefined as Intent | undefined }))).map(({ label, intent }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              onPress={() => {
                if (sendQuick(label)) void askEmpreAI(label, intent);
              }}
              disabled={!connected}
              style={({ pressed }) => [styles.quickReplyChip, (pressed || !connected) && { opacity: 0.6 }]}
            >
              <Text style={styles.quickReplyText}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}

      {authStatus === 'signedIn' && attached ? (
        <View style={styles.attached}>
          <Text style={styles.attachedLabel}>Preguntas por</Text>
          <ChatItemCard item={attached} onRemove={() => setAttached(null)} />
        </View>
      ) : null}

      {authStatus === 'signedIn' ? (
        <View style={[styles.composer, { paddingBottom: insets.bottom + spacing.sm }]}>
          <TextInput
            value={text}
            onChangeText={(value) => {
              setText(value);
              if (error) setError(null);
            }}
            placeholder={sentByEntity ? 'Escribe un mensaje' : `Escríbele a ${businessName}…`}
            placeholderTextColor={colors.placeholder}
            style={styles.input}
            multiline
            maxLength={CHAT_MAX_CONTENT_CHARS}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enviar"
            onPress={onSend}
            disabled={!text.trim() || !connected}
            style={[styles.send, (!text.trim() || !connected) && styles.sendDisabled]}
          >
            <Ionicons name="send" size={18} color={colors.ink} />
          </Pressable>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  headerButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerAvatarWrap: { position: 'relative' },
  headerTitle: { flex: 1 },
  title: { fontSize: 17, fontWeight: '700', fontFamily: fonts.ui.bold, color: colors.ink },
  status: { fontSize: 12, fontFamily: fonts.ui.semibold, color: colors.muted },
  statusOnline: { color: colors.success },
  headerActions: { flexDirection: 'row', gap: spacing.xs },
  headerActionBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  infoBarText: { fontSize: 12, fontFamily: fonts.ui.medium, color: colors.muted },
  quickRepliesScroll: { flexGrow: 0, flexShrink: 0 },
  faqLabel: { paddingHorizontal: spacing.lg, paddingTop: 6, fontSize: 12, fontFamily: fonts.ui.extrabold, color: colors.muted },
  ownerRow: { alignItems: 'flex-end', gap: 8 },
  ownerAvatarSlot: { width: 28 },
  ownerBubble: { shadowColor: '#2B2622', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  ownerLabel: { marginBottom: 2, fontSize: 12, fontFamily: fonts.ui.extrabold, color: colors.verified },
  quickReplies: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  // Preguntas frecuentes (3.62): blancas, en tinta y de 44 px; el destello marca las que responde Empre AI.
  quickReplyChip: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
  },
  quickReplyText: { fontSize: 13.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl },
  muted: { color: colors.muted, textAlign: 'center' },
  // El FlatList de mensajes debe ocupar todo el espacio disponible entre el
  // header y los chips/composer; sin esto, con la conversación vacía se
  // encogía a su contenido y dejaba un hueco que otros elementos (los chips
  // de mensajes rápidos) terminaban ocupando de forma rara.
  listWrap: { flex: 1 },
  messagesList: { flex: 1 },
  emptyWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  messages: { padding: spacing.md, gap: spacing.sm },
  daySeparator: { alignItems: 'center', marginVertical: spacing.sm },
  daySeparatorText: {
    fontSize: 11,
    fontFamily: fonts.ui.bold,
    color: colors.muted,
    backgroundColor: colors.line,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubbleRowTheirs: { justifyContent: 'flex-start' },
  bubble: { minWidth: 96, maxWidth: '80%', borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 2 },
  // Tu mensaje en tinta, como en Empre AI: el rojo queda para la acción principal (3.70).
  bubbleMine: { backgroundColor: colors.sand, borderRadius: 20, borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.surface, borderRadius: 20, borderBottomLeftRadius: 6, borderWidth: 1, borderColor: colors.hairline },
  bubbleFull: { maxWidth: '100%' },
  theirsCol: { maxWidth: '80%', gap: 3 },
  mineCol: { maxWidth: '100%', alignItems: 'flex-end' },
  ownerName: { paddingLeft: 4, fontSize: 12, fontFamily: fonts.ui.extrabold, color: colors.muted },
  hidden: { display: 'none' },
  bubbleWithItem: { gap: spacing.xs, paddingTop: spacing.xs + 2, paddingHorizontal: spacing.xs + 2 },
  attached: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: 4, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface },
  attachedLabel: { fontSize: 12, fontFamily: fonts.ui.bold, color: colors.muted },
  bubbleText: { fontSize: 15, fontFamily: fonts.ui.medium, color: colors.ink },
  bubbleTextMine: { color: colors.ink },
  bubbleMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end' },
  time: { fontSize: 11, color: colors.muted },
  timeMine: { color: colors.muted },
  error: { color: colors.danger, fontSize: 13, paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  // La caja de escribir es la misma píldora de «Pregúntales a varios».
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    paddingVertical: 6,
    paddingLeft: spacing.lg,
    paddingRight: 6,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface,
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: fonts.ui.semibold,
    color: colors.ink,
  },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.brandRef, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.4 },
});
