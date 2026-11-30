import { Ionicons } from '@/components/Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { catalogApi } from '@/api/catalog';
import { entitiesApi } from '@/api/endpoints';
import { ledgerApi } from '@/api/ledger';
import { ordersApi, type Order, type OrderLine, type OrderLineInput, type OrderUpdate } from '@/api/orders';
import { Button } from '@/components/Button';
import { Chip, PartyPicker } from '@/components/ledger/parts';
import { SubScreenHeader } from '@/components/profile/SubScreenHeader';
import { speechAvailable, startDictation } from '@/ledger/speech';
import { phoneProblem, waLink, waPhone } from '@/lib/customerMessages';
import { formatPesos, newClientId } from '@/lib/ledger';
import { byCustomer, ORDER_STATUS, readyMessage, shoppingList, spokenOrderLines, supplierMessage, type SpokenLine } from '@/lib/orders';
import { similarItems } from '@/lib/voiceNewItem';
import { colors, fonts, radius, spacing, typeScale } from '@/theme';

const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const qtyText = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',');

/**
 * Un pedido bajo encargo (2026-11-29): lo que pidió cada cliente, el proveedor y los pasos (pedir, llegó, entregar).
 * Se agrega dictando («2 camisas talla M para Juana, una gorra para Carlos») o eligiendo del inventario.
 */
export default function OrderScreen() {
  const { entityId: rawEntity, orderId: rawOrder } = useLocalSearchParams<{ entityId: string; orderId: string }>();
  const entityId = rawEntity ?? '';
  const orderId = rawOrder ?? '';
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const key = ['orders', entityId, orderId];
  const order = useQuery({ queryKey: key, queryFn: () => ordersApi.get(entityId, orderId), enabled: Boolean(entityId && orderId) });
  const business = useQuery({ queryKey: ['entity', entityId], queryFn: () => entitiesApi.get(entityId), enabled: Boolean(entityId) });
  const [error, setError] = useState<string | null>(null);
  const done = (o: Order) => {
    qc.setQueryData(key, o);
    void qc.invalidateQueries({ queryKey: ['orders', entityId, 'active'] });
    void qc.invalidateQueries({ queryKey: ['orders', entityId, 'history'] });
    void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
    setError(null);
  };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'No se pudo guardar. Inténtalo de nuevo.');
  const update = useMutation({ mutationFn: (input: OrderUpdate) => ordersApi.update(entityId, orderId, input), onSuccess: done, onError: fail });
  const addLines = useMutation({ mutationFn: (lines: OrderLineInput[]) => ordersApi.addLines(entityId, orderId, lines), onSuccess: done, onError: fail });
  const patchLine = useMutation({ mutationFn: (p: { id: string; delivered?: boolean; qty?: number }) => ordersApi.updateLine(entityId, orderId, p.id, p), onSuccess: done, onError: fail });
  const removeLine = useMutation({ mutationFn: (lineId: string) => ordersApi.removeLine(entityId, orderId, lineId), onSuccess: done, onError: fail });

  if (order.isLoading) {
    return (
      <View style={styles.screen}>
        <SubScreenHeader title="Pedido" />
        <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} />
      </View>
    );
  }
  if (!order.data) {
    return (
      <View style={styles.screen}>
        <SubScreenHeader title="Pedido" />
        <Text style={[styles.muted, { padding: spacing.lg }]}>No pudimos abrir este pedido. Revisa tu conexión.</Text>
      </View>
    );
  }
  const o = order.data;
  const lines = o.lines ?? [];
  const st = ORDER_STATUS[o.status];
  const closed = o.status === 'done' || o.status === 'cancelled';
  const groups = byCustomer(lines);
  const list = shoppingList(lines);
  const supplierPhone = waPhone(o.supplier?.phone);
  const message = supplierMessage(lines, { business: business.data?.name, supplier: o.supplier?.name, number: o.number, note: o.note });

  const sendToSupplier = () => {
    if (!lines.length) return setError('El pedido está vacío: agrega lo que te pidieron.');
    void Linking.openURL(waLink(supplierPhone, message)).catch(() => void Share.share({ message }));
    if (o.status === 'open') update.mutate({ status: 'sent' });
  };
  const cancel = () =>
    Alert.alert('¿Cancelar este pedido?', 'Queda en el historial como cancelado. No se borra nada.', [
      { text: 'No', style: 'cancel' },
      { text: 'Sí, cancelar', style: 'destructive', onPress: () => update.mutate({ status: 'cancelled' }) },
    ]);
  const deliverAll = () => {
    const pending = lines.filter((l) => !l.delivered);
    void (async () => {
      try {
        let last: Order | null = null;
        for (const l of pending) last = await ordersApi.updateLine(entityId, orderId, l.id, { delivered: true });
        if (last) done(last);
      } catch (e) {
        fail(e);
      }
    })();
  };

  return (
    <View style={styles.screen}>
      <SubScreenHeader title={o.title || `Pedido n.º ${o.number}`} subtitle={st.label} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.statusBox}>
          <Steps status={o.status} />
          <Text style={styles.muted}>{st.hint}</Text>
        </View>

        <SupplierBlock entityId={entityId} order={o} closed={closed} onPick={(id) => update.mutate({ supplier_id: id })} onClear={() => update.mutate({ clear_supplier: true })} />

        {!closed ? <AddLines entityId={entityId} busy={addLines.isPending} onAdd={(l) => addLines.mutate(l)} /> : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Text style={styles.eyebrow} accessibilityRole="header">
          {lines.length ? `LO QUE PIDIERON · ${lines.length}` : 'LO QUE PIDIERON'}
        </Text>
        {lines.length === 0 ? <Text style={styles.muted}>Todavía no hay nada. Dicta o escribe lo que te pidieron arriba.</Text> : null}
        {groups.map((g) => {
          const phone = waPhone(g.phone);
          const pending = g.lines.filter((l) => !l.delivered);
          return (
            <View key={g.key || 'none'} style={styles.card}>
              <View style={styles.cardHead}>
                <Ionicons name="person-circle-outline" size={22} color={colors.ink} />
                <Text style={styles.cardTitle} numberOfLines={1}>
                  {g.name}
                </Text>
                {o.status === 'received' && phone && pending.length ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Avisarle a ${g.name} por WhatsApp que llegó`}
                    onPress={() => {
                      const text = readyMessage(g.name, pending, business.data?.name);
                      void Linking.openURL(waLink(phone, text)).catch(() => void Share.share({ message: text }));
                    }}
                    hitSlop={8}
                  >
                    <Text style={styles.link}>Avisar</Text>
                  </Pressable>
                ) : null}
              </View>
              {g.lines.map((l) => (
                <LineRow
                  key={l.id}
                  line={l}
                  canDeliver={o.status === 'received' || o.status === 'sent'}
                  canRemove={!closed && o.status === 'open'}
                  onDeliver={(v) => patchLine.mutate({ id: l.id, delivered: v })}
                  onRemove={() => removeLine.mutate(l.id)}
                />
              ))}
            </View>
          );
        })}

        {list.length > 0 ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Lo que vas a comprar</Text>
            {list.map((r) => (
              <Text key={r.name} style={styles.lineText}>
                {`${qtyText(r.qty)} × ${r.name}`}
              </Text>
            ))}
            {o.total > 0 ? <Text style={styles.muted}>{`A tus clientes les suma ${formatPesos(o.total)} con los precios de tu catálogo.`}</Text> : null}
          </View>
        ) : null}

        {!closed ? (
          <View style={{ gap: spacing.sm }}>
            {o.status === 'open' ? (
              <>
                <Button title={o.supplier ? `Enviar a ${o.supplier.name.split(' ')[0]} por WhatsApp` : 'Enviar la lista por WhatsApp'} onPress={sendToSupplier} disabled={!lines.length} loading={update.isPending} />
                <Button title="Ya lo pedí de otra forma" variant="ghost" onPress={() => update.mutate({ status: 'sent' })} disabled={!lines.length} />
              </>
            ) : null}
            {o.status === 'sent' ? (
              <>
                <Button title="Llegó la mercancía" onPress={() => update.mutate({ status: 'received' })} loading={update.isPending} />
                <Button title="Volver a enviar por WhatsApp" variant="secondary" onPress={sendToSupplier} />
                <Button title="Agregar más antes de enviar" variant="ghost" onPress={() => update.mutate({ status: 'open' })} />
              </>
            ) : null}
            {o.status === 'received' ? <Button title={o.pending > 1 ? `Entregué todo (${o.pending})` : 'Entregué todo'} onPress={deliverAll} disabled={o.pending === 0} /> : null}
            <Button title="Cancelar el pedido" variant="ghost" onPress={cancel} />
          </View>
        ) : (
          <Text style={styles.muted}>{o.status === 'done' ? `Entregado${o.closed_at ? ` el ${new Date(o.closed_at).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' })}` : ''}.` : 'Este pedido se canceló.'}</Text>
        )}
      </ScrollView>
    </View>
  );
}

function Steps({ status }: { status: Order['status'] }) {
  if (status === 'cancelled') return null;
  const order: Order['status'][] = ['open', 'sent', 'received', 'done'];
  const at = order.indexOf(status);
  const labels = ['Anotar', 'Pedir', 'Llegó', 'Entregar'];
  return (
    <View style={styles.steps} accessibilityLabel={`Paso ${at + 1} de 4`}>
      {labels.map((label, i) => (
        <View key={label} style={styles.step}>
          <View style={[styles.stepDot, i <= at && styles.stepDotOn]}>{i < at ? <Ionicons name="checkmark" size={12} color="#fff" /> : null}</View>
          <Text style={[styles.stepText, i === at && styles.stepTextOn]} numberOfLines={1}>
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

function LineRow({ line: l, canDeliver, canRemove, onDeliver, onRemove }: { line: OrderLine; canDeliver: boolean; canRemove: boolean; onDeliver: (v: boolean) => void; onRemove: () => void }) {
  return (
    <View style={styles.lineRow}>
      {canDeliver ? (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: l.delivered }} accessibilityLabel={`${l.name}: entregado`} onPress={() => onDeliver(!l.delivered)} hitSlop={8}>
          <Ionicons name={l.delivered ? 'checkbox' : 'square-outline'} size={22} color={l.delivered ? colors.finance : colors.muted} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.lineText, l.delivered && styles.lineDone]} numberOfLines={2}>
          {`${qtyText(l.qty)} × ${l.name}`}
        </Text>
        {l.note ? <Text style={styles.muted}>{l.note}</Text> : null}
      </View>
      {l.unit_price != null ? <Text style={styles.muted}>{formatPesos(l.unit_price * l.qty)}</Text> : null}
      {canRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${l.name}`} onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** El proveedor: se elige uno guardado o se crea con su celular, para mandarle la lista por WhatsApp. */
function SupplierBlock({ entityId, order: o, closed, onPick, onClear }: { entityId: string; order: Order; closed: boolean; onPick: (id: string) => void; onClear: () => void }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: (name: string) => ledgerApi.createParty(entityId, { client_id: newClientId(), kind: 'supplier', name, phone: phone.trim() }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
      setDraft(null);
      setPhone('');
      onPick(p.id);
    },
    onError: (e) => setErr(e instanceof Error ? e.message : 'No se pudo guardar el proveedor.'),
  });
  if (o.supplier) {
    return (
      <View style={styles.card}>
        <Text style={styles.eyebrow}>PROVEEDOR</Text>
        <View style={styles.cardHead}>
          <Ionicons name="storefront-outline" size={20} color={colors.ink} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.cardTitle} numberOfLines={1}>
              {o.supplier.name}
            </Text>
            <Text style={styles.muted}>{o.supplier.phone ? o.supplier.phone : 'Sin celular: la lista se comparte sin destinatario'}</Text>
          </View>
          {!closed ? (
            <Pressable accessibilityRole="button" onPress={onClear} hitSlop={8}>
              <Text style={styles.link}>Cambiar</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }
  if (closed) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>PROVEEDOR</Text>
      {draft !== null ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={styles.cardTitle}>{`Nuevo proveedor: ${draft}`}</Text>
          <TextInput value={phone} onChangeText={setPhone} placeholder="Celular de WhatsApp" placeholderTextColor={colors.muted} keyboardType="phone-pad" maxLength={20} style={styles.input} accessibilityLabel="Celular del proveedor" />
          <Text style={styles.muted}>{phoneProblem(phone) ?? 'Le mandarás la lista a este número.'}</Text>
          {err ? <Text style={styles.error}>{err}</Text> : null}
          <View style={styles.wrap}>
            <Chip icon="checkmark" label="Guardar" selected={false} onPress={() => (phone.trim() && phoneProblem(phone) ? undefined : create.mutate(draft))} />
            <Chip icon="close" label="Cancelar" selected={false} onPress={() => setDraft(null)} />
          </View>
        </View>
      ) : (
        <PartyPicker entityId={entityId} kind="supplier" value={null} onChange={(p) => (p ? onPick(p.id) : undefined)} onNew={(name) => setDraft(name)} placeholder="¿A quién le compras? Busca o escribe un nombre" />
      )}
    </View>
  );
}

interface Draft extends SpokenLine {
  key: string;
  itemId?: string;
  price?: number | null;
}

/** Agregar lo que piden: dictado o escrito, con el cliente. Se revisa antes de agregarlo al pedido. */
function AddLines({ entityId, busy, onAdd }: { entityId: string; busy: boolean; onAdd: (lines: OrderLineInput[]) => void }) {
  const catalog = useQuery({ queryKey: ['catalog', entityId], queryFn: () => catalogApi.list(entityId), enabled: Boolean(entityId), staleTime: 60_000 });
  const customers = useQuery({ queryKey: ['ledger', entityId, 'parties', 'customer'], queryFn: () => ledgerApi.parties(entityId, { kind: 'customer' }), staleTime: 30_000 });
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const items = useMemo(() => (catalog.data ?? []).filter((i) => !i.parent_id).map((i) => ({ ref: i.id, name: i.name, kind: 'product' as const, price: i.price ?? null })), [catalog.data]);

  const read = (t: string) => {
    const parsed = spokenOrderLines(t).map((l) => {
      const exact = items.find((i) => fold(i.name) === fold(l.name));
      const match = exact ?? (similarItems(l.name, items, 1)[0] as (typeof items)[number] | undefined);
      // Solo se enlaza al catálogo si se parece de verdad: comparte palabras y no es más corto de la cuenta.
      const linked = match && (exact || fold(l.name).includes(fold(match.name)) || fold(match.name).includes(fold(l.name))) ? match : undefined;
      return { ...l, key: newClientId(), itemId: linked?.ref, name: linked?.name ?? l.name, price: linked?.price ?? null };
    });
    setDrafts((d) => [...d, ...parsed]);
    setText('');
  };
  const listen = async () => {
    if (listening) {
      stopRef.current?.();
      setListening(false);
      return;
    }
    setMicError(null);
    setListening(true);
    let heard = '';
    const stop = await startDictation(
      {
        onText: (t) => {
          heard = t;
          setText(t);
        },
        onEnd: () => {
          setListening(false);
          if (heard.trim()) read(heard);
        },
        onError: (m) => {
          setListening(false);
          setMicError(m);
        },
      },
      [...items.map((i) => i.name).slice(0, 40), ...(customers.data ?? []).map((c) => c.name).slice(0, 40)],
    );
    if (stop) stopRef.current = stop;
    else setListening(false);
  };
  const submit = () => {
    const known = customers.data ?? [];
    onAdd(
      drafts.map((d) => {
        const who = d.customer ? known.find((c) => fold(c.name) === fold(d.customer as string)) : undefined;
        return {
          id: d.key,
          qty: d.qty,
          ...(d.itemId ? { item_id: d.itemId } : {}),
          name: d.name,
          ...(who ? { party_id: who.id } : d.customer ? { party_name: d.customer } : {}),
        };
      }),
    );
    setDrafts([]);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.eyebrow}>AGREGAR LO QUE TE PIDIERON</Text>
      <View style={styles.inputRow}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Ej: 2 camisetas talla M para Juana, una gorra para Carlos"
          placeholderTextColor={colors.muted}
          multiline
          style={[styles.input, { flex: 1 }]}
          accessibilityLabel="Lo que te pidieron"
          onSubmitEditing={() => (text.trim() ? read(text) : undefined)}
        />
        {speechAvailable() ? (
          <Pressable accessibilityRole="button" accessibilityLabel={listening ? 'Dejar de escuchar' : 'Dictar lo que te pidieron'} onPress={() => void listen()} style={[styles.mic, listening && styles.micOn]}>
            <Ionicons name={listening ? 'stop' : 'mic'} size={22} color="#fff" />
          </Pressable>
        ) : null}
      </View>
      {micError ? <Text style={styles.error}>{micError}</Text> : null}
      {text.trim() ? <Button title="Leer" variant="secondary" onPress={() => read(text)} /> : null}

      {drafts.length > 0 ? (
        <View style={{ gap: 6 }}>
          {drafts.map((d) => (
            <View key={d.key} style={styles.draftRow}>
              <Pressable accessibilityRole="button" accessibilityLabel="Uno menos" onPress={() => setDrafts((l) => l.map((x) => (x.key === d.key ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))} hitSlop={6} style={styles.qtyBtn}>
                <Ionicons name="remove" size={16} color={colors.ink} />
              </Pressable>
              <Text style={styles.qty}>{qtyText(d.qty)}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Uno más" onPress={() => setDrafts((l) => l.map((x) => (x.key === d.key ? { ...x, qty: x.qty + 1 } : x)))} hitSlop={6} style={styles.qtyBtn}>
                <Ionicons name="add" size={16} color={colors.ink} />
              </Pressable>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.lineText} numberOfLines={2}>
                  {d.name}
                </Text>
                <Text style={styles.muted} numberOfLines={1}>
                  {[d.customer ? `Para ${d.customer}` : 'Sin cliente', d.itemId ? 'del inventario' : 'nuevo'].join(' · ')}
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${d.name}`} onPress={() => setDrafts((l) => l.filter((x) => x.key !== d.key))} hitSlop={10}>
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>
          ))}
          <Button title={drafts.length === 1 ? 'Agregar al pedido' : `Agregar los ${drafts.length} al pedido`} onPress={submit} loading={busy} />
        </View>
      ) : (
        <Text style={styles.muted}>Di qué, cuántos y para quién. Lo que esté en tu inventario se reconoce solo.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typeScale.body, color: colors.muted },
  error: { ...typeScale.body, color: colors.danger },
  link: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  eyebrow: { ...typeScale.label, fontFamily: fonts.ui.bold, letterSpacing: 0.7, color: colors.muted },
  statusBox: { gap: spacing.sm },
  steps: { flexDirection: 'row', justifyContent: 'space-between' },
  step: { flex: 1, alignItems: 'center', gap: 4 },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.line },
  stepDotOn: { backgroundColor: colors.finance },
  stepText: { ...typeScale.label, color: colors.muted },
  stepTextOn: { color: colors.ink, fontFamily: fonts.ui.bold },
  card: { gap: spacing.sm, padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { ...typeScale.title, flex: 1, color: colors.ink },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  lineText: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  lineDone: { color: colors.muted, textDecorationLine: 'line-through' },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, ...typeScale.body, color: colors.ink },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  mic: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  micOn: { backgroundColor: colors.danger },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  draftRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.selectedSoft },
  qtyBtn: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  qty: { ...typeScale.title, minWidth: 22, textAlign: 'center', color: colors.ink },
});
