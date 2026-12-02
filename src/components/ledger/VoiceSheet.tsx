import { Ionicons } from '@/components/Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { catalogApi } from '@/api/catalog';
import { ApiError } from '@/api/client';
import { entitiesApi } from '@/api/endpoints';
import { ledgerApi, type AdjustReason, type InventoryItem, type VoiceAction, type VoiceLine, type VoiceResult } from '@/api/ledger';
import { answerFor, askWhichReading, destinationLabel, MODULE_COPY, numberQuestions, otherJob, serverModule, type AssistantModule, type NumberAnswer, type OtherJob } from '@/lib/assistantRoute';
import { OTHER_SECTION, sectionsApi, useEntitySections } from '@/api/sections';
import { Button } from '@/components/Button';
import { Chispa } from '@/components/ai/Chispa';
import { TypeIn } from '@/components/chat/EmpreVoice';
import { VoiceOrb } from '@/components/ai/VoiceOrb';
import { AmountField, Chip, MethodChips, PartyPicker } from '@/components/ledger/parts';
import { PayDeck } from '@/components/ledger/PayDeck';
import { phoneProblem, waPhone } from '@/lib/customerMessages';
import { addDays, todayCO } from '@/lib/finance';
import { categoryLabel, formatPesos, newClientId } from '@/lib/ledger';
import { speechAvailable, startDictation } from '@/ledger/speech';
import { liveParse } from '@/lib/voiceLive';
import { liveRows, micLevel, phaseCopy, voicePhase, wordTone, type LiveRow, type WordTone } from '@/lib/voiceStage';
import { linesTotal, pickVariant, reopenVariants, splitByVariants, visibleVariants, withVariantChoices } from '@/lib/voiceVariants';
import { TrackModeChips } from '@/components/inventory/TrackModeChips';
import { examplesFor } from '@/lib/examples';
import { orderSaid } from '@/lib/orders';
import { OrderReview } from '@/components/orders/OrderReview';
import { addToOpenOrder, latestOpen, orderLabel, toLineInputs, useOrderData, type OrderDraftLine } from '@/components/orders/orderDraft';
import { ordersApi, type Order } from '@/api/orders';
import { addedProductsText, dictatedProducts, productName, splitPrice, type DictatedProduct } from '@/lib/voiceProducts';
import { availabilityLine, countFromWords, dictatedPrice, inventoryIntent, isMoneyTalk, isPriceStatement, itemNamedIn, sameNameItem, similarItems } from '@/lib/voiceNewItem';
import { colors, fonts, radius, softShadow, spacing } from '@/theme';
import { KeyboardSheet } from '@/components/KeyboardSheet';

export type EmpreAIMode = 'finance' | 'inventory' | 'search';

const TYPE_LABEL: Record<VoiceAction['type'], string> = {
  sale: 'Venta',
  expense: 'Gasto',
  payment: 'Abono',
  stock: 'Inventario',
  tab_add: 'A la cuenta',
  tab_pay: 'Cobrar cuenta',
};

const TYPE_ICON: Record<VoiceAction['type'], keyof typeof Ionicons.glyphMap> = {
  sale: 'cash-outline',
  expense: 'arrow-down-circle-outline',
  payment: 'swap-horizontal-outline',
  stock: 'cube-outline',
  tab_add: 'receipt-outline',
  tab_pay: 'checkmark-done-outline',
};

const QUICK_PROMPTS: Record<EmpreAIMode, string[]> = {
  finance: ['Vendí 2 por 12 mil en Nequi', 'Gasté 15 mil en insumos', 'Le fié 20 mil a Don Jorge'],
  inventory: ['¿Hay harina?', 'Llegaron 24 gaseosas', 'Descuenta 2 jabones', 'Se acabó el café'],
  search: ['Comida rápida abierta ahora con oferta', 'Droguería con domicilio cerca', 'Barbería abierta hoy'],
};

function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 503) return 'Empre AI no está disponible en este momento. Intenta de nuevo en unos segundos.';
    // Planes (tablero «Base y Empre Pro»): el servidor cierra Empre AI a los negocios en Base.
    if (e.status === 402) return 'Hablar con Empre AI es de Empre Pro. Actívalo en Mi negocio > Tu plan.';
    if (e.status === 429) return 'Llegaste al límite de consultas de voz de este mes.';
    if (e.status === 0) return 'Necesitas conexión a internet para confirmar con Empre AI.';
    return e.message;
  }
  return 'No pudimos interpretar lo que dijiste. Inténtalo de nuevo.';
}

/** ¿Falta algo para poder confirmar esta tarjeta? Devuelve el motivo o null. */
export function actionProblem(a: VoiceAction): string | null {
  const pending = a.lines?.find((l) => l.choose?.length);
  if (pending) return `Elige cuál «${pending.name}» fue.`;
  if (a.stock_move) {
    const m = a.stock_move;
    if (!a.item_ref) return 'Elige uno parecido o agrégalo como nuevo.';
    if (m.kind === 'remove' && m.from === null) return m.counted == null ? 'Dime cuántos quedan.' : null;
    if (m.kind === 'remove' && m.from !== null && m.qty > m.from) return `Solo hay ${String(m.from).replace('.', ',')}.`;
    return null;
  }
  if (a.price_ask) return a.price_ask.from !== a.price_ask.to && a.price_ok === undefined ? 'Elige si cambio el precio.' : null;
  if (a.type === 'stock') {
    if (a.track === 'exact' && a.item_ref && a.counted == null) return '¿Cuántos hay?';
    if (!a.item_ref) return a.candidates?.length ? 'Elige de cuál hablas.' : 'Elige uno parecido o agrégalo como nuevo.';
    if (a.counted == null && !a.level) return 'Dime si se acabó, queda poco o cuántos hay.';
    return null;
  }
  if (a.type === 'tab_add') {
    if (!a.tab_id && !(a.new_tab && a.tab_name?.trim())) return '¿A qué cuenta va?';
    if (!a.lines?.length) return '¿Qué le agrego?';
    if (a.lines.some((l) => l.unit_price == null)) return 'Hay algo sin precio.';
    return null;
  }
  if (a.type === 'tab_pay') {
    if (!a.tab_id) return 'No encontré esa cuenta abierta.';
    if (a.method === 'credit' && !a.party_id && !(a.new_party && a.party_name?.trim())) return '¿A quién le fías la cuenta?';
    return null;
  }
  const unpriced = (a.lines?.length ?? 0) > 1 ? a.lines?.find((l) => l.unit_price == null) : undefined;
  if (a.amount <= 0 && unpriced) return `Pon el precio de «${unpriced.name}».`;
  if (a.amount <= 0) return 'Falta el monto.';
  const needsParty = a.method === 'credit' || a.type === 'payment';
  if (needsParty && !a.party_id && !(a.new_party && a.party_name?.trim())) {
    return a.candidates?.length ? 'Elige a quién.' : a.type === 'payment' ? 'No sé quién abonó.' : 'Falta el cliente o proveedor.';
  }
  // Varios clientes con ese nombre: se elige uno o «Ninguno de estos» (2026-11-24); así no se pierde por descuido.
  if (a.candidates?.length && !a.party_id && !a.no_party) return 'Elige a quién, o toca «Ninguno de estos».';
  // Un cliente nuevo lleva su celular: lo distingue de otro con el mismo nombre.
  if (a.new_party && !a.party_id && a.type !== 'expense' && a.party_name?.trim() && !waPhone(a.party_phone)) {
    return phoneProblem(a.party_phone) ?? `Falta el celular de ${a.party_name.trim().split(' ')[0]}.`;
  }
  return null;
}

/** Los tonos de la paleta para lo entendido (3.65): producto en tinta, lo bueno en verde azulado, lo que falta en rojo. */
const TONE: Record<WordTone, { ink: string; bg: string }> = {
  item: { ink: colors.ink, bg: colors.selectedSoft },
  good: { ink: colors.finance, bg: colors.financeSoft },
  bad: { ink: colors.ink, bg: colors.selectedSoft },
  warn: { ink: colors.warning, bg: colors.selectedSoft },
};

const ROW_ICON: Record<LiveRow['icon'], keyof typeof Ionicons.glyphMap> = {
  up: 'arrow-up',
  down: 'arrow-down',
  out: 'close',
  low: 'alert-circle-outline',
  ok: 'checkmark',
  search: 'search',
  open: 'time-outline',
  offer: 'pricetag-outline',
  delivery: 'bicycle-outline',
  cheap: 'cash-outline',
};

/**
 * La cabecera de una respuesta, como en el chat (tablero «Empre AI · cuándo responde y cómo se ve»): sin burbuja, la
 * Chispa pequeña, «Empre AI» y qué hizo.
 */
function AiHead({ status }: { status: string }) {
  return (
    <View style={styles.aiHead}>
      <Chispa size={20} mood="contento" animated={false} />
      <Text style={styles.aiName}>Empre AI</Text>
      <Text style={styles.aiStatus} numberOfLines={1}>{`· ${status}`}</Text>
    </View>
  );
}

/** Lo que dijiste, a la derecha y quieto: la respuesta va debajo, a la izquierda, como en una conversación. */
function Said({ text }: { text: string }) {
  return (
    <View style={styles.saidBubble}>
      <Text style={styles.saidBubbleText} numberOfLines={3}>
        {text}
      </Text>
    </View>
  );
}

/** El ícono del chip de cada módulo (dónde se abrió la hoja). */
const MODULE_ICON: Record<AssistantModule, keyof typeof Ionicons.glyphMap> = {
  finance: 'wallet-outline',
  inventory: 'cube-outline',
  debts: 'people-outline',
  tab: 'receipt-outline',
  none: 'storefront-outline',
};

/**
 * Empre AI por voz (3.65): la Chispa hace de orbe y su aura crece con el volumen real del micrófono; lo que dices
 * aparece grande con las palabras entendidas marcadas y, debajo, lo que se va armando en vivo (solo con reglas). Nada
 * mueve caja ni inventario sin que el dueño confirme.
 *
 * «Habla con Empre AI» por trabajo (tablero «Empre AI · un asistente por trabajo», 2026-11-17): sin pestañas. Un chip
 * dice dónde se abrió la hoja (`module`), y eso solo desempata lo que tiene dos lecturas y elige los ejemplos. Buscar
 * otros negocios y redactar textos son de otro trabajo: no se responden aquí, se llevan a su lugar. Las preguntas sobre
 * tus números se responden con tus datos y una plantilla, sin modelo.
 */
export function VoiceSheet({
  entityId,
  visible,
  onClose,
  hints,
  tabId,
  defaultMode = 'finance',
  module: moduleProp,
  onConfirmed,
}: {
  entityId: string;
  visible: boolean;
  onClose: () => void;
  hints: string[];
  /** Se dicta desde dentro de una cuenta abierta: lo pedido va a esa cuenta. */
  tabId?: string;
  /** Antes del tablero por trabajo: 'search' es la búsqueda del cliente; 'finance' e 'inventory' equivalen a `module`. */
  defaultMode?: EmpreAIMode;
  /** Dónde se abrió la hoja del negocio. Sin él: la cuenta si hay `tabId`; si no, lo que diga `defaultMode`. */
  module?: AssistantModule;
  /** Permite avisar al mostrador cuando se confirma una venta o gasto dictado. */
  onConfirmed?: (actions: VoiceAction[]) => void;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const isSearch = !entityId || defaultMode === 'search';
  const module: AssistantModule = moduleProp ?? (tabId ? 'tab' : defaultMode === 'inventory' ? 'inventory' : 'finance');
  // Lo que usan las frases de cada fase: la búsqueda del cliente, inventario o la plata.
  const mode: EmpreAIMode = isSearch ? 'search' : module === 'inventory' ? 'inventory' : 'finance';
  const [other, setOther] = useState<OtherJob | null>(null);
  const [numbers, setNumbers] = useState<NumberAnswer[] | null>(null);
  // La respuesta de Empre AI a una pregunta que las reglas no saben (2026-11-22): sale de los datos del negocio.
  const [aiReply, setAiReply] = useState<string | null>(null);
  const [doubt, setDoubt] = useState<{ text: string; qty: number; name: string } | null>(null);
  const [text, setText] = useState('');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [answer, setAnswer] = useState<{ name: string; text: string; exact: InventoryItem | null; rows: InventoryItem[] } | null>(null);
  // Varios productos dictados de una vez (2026-11-29): «zapatos Nike 200 mil, gorra Puma 50 mil».
  const [bulk, setBulk] = useState<{ text: string; rows: DictatedProduct[] } | null>(null);
  // Para un pedido (2026-11-29): «Juana me encargó 2 yogures» se revisa por cliente y va al pedido abierto.
  const [orderDraft, setOrderDraft] = useState<{ text: string; drafts: OrderDraftLine[] } | null>(null);
  const [orderPhones, setOrderPhones] = useState<Record<string, string>>({});
  const [orderDone, setOrderDone] = useState<Order | null>(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const orderData = useOrderData(visible && !isSearch ? entityId : '');
  // Con varios proveedores puede haber varios pedidos abiertos: se elige a cuál va (por defecto, el último usado).
  const openOrders = useQuery({ queryKey: ['orders', entityId, 'active'], queryFn: () => ordersApi.list(entityId), enabled: Boolean(orderDraft) && Boolean(entityId) });
  const [orderTarget, setOrderTarget] = useState<string | null>(null);
  const openList = (openOrders.data ?? []).filter((o) => o.status === 'open');
  const targetId = orderTarget ?? latestOpen(openOrders.data ?? [])?.id ?? 'new';
  const [actions, setActions] = useState<VoiceAction[]>([]);
  const [done, setDone] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  const inputRef = useRef<TextInput>(null);
  const canSpeak = speechAvailable();
  const [savedList, setSavedList] = useState<VoiceAction[]>([]);

  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Nivel del micrófono (0 a 1) animado fuera de React: no se vuelve a dibujar la hoja en cada evento de volumen.
  const [level] = useState(() => new Animated.Value(0));

  const items = useQuery({
    queryKey: ['ledger', entityId, 'items'],
    queryFn: () => ledgerApi.items(entityId),
    enabled: visible && Boolean(entityId),
    staleTime: 60_000,
  });

  // El tope de Empre AI del mes (tablero «Base y Empre Pro»): siempre ves cuánto te queda. Se refresca al confirmar.
  const usage = useQuery({
    queryKey: ['ledger', entityId, 'voice', 'usage'],
    queryFn: () => ledgerApi.voiceUsage(entityId),
    enabled: visible && Boolean(entityId),
    staleTime: 60_000,
  });
  // En Base no hay tope que mostrar: el servidor responde 402 y la hoja dice que es de Empre Pro.
  const quota = usage.data && usage.data.pro !== false && usage.data.limit > 0 ? { left: Math.max(0, usage.data.limit - usage.data.used), limit: usage.data.limit } : null;

  const live = useMemo(
    () =>
      liveParse(
        text,
        (items.data ?? []).map((i) => ({ name: i.name, price: i.price })),
      ),
    [text, items.data],
  );

  // El chip: dónde estás. Desde el botón Empre en otra pantalla, el nombre del negocio.
  const mine = useQuery({ queryKey: ['my-entities'], queryFn: entitiesApi.mine, enabled: visible && !isSearch, staleTime: 60_000 });
  const businessName = mine.data?.find((e) => e.id === entityId)?.name;
  const chipLabel = MODULE_COPY[module].label ?? businessName ?? 'Tu negocio';
  // Los ejemplos son del negocio (2026-11-29): una barbería no ve «Llegaron 24 gaseosas».
  const own = mine.data?.find((e) => e.id === entityId);
  const ex = examplesFor(own?.category_name, own?.subcategories?.map((x) => x.name));
  const examples = module === 'inventory' ? [`Agrega ${ex.many}`, `¿Hay ${ex.supply.toLowerCase()}?`, ...MODULE_COPY.inventory.examples.slice(0, 2)] : MODULE_COPY[module].examples;

  const listen = async () => {
    if (listening) {
      stopRef.current?.();
      setListening(false);
      return;
    }
    setError(null);
    setErrorCode(null);
    setListening(true);
    const stop = await startDictation(
      {
        onText: (t) => setText(t),
        onEnd: () => {
          setListening(false);
          level.setValue(0);
        },
        onError: (m, code) => {
          setError(m);
          setErrorCode(code ?? null);
          setListening(false);
          level.setValue(0);
        },
        onVolume: (v) => Animated.timing(level, { toValue: micLevel(v), duration: 110, useNativeDriver: true }).start(),
      },
      hints,
    );
    if (stop) stopRef.current = stop;
    else setListening(false);
  };

  useEffect(() => {
    if (visible) {
      setText('');
      setError(null);
      setErrorCode(null);
      setResult(null);
      setAnswer(null);
      setBulk(null);
      setOrderDraft(null);
      setOrderPhones({});
      setOrderDone(null);
      setOther(null);
      setNumbers(null);
    setAiReply(null);
      setDoubt(null);
      setActions([]);
      setDone(false);
      setBusy(false);
      setKeyboardOpen(!canSpeak);
      if (canSpeak) {
        const t = setTimeout(() => {
          void listen();
        }, 180);
        return () => clearTimeout(t);
      }
    } else {
      stopRef.current?.();
      setListening(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, defaultMode]);

  // Tus números con plantillas: la cifra sale de lo que anotaste; sin modelo y sin gastar el tope.
  const answerNumbers = async (qs: ReturnType<typeof numberQuestions>) => {
    const money = qs.find((q) => q.topic === 'sales' || q.topic === 'expenses');
    const period = money?.period ?? 'day';
    const needSummary = qs.some((q) => q.topic === 'sales' || q.topic === 'expenses');
    const needParties = qs.some((q) => q.topic === 'owed_to_me' || q.topic === 'i_owe');
    // «Ayer» y «los últimos N días» (2026-11-24): un rango de fechas, con el análisis de Finance.
    const range = async () => {
      const today = todayCO();
      const from = period === 'yesterday' ? addDays(today, -1) : addDays(today, -((money?.days ?? 1) - 1));
      const to = period === 'yesterday' ? addDays(today, -1) : today;
      const a = await ledgerApi.analytics(entityId, { from, to, compare: 'prev' });
      return { sales_total: a.current.sales_total, sales_count: a.current.sales_count, expenses_total: a.current.expenses_total };
    };
    const [summary, parties] = await Promise.all([
      needSummary ? (period === 'yesterday' || period === 'days' ? range() : ledgerApi.summary(entityId, period)) : Promise.resolve(null),
      needParties ? ledgerApi.parties(entityId, { owing: '1' }) : Promise.resolve([]),
    ]);
    const byBalance = (kind: string) => parties.filter((p) => p.kind === kind && p.balance > 0).sort((a, b) => b.balance - a.balance).map((p) => ({ name: p.name, balance: p.balance }));
    const data = { sales_total: summary?.sales_total, sales_count: summary?.sales_count, expenses_total: summary?.expenses_total, owing: byBalance('customer'), owed: byBalance('supplier') };
    setNumbers(qs.map((q) => answerFor(q, data)));
  };

  const interpret = async (said?: string) => {
    const t = (said ?? text).trim();
    if (!t || busy) return;
    stopRef.current?.();
    setListening(false);

    if (isSearch) {
      onClose();
      setTimeout(() => {
        router.push({ pathname: '/ask', params: { q: t } });
      }, 80);
      return;
    }

    // Lo de otro trabajo no se responde aquí: se lleva a su lugar, sin gastar el tope.
    const job = otherJob(t);
    if (job) {
      setOther(job);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      // «¿Cuánto vendí?» es una pregunta, no una venta: va antes que las reglas de plata e inventario.
      const qs = numberQuestions(t);
      if (qs.length > 0) {
        await answerNumbers(qs);
        return;
      }
      if (await handleLocally(t)) return;
      const r = await ledgerApi.voiceParse(entityId, t, tabId, serverModule(module));
      const priced = await askVariants(await withPriceAsk(t, r.actions));
      const parsed = module === 'inventory' ? await keepInInventory(t, priced) : priced;
      setResult(r);
      setActions(parsed);
      if (parsed.length === 0 && r.answer) setAiReply(r.answer);
      else if (parsed.length === 0) setError(r.message ?? 'No entendí qué registrar. Prueba con otra frase.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // En la pestaña Inventario, «30 pollos» es cuántos hay, no una venta: el servidor no sabe en qué pestaña se dictó.
  const startLocal = (t: string, list: VoiceAction[]) => {
    setAnswer(null);
    setResult({ draft_id: '', text: t, actions: list } as unknown as VoiceResult);
    setActions(list);
  };
  const moveFrom = (item: InventoryItem, kind: 'add' | 'remove' | 'count') => startLocal(answer?.text ?? '', [localMove(item.name, kind, kind === 'count' ? item.qty : 1, [item], 'otro')]);

  // Preguntar, sumar, descontar y contar no pasan por el modelo: se resuelven aquí, al instante y sin costo.
  const handleLocally = async (t: string): Promise<boolean> => {
    // Para un pedido: no pasa por Empre AI ni cuenta para el límite.
    const forOrder = isMoneyTalk(t) ? null : orderSaid(t);
    if (forOrder) {
      const drafts = orderData.read(forOrder);
      if (drafts.length) {
        setOrderPhones({});
        setOrderTarget(null);
        setOrderDraft({ text: t, drafts });
        return true;
      }
    }
    const intent = isMoneyTalk(t) || isPriceStatement(t) ? null : inventoryIntent(t);
    // «30 pollos» desde el botón Empre en otra pantalla: dos lecturas, así que se pregunta antes de gastar el tope.
    if (intent && intent.kind === 'count' && askWhichReading(module, intent.kind, false)) {
      setDoubt({ text: t, qty: intent.qty, name: intent.name });
      return true;
    }
    // «Incluir X en mi inventario» se entiende igual desde cualquier pantalla: dice «inventario».
    if (!intent || (intent.kind !== 'ask' && intent.kind !== 'new' && module !== 'inventory')) return false;
    let items: InventoryItem[];
    try {
      items = (await qc.fetchQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 15_000 })).items;
    } catch {
      return false;
    }
    if (intent.kind === 'ask') {
      const exact = sameNameItem(intent.name, items);
      const similar = similarItems(intent.name, items);
      setAnswer({ name: intent.name, text: t, exact, rows: exact ? [exact, ...similar.filter((i) => i.ref !== exact.ref)] : similar });
      return true;
    }
    if (intent.kind === 'new') {
      // Varios productos en una frase van a una lista para revisar y guardar juntos (2026-11-29).
      const said = addedProductsText(t) ?? intent.name;
      let sectionNames: string[] = [];
      try {
        sectionNames = (await qc.fetchQuery({ queryKey: ['sections', entityId, 'sell'], queryFn: () => sectionsApi.forEntity(entityId, 'sell'), staleTime: 60_000 })).sections.filter((x) => x.kind === 'sell').map((x) => x.name);
      } catch {
        // sin secciones, igual se arma la lista
      }
      const many = dictatedProducts(said, sectionNames);
      if (many.length > 1) {
        setBulk({ text: t, rows: many });
        return true;
      }
      // Un producto para agregar: si no existe, la tarjeta ofrece crearlo (con sección y precio) o elegir uno parecido. El
      // nombre va sin el precio; la tarjeta lo limpia («zapatos new balance 204L» → «New Balance 204L» en Zapatos).
      const raw = splitPrice(said).rest || intent.name;
      const known = sameNameItem(raw, items) ?? sameNameItem(productName(raw, sectionNames).name, items);
      startLocal(t, [{ client_id: newClientId(), type: 'stock', amount: 0, words: '', method: 'cash', days_ago: 0, item_ref: known?.ref, item_name: known?.name ?? raw, level: 'ok', warnings: known ? ['Ya está en tu inventario: marca cómo está.'] : [] }]);
      return true;
    }
    startLocal(t, [localMove(intent.name, intent.kind, intent.qty, items, intent.kind === 'remove' ? intent.reason : 'otro')]);
    return true;
  };

  // La respuesta a «¿Vendiste 30 pollos o te llegaron?»: vendidos pasa por el modelo (con «vendí»); llegaron o es lo que
  // hay se arma aquí, sin costo.
  const resolveDoubt = async (kind: 'sold' | 'add' | 'count') => {
    if (!doubt) return;
    const d = doubt;
    setDoubt(null);
    if (kind === 'sold') {
      void interpret(`vendí ${d.text}`);
      return;
    }
    try {
      const items = (await qc.fetchQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 15_000 })).items;
      startLocal(d.text, [localMove(d.name, kind, d.qty, items, 'otro')]);
    } catch (e) {
      setError(errorText(e));
    }
  };

  // Volver a la hoja para decir otra cosa.
  const again = () => {
    setOther(null);
    setNumbers(null);
    setAiReply(null);
    setDoubt(null);
    setAnswer(null);
    setBulk(null);
    setOrderDraft(null);
    setOrderDone(null);
    setText('');
  };

  const keepInInventory = async (t: string, list: VoiceAction[]): Promise<VoiceAction[]> => {
    if (isMoneyTalk(t) || isPriceStatement(t)) return list;
    try {
      const inv = await qc.fetchQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 60_000 });
      const count = countFromWords(t);
      if (list.length === 0) return count ? [stockAction(count.name, count.qty, inv.items)] : list;
      return list.flatMap((a) => {
        if (a.type !== 'sale' && a.type !== 'expense') return [a];
        if (a.lines?.length) return a.lines.map((l) => stockAction(l.name, l.qty, inv.items, l.item_id));
        return count ? [stockAction(count.name, count.qty, inv.items)] : [a];
      });
    } catch {
      return list;
    }
  };

  // «Vendí un top» y Top tiene tallas: el renglón queda con las tallas para elegir (2026-11-24). En Inventario no aplica.
  const askVariants = async (list: VoiceAction[]): Promise<VoiceAction[]> => {
    if (module === 'inventory' || !list.some((a) => (a.type === 'sale' || a.type === 'tab_add') && a.lines?.length)) return list;
    try {
      const inv = await qc.fetchQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 60_000 });
      return list.map((a) => ((a.type === 'sale' || a.type === 'tab_add') && a.lines?.length ? { ...a, lines: withVariantChoices(a.lines, inv.items) } : a));
    } catch {
      return list;
    }
  };

  // Dijo cuánto vale algo que ya vende: se pregunta antes de tocar el precio, y no se toca el inventario.
  const withPriceAsk = async (t: string, list: VoiceAction[]): Promise<VoiceAction[]> => {
    const to = dictatedPrice(t);
    if (to === null || !isPriceStatement(t)) return list;
    try {
      const inv = await qc.fetchQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 60_000 });
      const products = inv.items.filter((i) => i.kind === 'product');
      const ask = (i: (typeof products)[number]) => ({ item_id: i.item_id ?? i.ref, from: i.price, to });
      if (list.length === 0) {
        const named = itemNamedIn(t, products);
        return named ? [{ client_id: newClientId(), type: 'stock', amount: 0, words: '', method: 'cash', days_ago: 0, item_ref: named.ref, item_name: named.name, price_ask: ask(named), warnings: [] }] : list;
      }
      return list.map((a) => {
        const item = a.type === 'stock' && a.item_ref ? products.find((i) => i.ref === a.item_ref) : undefined;
        return item ? { ...a, price_ask: ask(item), warnings: [] } : a;
      });
    } catch {
      return list;
    }
  };

  const patch = (i: number, p: Partial<VoiceAction>) => setActions((list) => list.map((a, k) => (k === i ? { ...a, ...p } : a)));

  const confirm = async () => {
    if (!result || busy) return;
    setBusy(true);
    setError(null);
    try {
      const changes = actions.filter((a) => a.price_ask && a.price_ok && a.price_ask.from !== a.price_ask.to);
      const moves = actions.filter((a) => a.stock_move);
      const rest = actions.filter((a) => !a.price_ask && !a.stock_move);
      for (const a of moves) {
        const m = a.stock_move;
        if (!m || !a.item_ref) continue;
        if (m.kind === 'add' && m.from !== null) await ledgerApi.arrived(entityId, a.item_ref, { client_id: a.client_id, qty: m.qty });
        else if (m.kind === 'remove' && m.from !== null) await ledgerApi.adjust(entityId, { client_id: a.client_id, ref: a.item_ref, delta: -m.qty, reason: m.reason });
        else await ledgerApi.adjust(entityId, { client_id: a.client_id, ref: a.item_ref, counted: m.kind === 'remove' ? m.counted : m.qty });
      }
      if (changes.length > 0) {
        // Actualizar reescribe todo el producto: se manda lo que ya tiene para cambiar solo el precio.
        const catalog = await catalogApi.list(entityId);
        for (const a of changes) {
          const item = catalog.find((c) => c.id === a.price_ask?.item_id);
          if (!item || !a.price_ask) throw new Error(`No encontré «${a.item_name}» en tu catálogo. Cámbiale el precio desde su ficha.`);
          await catalogApi.update(entityId, item.id, { name: item.name, description: item.description, price: a.price_ask.to, price_from: item.price_from });
        }
      }
      // Un producto recién agregado: primero cómo se lleva su cuenta (semáforo o exacta).
      for (const a of rest) if (a.track && a.item_ref) await ledgerApi.stockSettings(entityId, a.item_ref, { mode: a.track });
      if (rest.length > 0 && result.draft_id) await ledgerApi.voiceConfirm(entityId, result.draft_id, rest);
      else if (rest.length > 0) {
        // Armado aquí, sin el modelo (agregar al inventario): no hay borrador en el servidor; se guarda directo.
        for (const a of rest) {
          if (a.type !== 'stock' || !a.item_ref) continue;
          if (a.counted != null) await ledgerApi.adjust(entityId, { client_id: a.client_id, ref: a.item_ref, counted: a.counted });
          else if (a.level) await ledgerApi.setLevel(entityId, a.item_ref, a.client_id, a.level);
        }
      } else if (result.draft_id) void ledgerApi.voiceDiscard(entityId, result.draft_id).catch(() => undefined);
      void qc.invalidateQueries({ queryKey: ['ledger', entityId] });
      void qc.invalidateQueries({ queryKey: ['catalog', entityId] });
      const saved = [...changes, ...moves, ...rest];
      if (saved.length === 0) {
        // Dejó todo como estaba: no hay nada que celebrar.
        setResult(null);
        setActions([]);
        return;
      }
      setSavedList(saved);
      setDone(true);
      onConfirmed?.(actions);
    } catch (e) {
      setError(e instanceof ApiError || !(e instanceof Error) ? errorText(e) : e.message);
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    if (result?.draft_id) void ledgerApi.voiceDiscard(entityId, result.draft_id).catch(() => undefined);
    setResult(null);
    setActions([]);
  };

  const blocked = actions.some((a) => actionProblem(a) !== null);
  const liveIntent = mode === 'search' || isMoneyTalk(text) || isPriceStatement(text) ? null : inventoryIntent(text);
  const phase = voicePhase({ listening, busy, text, error, errorCode });
  const copy = phaseCopy(phase, mode, canSpeak, error);
  // «Quiero agregar zapatos New Balance»: mientras habla no se muestra una venta de «zapatos nike» (2026-11-24).
  const rows = liveIntent && liveIntent.kind !== 'count' ? [] : liveRows(live, mode, text, formatPesos);
  const canGo = Boolean(text.trim()) && !busy;
  const goLabel = mode === 'search' ? 'Buscar' : liveIntent?.kind === 'ask' ? 'Preguntar' : mode === 'inventory' ? 'Actualizar' : 'Seguir y revisar';
  const hintLine =
    mode !== 'search' && text.trim() && !listening && !busy && otherJob(text)
      ? 'Eso es de otro lugar: te digo a dónde ir. No cuenta para tu límite del mes.'
      : mode !== 'search' && text.trim() && !listening && !busy && numberQuestions(text).length > 0
        ? 'Vas a preguntar por tus números: sale de lo que anotaste y no cuenta para tu límite del mes.'
        : mode !== 'search' && text.trim() && !listening && !busy && orderSaid(text)
          ? 'Vas a anotar en tu pedido abierto. No cuenta para tu límite del mes.'
        : mode !== 'search' && text.trim() && rows.length === 0 && !listening && !busy
      ? liveIntent?.kind === 'new'
        ? dictatedProducts(addedProductsText(text) ?? liveIntent.name, []).length > 1
          ? `Vas a agregar ${dictatedProducts(addedProductsText(text) ?? liveIntent.name, []).length} productos a tu inventario.`
          : `Vas a agregar «${splitPrice(addedProductsText(text) ?? liveIntent.name).rest}» a tu inventario.`
        : liveIntent?.kind === 'ask'
        ? `Vas a preguntar si hay «${liveIntent.name}».`
        : liveIntent?.kind === 'add' && mode === 'inventory'
          ? `Vas a sumar ${liveIntent.qty} a «${liveIntent.name}».`
          : liveIntent?.kind === 'remove' && mode === 'inventory'
            ? `Vas a descontar ${liveIntent.qty} de «${liveIntent.name}».`
            : liveIntent?.kind === 'count' && mode === 'inventory'
              ? `Vas a dejar «${liveIntent.name}» en ${liveIntent.qty}.`
              : 'Toca la flecha y Empre AI lo arma para que lo revises.'
      : null;
  // Atrás con el teclado abierto lo esconde; no cierra la hoja ni bota lo escrito.
  const backOrClose = () => {
    if (keyboardOpen && Keyboard.isVisible()) {
      Keyboard.dismiss();
      return;
    }
    onClose();
  };
  const openKeyboard = () => {
    // Si estaba escuchando, se para primero: el micrófono y el teclado a la vez se pisan.
    if (listening) {
      stopRef.current?.();
      setListening(false);
    }
    setKeyboardOpen(true);
    setTimeout(() => inputRef.current?.focus(), 80);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={backOrClose}>
      <KeyboardSheet style={styles.backdrop}>
        {/* La franja de arriba cierra solo si no estás escribiendo (2026-11-24): al abrir el teclado la hoja se mueve y un
            toque de más la cerraba, con lo escrito. */}
        <Pressable style={{ height: insets.top + 24 }} onPress={result || answer || bulk || orderDraft || orderDone || keyboardOpen || text.trim() ? undefined : onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          {done ? (
            <View style={styles.doneBox}>
              <Chispa size={104} mood="contento" />
              <Text style={styles.stageTitle} accessibilityLiveRegion="polite">
                {savedList.some((a) => a.type === 'stock') ? 'Inventario actualizado' : 'Guardado en Finanzas'}
              </Text>
              <View style={[styles.list, { alignSelf: 'stretch' }]}>
                {savedList.map((a, i) => (
                  <View key={a.client_id} style={[styles.liveRow, i > 0 && styles.liveRowSep]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.liveTitle}>{destinationOf(a)}</Text>
                      <Text style={styles.cardMeta} numberOfLines={1}>
                        {a.note || a.party_name || a.item_name || TYPE_LABEL[a.type]}
                      </Text>
                    </View>
                    {a.amount > 0 ? <Text style={styles.liveValue}>{formatPesos(a.amount)}</Text> : null}
                  </View>
                ))}
              </View>
              <View style={{ alignSelf: 'stretch' }}>
                <Button title="Listo" onPress={onClose} />
              </View>
            </View>
          ) : orderDone ? (
            <View style={styles.doneBox}>
              <Chispa size={104} mood="contento" />
              <Text style={styles.stageTitle} accessibilityLiveRegion="polite">
                {`Anotado en el pedido n.º ${orderDone.number}`}
              </Text>
              <Text style={styles.cardMeta}>{`${orderDone.lines?.length ?? 0} en el pedido · ${orderDone.customers} ${orderDone.customers === 1 ? 'cliente' : 'clientes'}`}</Text>
              <View style={{ alignSelf: 'stretch', gap: spacing.sm }}>
                <Button
                  title="Ver el pedido"
                  variant="secondary"
                  onPress={() => {
                    const id = orderDone.id;
                    onClose();
                    setTimeout(() => router.push({ pathname: '/business/orders/order', params: { entityId, orderId: id } }), 80);
                  }}
                />
                <Button title="Listo" onPress={onClose} />
              </View>
            </View>
          ) : orderDraft ? (
            <>
              <AiHead status="tu pedido" />
              <Text style={styles.title}>{orderDraft.drafts.length === 1 ? 'Vas a anotar 1 en tu pedido' : `Vas a anotar ${orderDraft.drafts.length} en tu pedido`}</Text>
              <Text style={styles.heard} numberOfLines={3}>
                Dijiste: «{orderDraft.text}»
              </Text>
              <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
                <OrderReview
                  drafts={orderDraft.drafts}
                  setDrafts={(fn) => setOrderDraft((d) => (d ? { ...d, drafts: fn(d.drafts) } : d))}
                  customers={orderData.customers}
                  phones={orderPhones}
                  setPhones={setOrderPhones}
                />
              </ScrollView>
              {openList.length ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.cardMeta}>¿A qué pedido va?</Text>
                  <View style={styles.wrap}>
                    {openList.map((o) => (
                      <Chip key={o.id} label={orderLabel(o)} selected={targetId === o.id} onPress={() => setOrderTarget(o.id)} />
                    ))}
                    <Chip icon="add" label="Nuevo pedido" selected={targetId === 'new'} onPress={() => setOrderTarget('new')} />
                  </View>
                </View>
              ) : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={{ gap: spacing.sm }}>
                <Button
                  title={targetId === 'new' ? 'Agregar a un pedido nuevo' : 'Agregar al pedido'}
                  disabled={!orderDraft.drafts.length}
                  loading={orderBusy}
                  onPress={() => {
                    setOrderBusy(true);
                    setError(null);
                    void addToOpenOrder(entityId, toLineInputs(orderDraft.drafts, orderData.customers, orderPhones), targetId)
                      .then((o) => {
                        void qc.invalidateQueries({ queryKey: ['orders', entityId] });
                        void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
                        setOrderDraft(null);
                        setOrderDone(o);
                      })
                      .catch((e: unknown) => setError(errorText(e)))
                      .finally(() => setOrderBusy(false));
                  }}
                />
                <Button title="Volver a decirlo" variant="ghost" onPress={again} />
              </View>
            </>
          ) : bulk ? (
            <BulkProducts
              entityId={entityId}
              heard={bulk.text}
              rows={bulk.rows}
              onBack={again}
              onSaved={(saved) => {
                setSavedList(saved);
                setBulk(null);
                setDone(true);
              }}
            />
          ) : answer ? (
            <>
              <AiHead status="tu inventario" />
              <View>
                <View>
                  <View>
                    <Text style={styles.title} accessibilityLiveRegion="polite">
                      {answer.exact ? `${answer.exact.name}: ${availabilityLine(answer.exact).text.toLowerCase()}` : answer.rows.length ? `«${answer.name}» no está con ese nombre` : `«${answer.name}» no está en tu inventario`}
                    </Text>
                  </View>
                </View>
              </View>
              {answer.rows.length > 0 ? (
                <View style={{ gap: spacing.sm }}>
                  {answer.exact ? null : <Text style={styles.cardMeta}>Pero tienes esto parecido:</Text>}
                  {answer.rows.map((i) => (
                    <Pressable
                      key={i.ref}
                      accessibilityRole="button"
                      accessibilityLabel={`${i.name}, ${availabilityLine(i).text}. Ver el detalle`}
                      onPress={() => {
                        onClose();
                        setTimeout(() => router.push({ pathname: '/business/products/item', params: { entityId, itemId: i.item_id ?? i.ref } }), 80);
                      }}
                      style={styles.similarRow}
                    >
                      <View style={[styles.stockDot, availabilityLine(i).has === false ? styles.stockOut : availabilityLine(i).has ? styles.stockHas : null]} />
                      <Text style={styles.similarName} numberOfLines={1}>
                        {i.name}
                      </Text>
                      <Text style={styles.cardMeta}>{availabilityLine(i).text}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={styles.cardMeta}>Puedes agregarlo ahora, con lo que tienes.</Text>
              )}
              {answer.exact ? (
                <View style={styles.wrap}>
                  <Chip icon="add" label="Llegaron más" selected={false} onPress={() => moveFrom(answer.exact as InventoryItem, 'add')} />
                  <Chip icon="remove" label="Descontar" selected={false} onPress={() => moveFrom(answer.exact as InventoryItem, 'remove')} />
                  <Chip label="Contar" selected={false} onPress={() => moveFrom(answer.exact as InventoryItem, 'count')} />
                </View>
              ) : (
                <Button title={`Agregar «${answer.name}»`} variant="secondary" onPress={() => startLocal(answer.text, [localMove(answer.name, 'count', 1, [], 'otro')])} />
              )}
              <View style={{ gap: spacing.sm }}>
                <Button title="Listo" onPress={onClose} />
                <Button title="Preguntar otra cosa" variant="ghost" onPress={again} />
              </View>
            </>
          ) : other ? (
            // Lo de otro trabajo (tablero, teléfono 5): no se responde a medias; se lleva a su lugar y no gasta el tope.
            <>
              <Said text={text.trim()} />
              <View style={styles.aiTurn}>
                <AiHead status="eso es de otro lugar" />
                <View style={styles.aiBody}>
                  <TypeIn
                    play
                    style={styles.aiLead}
                    boldStyle={styles.aiLeadBold}
                    parts={
                      other.job === 'search'
                        ? [{ t: 'Eso es para ' }, { t: 'buscar negocios', bold: true }, { t: `. Aquí anoto y respondo sobre ${businessName ?? 'tu negocio'}.` }]
                        : [{ t: 'Eso se hace en ' }, { t: 'Redactar', bold: true }, { t: ', dentro de cada texto: el título de una oferta, una publicación o tu descripción.' }]
                    }
                  />
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      onClose();
                      setTimeout(() => (other.job === 'search' ? router.push({ pathname: '/ask', params: { q: other.query } }) : router.push({ pathname: '/business/offers/new', params: { entityId } })), 80);
                    }}
                    style={({ pressed }) => [styles.aiCta, pressed && styles.pressed]}
                  >
                    <Ionicons name={other.job === 'search' ? 'search' : 'create-outline'} size={16} color={colors.ink} />
                    <Text style={styles.aiCtaText}>{other.job === 'search' ? `Buscar «${other.query}»` : 'Crear una oferta'}</Text>
                  </Pressable>
                  <Text style={styles.aiSource}>No cuenta para tu límite del mes</Text>
                </View>
              </View>
              <View style={{ flex: 1 }} />
              <Button title="Decir otra cosa" variant="ghost" onPress={again} />
            </>
          ) : aiReply ? (
            // Una pregunta sobre tus números o tu inventario que las reglas no saben: responde Empre AI con tus datos.
            <>
              <Said text={text.trim()} />
              <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.aiTurn}>
                <AiHead status="tu respuesta" />
                <View style={styles.aiBody}>
                  <TypeIn play style={styles.aiLead} boldStyle={styles.aiLeadBold} parts={[{ t: aiReply }]} />
                  <Text style={styles.aiSource}>{module === 'inventory' ? 'Sale de tu inventario en Empre' : 'Sale de lo que anotaste en Finanzas'}</Text>
                </View>
              </ScrollView>
              <View style={{ gap: spacing.sm }}>
                <Button title="Listo" onPress={onClose} />
                <Button title="Preguntar otra cosa" variant="ghost" onPress={again} />
              </View>
            </>
          ) : numbers ? (
            // Tus números (teléfono 4): plantillas con tus datos; cada cifra lleva a su detalle.
            <>
              <Said text={text.trim()} />
              <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.aiTurn}>
                <AiHead status="tus números" />
                <View style={styles.aiBody}>
                  {numbers.map((n, i) => (
                    <View key={n.topic} style={styles.aiPart}>
                      {/* Una frase después de la otra, como en el chat: la segunda empieza cuando termina la primera. */}
                      <TypeIn play delay={i * 700} style={styles.aiLead} boldStyle={styles.aiLeadBold} parts={n.say} />
                      <Pressable
                        accessibilityRole="link"
                        accessibilityLabel={n.link}
                        onPress={() => {
                          onClose();
                          const to = n.topic === 'owed_to_me' || n.topic === 'i_owe' ? '/business/ledger/debts/[id]' : '/business/ledger/[id]';
                          setTimeout(() => router.push({ pathname: to, params: { id: entityId } }), 80);
                        }}
                        style={({ pressed }) => [styles.aiCta, pressed && styles.pressed]}
                      >
                        <Text style={styles.aiCtaText}>{n.link}</Text>
                        <Ionicons name="chevron-forward" size={14} color={colors.ink} />
                      </Pressable>
                    </View>
                  ))}
                  <Text style={styles.aiSource}>Sale de lo que anotaste en Finanzas · no cuenta para tu límite del mes</Text>
                </View>
              </ScrollView>
              <View style={{ gap: spacing.sm }}>
                <Button title="Listo" onPress={onClose} />
                <Button title="Preguntar otra cosa" variant="ghost" onPress={again} />
              </View>
            </>
          ) : doubt ? (
            // Lo dudoso (teléfono 3): desde otra pantalla «30 pollos» tiene dos lecturas; se pregunta antes de gastar.
            <>
              <Said text={doubt.text} />
              <View style={styles.aiTurn}>
                <AiHead status="una pregunta" />
                <View style={styles.aiBody}>
                  <TypeIn play style={styles.aiLead} boldStyle={styles.aiLeadBold} parts={[{ t: '¿' }, { t: `Vendiste ${doubt.qty} ${doubt.name}`, bold: true }, { t: ' o te llegaron? Elige y lo dejo listo para revisar.' }]} />
                </View>
              </View>
              <View style={{ flex: 1 }} />
              <View style={{ gap: spacing.sm }}>
                <Button title="Los vendí" onPress={() => void resolveDoubt('sold')} loading={busy} />
                <Button title="Me llegaron" variant="secondary" onPress={() => void resolveDoubt('add')} />
                <Button title="Ninguna: es lo que hay ahora" variant="ghost" onPress={() => void resolveDoubt('count')} />
              </View>
              {error ? <Text style={styles.error}>{error}</Text> : null}
            </>
          ) : !result || actions.length === 0 ? (
            <>
              <View style={styles.topRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.topTitle}>Empre AI</Text>
                  <Text style={styles.topStatus} accessibilityLiveRegion="polite">
                    {copy.status}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Cerrar Empre AI" onPress={onClose} style={styles.closeBtn}>
                  <Ionicons name="close" size={20} color={colors.ink} />
                </Pressable>
              </View>

              {/* Dónde estás: reemplaza a las pestañas Finanzas / Inventario / Buscar. No se toca para cambiar. */}
              {isSearch ? null : (
                <View style={styles.hereChip} accessible accessibilityLabel={`Empre AI de tu negocio. ${chipLabel}`}>
                  <Ionicons name={MODULE_ICON[module]} size={15} color={colors.ink} />
                  <Text style={styles.hereChipText} numberOfLines={1}>
                    {chipLabel}
                  </Text>
                </View>
              )}

              {quota ? (
                <Text style={styles.quota} accessibilityLiveRegion="polite">{`Quedan ${quota.left} de ${quota.limit} este mes · lo simple no gasta`}</Text>
              ) : null}
              <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.stage} keyboardShouldPersistTaps="handled">
                <View style={[styles.orbArea, copy.big && styles.orbAreaBig]}>
                  <VoiceOrb size={copy.big ? 132 : 96} mood={copy.mood} level={level} listening={listening} />
                  <Text style={styles.stageTitle} accessibilityRole="header">
                    {copy.title}
                  </Text>
                </View>

                {keyboardOpen ? (
                  <TextInput
                    ref={inputRef}
                    value={text}
                    onChangeText={setText}
                    placeholder={isSearch ? 'Ej: Comida rápida abierta ahora con oferta…' : `Por ejemplo: ${examples[0]}…`}
                    placeholderTextColor={colors.placeholder}
                    style={styles.stageInput}
                    multiline
                    maxLength={400}
                    autoFocus={!canSpeak}
                    accessibilityLabel="Lo que quieres decirle a Empre AI"
                  />
                ) : live.words.length > 0 ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Dijiste: ${text}. Toca para corregirlo con el teclado`} onPress={openKeyboard} style={styles.saidTap}>
                    <Text style={styles.said} accessibilityLiveRegion="polite">
                      {live.words.map((w, i) => {
                        const tone = wordTone(w.tag);
                        return (
                          <Text key={i}>
                            {i > 0 ? ' ' : ''}
                            <Text style={tone ? [styles.saidWord, { color: TONE[tone].ink, backgroundColor: TONE[tone].bg }] : undefined}>{tone ? `\u00A0${w.text}\u00A0` : w.text}</Text>
                          </Text>
                        );
                      })}
                    </Text>
                  </Pressable>
                ) : copy.body ? (
                  <Text style={styles.stageBody}>{copy.body}</Text>
                ) : null}

                {phase === 'ready' && !keyboardOpen ? (
                  <View style={styles.prompts}>
                    {(isSearch ? QUICK_PROMPTS.search : examples).map((prompt) => (
                      <Pressable
                        key={prompt}
                        accessibilityRole="button"
                        accessibilityLabel={`Usar la frase: ${prompt}`}
                        onPress={() => setText(prompt)}
                        style={({ pressed }) => [styles.prompt, pressed && styles.pressed]}
                      >
                        <Ionicons name="mic-outline" size={16} color={colors.muted} />
                        <Text style={styles.promptText}>«{prompt}»</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}

                {rows.length ? (
                  <View style={styles.liveBlock} accessibilityLiveRegion="polite">
                    <Text style={styles.liveLabel}>{listening ? 'Entendiendo en vivo' : 'Esto es lo que entendí'}</Text>
                    <View style={styles.list}>
                      {rows.map((r, i) => (
                        <View key={r.key} style={[styles.liveRow, i > 0 && styles.liveRowSep]}>
                          <View style={[styles.liveIcon, { backgroundColor: TONE[r.tone].bg }]}>
                            <Ionicons name={ROW_ICON[r.icon]} size={16} color={TONE[r.tone].ink} />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.liveTag, { color: TONE[r.tone].ink }]} numberOfLines={1}>
                              {r.tag}
                            </Text>
                            <Text style={styles.liveTitle} numberOfLines={1}>
                              {r.title}
                            </Text>
                          </View>
                          {r.value ? <Text style={[styles.liveValue, (r.tone === 'bad' || r.tone === 'warn') && { color: TONE[r.tone].ink }]}>{r.value}</Text> : null}
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
                {hintLine ? <Text style={styles.hintLine}>{hintLine}</Text> : null}
                {phase === 'error' && text.trim() && error ? <Text style={styles.error}>{error}</Text> : null}
              </ScrollView>

              <View style={styles.dock}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={keyboardOpen ? 'Ocultar el teclado' : 'Escribir o corregir con el teclado'}
                  onPress={() => (keyboardOpen ? setKeyboardOpen(false) : openKeyboard())}
                  style={[styles.dockSide, keyboardOpen && styles.dockSideOn]}
                >
                  <Ionicons name="keypad-outline" size={22} color={colors.ink} />
                </Pressable>
                {canSpeak ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={listening ? 'Dejar de escuchar' : 'Hablar con Empre AI'}
                    accessibilityState={{ selected: listening }}
                    onPress={() => void listen()}
                    style={({ pressed }) => [styles.mic, listening && styles.micOn, pressed && styles.pressed]}
                  >
                    {listening ? <View style={styles.stopSquare} /> : <Ionicons name="mic" size={30} color="#FFFFFF" />}
                  </Pressable>
                ) : (
                  <View style={styles.micSpacer} />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={goLabel}
                  accessibilityState={{ disabled: !canGo, busy }}
                  disabled={!canGo}
                  onPress={() => void interpret()}
                  style={[styles.dockSide, styles.go, !canGo && styles.goOff]}
                >
                  {busy ? <ActivityIndicator color={colors.ink} /> : <Ionicons name="arrow-forward" size={22} color={colors.ink} />}
                </Pressable>
              </View>
              <Text style={styles.foot}>{copy.foot}</Text>
            </>
          ) : (
            <>
              <View style={styles.headRow}>
                <View style={styles.brandRow}>
                  <Chispa size={30} animated={false} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.liveBrandText}>Empre AI · último paso</Text>
                    <Text style={styles.title}>{actions.length === 1 ? 'Revisa y confirma' : `Revisa y confirma (${actions.length})`}</Text>
                  </View>
                </View>
              </View>
              <Text style={styles.heard} numberOfLines={3}>
                Dijiste: «{result.text}»
              </Text>
              <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
                {actions.map((a, i) => (
                  // El destino de cada línea (teléfono 2): así se ve qué cambia antes de guardar.
                  <View key={a.client_id} style={{ gap: 6 }}>
                    <Text style={styles.destTag}>{a.price_ask ? 'Cambia el precio en tu catálogo' : a.type === 'sale' && a.method === 'credit' ? 'Va a Finance · queda en Cuentas como fiado' : destinationLabel(a.type, a.tab_name)}</Text>
                    <ActionCard
                      entityId={entityId}
                      heard={result.text}
                      action={a}
                      problem={actionProblem(a)}
                      onChange={(p) => patch(i, p)}
                      onRemove={() => setActions((l) => l.filter((_, k) => k !== i))}
                      onSwap={(next) => setActions((l) => l.flatMap((x, k) => (k === i ? next : [x])))}
                    />
                  </View>
                ))}
              </ScrollView>
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={{ gap: spacing.sm }}>
                <Button title={`Confirmar${actions.length > 1 ? ` (${actions.length})` : ''}`} onPress={() => void confirm()} loading={busy} disabled={blocked} />
                <Button title="Volver a decirlo" variant="ghost" onPress={discard} />
              </View>
            </>
          )}
        </View>
      </KeyboardSheet>
    </Modal>
  );
}

const MOVE_REASONS: [AdjustReason, string][] = [['consumo', 'Lo usé'], ['danado', 'Se dañó'], ['vencido', 'Se venció'], ['perdida', 'Se perdió'], ['otro', 'Otro']];

/** Una tarjeta para sumar, descontar o contar. Si no se reconoce el producto, ofrece parecidos o agregarlo. */
function localMove(name: string, kind: 'add' | 'remove' | 'count', qty: number, items: InventoryItem[], reason: AdjustReason): VoiceAction {
  const known = sameNameItem(name, items);
  const from = known && known.counted && known.mode === 'exact' ? known.qty : null;
  return { client_id: newClientId(), type: 'stock', amount: 0, words: '', method: 'cash', days_ago: 0, item_ref: known?.ref, item_name: known?.name ?? name, stock_move: { kind, qty, from, reason }, warnings: [] };
}

/** Una tarjeta de inventario para «hay tantos de esto». Si no se reconoce el producto, la tarjeta ofrece parecidos o agregarlo. */
function stockAction(name: string, qty: number, items: InventoryItem[], itemId?: string): VoiceAction {
  const known = (itemId ? items.find((i) => i.ref === itemId || i.item_id === itemId) : undefined) ?? sameNameItem(name, items);
  return { client_id: newClientId(), type: 'stock', amount: 0, words: '', method: 'cash', days_ago: 0, item_ref: known?.ref, item_name: known?.name ?? name, counted: qty, warnings: [] };
}

/**
 * Falta el monto de algo con cantidad: lo que se puede resolver al instante. Primero lo que se parece y ya tiene precio, luego
 * escribir cuánto vale cada uno, y por último «no era una venta»: dejarlo como inventario.
 */
function MissingPrice({ entityId, action: a, onChange, onSwap }: { entityId: string; action: VoiceAction; onChange: (p: Partial<VoiceAction>) => void; onSwap: (next: VoiceAction[]) => void }) {
  const line = (a.lines ?? [])[0];
  const [unit, setUnit] = useState(0);
  const inventory = useQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 60_000 });
  const items = inventory.data?.items ?? [];
  const similar = similarItems(line.name, items.filter((i) => i.kind === 'product' && i.price !== null));
  const clean = (a.warnings ?? []).filter((w) => !AMOUNT_WARN.test(w));
  return (
    <View style={{ gap: spacing.sm }}>
      {similar.length > 0 ? (
        <>
          <Text style={styles.cardMeta}>¿Es uno de estos?</Text>
          <View style={styles.wrap}>
            {similar.map((s) => (
              <Chip
                key={s.ref}
                label={`${s.name} · ${formatPesos(s.price ?? 0)}`}
                selected={line.item_id === s.ref}
                onPress={() => {
                  setUnit(s.price ?? 0);
                  onChange({ amount: (s.price ?? 0) * line.qty, words: '', warnings: clean, lines: [{ ...line, name: s.name, item_id: s.item_id ?? s.ref, unit_price: s.price, from_catalog: true }] });
                }}
              />
            ))}
          </View>
        </>
      ) : null}
      <Text style={styles.cardMeta}>¿A cómo cada uno?</Text>
      <AmountField
        value={unit}
        onChange={(n) => {
          setUnit(n);
          onChange({ amount: n * line.qty, words: '', warnings: clean, lines: [{ ...line, unit_price: n, from_catalog: false }] });
        }}
      />
      {unit > 0 ? <Text style={styles.cardMeta}>{line.qty} × {formatPesos(unit)} = {formatPesos(unit * line.qty)}</Text> : null}
      {a.type === 'sale' ? (
        <Pressable accessibilityRole="button" onPress={() => onSwap([stockAction(line.name, line.qty, items, line.item_id)])} style={styles.similarRow}>
          <Ionicons name="cube-outline" size={18} color={colors.ink} />
          <Text style={styles.similarName} numberOfLines={2}>
            No fue una venta: hay {line.qty} {line.name}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A dónde fue cada cosa dictada. */
function destinationOf(a: VoiceAction): string {
  if (a.price_ask) return 'Precio';
  if (a.type === 'expense') return 'Gastos';
  if (a.type === 'payment') return 'Abonos';
  if (a.type === 'stock') return 'Inventario';
  if (a.type === 'tab_add' || a.type === 'tab_pay') return 'Cuentas abiertas';
  return a.method === 'credit' ? 'Te deben' : 'Ventas de hoy';
}

const PARTY_WARN = /¿A quién|¿Quién|¿A qué proveedor|Hay varios|No encontré/;
const AMOUNT_WARN = /monto|Entendí|Los productos suman/;

const STOCK_LEVELS: { level: 'ok' | 'low' | 'out'; label: string }[] = [
  { level: 'ok', label: 'Hay' },
  { level: 'low', label: 'Queda poco' },
  { level: 'out', label: 'Se acabó' },
];

/** Inventario dictado: «se acabó el jugo», «tengo 12 camisas». No mueve plata; se puede corregir aquí mismo. */
function StockCard({ entityId, heard, action: a, problem, onChange, onRemove }: { entityId: string; heard: string; action: VoiceAction; problem: string | null; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void }) {
  if (a.stock_move && a.item_ref) return <MoveCard action={a} move={a.stock_move} problem={problem} onChange={onChange} onRemove={onRemove} />;
  if (a.price_ask) return <PriceCard action={a} ask={a.price_ask} problem={problem} onChange={onChange} onRemove={onRemove} />;
  const unknown = !a.item_ref && !a.candidates?.length && Boolean(a.item_name?.trim());
  if (unknown) return <NewItemCard entityId={entityId} heard={heard} action={a} onChange={onChange} onRemove={onRemove} />;
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name={TYPE_ICON.stock} size={18} color={colors.primary} />
        <Text style={styles.cardType}>Inventario</Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      {a.candidates && a.candidates.length > 0 && !a.item_ref ? (
        <>
          <Text style={styles.cardMeta}>¿De cuál hablas?</Text>
          <View style={styles.wrap}>
            {a.candidates.map((c) => (
              <Chip key={c.id} label={c.name} selected={false} onPress={() => onChange({ item_ref: c.id, item_name: c.name, candidates: [], warnings: [] })} />
            ))}
          </View>
        </>
      ) : (
        <Text style={styles.party}>{a.item_name || 'Producto sin identificar'}</Text>
      )}
      {a.track ? (
        // Recién agregado (2026-11-24): se elige cómo llevar la cuenta; contar exacto es de Pro.
        <View style={{ gap: spacing.sm }}>
          <Text style={styles.cardMeta}>¿Cómo llevas la cuenta?</Text>
          <TrackModeChips entityId={entityId} value={a.track} onPick={(m) => onChange({ track: m, counted: m === 'exact' ? a.counted : undefined, level: a.level || 'ok', warnings: [] })} />
          {a.track === 'exact' ? (
            <TextInput
              value={a.counted == null ? '' : String(a.counted)}
              onChangeText={(v) => onChange({ counted: v.trim() === '' ? undefined : Number(v.replace(',', '.')) || 0 })}
              keyboardType="decimal-pad"
              placeholder="¿Cuántos hay?"
              placeholderTextColor={colors.placeholder}
              style={styles.moveInput}
              accessibilityLabel="Cuántos hay"
            />
          ) : (
            <View style={styles.wrap}>
              {STOCK_LEVELS.map((l) => (
                <Chip key={l.level} label={l.label} selected={a.level === l.level} onPress={() => onChange({ level: l.level, warnings: [] })} />
              ))}
            </View>
          )}
        </View>
      ) : a.counted != null ? (
        <Text style={styles.cardMeta}>Hay {String(a.counted).replace('.', ',')} en total (queda contado).</Text>
      ) : (
        <View style={styles.wrap}>
          {STOCK_LEVELS.map((l) => (
            <Chip key={l.level} label={l.label} selected={a.level === l.level} onPress={() => onChange({ level: l.level, warnings: [] })} />
          ))}
        </View>
      )}
      {[...(a.warnings ?? []), ...(problem && !(a.warnings ?? []).includes(problem) ? [problem] : [])].map((w) => (
        <View key={w} style={styles.warn}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.ink} />
          <Text style={styles.warnText}>{w}</Text>
        </View>
      ))}
    </View>
  );
}

/** Sumar, descontar o contar: dice qué va a pasar antes de confirmar y deja corregir la cantidad. */
function MoveCard({ action: a, move, problem, onChange, onRemove }: { action: VoiceAction; move: NonNullable<VoiceAction['stock_move']>; problem: string | null; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void }) {
  const set = (p: Partial<typeof move>) => onChange({ stock_move: { ...move, ...p } });
  const n = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
  const title = move.kind === 'add' ? 'Sumar al inventario' : move.kind === 'remove' ? 'Descontar del inventario' : 'Contar lo que hay';
  const uncounted = move.from === null;
  const needsCount = move.kind === 'remove' && uncounted;
  const after = move.kind === 'count' ? (uncounted ? `Empezarás a llevar la cuenta con ${n(move.qty)}.` : `Hoy hay ${n(move.from as number)}. Quedará en ${n(move.qty)}.`) : move.kind === 'add' ? (uncounted ? `Aún no llevas la cuenta: empezarás con ${n(move.qty)}.` : `Hoy hay ${n(move.from as number)}. Quedarán ${n((move.from as number) + move.qty)}.`) : uncounted ? 'Aún no llevas la cuenta de este producto.' : move.qty > (move.from as number) ? `Hoy hay ${n(move.from as number)}.` : `Hoy hay ${n(move.from as number)}. Quedarán ${n((move.from as number) - move.qty)}.`;
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name={TYPE_ICON.stock} size={18} color={colors.primary} />
        <Text style={styles.cardType}>{title}</Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      <Text style={styles.party}>{a.item_name}</Text>
      {needsCount ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={styles.cardMeta}>{after} ¿Cuántos quedan?</Text>
          <TextInput value={move.counted == null ? '' : String(move.counted)} onChangeText={(v) => set({ counted: v.trim() === '' ? undefined : Number(v.replace(',', '.')) || 0 })} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={colors.placeholder} style={styles.moveInput} accessibilityLabel="Cuántos quedan" />
        </View>
      ) : (
        <>
          <View style={styles.stepper}>
            <Pressable accessibilityRole="button" accessibilityLabel="Uno menos" disabled={move.qty <= (move.kind === 'count' ? 0 : 1)} onPress={() => set({ qty: move.qty - 1 })} style={styles.stepBtn}>
              <Ionicons name="remove" size={20} color={colors.ink} />
            </Pressable>
            <Text style={styles.stepN} accessibilityLiveRegion="polite">{n(move.qty)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Uno más" onPress={() => set({ qty: move.qty + 1 })} style={styles.stepBtn}>
              <Ionicons name="add" size={20} color={colors.ink} />
            </Pressable>
          </View>
          <Text style={styles.cardMeta}>{after}</Text>
        </>
      )}
      {move.kind === 'remove' && !needsCount ? (
        <View style={styles.wrap}>
          {MOVE_REASONS.map(([key, label]) => (
            <Chip key={key} label={label} selected={move.reason === key} onPress={() => set({ reason: key })} />
          ))}
        </View>
      ) : null}
      {move.kind === 'remove' && !needsCount ? <Text style={styles.cardMeta}>Si lo vendiste, mejor regístralo como venta: descuenta solo y cuenta en tu plata.</Text> : null}
      {problem ? (
        <View style={styles.warn}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.ink} />
          <Text style={styles.warnText}>{problem}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** Dijo cuánto vale algo que ya vende: nunca se cambia sin que el dueño lo elija. */
function PriceCard({ action: a, ask, problem, onChange, onRemove }: { action: VoiceAction; ask: NonNullable<VoiceAction['price_ask']>; problem: string | null; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void }) {
  const same = ask.from === ask.to;
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name="pricetag-outline" size={18} color={colors.primary} />
        <Text style={styles.cardType}>Precio</Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      <Text style={styles.party}>{a.item_name}</Text>
      {same ? (
        <Text style={styles.cardMeta}>Ya vale {formatPesos(ask.to)}. No hay nada que cambiar.</Text>
      ) : (
        <>
          <Text style={styles.cardMeta}>{ask.from === null ? 'Aún no tiene precio.' : `Hoy vale ${formatPesos(ask.from)}.`} Dijiste {formatPesos(ask.to)}.</Text>
          <View style={styles.wrap}>
            <Chip label={ask.from === null ? `Poner ${formatPesos(ask.to)}` : `Cambiar a ${formatPesos(ask.to)}`} selected={a.price_ok === true} onPress={() => onChange({ price_ok: true })} />
            <Chip label={ask.from === null ? 'Dejarlo sin precio' : `Dejar ${formatPesos(ask.from)}`} selected={a.price_ok === false} onPress={() => onChange({ price_ok: false })} />
          </View>
          {problem ? (
            <View style={styles.warn}>
              <Ionicons name="alert-circle-outline" size={16} color={colors.ink} />
              <Text style={styles.warnText}>{problem}</Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

/**
 * Lo dictado no está en el inventario: primero lo que se le parece de verdad, entre lo que vende y sus insumos; si no es
 * ninguno, se agrega aquí mismo con el precio que dijo, sin salir de la hoja.
 */
/**
 * Las tallas (o sabores) de un producto que se vendió sin decir cuál. Con 1, un toque y listo. Con varios («3 tops»),
 * cada toque suma uno a esa talla hasta completar; al completar, el renglón se parte en uno por talla (2026-11-24).
 */
function VariantChoices({ action: a, onChange }: { action: VoiceAction; onChange: (p: Partial<VoiceAction>) => void }) {
  // Cuánto mostrar: en orden de talla, primero las que hay (hasta 6) con cuántas quedan; las agotadas y el resto, detrás
  // de «Ver todas». El precio solo aparece si no todas valen lo mismo.
  const [all, setAll] = useState<Record<number, boolean>>({});
  const [counts, setCounts] = useState<Record<number, Record<string, number>>>({});
  const [sameSize, setSameSize] = useState<Record<number, boolean>>({});
  const lines = a.lines ?? [];
  // Lo ya elegido no desaparece (2026-11-24): queda en una línea con «Cambiar tallas».
  const picked = new Map<string, { name: string; parts: string[] }>();
  for (const l of lines) {
    const v = l.variant_of;
    if (!v) continue;
    const label = v.choose.find((o) => o.ref === l.item_id)?.label ?? l.name;
    const g = picked.get(v.key) ?? { name: v.name, parts: [] };
    g.parts.push(`${String(l.qty).replace('.', ',')} × ${label}`);
    picked.set(v.key, g);
  }
  if (!lines.some((l) => l.choose?.length) && picked.size === 0) return null;
  const reopen = (key: string) => onChange({ lines: reopenVariants(lines, key) });
  const apply = (next: VoiceLine[]) => {
    const total = linesTotal(next);
    setCounts({});
    setSameSize({});
    onChange({ lines: next, ...(total != null ? { amount: total, words: '' } : {}) });
  };
  const tap = (k: number, opt: NonNullable<VoiceLine['choose']>[number]) => {
    const l = lines[k];
    if (l.qty <= 1 || sameSize[k]) {
      apply(lines.map((x, i) => (i === k ? pickVariant(x, opt) : x)));
      return;
    }
    const mine = { ...(counts[k] ?? {}), [opt.ref]: (counts[k]?.[opt.ref] ?? 0) + 1 };
    const done = Object.values(mine).reduce((sum, n) => sum + n, 0);
    if (done >= l.qty) apply(lines.flatMap((x, i) => (i === k ? splitByVariants(x, mine) : [x])));
    else setCounts((m) => ({ ...m, [k]: mine }));
  };
  return (
    <View style={{ gap: spacing.sm }}>
      {[...picked.entries()].map(([key, g]) => (
        <View key={key} style={styles.pickedRow}>
          <Ionicons name="checkmark-circle" size={18} color={colors.primary} />
          <Text style={[styles.cardMeta, { flex: 1, color: colors.ink }]} numberOfLines={2}>
            {`${g.name.charAt(0).toUpperCase()}${g.name.slice(1)}: ${g.parts.join(', ')}`}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => reopen(key)} hitSlop={8}>
            <Text style={styles.link}>Cambiar</Text>
          </Pressable>
        </View>
      ))}
      {lines.map((l, k) => {
        if (!l.choose?.length) return null;
        const opts = l.choose;
        const { shown, hidden } = visibleVariants(opts, Boolean(all[k]));
        const samePrice = new Set(opts.map((o) => o.price)).size <= 1;
        const available = opts.filter((o) => !o.out);
        const mine = counts[k] ?? {};
        const done = Object.values(mine).reduce((sum, n) => sum + n, 0);
        const many = l.qty > 1 && !sameSize[k];
        const qty = String(l.qty).replace('.', ',');
        const chipLabel = (o: (typeof opts)[number]) =>
          [
            mine[o.ref] ? `${mine[o.ref]} × ${o.label}` : o.label,
            o.out ? 'agotada' : o.left != null ? `quedan ${String(o.left).replace('.', ',')}` : o.low ? 'queda poco' : null,
            !samePrice && o.price != null ? formatPesos(o.price) : null,
          ]
            .filter(Boolean)
            .join(' · ');
        return (
          <View key={`${l.name}${k}`} style={{ gap: spacing.xs }}>
            <Text style={styles.cardMeta}>
              {l.qty === 1 ? `¿Cuál «${l.name}»?` : many ? `¿De qué talla son los ${qty} «${l.name}»? Toca una por cada uno: van ${done} de ${qty}.` : `Los ${qty} «${l.name}» de la misma: ¿cuál?`}
            </Text>
            <View style={styles.wrap}>
              {shown.map((o) => (
                <Chip key={o.ref} label={chipLabel(o)} selected={Boolean(mine[o.ref])} onPress={() => tap(k, o)} />
              ))}
              {hidden > 0 ? <Chip icon="chevron-down" label={`Ver todas (${opts.length})`} selected={false} onPress={() => setAll((m) => ({ ...m, [k]: true }))} /> : null}
            </View>
            {available.length === 1 && opts.length > 1 ? <Text style={styles.cardMeta}>{`Solo queda ${available[0].label}.`}</Text> : null}
            {available.length === 0 ? <Text style={styles.cardMeta}>Todas aparecen agotadas: elige la que vendiste y se ajusta.</Text> : null}
            {l.qty > 1 ? (
              <View style={{ flexDirection: 'row', gap: spacing.md }}>
                {done > 0 ? (
                  <Pressable accessibilityRole="button" onPress={() => setCounts((m) => ({ ...m, [k]: {} }))} hitSlop={8}>
                    <Text style={styles.link}>Empezar de nuevo</Text>
                  </Pressable>
                ) : (
                  <Pressable accessibilityRole="button" onPress={() => setSameSize((m) => ({ ...m, [k]: !m[k] }))} hitSlop={8}>
                    <Text style={styles.link}>{sameSize[k] ? 'Son de tallas distintas' : 'Todos de la misma talla'}</Text>
                  </Pressable>
                )}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * Varios productos y alguno sin precio (2026-11-24): cada renglón sin precio trae su casilla, y el total se arma solo
 * cuando todos lo tienen. Antes solo se podía corregir el total.
 */
function LinePrices({ action: a, onChange }: { action: VoiceAction; onChange: (p: Partial<VoiceAction>) => void }) {
  const lines = a.lines ?? [];
  const [open] = useState(() => new Set(lines.map((l, i) => (l.unit_price == null ? i : -1)).filter((i) => i >= 0)));
  if (lines.length < 2 || open.size === 0 || lines.some((l) => l.choose?.length)) return null;
  const setPrice = (k: number, n: number) => {
    const next = lines.map((l, i) => (i === k ? { ...l, unit_price: n > 0 ? n : null, from_catalog: false } : l));
    const total = linesTotal(next);
    onChange({ lines: next, ...(total != null ? { amount: total, words: '' } : {}), warnings: (a.warnings ?? []).filter((w) => !/precio|no encontr/i.test(w)) });
  };
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={styles.cardMeta}>Pon el precio de lo que falta y el total se suma solo:</Text>
      {lines.map((l, k) =>
        open.has(k) ? (
          <View key={`${l.name}${k}`} style={styles.linePriceRow}>
            <Text style={[styles.similarName, { flex: 1 }]} numberOfLines={1}>
              {`${String(l.qty).replace('.', ',')} × ${l.name}`}
            </Text>
            <TextInput
              value={l.unit_price ? formatPesos(l.unit_price) : ''}
              onChangeText={(v) => setPrice(k, Number(v.replace(/\D/g, '')) || 0)}
              keyboardType="number-pad"
              placeholder="$ c/u"
              placeholderTextColor={colors.placeholder}
              style={[styles.newPartyInput, { width: 130, textAlign: 'right' }]}
              accessibilityLabel={`Precio de cada ${l.name}`}
            />
          </View>
        ) : null,
      )}
    </View>
  );
}

function NewItemCard({ entityId, heard, action: a, onChange, onRemove }: { entityId: string; heard: string; action: VoiceAction; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void }) {
  const qc = useQueryClient();
  const inventory = useQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), staleTime: 60_000 });
  const sections = useEntitySections(entityId, 'sell');
  const list = (sections.data ?? []).filter((s) => s.kind === 'sell');
  // El nombre limpio (2026-11-29): «zapatos new balance 204L» queda «New Balance 204L» y «zapatos» elige la sección.
  // Se puede corregir antes de agregarlo: la voz no siempre lo escribe como lo vendes.
  const auto = productName(a.item_name?.trim() ?? '', list.map((s) => s.name));
  const [typed, setTyped] = useState<string | null>(null);
  const draftName = typed ?? auto.name;
  const setDraftName = (v: string) => setTyped(v);
  const name = draftName.trim().replace(/\s+/g, ' ');
  const supplySections = useEntitySections(entityId, 'supply');
  const supplyList = (supplySections.data ?? []).filter((s) => s.kind === 'supply');
  const [supplySectionId, setSupplySectionId] = useState<string | null>(null);
  const supplySection = supplySectionId ?? supplyList[0]?.id ?? null;
  const similar = similarItems(name, inventory.data?.items ?? []);
  const [kind, setKind] = useState<'product' | 'supply'>('product');
  const [price, setPrice] = useState(() => dictatedPrice(heard) ?? 0);
  const [sectionId, setSectionId] = useState<string | null>(null);
  // La sección se adivina por los parecidos («zapatos» → donde están los otros zapatos) y las demás quedan detrás de
  // «Cambiar» (2026-11-24): todas a la vista era mucho.
  const guessed = list.find((s) => s.name === auto.section)?.id ?? list.find((s) => similar.some((i) => (i as { section?: string }).section === s.name))?.id;
  const section = sectionId ?? guessed ?? list[0]?.id ?? null;
  const [pickSection, setPickSection] = useState(false);
  const add = useMutation({
    mutationFn: async () => {
      if (kind === 'supply') {
        const supply = await ledgerApi.createSupply(entityId, { client_id: newClientId(), name, mode: 'light', section_id: supplySection ?? undefined });
        return supply.id;
      }
      const item = await catalogApi.create(entityId, { name, price: price > 0 ? price : null, price_from: false, section_id: section ?? undefined, kind: 'product' });
      return item.id;
    },
    onSuccess: (ref) => {
      void qc.invalidateQueries({ queryKey: ['ledger', entityId] });
      void qc.invalidateQueries({ queryKey: ['catalog', entityId] });
      onChange({ item_ref: ref, item_name: name, track: kind === 'product' ? 'light' : undefined, level: a.counted == null && !a.stock_move ? a.level || 'ok' : a.level, stock_move: a.stock_move ? { ...a.stock_move, kind: a.stock_move.kind === 'remove' ? 'count' : a.stock_move.kind, from: null } : undefined, warnings: [] });
    },
  });
  const pick = (ref: string, itemName: string) => {
    const it = (inventory.data?.items ?? []).find((i) => i.ref === ref);
    onChange({ item_ref: ref, item_name: itemName, candidates: [], level: a.counted == null && !a.stock_move ? a.level || 'ok' : a.level, stock_move: a.stock_move ? { ...a.stock_move, from: it && it.counted && it.mode === 'exact' ? it.qty : null } : undefined, warnings: [] });
  };
  const canAdd = name.length >= 2 && (kind === 'supply' ? Boolean(supplySection) : Boolean(section));
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name={TYPE_ICON.stock} size={18} color={colors.primary} />
        <Text style={styles.cardType}>Inventario</Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      <Text style={styles.party}>«{a.item_name?.trim() ?? name}» aún no está en tu inventario</Text>
      {a.counted != null ? <Text style={styles.cardMeta}>Quedará con {String(a.counted).replace('.', ',')} en total.</Text> : null}

      {similar.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={styles.cardMeta}>¿Hablas de uno de estos?</Text>
          {similar.map((s) => (
            <Pressable key={s.ref} accessibilityRole="button" accessibilityLabel={`${s.name}, ${s.kind === 'supply' ? 'insumo' : 'lo que vendes'}`} onPress={() => pick(s.ref, s.name)} style={styles.similarRow}>
              <Ionicons name={s.kind === 'supply' ? 'flask-outline' : 'pricetag-outline'} size={18} color={colors.ink} />
              <Text style={styles.similarName} numberOfLines={1}>
                {s.name}
              </Text>
              <Text style={styles.cardMeta}>{s.kind === 'supply' ? 'Insumo' : 'Lo vendes'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Text style={styles.cardMeta}>{similar.length > 0 ? 'Si es otro, agrégalo:' : 'Agrégalo de una vez:'}</Text>
        <TextInput
          value={draftName}
          onChangeText={setDraftName}
          placeholder="Nombre del producto"
          placeholderTextColor={colors.placeholder}
          autoCapitalize="sentences"
          maxLength={80}
          style={styles.newPartyInput}
          accessibilityLabel="Nombre del producto"
        />
        <View style={styles.wrap}>
          <Chip label="Lo vendo" selected={kind === 'product'} onPress={() => setKind('product')} />
          <Chip label="Lo uso en mi trabajo" selected={kind === 'supply'} onPress={() => setKind('supply')} />
        </View>
        {kind === 'product' ? (
          <>
            <AmountField value={price} onChange={setPrice} />
            {dictatedPrice(heard) && price === dictatedPrice(heard) ? <Text style={styles.cardMeta}>Es el precio que dijiste. Puedes cambiarlo.</Text> : null}
            {list.length > 1 && !pickSection ? (
              <View style={styles.partyRow}>
                <Text style={[styles.cardMeta, { flex: 1 }]} numberOfLines={1}>
                  {`Sección: ${list.find((s) => s.id === section)?.name ?? '—'}`}
                </Text>
                <Pressable accessibilityRole="button" onPress={() => setPickSection(true)} hitSlop={8}>
                  <Text style={styles.link}>Cambiar</Text>
                </Pressable>
              </View>
            ) : null}
            {list.length > 1 && pickSection ? (
              <View style={styles.wrap}>
                {list.map((s) => (
                  <Chip
                    key={s.id}
                    label={s.name}
                    selected={section === s.id}
                    onPress={() => {
                      setSectionId(s.id);
                      setPickSection(false);
                    }}
                  />
                ))}
              </View>
            ) : null}
            {!sections.isLoading && list.length === 0 ? <Text style={styles.cardMeta}>Primero elige una sección para tus productos desde tu catálogo.</Text> : null}
          </>
        ) : (
          <>
            <Text style={styles.cardMeta}>Los insumos no se le muestran a tus clientes.</Text>
            {supplyList.length > 1 ? (
              <View style={styles.wrap}>
                {supplyList.map((s) => (
                  <Chip key={s.id} label={s.name} selected={supplySection === s.id} onPress={() => setSupplySectionId(s.id)} />
                ))}
              </View>
            ) : null}
            {!supplySections.isLoading && supplyList.length === 0 ? <Text style={styles.cardMeta}>Primero elige una sección de insumos desde tu inventario.</Text> : null}
          </>
        )}
        {add.isError ? (
          <View style={styles.warn}>
            <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
            <Text style={styles.warnText}>{add.error instanceof Error ? add.error.message : 'No se pudo agregar. Inténtalo de nuevo.'}</Text>
          </View>
        ) : null}
        <Button title={kind === 'product' ? `Agregar «${name}»` : `Agregar «${name}» a insumos`} variant="secondary" disabled={!canAdd} loading={add.isPending} onPress={() => add.mutate()} />
      </View>
    </View>
  );
}

/**
 * Varios productos dictados de una vez (2026-11-29): una fila por producto con su nombre, precio y sección, para corregir
 * lo que haga falta y guardarlos todos con un solo botón.
 */
function BulkProducts({ entityId, heard, rows: initial, onBack, onSaved }: { entityId: string; heard: string; rows: DictatedProduct[]; onBack: () => void; onSaved: (saved: VoiceAction[]) => void }) {
  const qc = useQueryClient();
  const sections = useEntitySections(entityId, 'sell');
  const list = (sections.data ?? []).filter((s) => s.kind === 'sell');
  const [rows, setRows] = useState(() => initial.map((r) => ({ key: newClientId(), name: r.name, price: r.price ?? 0, section: r.section, sectionId: null as string | null })));
  const [picking, setPicking] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Sin pista, a «Otros» antes que a una sección equivocada.
  const sectionOf = (r: (typeof rows)[number]) => r.sectionId ?? list.find((s) => s.name === r.section)?.id ?? list.find((s) => s.name === OTHER_SECTION)?.id ?? list[0]?.id ?? null;
  const patchRow = (key: string, p: Partial<(typeof rows)[number]>) => setRows((l) => l.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const ready = rows.filter((r) => r.name.trim().length >= 2);
  const save = useMutation({
    mutationFn: async () => {
      const saved: VoiceAction[] = [];
      for (const r of ready) {
        const name = r.name.trim().replace(/\s+/g, ' ');
        try {
          const item = await catalogApi.create(entityId, { name, price: r.price > 0 ? r.price : null, price_from: false, section_id: sectionOf(r) ?? undefined, kind: 'product' });
          saved.push({ client_id: r.key, type: 'stock', amount: r.price, words: '', method: 'cash', days_ago: 0, item_ref: item.id, item_name: name, warnings: [] } as VoiceAction);
          setRows((l) => l.filter((x) => x.key !== r.key));
        } catch (e) {
          setFailed(`No se pudo agregar «${name}». ${e instanceof Error ? e.message : ''}`.trim());
          throw e;
        }
      }
      return saved;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['ledger', entityId] });
      void qc.invalidateQueries({ queryKey: ['catalog', entityId] });
      void qc.invalidateQueries({ queryKey: ['sections', entityId] });
    },
    onSuccess: (saved) => onSaved(saved),
  });
  return (
    <>
      <AiHead status="tu catálogo" />
      <Text style={styles.title}>{`Vas a agregar ${ready.length} ${ready.length === 1 ? 'producto' : 'productos'}`}</Text>
      <Text style={styles.heard} numberOfLines={3}>
        Dijiste: «{heard}»
      </Text>
      <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
        {rows.map((r, i) => {
          const sid = sectionOf(r);
          return (
            <View key={r.key} style={styles.card}>
              <View style={styles.cardHead}>
                <Ionicons name="pricetag-outline" size={18} color={colors.primary} />
                <Text style={styles.cardType}>{`Producto ${i + 1}`}</Text>
                <View style={{ flex: 1 }} />
                <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${r.name}`} onPress={() => setRows((l) => l.filter((x) => x.key !== r.key))} hitSlop={10}>
                  <Ionicons name="close" size={20} color={colors.muted} />
                </Pressable>
              </View>
              <TextInput
                value={r.name}
                onChangeText={(v) => patchRow(r.key, { name: v })}
                placeholder="Nombre del producto"
                placeholderTextColor={colors.placeholder}
                autoCapitalize="sentences"
                maxLength={80}
                style={styles.newPartyInput}
                accessibilityLabel={`Nombre del producto ${i + 1}`}
              />
              <AmountField value={r.price} onChange={(n) => patchRow(r.key, { price: n })} />
              {list.length > 1 && picking !== r.key ? (
                <View style={styles.partyRow}>
                  <Text style={[styles.cardMeta, { flex: 1 }]} numberOfLines={1}>
                    {`Sección: ${list.find((s) => s.id === sid)?.name ?? '—'}`}
                  </Text>
                  <Pressable accessibilityRole="button" onPress={() => setPicking(r.key)} hitSlop={8}>
                    <Text style={styles.link}>Cambiar</Text>
                  </Pressable>
                </View>
              ) : null}
              {list.length > 1 && picking === r.key ? (
                <View style={styles.wrap}>
                  {list.map((s) => (
                    <Chip
                      key={s.id}
                      label={s.name}
                      selected={sid === s.id}
                      onPress={() => {
                        patchRow(r.key, { sectionId: s.id });
                        setPicking(null);
                      }}
                    />
                  ))}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {failed ? <Text style={styles.error}>{failed}</Text> : null}
      <View style={{ gap: spacing.sm }}>
        <Button title={ready.length > 1 ? `Agregar los ${ready.length}` : 'Agregar'} disabled={ready.length === 0} loading={save.isPending} onPress={() => { setFailed(null); save.mutate(); }} />
        <Button title="Volver a decirlo" variant="ghost" onPress={onBack} />
      </View>
    </>
  );
}

/** Cuentas abiertas dictadas: «mesa 3: dos bandejas» o «cobra la mesa 3». */
function TabCard({ entityId, action: a, problem, onChange, onRemove }: { entityId: string; action: VoiceAction; problem: string | null; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void }) {
  const add = a.type === 'tab_add';
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name={TYPE_ICON[a.type]} size={18} color={colors.primary} />
        <Text style={styles.cardType}>{TYPE_LABEL[a.type]}</Text>
        <Text style={styles.cardMeta} numberOfLines={1}>
          · {a.tab_name ? (a.new_tab && !a.tab_id ? `${a.tab_name} (se abre)` : a.tab_name) : 'sin cuenta'}
        </Text>
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      {add ? <VariantChoices action={a} onChange={onChange} /> : null}
      {add ? <LinePrices action={a} onChange={onChange} /> : null}
      {add ? (
        <View style={{ gap: 2 }}>
          {(a.lines ?? []).map((l, k) => (
            <Text key={`${l.name}${k}`} style={styles.cardMeta}>
              {l.qty} × {l.name}
              {l.unit_price != null ? ` · ${formatPesos(l.unit_price)} c/u` : ' · sin precio'}
            </Text>
          ))}
          {a.amount > 0 ? <Text style={styles.party}>Suma {formatPesos(a.amount)} a la cuenta</Text> : null}
        </View>
      ) : (
        <>
          <Text style={styles.party}>{a.amount > 0 ? `Total: ${formatPesos(a.amount)}` : 'La cuenta'}</Text>
          <MethodChips value={a.method} onChange={(m) => onChange({ method: m })} />
          {a.method === 'credit' ? (
            <PartyPicker
              entityId={entityId}
              kind="customer"
              value={a.party_id ? { id: a.party_id, name: a.party_name ?? '' } : null}
              onChange={(p) => onChange({ party_id: p?.id, party_name: p?.name, new_party: false })}
              onNew={(name) => onChange({ party_id: undefined, party_name: name, new_party: true })}
            />
          ) : null}
        </>
      )}
      {(a.warnings ?? []).map((w) => (
        <Text key={w} style={styles.warn}>
          {w}
        </Text>
      ))}
      {problem ? <Text style={styles.error}>{problem}</Text> : null}
    </View>
  );
}

function ActionCard({ entityId, heard, action: a, problem, onChange, onRemove, onSwap }: { entityId: string; heard: string; action: VoiceAction; problem: string | null; onChange: (p: Partial<VoiceAction>) => void; onRemove: () => void; onSwap: (next: VoiceAction[]) => void }) {
  // Se decide al llegar y no cambia: escribir el precio no debe esconder lo que se está escribiendo.
  const [needsPrice] = useState(a.amount <= 0 && a.lines?.length === 1 && (a.type === 'sale' || a.type === 'expense'));
  const [editing, setEditing] = useState(a.amount <= 0);
  if (a.type === 'stock') return <StockCard entityId={entityId} heard={heard} action={a} problem={problem} onChange={onChange} onRemove={onRemove} />;
  if (a.type === 'tab_add' || a.type === 'tab_pay') return <TabCard entityId={entityId} action={a} problem={problem} onChange={onChange} onRemove={onRemove} />;
  // «Cambiar» el cliente abre el buscador (2026-11-24): antes, al quitarlo en una venta de contado, la sección desaparecía.
  const [choosing, setChoosing] = useState(false);
  const setParty = (p: Partial<VoiceAction>) => {
    setChoosing(false);
    onChange({ ...p, warnings: (a.warnings ?? []).filter((w) => !PARTY_WARN.test(w)) });
  };
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Ionicons name={TYPE_ICON[a.type]} size={18} color={colors.primary} />
        <Text style={styles.cardType}>{TYPE_LABEL[a.type]}</Text>
        {a.type === 'expense' && a.category ? <Text style={styles.cardMeta}>· {categoryLabel(a.category)}</Text> : null}
        {a.days_ago > 0 ? <Text style={styles.cardMeta}>· hace {a.days_ago} {a.days_ago === 1 ? 'día' : 'días'}</Text> : null}
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Quitar esta tarjeta" onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>

      <VariantChoices action={a} onChange={onChange} />
      {!needsPrice ? <LinePrices action={a} onChange={onChange} /> : null}
      <PayDeck
        out={a.type === 'expense'}
        methods={a.type === 'payment' ? ['cash', 'transfer', 'card'] : ['cash', 'transfer', 'card', 'credit']}
        value={a.method}
        onChange={(m) => {
          onChange({ method: m });
          if (a.amount > 0) setEditing(false);
        }}
        amount={a.amount}
        party={a.party_name || undefined}
        onEdit={() => setEditing((v) => !v)}
      />
      {needsPrice && !a.lines?.some((l) => l.choose?.length || l.variant_of) ? <MissingPrice entityId={entityId} action={a} onChange={onChange} onSwap={onSwap} /> : null}
      {editing && !needsPrice ? <AmountField value={a.amount} onChange={(n) => onChange({ amount: n, words: '', warnings: (a.warnings ?? []).filter((w) => !AMOUNT_WARN.test(w)) })} /> : null}

      {a.lines && a.lines.length > 0 && !needsPrice ? (
        <View style={{ gap: 2 }}>
          {a.lines.map((l, k) => (
            <Text key={`${l.name}${k}`} style={styles.cardMeta}>
              {l.qty} × {l.name}
              {l.unit_price != null ? ` · ${formatPesos(l.unit_price)} c/u${l.from_catalog ? ' (de tu catálogo)' : ''}` : ' · sin precio'}
            </Text>
          ))}
        </View>
      ) : null}

      {choosing || a.party_id || a.new_party || (a.candidates && a.candidates.length > 0) || a.type === 'payment' || a.method === 'credit' ? (
        <View style={{ gap: spacing.xs }}>
          {a.candidates && a.candidates.length > 0 && !a.party_id ? (
            <>
              <Text style={styles.cardMeta}>¿Cuál de estos?</Text>
              <View style={styles.wrap}>
                {a.candidates.map((c) => (
                  <Chip key={c.id} label={[c.name, c.phone_tail ? `…${c.phone_tail}` : null, c.note || null].filter(Boolean).join(' · ')} selected={false} onPress={() => setParty({ party_id: c.id, party_name: c.name, new_party: false, candidates: [] })} />
                ))}
                {a.type !== 'payment' && a.method !== 'credit' ? (
                  <Chip icon="close" label="Ninguno de estos" selected={false} onPress={() => onChange({ party_id: undefined, party_name: '', new_party: false, candidates: [], no_party: true })} />
                ) : null}
              </View>
            </>
          ) : a.party_id || a.new_party ? (
            <View style={styles.partyRow}>
              <Text style={[styles.party, { flex: 1 }]} numberOfLines={1}>
                {a.type === 'expense' ? 'Proveedor' : 'Cliente'}
                {a.new_party && !a.party_id ? ' nuevo' : ''}: {a.party_name}
              </Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Cambiar" onPress={() => {
                  setChoosing(true);
                  onChange({ party_id: undefined, party_name: '', new_party: false, party_phone: undefined, accepts_messages: undefined, candidates: [] });
                }} hitSlop={8}>
                <Text style={styles.link}>Cambiar</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <PartyPicker
                entityId={entityId}
                kind={a.type === 'expense' ? 'supplier' : 'customer'}
                value={null}
                placeholder={a.type === 'expense' ? undefined : a.method === 'credit' ? '¿A quién le fías? Busca por nombre o celular' : a.type === 'payment' ? '¿Quién te pagó? Busca por nombre o celular' : '¿A quién le vendiste? Busca por nombre o celular'}
                onChange={(p) => p && setParty({ party_id: p.id, party_name: p.name, new_party: false, candidates: [] })}
                onNew={(name) => setParty({ party_id: undefined, party_name: name, new_party: true, candidates: [] })}
              />
              {choosing && a.type !== 'payment' && a.method !== 'credit' ? (
                <Pressable accessibilityRole="button" onPress={() => setParty({ party_id: undefined, party_name: '', new_party: false, candidates: [], no_party: true })} hitSlop={8} style={{ alignSelf: 'flex-start' }}>
                  <Text style={styles.link}>{a.type === 'expense' ? 'Sin proveedor' : 'Sin cliente'}</Text>
                </Pressable>
              ) : null}
            </>
          )}
          {/* Cliente nuevo (2026-11-22): su celular y la autorización de mensajes, para mandarle el ticket. */}
          {a.new_party && !a.party_id && a.type !== 'expense' && a.party_name?.trim() ? (
            <View style={styles.newParty}>
              <TextInput
                value={a.party_phone ?? ''}
                onChangeText={(t) => onChange({ party_phone: t })}
                placeholder={`Celular de ${a.party_name.trim().split(' ')[0]}`}
                placeholderTextColor={colors.placeholder}
                keyboardType="phone-pad"
                maxLength={20}
                style={styles.newPartyInput}
                accessibilityLabel="Celular del cliente nuevo"
              />
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: Boolean(a.accepts_messages) }} onPress={() => onChange({ accepts_messages: !a.accepts_messages })} style={styles.consentRow}>
                <Ionicons name={a.accepts_messages ? 'checkbox' : 'square-outline'} size={22} color={a.accepts_messages ? colors.primary : colors.muted} />
                <Text style={styles.consentText}>Aceptó que guarde su número y le escriba con ofertas y recordatorios.</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {[...(a.warnings ?? []), ...(problem && !(a.warnings ?? []).includes(problem) ? [problem] : [])].filter((w) => !(needsPrice && w === 'Falta el monto.')).map((w) => (
        <View key={w} style={styles.warn}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.ink} />
          <Text style={styles.warnText}>{w}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  quota: { alignSelf: 'center', marginTop: 6, fontSize: 12, lineHeight: 16, fontFamily: fonts.ui.medium, color: colors.muted },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  topTitle: { fontSize: 18, fontFamily: fonts.display.bold, color: colors.ink },
  topStatus: { fontSize: 12, fontFamily: fonts.ui.bold, color: colors.muted },
  stage: { flexGrow: 1, alignItems: 'center', gap: 14, paddingBottom: spacing.md },
  orbArea: { alignItems: 'center', justifyContent: 'center', gap: 14, minHeight: 190 },
  orbAreaBig: { minHeight: 250 },
  stageTitle: { fontSize: 20, fontFamily: fonts.display.bold, color: colors.ink, textAlign: 'center' },
  stageBody: { maxWidth: 300, fontSize: 14, lineHeight: 20, fontFamily: fonts.ui.semibold, color: colors.muted, textAlign: 'center' },
  saidTap: { alignSelf: 'stretch', minHeight: 44, justifyContent: 'center' },
  said: { fontSize: 20, lineHeight: 30, fontFamily: fonts.ui.bold, color: colors.muted, textAlign: 'center' },
  saidWord: { fontFamily: fonts.ui.extrabold, borderRadius: 6 },
  prompts: { alignSelf: 'stretch', gap: spacing.sm },
  prompt: { minHeight: 48, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 10 },
  promptText: { flex: 1, fontSize: 14, fontFamily: fonts.ui.bold, color: colors.ink },
  liveBlock: { alignSelf: 'stretch', gap: spacing.sm },
  liveLabel: { fontSize: 12, fontFamily: fonts.ui.extrabold, color: colors.muted },
  list: { borderRadius: 18, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.surface, overflow: 'hidden' },
  liveRow: { minHeight: 56, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  liveRowSep: { borderTopWidth: 1, borderTopColor: colors.selectedSoft },
  liveIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  liveTag: { fontSize: 11.5, fontFamily: fonts.ui.extrabold },
  liveTitle: { fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.ink },
  liveValue: { fontSize: 16, fontFamily: fonts.display.bold, color: colors.ink },
  hintLine: { alignSelf: 'stretch', fontSize: 13.5, lineHeight: 19, fontFamily: fonts.ui.semibold, color: colors.muted, textAlign: 'center' },
  dock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: spacing.sm },
  dockSide: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  dockSideOn: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  go: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.brandRef },
  goOff: { backgroundColor: '#CBCED4', borderColor: '#CBCED4' },
  mic: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', shadowColor: colors.ink, shadowOpacity: 0.22, shadowRadius: 20, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  micOn: { backgroundColor: colors.primary, shadowColor: colors.primary },
  micSpacer: { width: 76, height: 76 },
  stopSquare: { width: 24, height: 24, borderRadius: 6, backgroundColor: '#FFFFFF' },
  foot: { textAlign: 'center', fontSize: 11.5, fontFamily: fonts.ui.bold, color: colors.faint },
  pressed: { opacity: 0.85 },
  backdrop: { flex: 1, backgroundColor: 'rgba(43,38,34,0.35)', justifyContent: 'flex-end' },
  sheet: {
    flex: 1,
    backgroundColor: colors.bg,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
    paddingHorizontal: 20,
    paddingTop: 10,
    gap: 14,
    overflow: 'hidden',
    ...softShadow,
  },
  stockDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.placeholder },
  stockHas: { backgroundColor: '#0B7F3D' },
  stockOut: { backgroundColor: colors.danger },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  stepBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.line },
  stepN: { minWidth: 56, textAlign: 'center', fontSize: 28, fontFamily: fonts.display.bold, color: colors.ink, fontVariant: ['tabular-nums'] },
  moveInput: { minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, fontSize: 18, fontFamily: fonts.ui.bold, color: colors.ink },
  similarRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface },
  similarName: { flex: 1, minWidth: 0, fontSize: 14.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  liveBrandText: { fontSize: 11.5, fontFamily: fonts.ui.extrabold, color: colors.finance, letterSpacing: 0.7 },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    ...softShadow,
  },
  // Dónde se abrió la hoja: un chip en arena, no un control (tablero «Empre AI · un asistente por trabajo»).
  hereChip: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 8,
    paddingRight: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.sand,
  },
  hereChipText: { flexShrink: 1, fontSize: 13, fontFamily: fonts.ui.semibold, color: colors.ink },
  freeNote: { fontSize: 12, lineHeight: 16, fontFamily: fonts.ui.medium, color: colors.muted, textAlign: 'center' },
  destTag: { fontSize: 12, lineHeight: 16, fontFamily: fonts.ui.semibold, color: colors.muted },
  // La respuesta como en el chat: sin tarjetas; la frase con el dato en negrita y el siguiente paso, tranquilo.
  aiTurn: { gap: 8, paddingTop: 4 },
  aiHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  aiName: { fontSize: 12.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  aiStatus: { flexShrink: 1, fontSize: 12, fontFamily: fonts.ui.semibold, color: colors.muted },
  aiBody: { marginLeft: 27, gap: 12 },
  aiPart: { gap: 8 },
  aiLead: { fontSize: 17, lineHeight: 25, fontFamily: fonts.ui.semibold, color: colors.ink },
  aiLeadBold: { fontFamily: fonts.ui.extrabold, fontVariant: ['tabular-nums'] },
  aiCta: { alignSelf: 'flex-start', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  aiCtaText: { fontSize: 13.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  aiSource: { fontSize: 12, lineHeight: 16, fontFamily: fonts.ui.semibold, color: colors.muted },
  saidBubble: { alignSelf: 'flex-end', maxWidth: '86%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: colors.well, borderWidth: 1, borderColor: colors.line },
  saidBubbleText: { fontSize: 15, lineHeight: 21, fontFamily: fonts.ui.semibold, color: colors.ink },
  stageInput: {
    minHeight: 84,
    maxHeight: 140,
    padding: 12,
    borderRadius: 18,
    backgroundColor: colors.well,
    borderWidth: 1.5,
    borderColor: colors.primary,
    fontSize: 18,
    lineHeight: 25,
    fontFamily: fonts.display.bold,
    color: colors.ink,
    textAlignVertical: 'top',
  },
  title: { fontSize: 18, fontFamily: fonts.display.bold, color: colors.ink },
  heard: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.muted, fontStyle: 'italic' },
  error: { fontSize: 13.5, fontFamily: fonts.ui.semibold, color: colors.danger },
  card: { backgroundColor: colors.bg, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, borderWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardType: { fontSize: 14, fontFamily: fonts.ui.bold, color: colors.ink },
  cardMeta: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.muted },
  partyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  newParty: { gap: spacing.xs },
  linePriceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pickedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.well },
  newPartyInput: { minHeight: 44, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 14.5, fontFamily: fonts.ui.medium, color: colors.ink },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 44 },
  consentText: { flex: 1, fontSize: 12.5, lineHeight: 17, fontFamily: fonts.ui.medium, color: colors.ink },
  link: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.primary },
  party: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  warn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.selectedSoft, borderRadius: radius.sm, padding: spacing.sm },
  warnText: { flex: 1, fontSize: 13, fontFamily: fonts.ui.semibold, color: colors.ink },
  doneBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingVertical: spacing.xl },
});
