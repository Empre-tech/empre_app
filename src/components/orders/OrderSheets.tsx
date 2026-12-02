import { Ionicons } from '@/components/Icon';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { OrderLineInput } from '@/api/orders';
import { Button } from '@/components/Button';
import { KeyboardSheet } from '@/components/KeyboardSheet';
import { speechAvailable, startDictation } from '@/ledger/speech';
import { phoneProblem, waPhone } from '@/lib/customerMessages';
import { formatPesos, newClientId } from '@/lib/ledger';
import { colors, fonts, radius, softShadow, spacing, typeScale } from '@/theme';
import { fold, toLineInputs, useOrderData, type OrderDraftLine } from './orderDraft';
import { OrderReview } from './OrderReview';

const qtyText = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',');

function Sheet({ visible, onClose, title, children, footer }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSheet style={styles.backdrop}>
        <Pressable style={{ height: insets.top + 40 }} onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.sheetHead}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.md }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer}
        </View>
      </KeyboardSheet>
    </Modal>
  );
}

export interface PresetCustomer {
  id?: string;
  name: string;
}

/**
 * «Anotar lo que pidió un cliente» (2026-11-29): primero quién (uno guardado o nuevo, con su celular si quieres) y
 * después qué, tocando lo de tu inventario o escribiendo lo que no tienes.
 */
export function AnotarSheet({ visible, entityId, preset, busy, onAdd, onClose }: { visible: boolean; entityId: string; preset?: PresetCustomer | null; busy: boolean; onAdd: (lines: OrderLineInput[]) => void; onClose: () => void }) {
  const { items, customers } = useOrderData(entityId);
  const [who, setWho] = useState<PresetCustomer | null>(null);
  const [noOne, setNoOne] = useState(false);
  const [phone, setPhone] = useState('');
  const [q, setQ] = useState('');
  const [itemQ, setItemQ] = useState('');
  const [cart, setCart] = useState<{ key: string; itemId?: string; name: string; qty: number; price?: number | null }[]>([]);
  useEffect(() => {
    if (!visible) return;
    setWho(preset ?? null);
    setNoOne(false);
    setPhone('');
    setQ('');
    setItemQ('');
    setCart([]);
  }, [visible, preset]);

  const picking = !who && !noOne;
  const matches = useMemo(() => {
    const k = fold(q);
    const list = k ? customers.filter((c) => fold(c.name).includes(k) || (c.phone ?? '').includes(q.replace(/\D/g, '') || '~')) : customers;
    return list.slice(0, 8);
  }, [customers, q]);
  const exact = customers.some((c) => fold(c.name) === fold(q));
  const shown = useMemo(() => {
    const k = fold(itemQ);
    return (k ? items.filter((i) => fold(i.name).includes(k)) : items).slice(0, 8);
  }, [items, itemQ]);
  const qtyOf = (name: string) => cart.find((c) => fold(c.name) === fold(name))?.qty ?? 0;
  const bump = (it: { itemId?: string; name: string; price?: number | null }, by: number) =>
    setCart((l) => {
      const at = l.findIndex((c) => fold(c.name) === fold(it.name));
      if (at < 0) return by > 0 ? [...l, { key: newClientId(), itemId: it.itemId, name: it.name, qty: by, price: it.price }] : l;
      const qty = l[at].qty + by;
      return qty <= 0 ? l.filter((_, i) => i !== at) : l.map((c, i) => (i === at ? { ...c, qty } : c));
    });
  const freeOnes = cart.filter((c) => !c.itemId);
  const count = cart.reduce((n, c) => n + c.qty, 0);
  const isNew = Boolean(who && !who.id);
  const submit = () => {
    const good = isNew ? waPhone(phone) : null;
    onAdd(
      cart.map((c) => ({
        id: c.key,
        qty: c.qty,
        name: c.name,
        ...(c.itemId ? { item_id: c.itemId } : {}),
        ...(who?.id ? { party_id: who.id } : who ? { party_name: who.name, ...(good ? { party_phone: good } : {}) } : {}),
      })),
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={picking ? '¿Quién te lo pidió?' : who ? `Lo que pidió ${who.name.split(' ')[0]}` : 'Lo que te pidieron'}
      footer={
        picking ? null : (
          <Button
            title={count ? `Agregar ${count === 1 ? '1 producto' : `${count} productos`}${who ? ` a ${who.name.split(' ')[0]}` : ''}` : 'Elige lo que pidió'}
            onPress={submit}
            disabled={!count || (isNew && Boolean(phone.trim()) && Boolean(phoneProblem(phone)))}
            loading={busy}
          />
        )
      }
    >
      {picking ? (
        <>
          <TextInput value={q} onChangeText={setQ} placeholder="Busca por nombre o celular, o escribe uno nuevo" placeholderTextColor={colors.placeholder} autoCapitalize="words" autoFocus style={styles.input} accessibilityLabel="Buscar cliente" />
          {q.trim().length >= 2 && !exact ? (
            <Pressable accessibilityRole="button" onPress={() => setWho({ name: q.trim().replace(/\s+/g, ' ') })} style={[styles.row, styles.rowNew]}>
              <Ionicons name="person-add-outline" size={20} color={colors.ink} />
              <Text style={styles.rowName} numberOfLines={1}>{`Nuevo cliente: ${q.trim()}`}</Text>
            </Pressable>
          ) : null}
          {matches.map((c) => (
            <Pressable key={c.id} accessibilityRole="button" onPress={() => setWho({ id: c.id, name: c.name })} style={styles.row}>
              <Ionicons name="person-circle-outline" size={22} color={colors.ink} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {c.name}
                </Text>
                {c.phone ? <Text style={styles.hint}>{`…${c.phone.slice(-4)}`}</Text> : null}
              </View>
            </Pressable>
          ))}
          {!customers.length && !q.trim() ? <Text style={styles.hint}>Aún no tienes clientes guardados: escribe el nombre de quien te lo pidió.</Text> : null}
          <Pressable accessibilityRole="button" onPress={() => setNoOne(true)} hitSlop={8} style={{ alignSelf: 'center', minHeight: 44, justifyContent: 'center' }}>
            <Text style={styles.link}>Anotar sin cliente</Text>
          </Pressable>
        </>
      ) : (
        <>
          <View style={styles.whoRow}>
            <Ionicons name="person-circle-outline" size={22} color={colors.ink} />
            <Text style={[styles.rowName, { flex: 1 }]} numberOfLines={1}>
              {who ? who.name : 'Sin cliente'}
              {isNew ? ' · cliente nuevo' : ''}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setWho(null);
                setNoOne(false);
              }}
              hitSlop={8}
            >
              <Text style={styles.link}>Cambiar</Text>
            </Pressable>
          </View>
          {isNew ? (
            <View style={{ gap: 4 }}>
              <TextInput value={phone} onChangeText={setPhone} placeholder={`Celular de ${who?.name.split(' ')[0]} (opcional)`} placeholderTextColor={colors.placeholder} keyboardType="phone-pad" maxLength={20} style={styles.input} accessibilityLabel="Celular del cliente" />
              <Text style={styles.hint}>{phone.trim() ? (phoneProblem(phone) ?? 'Le podrás avisar por WhatsApp cuando llegue.') : 'Con su celular le avisas por WhatsApp cuando llegue.'}</Text>
            </View>
          ) : null}
          <TextInput value={itemQ} onChangeText={setItemQ} placeholder="Busca en tu inventario o escribe el producto" placeholderTextColor={colors.placeholder} style={styles.input} accessibilityLabel="Buscar producto" />
          {itemQ.trim().length >= 2 && !items.some((i) => fold(i.name) === fold(itemQ)) ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const name = itemQ.trim().replace(/\s+/g, ' ');
                bump({ name: name.charAt(0).toLocaleUpperCase('es') + name.slice(1) }, 1);
                setItemQ('');
              }}
              style={[styles.row, styles.rowNew]}
            >
              <Ionicons name="add-circle-outline" size={20} color={colors.ink} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.rowName} numberOfLines={1}>{`Agregar «${itemQ.trim()}»`}</Text>
                <Text style={styles.hint}>No está en tu inventario</Text>
              </View>
            </Pressable>
          ) : null}
          {[...freeOnes, ...shown.map((i) => ({ key: i.ref, itemId: i.ref, name: i.name, price: i.price }))].map((it) => {
            const n = qtyOf(it.name);
            return (
              <View key={it.key} style={styles.row}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowName} numberOfLines={2}>
                    {it.name}
                  </Text>
                  <Text style={styles.hint}>{it.itemId ? (it.price != null ? formatPesos(it.price) : 'Sin precio') : 'No está en tu inventario'}</Text>
                </View>
                {n > 0 ? (
                  <>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Uno menos de ${it.name}`} onPress={() => bump(it, -1)} hitSlop={6} style={styles.step}>
                      <Ionicons name="remove" size={18} color={colors.ink} />
                    </Pressable>
                    <Text style={styles.qty}>{qtyText(n)}</Text>
                  </>
                ) : null}
                <Pressable accessibilityRole="button" accessibilityLabel={`Uno más de ${it.name}`} onPress={() => bump(it, 1)} hitSlop={6} style={[styles.step, n > 0 && styles.stepOn]}>
                  <Ionicons name="add" size={18} color={n > 0 ? '#fff' : colors.ink} />
                </Pressable>
              </View>
            );
          })}
          {!items.length && !freeOnes.length ? <Text style={styles.hint}>Escribe el producto arriba y tócalo para agregarlo.</Text> : null}
        </>
      )}
    </Sheet>
  );
}

/**
 * «Dictar» (2026-11-29): varios de una vez («2 yogures para Juana, una gorra para Carlos»). Lo dicho se revisa por
 * cliente antes de agregarlo. Usa el reconocimiento de voz del teléfono y reglas de Empre: no gasta Empre AI.
 */
export function DictarSheet({ visible, entityId, busy, onAdd, onClose }: { visible: boolean; entityId: string; busy: boolean; onAdd: (lines: OrderLineInput[]) => void; onClose: () => void }) {
  const { customers, read } = useOrderData(entityId);
  const [text, setText] = useState('');
  const [drafts, setDrafts] = useState<OrderDraftLine[]>([]);
  const [phones, setPhones] = useState<Record<string, string>>({});
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!visible) {
      stopRef.current?.();
      setListening(false);
      return;
    }
    setText('');
    setDrafts([]);
    setPhones({});
    setMicError(null);
  }, [visible]);
  const take = (t: string) => {
    if (!t.trim()) return;
    setDrafts((d) => [...d, ...read(t)]);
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
          take(heard);
        },
        onError: (m) => {
          setListening(false);
          setMicError(m);
        },
      },
      customers.map((c) => c.name).slice(0, 60),
    );
    if (stop) stopRef.current = stop;
    else setListening(false);
  };
  const badPhone = Object.values(phones).some((p) => p.trim() && phoneProblem(p));
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={drafts.length ? 'Revisa y agrega' : 'Dicta lo que te pidieron'}
      footer={drafts.length ? <Button title={drafts.length === 1 ? 'Agregar al pedido' : `Agregar los ${drafts.length} al pedido`} onPress={() => onAdd(toLineInputs(drafts, customers, phones))} disabled={badPhone} loading={busy} /> : null}
    >
      <View style={styles.micBox}>
        {speechAvailable() ? (
          <Pressable accessibilityRole="button" accessibilityLabel={listening ? 'Dejar de escuchar' : 'Hablar'} onPress={() => void listen()} style={[styles.bigMic, listening && styles.bigMicOn]}>
            <Ionicons name={listening ? 'stop' : 'mic'} size={34} color="#fff" />
          </Pressable>
        ) : null}
        <Text style={styles.micText}>{listening ? 'Te escucho…' : 'Di qué, cuántos y para quién'}</Text>
        <Text style={styles.hint}>«2 yogures de fresa para Juana, una gorra Puma para Carlos»</Text>
      </View>
      {micError ? <Text style={styles.error}>{micError}</Text> : null}
      <View style={styles.typeRow}>
        <TextInput value={text} onChangeText={setText} placeholder="O escríbelo aquí" placeholderTextColor={colors.placeholder} multiline style={[styles.input, { flex: 1 }]} accessibilityLabel="Lo que te pidieron" />
        {text.trim() && !listening ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Leer lo escrito" onPress={() => take(text)} style={styles.goBtn}>
            <Ionicons name="arrow-forward" size={20} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>
      {drafts.length ? <OrderReview drafts={drafts} setDrafts={setDrafts} customers={customers} phones={phones} setPhones={setPhones} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(43,38,34,0.35)', justifyContent: 'flex-end' },
  sheet: { flex: 1, backgroundColor: colors.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 16, gap: 12, overflow: 'hidden', ...softShadow },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { ...typeScale.name, flex: 1, color: colors.ink },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, ...typeScale.body, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  rowNew: { borderStyle: 'dashed' },
  rowName: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  hint: { ...typeScale.label, color: colors.muted },
  link: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  error: { ...typeScale.body, color: colors.danger },
  step: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  stepOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  qty: { ...typeScale.title, minWidth: 22, textAlign: 'center', color: colors.ink },
  micBox: { alignItems: 'center', gap: 8, paddingVertical: spacing.md },
  bigMic: { width: 84, height: 84, borderRadius: 42, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, ...softShadow },
  bigMicOn: { backgroundColor: colors.danger },
  micText: { ...typeScale.title, color: colors.ink },
  typeRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  goBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.brandRef, backgroundColor: colors.surface },
});
