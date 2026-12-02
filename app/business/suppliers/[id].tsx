import { Ionicons } from '@/components/Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ledgerApi, type PartyBalance } from '@/api/ledger';
import { ordersApi } from '@/api/orders';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { SubScreenHeader } from '@/components/profile/SubScreenHeader';
import { phoneProblem, waLink, waPhone } from '@/lib/customerMessages';
import { formatPesos, newClientId } from '@/lib/ledger';
import { colors, fonts, radius, spacing, typeScale } from '@/theme';

const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Proveedores (2026-11-29): a quién le compra el negocio, con su celular para pedirle por WhatsApp. Se guardan como
 * los clientes (nombre, celular y una nota) y desde aquí se abre un pedido para cada uno.
 */
export default function SuppliersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entityId = id ?? '';
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const list = useQuery({ queryKey: ['ledger', entityId, 'parties', 'supplier'], queryFn: () => ledgerApi.parties(entityId, { kind: 'supplier' }), enabled: Boolean(entityId) });
  const orders = useQuery({ queryKey: ['orders', entityId, 'active'], queryFn: () => ordersApi.list(entityId), enabled: Boolean(entityId) });
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<PartyBalance | 'new' | null>(null);
  const shown = useMemo(() => {
    const all = list.data ?? [];
    const k = fold(q);
    return k ? all.filter((p) => fold(p.name).includes(k) || (p.phone ?? '').includes(q.replace(/\D/g, '') || '~')) : all;
  }, [list.data, q]);
  const openOrderOf = (supplierId: string) => (orders.data ?? []).find((o) => o.supplier_id === supplierId && o.status === 'open');
  const newOrder = useMutation({
    mutationFn: (supplierId: string) => ordersApi.create(entityId, { id: newClientId(), supplier_id: supplierId }),
    onSuccess: (o) => {
      void qc.invalidateQueries({ queryKey: ['orders', entityId] });
      router.push({ pathname: '/business/orders/order', params: { entityId, orderId: o.id } });
    },
  });

  return (
    <View style={styles.screen}>
      <SubScreenHeader title="Proveedores" subtitle={list.data ? `${list.data.length} guardados` : undefined} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
        {editing ? (
          <SupplierForm
            entityId={entityId}
            initial={editing === 'new' ? null : editing}
            onDone={() => {
              setEditing(null);
              void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
              void qc.invalidateQueries({ queryKey: ['orders', entityId] });
            }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <Button title="Nuevo proveedor" onPress={() => setEditing('new')} />
        )}
        {(list.data?.length ?? 0) > 5 ? <TextInput value={q} onChangeText={setQ} placeholder="Buscar por nombre o celular" placeholderTextColor={colors.placeholder} style={styles.input} accessibilityLabel="Buscar proveedor" /> : null}
        {list.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : list.isError ? (
          <Text style={styles.muted}>No pudimos cargar tus proveedores. Revisa tu conexión.</Text>
        ) : (list.data ?? []).length === 0 && !editing ? (
          <EmptyState icon="storefront-outline" title="Aún no tienes proveedores" body="Guarda a quién le compras con su celular: así le mandas los pedidos por WhatsApp con un toque." />
        ) : (
          shown.map((p) => {
            const phone = waPhone(p.phone);
            const open = openOrderOf(p.id);
            return (
              <View key={p.id} style={styles.card}>
                <View style={styles.head}>
                  <Ionicons name="storefront-outline" size={22} color={colors.ink} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.name} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Text style={styles.muted} numberOfLines={1}>
                      {[p.phone || 'Sin celular', p.note || null].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Editar ${p.name}`} onPress={() => setEditing(p)} hitSlop={8}>
                    <Text style={styles.link}>Editar</Text>
                  </Pressable>
                </View>
                {p.balance > 0 ? <Text style={styles.owe}>{`Le debes ${formatPesos(p.balance)}`}</Text> : null}
                <View style={styles.actions}>
                  {open ? (
                    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/business/orders/order', params: { entityId, orderId: open.id } })} style={styles.pill}>
                      <Ionicons name="bag-handle-outline" size={16} color={colors.ink} />
                      <Text style={styles.pillText}>{`Pedido abierto · ${open.lines?.length ?? 0}`}</Text>
                    </Pressable>
                  ) : (
                    <Pressable accessibilityRole="button" onPress={() => newOrder.mutate(p.id)} style={styles.pill}>
                      <Ionicons name="add" size={16} color={colors.ink} />
                      <Text style={styles.pillText}>Nuevo pedido</Text>
                    </Pressable>
                  )}
                  {phone ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={`Escribirle a ${p.name} por WhatsApp`} onPress={() => void Linking.openURL(waLink(phone, `Hola, ${p.name.split(' ')[0]}.`))} style={styles.pill}>
                      <Ionicons name="logo-whatsapp" size={16} color={colors.ink} />
                      <Text style={styles.pillText}>WhatsApp</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            );
          })
        )}
        {newOrder.isError ? <Text style={styles.error}>{newOrder.error instanceof Error ? newOrder.error.message : 'No se pudo abrir el pedido.'}</Text> : null}
      </ScrollView>
    </View>
  );
}

function SupplierForm({ entityId, initial, onDone, onCancel }: { entityId: string; initial: PartyBalance | null; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [note, setNote] = useState(initial?.note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const n = name.trim().replace(/\s+/g, ' ');
      if (n.length < 2) throw new Error('Escribe el nombre del proveedor.');
      const bad = phone.trim() ? phoneProblem(phone) : null;
      if (bad) throw new Error(bad);
      if (initial) return ledgerApi.updateParty(entityId, initial.id, { name: n, phone: phone.trim(), note: note.trim() });
      return ledgerApi.createParty(entityId, { client_id: newClientId(), kind: 'supplier', name: n, ...(phone.trim() ? { phone: phone.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
    },
    onSuccess: onDone,
    onError: (e) => setErr(e instanceof Error ? e.message : 'No se pudo guardar.'),
  });
  return (
    <View style={styles.card}>
      <Text style={styles.name}>{initial ? 'Editar proveedor' : 'Nuevo proveedor'}</Text>
      <TextInput value={name} onChangeText={setName} placeholder="Nombre (Alpina, Distribuidora El Sol…)" placeholderTextColor={colors.placeholder} autoCapitalize="words" autoFocus={!initial} maxLength={80} style={styles.input} accessibilityLabel="Nombre del proveedor" />
      <TextInput value={phone} onChangeText={setPhone} placeholder="Celular de WhatsApp" placeholderTextColor={colors.placeholder} keyboardType="phone-pad" maxLength={20} style={styles.input} accessibilityLabel="Celular del proveedor" />
      <TextInput value={note} onChangeText={setNote} placeholder="Nota (opcional): qué te vende, cuándo pasa" placeholderTextColor={colors.placeholder} maxLength={120} style={styles.input} accessibilityLabel="Nota sobre el proveedor" />
      {err ? <Text style={styles.error}>{err}</Text> : null}
      <Button title="Guardar" onPress={() => save.mutate()} loading={save.isPending} />
      <Button title="Cancelar" variant="ghost" onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typeScale.body, color: colors.muted },
  error: { ...typeScale.body, color: colors.danger },
  link: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  owe: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.warning },
  input: { minHeight: 48, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, ...typeScale.body, color: colors.ink },
  card: { gap: spacing.sm, padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { ...typeScale.title, color: colors.ink },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.line },
  pillText: { ...typeScale.label, fontFamily: fonts.ui.semibold, color: colors.ink },
});
