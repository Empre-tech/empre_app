import { Ionicons } from '@/components/Icon';
import { useQuery, useQueries } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { entitiesApi } from '@/api/endpoints';
import { useNow } from '@/lib/useNow';
import { useAuth } from '@/auth/AuthContext';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { formatMessageTime, verificationLabel } from '@/lib/format';
import { useInboxSummary } from '@/chat/useInboxSummary';
import { requestsLabel } from '@/lib/inbox';
import { ledgerApi } from '@/api/ledger';
import { formatPesos } from '@/lib/ledger';
import { todayCO } from '@/lib/finance';
import { getPhoneFlag, setPhoneFlag } from '@/lib/phoneFlags';
import { ScreenGlow } from '@/components/ScreenGlow';
import { AsiSaleSheet } from '@/components/AsiSaleSheet';
import { hasFacts, keptOf, keptPreview, totalPreview, type Preview } from '@/lib/asiSale';
import { colors, fonts, typeScale } from '@/theme';

/**
 * Pestaña «Negocios» (2026-11-29): crear y abrir tus negocios estaba escondido dentro de Perfil. Aquí van las cartas de
 * cada negocio, lo que te quedó hoy y el botón para crear uno nuevo.
 */
export default function BusinessesScreen() {
  const inbox = useInboxSummary();
  const { status, user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const stripNow = useNow(60_000);
  const mine = useQuery({ queryKey: ['my-entities'], queryFn: entitiesApi.mine, enabled: status === 'signedIn' });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [peek, setPeek] = useState<{ kind: 'kept'; id: string } | { kind: 'total' } | null>(null);
  useEffect(() => {
    void getPhoneFlag('active-business').then(setActiveId);
  }, []);
  const entities = mine.data ?? [];
  const active = entities.find((e) => e.id === activeId)?.id ?? entities[0]?.id;
  const pick = (id: string) => {
    setActiveId(id);
    void setPhoneFlag('active-business', id);
  };
  const today = todayCO();
  const todays = useQueries({
    queries: entities.map((e) => ({
      queryKey: ['ledger', e.id, 'analytics', today, today, 'prev'],
      queryFn: () => ledgerApi.analytics(e.id, { from: today, to: today, compare: 'prev' as const }),
      staleTime: 60_000,
      retry: false,
      enabled: status === 'signedIn',
    })),
  });
  const salesOf = (id: string) => todays[entities.findIndex((e) => e.id === id)]?.data?.current;
  const allKept = entities.map((e) => ({ id: e.id, name: e.name, kept: keptOf(salesOf(e.id)) }));
  const anyFacts = allKept.some((x) => hasFacts(x.kept));
  const allLeft = allKept.reduce((sum, x) => sum + (hasFacts(x.kept) ? x.kept.left : 0), 0);
  const peekId = peek?.kind === 'kept' ? peek.id : null;
  const peekSales = useQuery({ queryKey: ['ledger', peekId, 'sales', today], queryFn: () => ledgerApi.sales(peekId!, { from: today, to: today, limit: 100 }), enabled: Boolean(peekId), staleTime: 60_000, retry: false });
  const peekOut = useQuery({ queryKey: ['ledger', peekId, 'expenses', today], queryFn: () => ledgerApi.expenses(peekId!, { from: today, to: today, limit: 100 }), enabled: Boolean(peekId), staleTime: 60_000, retry: false });

  if (status !== 'signedIn' || !user) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top + 18 }]}>
        <ScreenGlow />
        <View style={styles.content}>
          <Text style={styles.title} accessibilityRole="header">Tus negocios</Text>
          <Text style={styles.lead}>Inicia sesión para crear tu negocio y llevar tus ventas, tu inventario y tus pedidos.</Text>
          <Button title="Iniciar sesión" onPress={() => router.push('/(auth)/login')} />
        </View>
      </View>
    );
  }

  const peekKept = peek?.kind === 'kept' ? keptOf(salesOf(peek.id)) : null;
  const peekName = peek?.kind === 'kept' ? (entities.find((e) => e.id === peek.id)?.name ?? '') : '';
  const preview: Preview | null = !peek
    ? null
    : peek.kind === 'kept'
      ? hasFacts(peekKept)
        ? keptPreview(peekName, peekKept, peekSales.data, peekOut.data, formatMessageTime(new Date(stripNow).toISOString()))
        : null
      : totalPreview(allKept);
  const owner =
    peek?.kind === 'kept'
      ? {
          label: 'Ver el detalle en Finanzas',
          money: true,
          onPress: () => {
            setPeek(null);
            router.push({ pathname: '/business/ledger/[id]', params: { id: peek.id } });
          },
        }
      : undefined;

  // Una carta por negocio, como los medios de pago en Finance (tablero «Mi negocio» · Perfil, 2026-11-14): la activa
  // abierta y las otras apiladas con su cabecera. La cifra es lo que te quedó hoy y se toca para ver «Así sale».
  const ordered = [...entities].sort((a, b) => (a.id === active ? -1 : b.id === active ? 1 : 0));
  const businesses = (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.eyebrow} accessibilityRole="header">
          {`MIS NEGOCIOS${entities.length > 1 ? ` · ${entities.length}` : ''}`}
        </Text>
        {entities.length > 1 && anyFacts ? (
          <Pressable accessibilityRole="button" onPress={() => setPeek({ kind: 'total' })} hitSlop={10}>
            <Text style={styles.hint}>{`Ver los ${entities.length} ›`}</Text>
          </Pressable>
        ) : null}
      </View>
      {/* Con varios: lo que te quedó entre todos. Con uno, la carta ya lo dice */}
      {entities.length > 1 && anyFacts ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Te quedó hoy entre tus ${entities.length} negocios: ${formatPesos(allLeft)}. Ver así sale`} onPress={() => setPeek({ kind: 'total' })} style={styles.totalRow}>
          <Text style={[styles.totalValue, allLeft < 0 && styles.lost]}>{formatPesos(Math.abs(allLeft))}</Text>
          <Text style={styles.totalLabel}>{allLeft < 0 ? `salió más de lo que entró hoy entre los ${entities.length}` : `te quedó hoy entre los ${entities.length}`}</Text>
        </Pressable>
      ) : null}
      {mine.isLoading ? (
        <ActivityIndicator color={colors.primary} />
      ) : mine.isError ? (
        <Text style={styles.empty}>No pudimos cargar tus negocios.</Text>
      ) : (
        <View>
          {ordered.map((entity, i) => {
            const isActive = entity.id === active;
            const k = keptOf(salesOf(entity.id));
            const reqs = inbox.byEntity.get(entity.id)?.requests ?? 0;
            // El estado va como etiqueta propia y nunca se corta; la categoría cede si falta espacio.
            const state = entity.verification_status === 'verified' ? null : verificationLabel(entity.verification_status);
            if (!isActive) {
              return (
                <Pressable
                  key={entity.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${entity.name}. Toca para trabajar en él`}
                  onPress={() => pick(entity.id)}
                  style={[styles.closed, { backgroundColor: i % 2 ? colors.well : colors.selectedSoft }, i === 1 ? styles.closedFirst : styles.closedNext, i < ordered.length - 1 && styles.closedCovered]}
                >
                  <View style={styles.bizHead}>
                    <BizLogo uri={entity.profile_url} name={entity.name} size={36} />
                    <View style={styles.bizText}>
                      <Text style={styles.closedName} numberOfLines={1}>
                        {entity.name}
                      </Text>
                      <Text style={styles.bizCat} numberOfLines={1}>
                        {[entity.category_name, state].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {/* Sin hechos, sin cifra: nunca un $0 */}
                    {hasFacts(k) ? (
                      <Pressable accessibilityRole="button" accessibilityLabel={`${entity.name}: te quedó hoy ${formatPesos(k.left)}. Ver así sale`} onPress={() => setPeek({ kind: 'kept', id: entity.id })} hitSlop={8} style={styles.amountBox}>
                        <Text style={[styles.closedAmount, k.left < 0 && styles.lost]}>{k.left < 0 ? `−${formatPesos(Math.abs(k.left))}` : formatPesos(k.left)}</Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.noFacts}>Sin ventas</Text>
                    )}
                  </View>
                </Pressable>
              );
            }
            const hub = () => router.push({ pathname: '/business/hub/[id]', params: { id: entity.id } });
            return (
              <View key={entity.id} style={styles.biz}>
                <Pressable accessibilityRole="button" accessibilityLabel={`${entity.name}${state ? `, ${state.toLocaleLowerCase('es')}` : ''}. Abrir mi negocio`} onPress={hub} style={styles.bizHead}>
                  <BizLogo uri={entity.profile_url} name={entity.name} size={42} />
                  <View style={styles.bizText}>
                    <Text style={styles.bizName} numberOfLines={1}>
                      {entity.name}
                    </Text>
                    <View style={styles.stateRow}>
                      {state ? (
                        <View style={styles.stateChip}>
                          <Text style={styles.stateText}>{state}</Text>
                        </View>
                      ) : null}
                      <Text style={styles.bizCat} numberOfLines={1}>
                        {entity.category_name}
                      </Text>
                    </View>
                  </View>
                </Pressable>
                {/* Una cifra y una línea. Vender, canjear y la agenda viven en el botón Empre (un rol por lugar) */}
                {hasFacts(k) ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${entity.name}: te quedó hoy ${formatPesos(k.left)}. Ver así sale`}
                    onPress={() => setPeek({ kind: 'kept', id: entity.id })}
                    style={styles.kept}
                  >
                    <Text style={[styles.keptValue, k.left < 0 && styles.lost]}>{formatPesos(Math.abs(k.left))}</Text>
                    <Text style={styles.keptLine} numberOfLines={1}>
                      {[k.left < 0 ? 'salió más de lo que entró hoy' : 'te quedó hoy', k.count ? `${k.count} ${k.count === 1 ? 'venta' : 'ventas'}` : null, k.entered ? `entró ${formatPesos(k.entered)}` : null].filter(Boolean).join(' · ')}
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.kept}>
                    <Text style={styles.keptLine}>Sin ventas hoy</Text>
                  </View>
                )}
                <View style={styles.bizFoot}>
                  {reqs > 0 ? (
                    <Pressable accessibilityRole="link" accessibilityLabel={`${entity.name}: ${requestsLabel(reqs)}. Ver agenda`} onPress={() => router.push({ pathname: '/business/agenda/[id]', params: { id: entity.id } })} style={styles.footReq}>
                      <View style={styles.footDot} />
                      <Text style={styles.footText} numberOfLines={1}>
                        {requestsLabel(reqs)}
                      </Text>
                    </Pressable>
                  ) : (
                    <View style={{ flex: 1 }} />
                  )}
                  <Pressable accessibilityRole="link" onPress={hub} hitSlop={10}>
                    <Text style={styles.footLink}>Abrir mi negocio ›</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
      {/* Sumar otro: la última carta, punteada */}
      <Pressable accessibilityRole="button" onPress={() => router.push('/business/new')} style={styles.createBtn}>
        <Text style={styles.createText}>+ Crear otro negocio</Text>
      </Pressable>
    </View>
  );

  const hasBusiness = entities.length > 0;
  return (
    <View style={styles.screen}>
      <ScreenGlow />
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.content, { paddingTop: insets.top + 18 }]}>
        <Text style={styles.title} accessibilityRole="header">
          {hasBusiness ? (entities.length === 1 ? 'Tu negocio' : 'Tus negocios') : 'Tu negocio'}
        </Text>
        {hasBusiness || mine.isLoading ? businesses : (
          <View style={styles.welcome}>
            <View style={styles.welcomeIcon}>
              <Ionicons name="storefront-outline" size={30} color={colors.ink} />
            </View>
            <Text style={styles.welcomeTitle}>¿Vendes algo o das un servicio?</Text>
            <Text style={styles.lead}>Crea tu negocio gratis en 2 minutos. Lleva tus ventas, tu inventario y tus pedidos, y aparece en el mapa de Empre.</Text>
            <Button title="Crear mi negocio" onPress={() => router.push('/business/new')} />
            <Text style={styles.hint}>Sigues usando Empre como cliente igual.</Text>
          </View>
        )}
        <AsiSaleSheet
          preview={preview}
          onClose={() => setPeek(null)}
          owner={owner}
          onRow={
            peek?.kind === 'total'
              ? (id) => {
                  setPeek(null);
                  router.push({ pathname: '/business/ledger/[id]', params: { id } });
                }
              : undefined
          }
        />
      </ScrollView>
    </View>
  );
}

function BizLogo({ uri, name, size }: { uri?: string; name: string; size: number }) {
  return (
    <View style={[styles.bizIcon, { width: size, height: size, borderRadius: size * 0.28 }]}>
      {uri ? <Avatar uri={uri} name={name} size={size} /> : <Ionicons name="storefront-outline" size={size * 0.46} color={colors.ink} />}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 24, lineHeight: 30, fontFamily: fonts.display.bold, color: colors.ink },
  lead: { ...typeScale.body, color: colors.muted },
  welcome: { gap: 12, padding: 18, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  welcomeIcon: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selectedSoft },
  welcomeTitle: { ...typeScale.name, color: colors.ink },
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 120, gap: 18 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  headerInfo: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 20, lineHeight: 24, fontFamily: fonts.display.bold, color: colors.ink },
  contact: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.faint },
  avatarButton: { width: 64, height: 64, borderRadius: 32 },
  avatarBadge: { position: 'absolute', right: -3, bottom: -3, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: colors.bg, backgroundColor: colors.primary },
  section: { gap: 8 },
  totalRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, alignSelf: 'flex-start', minHeight: 44, maxWidth: '100%' },
  totalValue: { ...typeScale.figure, color: colors.finance },
  totalLabel: { ...typeScale.body, flexShrink: 1, color: colors.muted },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  tile: { width: '48.6%', minHeight: 96, padding: 12, gap: 4, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  tileTitle: { ...typeScale.title, color: colors.ink },
  tileSub: { ...typeScale.body, color: colors.muted },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  eyebrow: { ...typeScale.label, fontFamily: fonts.ui.bold, letterSpacing: 0.7, color: colors.muted },
  hint: { ...typeScale.label, color: colors.muted },
  empty: { fontSize: 14, fontFamily: fonts.ui.medium, color: colors.muted },
  // La carta abierta (la del negocio activo) y las cerradas, apiladas: la de abajo tapa el pie de la de arriba.
  biz: { padding: 14, gap: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, shadowColor: colors.ink, shadowOpacity: 0.08, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 2 },
  bizHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bizIcon: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selectedSoft },
  bizText: { flex: 1, minWidth: 0, gap: 4 },
  bizName: { ...typeScale.name, color: colors.ink },
  closedName: { ...typeScale.title, color: colors.ink },
  bizCat: { ...typeScale.body, flexShrink: 1, color: colors.muted },
  stateRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  stateChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.sand },
  stateText: { ...typeScale.label, color: colors.ink },
  amountBox: { alignItems: 'flex-end', minHeight: 44, justifyContent: 'center' },
  closedAmount: { ...typeScale.figureSmall, color: colors.finance },
  noFacts: { ...typeScale.body, color: colors.muted },
  kept: { minHeight: 44, paddingTop: 10, justifyContent: 'center', borderTopWidth: 1, borderTopColor: colors.line },
  keptValue: { ...typeScale.figure, color: colors.finance },
  // Una pérdida nunca en verde (revisión 2026-12-02): en tinta y dicha en palabras.
  lost: { color: colors.loss },
  keptLine: { ...typeScale.body, color: colors.muted },
  bizFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.line },
  footReq: { flex: 1, minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: 8 },
  footDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.brand },
  footText: { ...typeScale.body, flexShrink: 1, fontFamily: fonts.ui.semibold, color: colors.ink },
  footLink: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
  closed: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 20, borderWidth: 1, borderColor: colors.line },
  closedFirst: { marginTop: 10 },
  closedNext: { marginTop: -20 },
  closedCovered: { paddingBottom: 32 },
  createBtn: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 20, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line },
  createText: { ...typeScale.title, color: colors.muted },
  invite: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line },
  inviteLink: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.primaryDark },
  group: { paddingVertical: 2, paddingHorizontal: 14, borderRadius: 20, backgroundColor: colors.surface },
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  rowLine: { borderTopWidth: 1, borderTopColor: colors.selectedSoft },
  rowIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.selectedSoft },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  rowLabel: { ...typeScale.title, color: colors.ink },
  rowSub: { ...typeScale.body, color: colors.muted },
  clearBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  clearText: { fontSize: 13, fontFamily: fonts.ui.semibold, color: colors.ink },
  confirm: { gap: 10, padding: 12, marginBottom: 10, borderRadius: 14, backgroundColor: colors.well, borderWidth: 1, borderColor: colors.line },
  confirmText: { fontSize: 13, lineHeight: 18, fontFamily: fonts.ui.medium, color: colors.ink },
  confirmBtns: { flexDirection: 'row', gap: 8 },
  confirmBtn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  confirmKeep: { borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  confirmKeepText: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  confirmGo: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.brandRef },
  confirmGoText: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  version: { paddingTop: 6, fontSize: 12, fontFamily: fonts.ui.medium, color: colors.faint, textAlign: 'center' },
});
