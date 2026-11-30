import { Ionicons } from '@/components/Icon';
import Constants from 'expo-constants';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { notifyError } from '@/components/Notice';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { agendaApi } from '@/api/agenda';
import { usersApi } from '@/api/endpoints';
import { claimsApi } from '@/api/offers';
import { loadSavedClaims } from '@/claims/claimStore';
import { claimDate, mergeClaims, monthClaims, monthSummary, savedIn } from '@/lib/claims';
import { useNow } from '@/lib/useNow';
import { useAuth } from '@/auth/AuthContext';
import { Avatar } from '@/components/Avatar';
import { initAnalytics, isAnalyticsEnabled, setAnalyticsEnabled } from '@/analytics/track';
import { FEATURES } from '@/config';
import { SignInPrompt } from '@/components/SignInPrompt';
import { pickImage } from '@/lib/images';
import { formatPesos } from '@/lib/ledger';
import { myInterests } from '@/lib/interests';
import { clearInterests, useInterestSignals } from '@/lib/interestStore';
import { ART_LABEL } from '@/lib/offerHome';
import { openLegal } from '@/lib/legal';
import { ScreenGlow } from '@/components/ScreenGlow';
import { AsiSaleSheet } from '@/components/AsiSaleSheet';
import { savedPreview, type Preview } from '@/lib/asiSale';
import { dayWhen } from '@/lib/placeCard';
import { colors, fonts, typeScale } from '@/theme';

const version = Constants.expoConfig?.version;


export default function ProfileScreen() {
  const { status, user, signOut, refreshUser } = useAuth();
  // Medición anónima de uso (se puede apagar; al apagarla se cambia el identificador de la instalación).
  const [analyticsOn, setAnalyticsOn] = useState(true);
  useEffect(() => {
    void initAnalytics().then(() => setAnalyticsOn(isAnalyticsEnabled()));
  }, []);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Lo suyo en una franja (tablero «Para el cliente»): salidas del mes, lo ahorrado y las citas que vienen. Solo lo que
  // hay: una cifra en cero no se muestra.
  const myClaims = useQuery({ queryKey: ['claims', 'mine'], queryFn: claimsApi.mine, enabled: status === 'signedIn', retry: false, staleTime: 15_000 });
  const savedClaims = useQuery({ queryKey: ['claims', 'saved', user?.id], queryFn: () => loadSavedClaims(user!.id), enabled: status === 'signedIn' && Boolean(user) });
  const myAppts = useQuery({ queryKey: ['appointments'], queryFn: agendaApi.mine, enabled: status === 'signedIn' && FEATURES.agenda });
  const stripNow = useNow(60_000);
  const allClaims = mergeClaims(myClaims.data ?? [], savedClaims.data ?? []);
  const month = monthSummary(allClaims, stripNow);
  const coming = (myAppts.data ?? []).filter((a) => (a.status === 'requested' || a.status === 'confirmed') && Date.parse(a.starts_at) > stripNow).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const comingAppts = coming.length;
  const nextWhen = coming[0] ? dayWhen(new Date(coming[0].starts_at), new Date(stripNow)) : null;
  const apptSub = !comingAppts
    ? 'Ninguna por venir'
    : comingAppts === 1
      ? nextWhen ? `1 ${nextWhen}` : '1 que viene'
      : nextWhen ? `${comingAppts} · la próxima ${nextWhen}` : `${comingAppts} que vienen`;
  const following = useQuery({ queryKey: ['my-favorites'], queryFn: usersApi.favorites, enabled: status === 'signedIn', staleTime: 5 * 60_000 });
  const favCount = following.data?.length ?? 0;
  // «Así sale» de lo ahorrado en el mes. Los negocios viven en su propia pestaña (2026-11-29).
  const [peek, setPeek] = useState<{ kind: 'saved' } | null>(null);

  if (status !== 'signedIn' || !user) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <ScreenGlow />
        <SignInPrompt title="Tu perfil" message="Inicia sesión para ver tu cuenta y administrar tus negocios." variant="profile" />
      </View>
    );
  }

  const changePhoto = async () => {
    if (uploadingPhoto) return;
    try {
      const image = await pickImage({ aspect: [1, 1], maxWidth: 800 });
      if (!image) return;
      setUploadingPhoto(true);
      await usersApi.uploadProfileImage(image);
      await refreshUser();
      // Los negocios y chats no cambian, pero por si otra pantalla muestra tu foto.
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch (error) {
      notifyError('No pudimos cambiar tu foto', error instanceof Error ? error.message : 'Inténtalo de nuevo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const preview: Preview | null = !peek
    ? null
    : savedPreview(
        monthClaims(allClaims, stripNow).map((c) => ({ claim: c, saved: savedIn(c), at: claimDate(c) })),
        new Intl.DateTimeFormat('es-CO', { month: 'long' }).format(new Date(stripNow)),
      );
  const owner = peek
    ? {
        label: 'Ver tus QR en Mis salidas',
        onPress: () => {
          setPeek(null);
          router.push('/salidas');
        },
      }
    : undefined;

  return (
    <View style={styles.screen}>
      <ScreenGlow />
      <ScrollView style={styles.scroll} contentContainerStyle={[styles.content, { paddingTop: insets.top + 18 }]}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Cambiar foto de perfil" onPress={() => void changePhoto()} style={styles.avatarButton}>
          <Avatar uri={user.profile_picture_url} name={user.name} size={64} />
          <View style={styles.avatarBadge}>{uploadingPhoto ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="camera" size={13} color="#fff" />}</View>
        </Pressable>
        <View style={styles.headerInfo}>
          <Text style={styles.name} numberOfLines={1}>
            {user.name}
          </Text>
          <Text style={styles.contact} numberOfLines={1}>
            {user.phone || user.email}
          </Text>
        </View>
      </View>

      <AsiSaleSheet preview={preview} onClose={() => setPeek(null)} owner={owner} />

      <View style={styles.section}>
        <Text style={styles.eyebrow} accessibilityRole="header">
          LO TUYO
        </Text>
        <View style={styles.tiles}>
          {/* Mis salidas y Mis citas en una sola (2026-11-23). */}
          <Tile
            icon="qr-code-outline"
            title={FEATURES.agenda ? 'Mis salidas y citas' : 'Mis salidas'}
            sub={[month.outings ? `${month.outings} salidas este mes${month.saved ? ` · ${formatPesos(month.saved)} ahorrados` : ''}` : null, FEATURES.agenda && comingAppts ? `Citas: ${apptSub}` : null].filter(Boolean).join(' · ') || 'Nada este mes'}
            onPress={() => (month.saved && !comingAppts ? setPeek({ kind: 'saved' }) : router.push('/salidas'))}
          />
          <Tile icon="heart-outline" title="Negocios que sigues" sub={favCount ? `${favCount} · lo que publican` : 'Ninguno todavía'} onPress={() => router.push('/favorites')} />
          <Tile icon="shield-checkmark-outline" title="Lo que Agent sabe" sub="Y lo que nunca guarda" onPress={() => router.push('/agent/privacy')} />
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.eyebrow} accessibilityRole="header">
          AJUSTES
        </Text>
        <View style={styles.group}>
          <View style={styles.row}>
            <View style={styles.rowIcon}>
              <Ionicons name="analytics-outline" size={19} color={colors.muted} />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowLabel}>Medición anónima de uso</Text>
              <Text style={styles.rowSub}>Ayuda a mejorar Empre sin identificarte</Text>
            </View>
            <Switch
              value={analyticsOn}
              onValueChange={(on) => {
                setAnalyticsOn(on);
                void setAnalyticsEnabled(on);
              }}
              trackColor={{ true: colors.verified, false: colors.line }}
              thumbColor="#fff"
              accessibilityLabel="Medición anónima de uso"
            />
          </View>
          {user.email_verified === false && user.has_password !== false ? (
            <MenuRow icon="mail-unread-outline" label="Verifica tu correo" sub="Para recuperar tu cuenta si olvidas la contraseña" onPress={() => router.push('/verify-email')} />
          ) : null}
          <InterestsRow />
          <MenuRow icon="map-outline" label="Cómo usar el mapa" onPress={() => router.push({ pathname: '/map', params: { guide: '1' } })} />
          {user.role === 'admin' ? <MenuRow icon="settings-outline" label="Panel de administración" onPress={() => router.push('/admin')} /> : null}
          <MenuRow icon="shield-checkmark-outline" label="Política de tratamiento de datos" onPress={() => openLegal('privacy')} />
          <MenuRow icon="document-text-outline" label="Términos y condiciones" onPress={() => openLegal('terms')} />
          <MenuRow danger icon="log-out-outline" label="Cerrar sesión" onPress={() => void signOut()} />
          <MenuRow danger icon="trash-outline" label="Eliminar mi cuenta" onPress={() => router.push('/delete-account')} />
        </View>
        {version ? <Text style={styles.version}>Empre · versión {version}</Text> : null}
      </View>
      </ScrollView>
    </View>
  );
}

/**
 * «Para ti» aprende de lo que buscas y miras, solo en este teléfono. Aquí se ve qué cree que te interesa y se puede
 * borrar; se confirma en la misma fila (sin ventanas), porque no se puede deshacer.
 */
function InterestsRow() {
  const signals = useInterestSignals();
  const [asking, setAsking] = useState(false);
  const [cleared, setCleared] = useState(false);
  const [now] = useState(() => Date.now());
  const top = [...myInterests(signals, now)]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([k]) => ART_LABEL[k].toLowerCase());
  const liked = top.join(' y ');
  const sub = cleared && !signals.length ? 'Borrado: «Para ti» empieza de cero' : `${liked ? liked.charAt(0).toLocaleUpperCase('es') + liked.slice(1) : 'Aún nada'} · solo en este teléfono`;
  return (
    <View style={styles.rowLine}>
      <View style={styles.row}>
        <View style={styles.rowIcon}>
          <Ionicons name="search-outline" size={19} color={colors.muted} />
        </View>
        <View style={styles.rowText}>
          <Text style={styles.rowLabel}>Lo que te interesa</Text>
          <Text style={styles.rowSub}>{sub}</Text>
        </View>
        {signals.length && !asking ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Borrar lo que te interesa" onPress={() => setAsking(true)} hitSlop={6} style={styles.clearBtn}>
            <Text style={styles.clearText}>Borrar</Text>
          </Pressable>
        ) : null}
      </View>
      {asking ? (
        <View style={styles.confirm} accessibilityLiveRegion="polite">
          <Text style={styles.confirmText}>Se borra lo que buscaste y miraste. No se puede deshacer.</Text>
          <View style={styles.confirmBtns}>
            <Pressable accessibilityRole="button" onPress={() => setAsking(false)} style={[styles.confirmBtn, styles.confirmKeep]}>
              <Text style={styles.confirmKeepText}>Cancelar</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sí, borrar lo que te interesa"
              onPress={() => {
                void clearInterests();
                setAsking(false);
                setCleared(true);
              }}
              style={[styles.confirmBtn, styles.confirmGo]}
            >
              <Text style={styles.confirmGoText}>Borrar</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function MenuRow({ icon, label, sub, onPress, first, danger }: { icon: keyof typeof Ionicons.glyphMap; label: string; sub?: string; onPress: () => void; first?: boolean; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, !first && styles.rowLine, pressed && { opacity: 0.8 }]}>
      <View style={[styles.rowIcon, danger && { backgroundColor: colors.primarySoft }]}>
        <Ionicons name={icon} size={19} color={danger ? colors.danger : colors.muted} />
      </View>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, danger && { color: colors.danger }]}>{label}</Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      {danger ? null : <Ionicons name="chevron-forward" size={18} color={colors.placeholder} />}
    </Pressable>
  );
}

/** Una tarjeta de «Lo tuyo»: las cuatro iguales, el título en una línea y el número en la línea gris. */
function Tile({ icon, title, sub, onPress }: { icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${sub}`} onPress={onPress} style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}>
      <Ionicons name={icon} size={18} color={colors.ink} />
      <Text style={styles.tileTitle} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
      <Text style={styles.tileSub} numberOfLines={2} maxFontSizeMultiplier={1.3}>{sub}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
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
  totalRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, alignSelf: 'flex-start', minHeight: 44 },
  totalValue: { ...typeScale.figure, color: colors.finance },
  totalLabel: { ...typeScale.body, color: colors.muted },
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
