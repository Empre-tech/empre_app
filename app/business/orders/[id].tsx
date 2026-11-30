import { Ionicons } from '@/components/Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ordersApi, type Order } from '@/api/orders';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { SubScreenHeader } from '@/components/profile/SubScreenHeader';
import { newClientId } from '@/lib/ledger';
import { ORDER_STATUS } from '@/lib/orders';
import { colors, fonts, radius, spacing, typeScale } from '@/theme';

const dateOf = (iso: string) => new Date(iso).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });

/**
 * Pedidos bajo encargo (2026-11-29): el negocio no tiene la mercancía; anota lo que le piden sus clientes y, cuando
 * junta varios, le compra a su proveedor. Arriba los abiertos; abajo, el historial.
 */
export default function OrdersScreen() {
  const { id, all: allParam } = useLocalSearchParams<{ id: string; all?: string }>();
  const entityId = id ?? '';
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const [showHistory, setShowHistory] = useState(false);
  const active = useQuery({ queryKey: ['orders', entityId, 'active'], queryFn: () => ordersApi.list(entityId), enabled: Boolean(entityId) });
  const history = useQuery({ queryKey: ['orders', entityId, 'history'], queryFn: () => ordersApi.list(entityId, true), enabled: Boolean(entityId) && showHistory });
  const open = (orderId: string) => router.push({ pathname: '/business/orders/order', params: { entityId, orderId } });
  const create = useMutation({
    mutationFn: () => ordersApi.create(entityId, { id: newClientId() }),
    onSuccess: (o) => {
      void qc.invalidateQueries({ queryKey: ['orders', entityId] });
      open(o.id);
    },
  });
  const list = active.data ?? [];
  // Sin pensar en «pedidos» (2026-11-29): con un solo pedido activo y abierto se entra directo; sin ninguno, se abre
  // uno. Con varios (un pedido por proveedor) se muestra la lista para elegir.
  const routed = useRef(false);
  useEffect(() => {
    if (allParam || routed.current || !active.data) return;
    const current = active.data.length === 1 && active.data[0].status === 'open' ? active.data[0] : undefined;
    if (current) {
      routed.current = true;
      router.replace({ pathname: '/business/orders/order', params: { entityId, orderId: current.id } });
    } else if (active.data.length === 0) {
      routed.current = true;
      void ordersApi
        .create(entityId, { id: newClientId() })
        .then((o) => {
          void qc.invalidateQueries({ queryKey: ['orders', entityId] });
          router.replace({ pathname: '/business/orders/order', params: { entityId, orderId: o.id } });
        })
        .catch(() => {
          routed.current = false;
        });
    }
  }, [active.data, allParam, entityId, qc, router]);

  return (
    <View style={styles.screen}>
      <SubScreenHeader title="Pedidos" subtitle={list.length ? `${list.length} ${list.length === 1 ? 'abierto' : 'abiertos'}` : 'Lo que te encargan'} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 40 }]}>
        {active.isLoading ? (
          <ActivityIndicator color={colors.primary} />
        ) : active.isError ? (
          <Text style={styles.muted}>No pudimos cargar tus pedidos. Revisa tu conexión.</Text>
        ) : list.length === 0 ? (
          <EmptyState
            icon="bag-handle-outline"
            title="Vende sin tener la mercancía"
            body="Anota lo que te piden tus clientes. Cuando juntes varios, envíale la lista a tu proveedor por WhatsApp y entrega a cada uno lo suyo."
          />
        ) : (
          list.map((o) => <OrderCard key={o.id} order={o} onPress={() => open(o.id)} />)
        )}

        {create.isError ? <Text style={styles.error}>{create.error instanceof Error ? create.error.message : 'No se pudo crear el pedido.'}</Text> : null}
        {/* Un pedido por proveedor: puede haber varios abiertos a la vez. */}
        <Button title={list.some((o) => o.status === 'open') ? 'Nuevo pedido para otro proveedor' : 'Nuevo pedido'} variant={list.length ? 'secondary' : 'primary'} onPress={() => create.mutate()} loading={create.isPending} />

        <Pressable accessibilityRole="button" onPress={() => setShowHistory((v) => !v)} style={styles.historyToggle} hitSlop={8}>
          <Text style={styles.link}>{showHistory ? 'Ocultar el historial' : 'Ver el historial'}</Text>
          <Ionicons name={showHistory ? 'chevron-up' : 'chevron-down'} size={16} color={colors.ink} />
        </Pressable>
        {showHistory ? (
          history.isLoading ? (
            <ActivityIndicator color={colors.primary} />
          ) : (history.data ?? []).length === 0 ? (
            <Text style={styles.muted}>Aquí aparecen los pedidos entregados y los cancelados.</Text>
          ) : (
            (history.data ?? []).map((o) => <OrderCard key={o.id} order={o} onPress={() => open(o.id)} />)
          )
        ) : null}
      </ScrollView>
    </View>
  );
}

function OrderCard({ order: o, onPress }: { order: Order; onPress: () => void }) {
  const st = ORDER_STATUS[o.status];
  const n = o.lines?.length ?? 0;
  const facts = [
    n === 0 ? 'Vacío' : `${n} ${n === 1 ? 'producto' : 'productos'}`,
    o.customers ? `${o.customers} ${o.customers === 1 ? 'cliente' : 'clientes'}` : null,
    o.status === 'received' && o.pending ? `faltan ${o.pending} por entregar` : null,
  ].filter(Boolean);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Pedido ${o.number}. ${st.label}. ${facts.join(', ')}`} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={styles.cardHead}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {o.title || o.supplier?.name || 'Sin proveedor todavía'}
        </Text>
        <View style={[styles.chip, o.status === 'received' && styles.chipAlert]}>
          <Text style={styles.chipText}>{st.label}</Text>
        </View>
      </View>
      <Text style={styles.muted} numberOfLines={1}>
        {[`Pedido n.º ${o.number}`, dateOf(o.created_at)].join(' · ')}
      </Text>
      <Text style={styles.facts} numberOfLines={1}>
        {facts.join(' · ')}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: spacing.lg, gap: spacing.md },
  muted: { ...typeScale.body, color: colors.muted },
  error: { ...typeScale.body, color: colors.danger },
  link: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  historyToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', minHeight: 44 },
  card: { gap: 4, padding: 14, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  cardTitle: { ...typeScale.title, flex: 1, color: colors.ink },
  chip: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.selectedSoft },
  chipAlert: { backgroundColor: colors.sand },
  chipText: { ...typeScale.label, color: colors.ink },
  facts: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
});
