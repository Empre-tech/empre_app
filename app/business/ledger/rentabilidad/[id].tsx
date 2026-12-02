import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ledgerApi, type Analytics, type ItemCost, type ProductStat } from '@/api/ledger';
import { EmptyState } from '@/components/EmptyState';
import { AnimatedFill, FinanceHeroSkeleton, Stage } from '@/components/finance/FinanceMotion';
import { FinanceTop, Mini3 } from '@/components/finance/Top';
import { EmpreAICard, StatusCap, SystemGroup, SystemRow, SystemSection } from '@/components/system/parts';
import { rentaReadings } from '@/lib/empreAI';
import { presetRange, rankProducts, todayCO } from '@/lib/finance';
import { formatPesos } from '@/lib/ledger';
import { colors, fonts, softShadow, spacing } from '@/theme';

const READING_ICON = { low: 'pricetag-outline', cost: 'create-outline' } as const;

/** Rentabilidad: qué te deja plata de verdad. Solo cuenta lo que tiene costo, y lo dice. */
export default function RentabilidadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entityId = id ?? '';
  const insets = useSafeAreaInsets();
  const range = presetRange('30d', todayCO());
  const q = useQuery({
    queryKey: ['ledger', entityId, 'analytics', range.from, range.to, range.compare],
    queryFn: () => ledgerApi.analytics(entityId, { from: range.from, to: range.to, compare: range.compare }),
    enabled: Boolean(entityId),
    staleTime: 30_000,
  });
  const items = useQuery({ queryKey: ['ledger', entityId, 'items'], queryFn: () => ledgerApi.items(entityId), enabled: Boolean(entityId), staleTime: 60_000 });
  const a = q.data;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.body, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 110 }]} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}>
        <FinanceTop entityId={entityId} space="rentabilidad" title="Qué te deja plata" />
        {q.isLoading ? (
          <FinanceHeroSkeleton bars={4} rows={4} />
        ) : q.isError || !a ? (
          <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus números" body="Revisa tu conexión e inténtalo de nuevo." action={{ title: 'Reintentar', onPress: () => void q.refetch() }} />
        ) : a.current.costed_revenue > 0 ? (
          <Full a={a} entityId={entityId} items={items.data ?? []} />
        ) : (
          <First a={a} entityId={entityId} items={items.data ?? []} />
        )}
      </ScrollView>
      <StatusCap />
    </View>
  );
}

function Full({ a, entityId, items }: { a: Analytics; entityId: string; items: ItemCost[] }) {
  const router = useRouter();
  const c = a.current;
  const margin = Math.round((c.gross_margin / c.costed_revenue) * 100);
  const list = rankProducts(a.products, 'profit').filter((p) => p.profit !== null);
  // Lista compacta (revisión 2026-12-02): una fila por producto con lo que dejó, el porcentaje y, debajo, a cuánto se
  // vendió y cuánto costó por unidad. El detalle se abre en la misma fila. Los precios salen de lo cobrado de verdad
  // (no del catálogo), así cuadran con Plata.
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? list : list.slice(0, 5);
  const weak = list.filter((p) => (p.margin_pct ?? 0) < 15);
  const [sel, setSel] = useState<number | null>(null);
  const top = Math.max(1, ...shown.map((p) => Math.abs(p.profit ?? 0)));
  const perUnit = (p: ProductStat) => {
    const price = p.qty > 0 ? Math.round(p.costed_revenue / p.qty) : 0;
    const cost = p.qty > 0 ? Math.round((p.costed_revenue - (p.profit ?? 0)) / p.qty) : 0;
    return { price, cost };
  };
  void items;
  const readings = rentaReadings(a.products, a.uncosted_count, a.uncosted_revenue);
  const inv = a.inventory;
  const goCosts = () => router.push({ pathname: '/business/ledger/costs/[id]', params: { id: entityId } });
  const goDetail = (tab: 'products' | 'inventory') => router.push({ pathname: '/business/ledger/analytics/[id]', params: { id: entityId, tab } });

  return (
    <>
      <Stage step={0}>
        <View style={styles.card}>
          <View>
            <Text style={styles.label}>Estos 30 días, de cada $100 que vendes te quedan</Text>
            <Text style={[styles.hero, margin < 0 && { color: colors.warning }]} numberOfLines={1} accessibilityLiveRegion="polite">
              {margin < 0 ? `−$${-margin}` : `$${margin}`}
            </Text>
          </View>
          <Mini3 items={[['Vendiste', formatPesos(c.costed_revenue)], ['Te costó', formatPesos(c.costed_revenue - c.gross_margin)], ['Te dejó', formatPesos(c.gross_margin)]]} />
          {/* Por qué puede no cuadrar con Plata: otro periodo y solo lo que tiene costo. */}
          <Text style={styles.note}>{a.uncosted_revenue > 0 ? `Últimos 30 días. Sobre ${formatPesos(c.costed_revenue)} de tus ${formatPesos(c.sales_total)} en ventas: a lo demás le falta el costo.` : 'Últimos 30 días, con lo que te costó cada producto.'}</Text>
        </View>
      </Stage>

      <Stage step={1}>
        <SystemSection title="Lo que más te deja" link={list.length > 5 ? (showAll ? 'Ver menos' : `Ver todos (${list.length})`) : undefined} onLink={() => setShowAll((v) => !v)}>
          <View style={styles.listCard}>
            {shown.map((p, i) => {
              const on = i === sel;
              const v = p.profit ?? 0;
              const u = perUnit(p);
              const qty = String(Math.round(p.qty * 10) / 10).replace('.', ',');
              return (
                <Pressable key={p.ref} accessibilityRole="button" accessibilityState={{ expanded: on }} onPress={() => setSel(on ? null : i)} style={[styles.row, on && styles.rowOn, i > 0 && styles.rowLine]}>
                  <View style={styles.rowHead}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {p.name}
                    </Text>
                    <Text style={[styles.rowValue, v < 0 && { color: colors.danger }]}>{`${v < 0 ? `−${formatPesos(-v)}` : formatPesos(v)} · ${Math.round(p.margin_pct ?? 0)} %`}</Text>
                  </View>
                  {shown.length > 1 ? (
                    <View style={styles.track}>
                      <AnimatedFill pct={(Math.abs(v) / top) * 100} color={v < 0 ? colors.danger : colors.finance} delay={i * 35} style={styles.fill} />
                    </View>
                  ) : null}
                  <Text style={styles.note}>{`Lo vendes a ${formatPesos(u.price)} · te cuesta ${formatPesos(u.cost)} · ${qty} vendidos`}</Text>
                  {on ? (
                    <View style={styles.detail}>
                      <Mini3 items={[['Por unidad te queda', u.price - u.cost < 0 ? `−${formatPesos(u.cost - u.price)}` : formatPesos(u.price - u.cost)], ['En total te dejó', formatPesos(v)], ['De cada $100', `$${Math.round(p.margin_pct ?? 0)}`]]} />
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </SystemSection>
      </Stage>

      {weak.length > 0 && list.length > 1 ? (
        <Stage step={2}>
          <SystemSection title="Lo que menos te deja">
            <View style={styles.listCard}>
              {weak.slice(0, 5).map((p, i) => {
                const u = perUnit(p);
                return (
                  <View key={p.ref} style={[styles.row, i > 0 && styles.rowLine]}>
                    <View style={styles.rowHead}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={[styles.rowValue, { color: (p.profit ?? 0) < 0 ? colors.danger : colors.warning }]}>{`${Math.round(p.margin_pct ?? 0)} %`}</Text>
                    </View>
                    <Text style={styles.note}>{(p.profit ?? 0) < 0 ? `Lo vendes a ${formatPesos(u.price)} y te cuesta ${formatPesos(u.cost)}: pierdes en cada uno. Revisa el precio o el costo.` : `Te deja poco: de cada $100 te quedan $${Math.round(p.margin_pct ?? 0)}. Revisa el precio o el costo.`}</Text>
                  </View>
                );
              })}
            </View>
          </SystemSection>
        </Stage>
      ) : null}

      {readings.length > 0 ? (
        <Stage step={3}>
          <EmpreAICard title="Qué revisar">
            <View>
              {readings.map((r, i) => (
                <SystemRow key={r.kind} first={i === 0} icon={READING_ICON[r.kind]} title={r.title} sub={r.sub} onPress={r.kind === 'cost' ? goCosts : () => goDetail('products')} />
              ))}
            </View>
          </EmpreAICard>
        </Stage>
      ) : null}

      {inv.value_cost > 0 || inv.idle_total > 0 ? (
        <Stage step={4}>
          <SystemSection title="Tu mercancía" link="Ver todo" onLink={() => goDetail('inventory')}>
            <SystemGroup>
              {inv.value_cost > 0 ? <SystemRow first icon="cube-outline" title={`${formatPesos(inv.value_cost)} en mercancía`} sub={inv.value_price > inv.value_cost ? `Si lo vendes todo, ganarías ${formatPesos(inv.value_price - inv.value_cost)}` : `Con ${inv.valued} de ${inv.products} productos`} onPress={() => goDetail('inventory')} /> : null}
              {inv.idle_total > 0 ? <SystemRow first={inv.value_cost <= 0} icon="hourglass-outline" title={`${formatPesos(inv.idle_total)} quietos`} sub="No se venden hace más de 4 semanas" onPress={() => goDetail('inventory')} /> : null}
            </SystemGroup>
          </SystemSection>
        </Stage>
      ) : null}
    </>
  );
}

/** Aún sin ventas con costo: con el catálogo ya se ve qué dejaría cada cosa, y qué falta para saberlo. */
function First({ a, entityId, items }: { a: Analytics; entityId: string; items: ItemCost[] }) {
  const router = useRouter();
  const priced = items.filter((i) => i.price !== null && i.price > 0);
  const goCosts = () => router.push({ pathname: '/business/ledger/costs/[id]', params: { id: entityId } });
  const known = priced.filter((i) => i.cost !== null).length;
  if (priced.length === 0) {
    return (
      <>
        <EmpreAICard title="Un primer cálculo">
          <Text style={styles.body2}>Con el precio y el costo de lo que vendes, aquí verás qué te deja cada cosa.</Text>
        </EmpreAICard>
        <SystemGroup>
          <SystemRow first icon="pricetags-outline" title="Agregar lo que vendes" sub="Con eso empezamos a calcular" onPress={() => router.push({ pathname: '/business/products/[id]', params: { id: entityId } })} />
        </SystemGroup>
      </>
    );
  }
  return (
    <>
      <EmpreAICard title="Un primer cálculo">
        <Text style={styles.body2}>
          {a.current.sales_count > 0 ? 'Tus ventas todavía no tienen costo. ' : 'Aún sin ventas ya se puede ver qué te dejaría cada cosa. '}
          {known === priced.length ? 'Lo que vendas desde ahora se calculará solo.' : 'Pon lo que te cuesta y el número aparece.'}
        </Text>
      </EmpreAICard>
      <SystemSection title="Lo que cobras y lo que te cuesta" link={priced.length > 6 ? 'Ver todos' : undefined} onLink={goCosts}>
        <SystemGroup>
          {priced.slice(0, 6).map((i, n) => (
            <SystemRow key={i.id} first={n === 0} icon="pricetag-outline" title={i.name} sub={i.cost !== null ? `Lo cobras ${formatPesos(i.price ?? 0)} · te queda ${formatPesos((i.price ?? 0) - i.cost)}` : `Lo cobras ${formatPesos(i.price ?? 0)} · falta el costo`} onPress={goCosts} />
          ))}
        </SystemGroup>
      </SystemSection>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { paddingHorizontal: 20, gap: 24 },
  card: { gap: 12, padding: 16, borderRadius: 20, backgroundColor: colors.surface, ...softShadow },
  label: { fontSize: 12.5, fontFamily: fonts.ui.bold, color: colors.muted },
  hero: { fontSize: 40, lineHeight: 46, fontFamily: fonts.display.bold, color: colors.finance, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12.5, lineHeight: 17, fontFamily: fonts.ui.semibold, color: colors.muted },
  body2: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.ui.semibold, color: colors.muted },
  listCard: { paddingVertical: 4, paddingHorizontal: 8, borderRadius: 20, backgroundColor: colors.surface, ...softShadow },
  row: { gap: 6, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 12 },
  // Abierto, en gris claro: el rosado se leía como alerta sobre lo que más deja.
  rowOn: { backgroundColor: colors.well },
  detail: { paddingTop: 6 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.selectedSoft, borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  rowTitle: { flex: 1, minWidth: 0, fontSize: 14.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  rowValue: { fontSize: 14.5, fontFamily: fonts.ui.extrabold, color: colors.ink, fontVariant: ['tabular-nums'] },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: colors.line },
  fill: { height: 6, borderRadius: 3 },
  detailTitle: { fontSize: 19, lineHeight: 24, fontFamily: fonts.display.bold, color: colors.ink },
  split: { height: 14, flexDirection: 'row', borderRadius: 7, overflow: 'hidden' },
});
