import { Ionicons } from '@/components/Icon';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { entitiesApi } from '@/api/endpoints';
import { Button } from '@/components/Button';
import { EmpreMark } from '@/components/EmpreButton';
import { catalogCopy } from '@/lib/catalog';
import { colors, fonts, radius, spacing } from '@/theme';

/**
 * Los pasos según lo que vende el negocio (revisión 2026-12-02): una tienda de ropa no tiene «horas libres». El número
 * que se muestra sale de esta misma lista.
 */
function stepsFor(kind: 'service' | 'shop' | 'food') {
  const first = { t: 'Pon tu negocio en el mapa', d: 'Listo' };
  if (kind === 'service') {
    return [first, { t: 'Sube tu primer servicio', d: 'Con foto y precio, en 1 min' }, { t: 'Pon tus horas libres', d: 'Para que te reserven' }, { t: 'Anota tu primera venta', d: 'Para ver tu plata del día' }];
  }
  const what = kind === 'food' ? 'plato' : 'producto';
  return [first, { t: `Sube tu primer ${what}`, d: 'Con foto y precio, en 1 min' }, { t: 'Agrega fotos de tu negocio', d: 'Así la gente lo reconoce' }, { t: 'Anota tu primera venta', d: 'Para ver tu plata del día' }, { t: 'Publica tu primera oferta', d: 'Para que te encuentren hoy' }];
}

/**
 * Recién creado el negocio (tablero «Primera vez», teléfono 5): dónde quedó y un solo siguiente paso. El camino muestra
 * lo que viene, sin obligar a nada.
 */
export default function BusinessReadyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const entity = useQuery({ queryKey: ['entity', id], queryFn: () => entitiesApi.get(id ?? ''), enabled: Boolean(id) });
  const name = entity.data?.name ?? 'Tu negocio';
  const onMap = Boolean(entity.data?.latitude || entity.data?.longitude);
  const kind = catalogCopy(entity.data?.category?.name, entity.data?.business_profile).kind;
  const STEPS = stepsFor(kind);
  const pct = Math.round((1 / STEPS.length) * 100);
  const firstWhat = kind === 'service' ? 'servicio' : kind === 'food' ? 'plato' : 'producto';

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.body, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={styles.top}>
        <View style={styles.seal}>
          <EmpreMark size={44} color={colors.brandRef} />
        </View>
        <Text style={styles.title} accessibilityRole="header">
          {onMap ? `${name} ya está en el mapa` : `${name} ya está en Empre`}
        </Text>
        <Text style={styles.lead}>{onMap ? 'Quien busque lo que haces cerca ya te puede ver.' : 'Sin ubicación sale en las búsquedas; pon el punto en el mapa para salir cerca de la gente.'}</Text>
        <Text style={styles.honest}>{`Tu negocio está completo en un ${pct} %. Completa los pasos que faltan para aprovechar todo Empre.`}</Text>
      </View>
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>Tu camino en Empre</Text>
          <Text style={styles.cardCount}>{`1 de ${STEPS.length}`}</Text>
        </View>
        <View style={styles.bar} accessibilityLabel={`${pct} % completo`}>
          <View style={[styles.barFill, { width: `${pct}%` }]} />
        </View>
        {STEPS.map((s, i) => (
          <View key={s.t} style={styles.step}>
            <View style={[styles.dot, i === 0 && styles.dotDone, i === 1 && styles.dotNow]}>
              {i === 0 ? <Ionicons name="checkmark" size={15} color="#FFFFFF" /> : <Text style={[styles.dotN, i === 1 && styles.dotNNow]}>{i + 1}</Text>}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.stepT, i === 1 && styles.stepTNow, i === 0 && styles.stepTDone]}>{s.t}</Text>
              <Text style={styles.stepD}>{s.d}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={{ gap: spacing.sm }}>
        <Button title={`Subir mi primer ${firstWhat}`} onPress={() => router.replace({ pathname: '/business/products/item', params: { entityId: id ?? '' } })} />
        <Button title="Ver mi perfil" variant="ghost" onPress={() => router.replace({ pathname: '/business/[id]', params: { id: id ?? '' } })} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  body: { flexGrow: 1, paddingHorizontal: 20, gap: spacing.lg },
  top: { alignItems: 'center', gap: 10 },
  seal: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.sandSoft },
  title: { fontSize: 24, lineHeight: 28, fontFamily: fonts.display.bold, color: colors.ink, textAlign: 'center', letterSpacing: -0.4 },
  lead: { fontSize: 15, lineHeight: 21, fontFamily: fonts.ui.medium, color: colors.muted, textAlign: 'center' },
  card: { padding: 14, gap: 4, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  cardTitle: { fontSize: 17, fontFamily: fonts.ui.bold, color: colors.ink },
  cardCount: { fontSize: 12, fontFamily: fonts.ui.semibold, color: colors.muted },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  dot: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.line },
  // Hecho en verde con check blanco; el paso de ahora con borde y número rojos sobre blanco; lo demás en gris.
  dotDone: { backgroundColor: colors.finance, borderColor: colors.finance },
  dotNow: { backgroundColor: colors.surface, borderColor: colors.primary },
  dotN: { fontSize: 13, fontFamily: fonts.ui.bold, color: colors.faint },
  dotNNow: { color: colors.primary },
  honest: { fontSize: 14, lineHeight: 20, fontFamily: fonts.ui.semibold, color: colors.ink, textAlign: 'center' },
  bar: { height: 6, marginBottom: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: colors.finance },
  stepT: { fontSize: 15, fontFamily: fonts.ui.medium, color: colors.muted },
  stepTNow: { fontFamily: fonts.ui.bold, color: colors.ink },
  stepTDone: { color: colors.muted },
  stepD: { fontSize: 12, fontFamily: fonts.ui.medium, color: colors.muted },
});
