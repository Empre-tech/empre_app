import { Ionicons } from '@/components/Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { entitiesApi } from '@/api/endpoints';
import { ledgerApi } from '@/api/ledger';
import { ordersApi, type Order, type OrderLine, type OrderLineInput, type OrderUpdate } from '@/api/orders';
import { Button } from '@/components/Button';
import { KeyboardSheet } from '@/components/KeyboardSheet';
import { Chip, PartyPicker } from '@/components/ledger/parts';
import { AnotarSheet, DictarSheet, type PresetCustomer } from '@/components/orders/OrderSheets';
import { SubScreenHeader } from '@/components/profile/SubScreenHeader';
import { phoneProblem, waLink, waPhone } from '@/lib/customerMessages';
import { formatPesos, newClientId } from '@/lib/ledger';
import { byCustomer, ORDER_STATUS, readyMessage, shoppingList, supplierMessage } from '@/lib/orders';
import { colors, fonts, radius, softShadow, spacing, typeScale } from '@/theme';

const qtyText = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',');

/**
 * Un pedido bajo encargo (rediseño 2026-11-29): la pantalla es de clientes y lo que pidió cada uno. Abajo, «Anotar lo
 * que pidió un cliente» y «Dictar»; el proveedor y la lista para comprar viven en la barra de enviar.
 */
export default function OrderScreen() {
  const { entityId: rawEntity, orderId: rawOrder } = useLocalSearchParams<{ entityId: string; orderId: string }>();
  const entityId = rawEntity ?? '';
  const orderId = rawOrder ?? '';
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const key = ['orders', entityId, orderId];
  const order = useQuery({ queryKey: key, queryFn: () => ordersApi.get(entityId, orderId), enabled: Boolean(entityId && orderId) });
  const business = useQuery({ queryKey: ['entity', entityId], queryFn: () => entitiesApi.get(entityId), enabled: Boolean(entityId) });
  const [error, setError] = useState<string | null>(null);
  const [anotar, setAnotar] = useState<{ preset: PresetCustomer | null } | null>(null);
  const [dictar, setDictar] = useState(false);
  const [sending, setSending] = useState<null | 'send' | 'pick'>(null);
  const done = (o: Order) => {
    qc.setQueryData(key, o);
    void qc.invalidateQueries({ queryKey: ['orders', entityId, 'active'] });
    void qc.invalidateQueries({ queryKey: ['orders', entityId, 'history'] });
    void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
    setError(null);
  };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'No se pudo guardar. Inténtalo de nuevo.');
  const update = useMutation({ mutationFn: (input: OrderUpdate) => ordersApi.update(entityId, orderId, input), onSuccess: done, onError: fail });
  const addLines = useMutation({
    mutationFn: (lines: OrderLineInput[]) => ordersApi.addLines(entityId, orderId, lines),
    onSuccess: (o) => {
      done(o);
      setAnotar(null);
      setDictar(false);
    },
    onError: fail,
  });
  const patchLine = useMutation({ mutationFn: (p: { id: string; delivered?: boolean }) => ordersApi.updateLine(entityId, orderId, p.id, p), onSuccess: done, onError: fail });
  const removeLine = useMutation({ mutationFn: (lineId: string) => ordersApi.removeLine(entityId, orderId, lineId), onSuccess: done, onError: fail });

  if (!order.data) {
    return (
      <View style={styles.screen}>
        <SubScreenHeader title="Pedido" />
        {order.isLoading ? <ActivityIndicator color={colors.primary} style={{ marginTop: 40 }} /> : <Text style={[styles.muted, { padding: spacing.lg }]}>No pudimos abrir este pedido. Revisa tu conexión.</Text>}
      </View>
    );
  }
  const o = order.data;
  const lines = o.lines ?? [];
  const st = ORDER_STATUS[o.status];
  const closed = o.status === 'done' || o.status === 'cancelled';
  const canAdd = o.status === 'open';
  const groups = byCustomer(lines);
  const units = shoppingList(lines).length;

  const cancel = () =>
    Alert.alert('¿Cancelar este pedido?', 'Queda en el historial como cancelado. No se borra nada.', [
      { text: 'No', style: 'cancel' },
      { text: 'Sí, cancelar', style: 'destructive', onPress: () => update.mutate({ status: 'cancelled' }) },
    ]);
  const deliverAll = () => {
    void (async () => {
      try {
        let last: Order | null = null;
        for (const l of lines.filter((x) => !x.delivered)) last = await ordersApi.updateLine(entityId, orderId, l.id, { delivered: true });
        if (last) done(last);
      } catch (e) {
        fail(e);
      }
    })();
  };

  return (
    <View style={styles.screen}>
      <SubScreenHeader title={o.title || `Pedido n.º ${o.number}`} subtitle={o.supplier ? `${st.label} · ${o.supplier.name}` : st.label} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 220 + insets.bottom }]} keyboardShouldPersistTaps="handled">
        <Steps status={o.status} />
        <Text style={styles.muted}>{st.hint}</Text>
        {/* Un pedido por proveedor (2026-11-29): a la vista para no confundir un pedido con otro. */}
        <Pressable accessibilityRole="button" disabled={closed} onPress={() => setSending('pick')} style={styles.supplierRow}>
          <Ionicons name="storefront-outline" size={20} color={colors.ink} />
          <Text style={[styles.lineText, { flex: 1 }]} numberOfLines={1}>
            {o.supplier ? `Proveedor: ${o.supplier.name}` : 'Elige a qué proveedor le vas a pedir'}
          </Text>
          {!closed ? <Text style={styles.link}>{o.supplier ? 'Cambiar' : 'Elegir'}</Text> : null}
        </Pressable>
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {lines.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="bag-handle-outline" size={30} color={colors.ink} />
            <Text style={styles.emptyTitle}>Anota lo que te piden</Text>
            <Text style={styles.muted}>Cada vez que un cliente te encargue algo, anótalo aquí. Cuando tengas suficiente, envíale la lista a tu proveedor.</Text>
          </View>
        ) : null}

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
                    style={styles.pill}
                  >
                    <Ionicons name="logo-whatsapp" size={14} color={colors.ink} />
                    <Text style={styles.pillText}>Avisar</Text>
                  </Pressable>
                ) : null}
                {canAdd ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`Agregar algo más para ${g.name}`} onPress={() => setAnotar({ preset: g.key ? { id: g.key, name: g.name } : null })} style={styles.pill}>
                    <Ionicons name="add" size={14} color={colors.ink} />
                    <Text style={styles.pillText}>Agregar</Text>
                  </Pressable>
                ) : null}
              </View>
              {g.lines.map((l) => (
                <LineRow key={l.id} line={l} canDeliver={o.status === 'received' || o.status === 'sent'} canRemove={canAdd} onDeliver={(v) => patchLine.mutate({ id: l.id, delivered: v })} onRemove={() => removeLine.mutate(l.id)} />
              ))}
            </View>
          );
        })}

        <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/business/orders/[id]', params: { id: entityId } })} style={styles.allLink} hitSlop={8}>
          <Text style={styles.link}>Ver todos los pedidos</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.ink} />
        </Pressable>
        {!closed ? (
          <Pressable accessibilityRole="button" onPress={cancel} style={styles.allLink} hitSlop={8}>
            <Text style={styles.muted}>Cancelar este pedido</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      {!closed ? (
        <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
          {canAdd ? (
            <View style={styles.addRow}>
              <Pressable accessibilityRole="button" onPress={() => setAnotar({ preset: null })} style={({ pressed }) => [styles.addBtn, pressed && { opacity: 0.85 }]}>
                <Ionicons name="add" size={22} color="#fff" />
                <Text style={styles.addText} numberOfLines={2}>
                  Anotar lo que pidió un cliente
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Dictar varios de una vez" onPress={() => setDictar(true)} style={({ pressed }) => [styles.micBtn, pressed && { opacity: 0.85 }]}>
                <Ionicons name="mic" size={22} color={colors.ink} />
                <Text style={styles.micLabel}>Dictar</Text>
              </Pressable>
            </View>
          ) : null}
          {o.status === 'open' && lines.length ? (
            <Pressable accessibilityRole="button" onPress={() => setSending('send')} style={styles.sendBar}>
              <Ionicons name="logo-whatsapp" size={18} color={colors.ink} />
              <Text style={styles.sendText} numberOfLines={1}>
                {`${o.supplier ? `Enviar a ${o.supplier.name.split(' ')[0]}` : 'Enviar al proveedor'} · ${units} ${units === 1 ? 'producto' : 'productos'}`}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={colors.ink} />
            </Pressable>
          ) : null}
          {o.status === 'sent' ? (
            <View style={{ gap: spacing.sm }}>
              <Button title="Llegó la mercancía" onPress={() => update.mutate({ status: 'received' })} loading={update.isPending} />
              <View style={styles.twoLinks}>
                <Pressable accessibilityRole="button" onPress={() => setSending('send')} hitSlop={8}>
                  <Text style={styles.link}>Ver lo que pediste</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => update.mutate({ status: 'open' })} hitSlop={8}>
                  <Text style={styles.link}>Anotar más antes de que llegue</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {o.status === 'received' ? <Button title={o.pending > 1 ? `Entregué todo (${o.pending})` : 'Entregué todo'} onPress={deliverAll} disabled={o.pending === 0} /> : null}
        </View>
      ) : null}

      <AnotarSheet visible={anotar !== null} entityId={entityId} preset={anotar?.preset ?? null} busy={addLines.isPending} onAdd={(l) => addLines.mutate(l)} onClose={() => setAnotar(null)} />
      <DictarSheet visible={dictar} entityId={entityId} busy={addLines.isPending} onAdd={(l) => addLines.mutate(l)} onClose={() => setDictar(false)} />
      <SendSheet
        visible={sending !== null}
        pickOnly={sending === 'pick'}
        entityId={entityId}
        order={o}
        business={business.data?.name}
        onClose={() => setSending(null)}
        onPick={(id) => {
          update.mutate({ supplier_id: id });
          if (sending === 'pick') setSending(null);
        }}
        onClear={() => update.mutate({ clear_supplier: true })}
        onSent={() => {
          setSending(null);
          if (o.status === 'open') update.mutate({ status: 'sent' });
        }}
      />
    </View>
  );
}

function Steps({ status }: { status: Order['status'] }) {
  if (status === 'cancelled') return null;
  const at = (['open', 'sent', 'received', 'done'] as const).indexOf(status as 'open');
  const labels = ['Anotar', 'Pedir', 'Llegó', 'Entregar'];
  return (
    <View style={styles.steps} accessibilityLabel={`Paso ${at + 1} de 4: ${labels[at]}`}>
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
      <Text style={[styles.lineText, l.delivered && styles.lineDone, { flex: 1 }]} numberOfLines={2}>
        {`${qtyText(l.qty)} × ${l.name}`}
      </Text>
      {l.unit_price != null ? <Text style={styles.muted}>{formatPesos(l.unit_price * l.qty)}</Text> : null}
      {canRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${l.name}`} onPress={onRemove} hitSlop={10}>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Enviar al proveedor: quién es, lo que vas a comprar (sin nombres de clientes) y el botón de WhatsApp. */
function SendSheet({ visible, pickOnly, entityId, order: o, business, onClose, onPick, onClear, onSent }: { visible: boolean; pickOnly?: boolean; entityId: string; order: Order; business?: string; onClose: () => void; onPick: (id: string) => void; onClear: () => void; onSent: () => void }) {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const lines = o.lines ?? [];
  const list = shoppingList(lines);
  const message = supplierMessage(lines, { business, supplier: o.supplier?.name, number: o.number, note: o.note });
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
  const send = () => {
    void Linking.openURL(waLink(waPhone(o.supplier?.phone), message)).catch(() => void Share.share({ message }));
    onSent();
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSheet style={styles.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.cardHead}>
            <Text style={[styles.emptyTitle, { flex: 1 }]} accessibilityRole="header">
              {pickOnly ? 'Proveedor de este pedido' : 'Enviar al proveedor'}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
            {o.supplier ? (
              <View style={styles.cardHead}>
                <Ionicons name="storefront-outline" size={20} color={colors.ink} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.cardTitle} numberOfLines={1}>
                    {o.supplier.name}
                  </Text>
                  <Text style={styles.muted}>{o.supplier.phone || 'Sin celular: eliges a quién mandárselo'}</Text>
                </View>
                {o.status === 'open' || pickOnly ? (
                  <Pressable accessibilityRole="button" onPress={onClear} hitSlop={8}>
                    <Text style={styles.link}>Cambiar</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : draft !== null ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.cardTitle}>{`Nuevo proveedor: ${draft}`}</Text>
                <TextInput value={phone} onChangeText={setPhone} placeholder="Celular de WhatsApp" placeholderTextColor={colors.placeholder} keyboardType="phone-pad" maxLength={20} style={styles.input} accessibilityLabel="Celular del proveedor" />
                <Text style={styles.muted}>{phoneProblem(phone) ?? 'Le mandarás la lista a este número.'}</Text>
                {err ? <Text style={styles.error}>{err}</Text> : null}
                <View style={styles.wrap}>
                  <Chip icon="checkmark" label="Guardar" selected={false} onPress={() => (phone.trim() && phoneProblem(phone) ? undefined : create.mutate(draft))} />
                  <Chip icon="close" label="Cancelar" selected={false} onPress={() => setDraft(null)} />
                </View>
              </View>
            ) : (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.muted}>¿A quién le compras?</Text>
                <PartyPicker entityId={entityId} kind="supplier" value={null} onChange={(p) => (p ? onPick(p.id) : undefined)} onNew={(name) => setDraft(name)} placeholder="Busca o escribe el nombre del proveedor" />
              </View>
            )}
            {pickOnly ? null : (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Lo que vas a comprar</Text>
              {list.map((r) => (
                <Text key={r.name} style={styles.lineText}>
                  {`${qtyText(r.qty)} × ${r.name}`}
                </Text>
              ))}
              <Text style={styles.muted}>Al proveedor no le llegan los nombres de tus clientes.</Text>
            </View>
            )}
          </ScrollView>
          {pickOnly ? (
            <Button title="Listo" variant="secondary" onPress={onClose} />
          ) : (
            <>
              <Button title={o.supplier ? `Enviar a ${o.supplier.name.split(' ')[0]} por WhatsApp` : 'Compartir la lista por WhatsApp'} onPress={send} disabled={!list.length} />
              {o.status === 'open' ? <Button title="Ya lo pedí de otra forma" variant="ghost" onPress={onSent} disabled={!list.length} /> : null}
            </>
          )}
        </View>
      </KeyboardSheet>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typeScale.body, color: colors.muted },
  error: { ...typeScale.body, color: colors.danger },
  link: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  steps: { flexDirection: 'row', justifyContent: 'space-between' },
  step: { flex: 1, alignItems: 'center', gap: 4 },
  stepDot: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.line },
  stepDotOn: { backgroundColor: colors.finance },
  stepText: { ...typeScale.label, color: colors.muted },
  stepTextOn: { color: colors.ink, fontFamily: fonts.ui.bold },
  empty: { alignItems: 'center', gap: 8, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line },
  emptyTitle: { ...typeScale.name, color: colors.ink, textAlign: 'center' },
  card: { gap: spacing.sm, padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { ...typeScale.title, flex: 1, color: colors.ink },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, borderColor: colors.line },
  pillText: { ...typeScale.label, fontFamily: fonts.ui.semibold, color: colors.ink },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  lineText: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  lineDone: { color: colors.muted, textDecorationLine: 'line-through' },
  allLink: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'center', minHeight: 44 },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: 12, backgroundColor: colors.bg, borderTopWidth: 1, borderTopColor: colors.line },
  addRow: { flexDirection: 'row', gap: 8 },
  addBtn: { flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colors.primary, ...softShadow },
  addText: { ...typeScale.title, flexShrink: 1, color: '#fff', textAlign: 'center' },
  micBtn: { width: 76, minHeight: 56, alignItems: 'center', justifyContent: 'center', borderRadius: 16, borderWidth: 2, borderColor: colors.brandRef, backgroundColor: colors.surface },
  micLabel: { ...typeScale.label, fontFamily: fonts.ui.semibold, color: colors.ink },
  sendBar: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 14, borderRadius: 14, backgroundColor: colors.financeSoft },
  sendText: { ...typeScale.body, flex: 1, fontFamily: fonts.ui.semibold, color: colors.ink },
  supplierRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  twoLinks: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(43,38,34,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 16, gap: 12 },
  input: { minHeight: 48, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, ...typeScale.body, color: colors.ink },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
