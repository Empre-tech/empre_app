import { Ionicons } from '@/components/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState, useMemo } from 'react';
import { Linking, Modal, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { entitiesApi } from '@/api/endpoints';
import { ledgerApi, type PartyBalance, type PartyKind } from '@/api/ledger';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FinanceListSkeleton, Stage } from '@/components/finance/FinanceMotion';
import { FinanceTop } from '@/components/finance/Top';
import { AmountField, Chip, MethodChips } from '@/components/ledger/parts';
import { EmpreAICard, ShareRow, StatusCap, SystemGroup, SystemRow, SystemSection } from '@/components/system/parts';
import { cuentasReadings } from '@/lib/empreAI';
import { agingRows } from '@/lib/finance';
import { formatPesos, newClientId, type PayMethod, METHOD_LABEL } from '@/lib/ledger';
import { addOpeningDebt, reduceOpeningDebt, syncOpeningDebts, useFinanceSetup } from '@/ledger/financeSetup';
import { queuePayment } from '@/ledger/ledgerStore';
import { initials } from '@/lib/text';
import { colors, fonts, radius, softShadow, spacing } from '@/theme';
import { KeyboardSheet } from '@/components/KeyboardSheet';
import { contactBlock, noteContact } from '@/lib/contactLog';

type Tone = 'amable' | 'directo';

/** El mensaje sale de plantillas: sin modelo, nunca presiona, y siempre lo revisa quien lo envía. */
function reminderText(p: PartyBalance, business: string, tone: Tone): string {
  const first = p.name.trim().split(/\s+/)[0];
  const from = business ? ` Te escribo de ${business}.` : '';
  return tone === 'amable'
    ? `Hola ${first}, ¿cómo vas?${from} Te recuerdo que quedó pendiente ${formatPesos(p.balance)}. Cuando puedas, me avisas. ¡Gracias!`
    : `Hola ${first}.${from} Tienes pendiente ${formatPesos(p.balance)}. Cuando te quede bien, me cuentas cómo lo arreglamos. Gracias.`;
}

const daysSince = (iso?: string) => (iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)) : null);

async function sendReminder(p: PartyBalance, message: string) {
  const digits = p.phone.replace(/\D/g, '');
  if (digits) {
    const number = digits.length === 10 ? `57${digits}` : digits;
    const url = `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
    try {
      await Linking.openURL(url);
      return;
    } catch {
      // Sin WhatsApp: queda compartir el mensaje por donde se pueda.
    }
  }
  await Share.share({ message });
}

const isLocal = (p: PartyBalance) => p.id.startsWith('local:');
const READING_ICON = { first: 'person-outline', cover: 'wallet-outline' } as const;

/** Cuentas: quién te debe y a quién le debes, cuánto llevan y qué cobrar primero. */
export default function CuentasScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entityId = id ?? '';
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [kind, setKind] = useState<PartyKind>('customer');
  // Las deudas de antes que quedaron en el teléfono suben al servidor al abrir Cuentas.
  useEffect(() => {
    if (!entityId) return;
    void syncOpeningDebts(entityId).then((done) => {
      if (Object.keys(done).length) void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
    });
  }, [entityId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [paying, setPaying] = useState<PartyBalance | null>(null);
  const [adding, setAdding] = useState<PartyKind | null>(null);
  const [reminding, setReminding] = useState<PartyBalance | null>(null);
  const [ruleNote, setRuleNote] = useState<string | null>(null);
  const [tone, setTone] = useState<Tone>('amable');
  const [draft, setDraft] = useState('');
  const [reminded, setReminded] = useState<string[]>([]);
  const [flash, setFlash] = useState('');
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(''), 6000);
    return () => clearTimeout(t);
  }, [flash]);
  const setup = useFinanceSetup(entityId);

  const customers = useQuery({ queryKey: ['ledger', entityId, 'parties', 'customer', 'owing'], queryFn: () => ledgerApi.parties(entityId, { kind: 'customer', owing: '1' }), enabled: Boolean(entityId) });
  const suppliers = useQuery({ queryKey: ['ledger', entityId, 'parties', 'supplier', 'owing'], queryFn: () => ledgerApi.parties(entityId, { kind: 'supplier', owing: '1' }), enabled: Boolean(entityId) });
  const merged = (server: PartyBalance[] | undefined, k: PartyKind) =>
    [...(server ?? []), ...setup.debts.filter((d) => d.kind === k).map((d) => ({ id: d.id, kind: k, name: d.name, phone: d.phone, balance: d.amount, oldest_at: d.at, undated: true }) as PartyBalance)].sort((a, b) => (a.oldest_at ?? '9').localeCompare(b.oldest_at ?? '9'));
  const owedToYou = useMemo(() => merged(customers.data, 'customer'), [customers.data, setup.debts]); // eslint-disable-line react-hooks/exhaustive-deps
  const youOwe = useMemo(() => merged(suppliers.data, 'supplier'), [suppliers.data, setup.debts]); // eslint-disable-line react-hooks/exhaustive-deps
  const isCustomer = kind === 'customer';
  const rows = isCustomer ? owedToYou : youOwe;
  const owedTotal = owedToYou.reduce((s, p) => s + p.balance, 0);
  const oweTotal = youOwe.reduce((s, p) => s + p.balance, 0);
  // «Qué cobrar primero» solo tiene sentido con dos o más deudores (2026-12-02).
  const readings = owedToYou.length >= 2 ? cuentasReadings(owedToYou, oweTotal) : [];
  const aging = agingRows(rows);
  const agingTop = Math.max(1, ...aging.map((x) => x.total));
  const loading = customers.isLoading || suppliers.isLoading;
  const failed = (customers.isError && !customers.data) || (suppliers.isError && !suppliers.data);
  const nothing = owedToYou.length === 0 && youOwe.length === 0;
  const business = useQuery({ queryKey: ['entity', entityId], queryFn: () => entitiesApi.get(entityId), enabled: Boolean(entityId), staleTime: 5 * 60_000 });
  const openRemind = (p: PartyBalance) => {
    setTone('amable');
    setDraft(reminderText(p, business.data?.name ?? '', 'amable'));
    setReminding(p);
  };
  const reload = () => {
    void customers.refetch();
    void suppliers.refetch();
  };

  return (
    <View style={styles.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.body, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 110 }]} refreshControl={<RefreshControl refreshing={customers.isRefetching} onRefresh={reload} />}>
        <FinanceTop entityId={entityId} space="cuentas" title="Quién debe a quién" />
        {loading ? (
          <FinanceListSkeleton rows={4} withSummary />
        ) : failed ? (
          <EmptyState icon="cloud-offline-outline" title="No pudimos cargar tus cuentas" body="Revisa tu conexión e inténtalo de nuevo." action={{ title: 'Reintentar', onPress: reload }} />
        ) : nothing ? (
          <Stage step={0}>
            <EmpreAICard title="Empieza con lo que ya existe">
              <Text style={styles.plain}>Si alguien te debe de antes de usar Empre, anótalo. Así no se te olvida ni se mezcla con lo nuevo.</Text>
            </EmpreAICard>
            <SystemGroup>
              <SystemRow first icon="add-outline" title="Anotar a alguien que te debe" sub="Un nombre y cuánto" onPress={() => setAdding('customer')} />
              <SystemRow icon="car-outline" title="Anotar a quién le debes" sub="Un proveedor y cuánto" onPress={() => setAdding('supplier')} />
            </SystemGroup>
          </Stage>
        ) : (
          <>
            <Stage step={0}>
              <View style={styles.sides}>
                {(
                  [
                    ['customer', 'Te deben', owedTotal],
                    ['supplier', 'Debes', oweTotal],
                  ] as const
                ).map(([k, label, total]) => {
                  const on = kind === k;
                  return (
                    <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setKind(k)} style={[styles.side, on && styles.sideOn]}>
                      <Text style={styles.sideLabel}>{label}</Text>
                      <Text style={styles.sideValue} numberOfLines={1} adjustsFontSizeToFit>
                        {total > 0 ? formatPesos(total) : 'Nada'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Stage>

            {readings.length > 0 ? (
              <Stage step={1}>
                <EmpreAICard title="Qué cobrar primero">
                  <View>
                    {readings.map((r, i) => (
                      <SystemRow key={r.kind} first={i === 0} icon={READING_ICON[r.kind]} title={r.title} sub={r.sub} />
                    ))}
                  </View>
                </EmpreAICard>
              </Stage>
            ) : null}

            <Stage step={2}>
              <SystemSection title={isCustomer ? 'Quién te debe' : 'A quién le debes'}>
              <SystemGroup>
                {rows.length === 0 ? <Text style={styles.none}>{isCustomer ? 'Nadie te debe nada.' : 'No le debes a ningún proveedor.'}</Text> : null}
                {rows.map((item, index) => {
                  const days = daysSince(item.oldest_at);
                  const when = isLocal(item) || item.undated ? 'De antes de Empre' : reminded.includes(item.id) ? 'Le recordaste hoy por WhatsApp' : days === null ? '' : days === 0 ? 'Desde hoy' : `Hace ${days} ${days === 1 ? 'día' : 'días'}`;
                  return (
                    <View key={item.id} style={[styles.party, index > 0 && styles.partyLine]}>
                      <View style={styles.partyHead}>
                        <View style={styles.rowIcon}>
                          <Text style={styles.rowIni}>{initials(item.name)}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.rowName} numberOfLines={1}>
                            {item.name} · {formatPesos(item.balance)}
                          </Text>
                          {when ? (
                            <Text style={styles.rowHint} numberOfLines={2}>
                              {when}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                      <View style={styles.partyActions}>
                        {isCustomer ? (
                          <Pressable accessibilityRole="button" accessibilityLabel={`Recordarle a ${item.name} por WhatsApp`} onPress={() => openRemind(item)} style={styles.partyBtn}>
                            <Ionicons name="logo-whatsapp" size={16} color={colors.ink} />
                            <Text style={styles.partyBtnText}>Recordar</Text>
                          </Pressable>
                        ) : null}
                        {/* La acción principal en verde: es plata que entra (o una deuda que baja). */}
                        <Pressable accessibilityRole="button" accessibilityLabel={isCustomer ? `${item.name} ya me pagó` : `Abonarle a ${item.name}`} onPress={() => setPaying(item)} style={[styles.partyBtn, styles.partyBtnMain]}>
                          <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                          <Text style={[styles.partyBtnText, { color: '#FFFFFF' }]}>{isCustomer ? 'Ya me pagó' : 'Abonar'}</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </SystemGroup>
            </SystemSection>
            </Stage>

            {isCustomer && rows.length >= 2 ? (
              <Stage step={3}>
                <SystemSection title="Cuánto llevan">
                  <SystemGroup>
                    {aging.map((x, i) => (
                      <ShareRow key={x.key} first={i === 0} label={x.label} value={x.total > 0 ? formatPesos(x.total) : 'Nadie'} share={(x.total / agingTop) * 100} />
                    ))}
                  </SystemGroup>
                </SystemSection>
              </Stage>
            ) : null}

            <Stage step={4}>
              <SystemGroup>
                <SystemRow first icon="add-outline" title={isCustomer ? 'Anotar a alguien que te debe' : 'Anotar a quién le debes'} sub="De antes de usar Empre. Las ventas fiadas llegan solas" onPress={() => setAdding(kind)} />
              </SystemGroup>
            </Stage>
          </>
        )}
      </ScrollView>
      <StatusCap />

      {flash ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${flash} Toca para cerrar`} onPress={() => setFlash('')} style={[styles.flashBox, { bottom: insets.bottom + 92 }]}>
          <Text style={styles.flash} accessibilityLiveRegion="polite">
            {flash}
          </Text>
        </Pressable>
      ) : null}

      <PaySheet
        party={paying}
        onClose={() => setPaying(null)}
        onSave={async (amount, method) => {
          if (!paying) return;
          // Respuesta clara (2026-12-02): quién pagó y cuánto; si saldó, sale de la lista.
          const first = paying.name.split(/\s+/)[0];
          const all = amount >= paying.balance;
          const said = all ? `✓ ${first} te pagó ${formatPesos(amount)}. Ya no te debe.` : `✓ ${first} abonó ${formatPesos(amount)}. Le quedan ${formatPesos(paying.balance - amount)}.`;
          // Una deuda de antes que aún no llegó al servidor se manda primero, para que el saldo quede en un solo lugar.
          // Lo pagado de una deuda de antes de Empre no suma en «Te entró» (usuario, 2026-12-02): no es plata de hoy.
          const old = isLocal(paying) || Boolean(paying.undated);
          const partyId = isLocal(paying) ? (await syncOpeningDebts(entityId))[paying.id] : paying.id;
          if (partyId) {
            queuePayment(entityId, { client_id: newClientId(), party_id: partyId, amount, method });
            setFlash(old ? `${said} Era de antes de Empre: no suma en «Te entró».` : `${said} Suma en «Te entró» de hoy · ${METHOD_LABEL[method]}`);
          } else {
            reduceOpeningDebt(entityId, paying.id, amount);
            setFlash(`${said} Era de antes de Empre: no suma en «Te entró».`);
          }
          setPaying(null);
          // El saldo se actualiza cuando el abono llega al servidor (la cola invalida esta consulta).
          void qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] });
        }}
      />
      <Modal visible={Boolean(reminding)} transparent animationType="slide" onRequestClose={() => setReminding(null)}>
        <KeyboardSheet style={styles.backdrop}>
          <Pressable style={{ flex: 1 }} onPress={() => setReminding(null)} accessibilityLabel="Cerrar" />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Text style={styles.sheetTitle}>Recordarle a {reminding?.name.split(/\s+/)[0]}</Text>
            <View style={styles.tabsInline}>
              {(['amable', 'directo'] as const).map((k) => (
                <Chip
                  key={k}
                  label={k === 'amable' ? 'Amable' : 'Directo'}
                  selected={tone === k}
                  onPress={() => {
                    setTone(k);
                    if (reminding) setDraft(reminderText(reminding, business.data?.name ?? '', k));
                  }}
                />
              ))}
            </View>
            <TextInput value={draft} onChangeText={setDraft} multiline style={[styles.input, styles.msg]} accessibilityLabel="Mensaje del recordatorio. Puedes cambiarlo" />
            <Button
              title="Abrir WhatsApp con este mensaje"
              disabled={!draft.trim()}
              onPress={async () => {
                if (!reminding) return;
                // Un cobro: horario de la Ley 2300 y una vez al día por persona.
                const block = await contactBlock(entityId, reminding.id);
                setRuleNote(block);
                if (block) return;
                void sendReminder(reminding, draft.trim());
                void noteContact(entityId, reminding.id);
                setReminded((r) => [...r, reminding.id]);
                setReminding(null);
              }}
            />
            {ruleNote ? <Text style={[styles.sheetMeta, { color: colors.danger }]}>{ruleNote}</Text> : null}
            <Text style={styles.sheetMeta}>Lo envías tú. Empre no le escribe a nadie por su cuenta.</Text>
          </View>
        </KeyboardSheet>
      </Modal>
      <NoteSheet
        key={adding ?? 'closed'}
        kind={adding}
        onClose={() => setAdding(null)}
        onSave={(k, name, amount, phone) => {
          void addOpeningDebt(entityId, { kind: k, name, amount, phone }).then(() => qc.invalidateQueries({ queryKey: ['ledger', entityId, 'parties'] }));
          setKind(k);
          setAdding(null);
        }}
      />
    </View>
  );
}

function PaySheet({ party, onClose, onSave }: { party: PartyBalance | null; onClose: () => void; onSave: (amount: number, method: PayMethod) => void }) {
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [error, setError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const isCustomer = party?.kind !== 'supplier';
  useEffect(() => {
    if (party) {
      setAmount(party.balance);
      setMethod('cash');
      setError(null);
    }
  }, [party]);

  return (
    <Modal visible={Boolean(party)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSheet style={styles.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Cerrar" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={styles.sheetTitle}>{isCustomer ? `${party?.name ?? ''} te pagó` : `Le pagaste a ${party?.name ?? ''}`}</Text>
          <Text style={styles.sheetMeta}>{isCustomer ? 'Debe' : 'Le debes'} {formatPesos(party?.balance ?? 0)}</Text>
          <AmountField value={amount} onChange={setAmount} autoFocus />
          <MethodChips value={method} onChange={setMethod} noCredit />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Button
            title={party && amount >= party.balance ? 'Marcar como pagado' : 'Registrar abono'}
            onPress={() => {
              if (amount <= 0) return setError('Escribe cuánto abonó.');
              if (party && amount > party.balance) return setError(`No puede ser más de lo que se debe (${formatPesos(party.balance)}).`);
              onSave(amount, method);
            }}
          />
        </View>
      </KeyboardSheet>
    </Modal>
  );
}

/** Una deuda de antes de usar Empre: es una nota en este teléfono, no una venta. */
function NoteSheet({ kind, onClose, onSave }: { kind: PartyKind | null; onClose: () => void; onSave: (kind: PartyKind, name: string, amount: number, phone: string) => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState(0);
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={Boolean(kind)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardSheet style={styles.backdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityLabel="Cerrar" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={styles.sheetTitle}>{kind === 'customer' ? '¿Quién te debe?' : '¿A quién le debes?'}</Text>
          <TextInput value={name} onChangeText={setName} placeholder="Nombre" placeholderTextColor={colors.placeholder} style={styles.input} autoFocus autoCapitalize="words" maxLength={80} accessibilityLabel="Nombre" />
          <AmountField value={amount} onChange={setAmount} />
          {kind === 'customer' ? <TextInput value={phone} onChangeText={setPhone} placeholder="Celular, para recordarle (opcional)" placeholderTextColor={colors.placeholder} style={styles.input} keyboardType="phone-pad" maxLength={20} accessibilityLabel="Celular" /> : null}
          <Button title="Guardar" disabled={!name.trim() || amount <= 0} onPress={() => kind && onSave(kind, name.trim(), amount, phone.trim())} />
          <Text style={styles.sheetMeta}>Se guarda en este teléfono y no suma en tus ventas.</Text>
        </View>
      </KeyboardSheet>
    </Modal>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, gap: 24 },
  plain: { fontSize: 14.5, lineHeight: 20, fontFamily: fonts.ui.semibold, color: colors.muted },
  sides: { flexDirection: 'row', gap: 8 },
  side: { flex: 1, minWidth: 0, minHeight: 92, justifyContent: 'center', gap: 2, padding: 14, borderRadius: 20, backgroundColor: colors.surface, ...softShadow },
  // Tarjeta elegida: borde oscuro, sin el rosado de alerta (es plata a favor).
  sideOn: { borderWidth: 2, borderColor: colors.ink },
  sideLabel: { fontSize: 12.5, fontFamily: fonts.ui.bold, color: colors.muted },
  sideValue: { fontSize: 28, lineHeight: 32, fontFamily: fonts.display.bold, color: colors.ink, fontVariant: ['tabular-nums'] },
  none: { minHeight: 58, paddingVertical: 18, fontSize: 14.5, fontFamily: fonts.ui.semibold, color: colors.muted },
  party: { gap: 10, paddingVertical: 12 },
  partyLine: { borderTopWidth: 1, borderTopColor: colors.selectedSoft },
  partyHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  partyActions: { flexDirection: 'row', gap: 8 },
  partyBtn: { flex: 1, minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface },
  partyBtnMain: { borderColor: colors.finance, backgroundColor: colors.finance },
  partyBtnText: { fontSize: 13, fontFamily: fonts.ui.extrabold, color: colors.ink },
  // El aviso flota sobre el botón Empre: antes quedaba tapado abajo.
  flashBox: { position: 'absolute', left: 16, right: 16, padding: 14, borderRadius: 16, backgroundColor: colors.financeSoft, borderWidth: 1, borderColor: colors.finance, ...softShadow },
  flash: { fontSize: 14, lineHeight: 19, fontFamily: fonts.ui.semibold, color: colors.ink },
  tabsInline: { flexDirection: 'row', gap: spacing.sm },
  msg: { minHeight: 110, paddingTop: spacing.sm, textAlignVertical: 'top' },
  screen: { flex: 1, backgroundColor: colors.bg },
  rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.selectedSoft, alignItems: 'center', justifyContent: 'center' },
  rowIni: { fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.ink },
  rowName: { fontSize: 14.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  rowHint: { fontSize: 12.5, lineHeight: 17, fontFamily: fonts.ui.semibold, color: colors.muted },
  backdrop: { flex: 1, backgroundColor: 'rgba(22,35,58,0.45)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  sheetTitle: { fontSize: 18, fontFamily: fonts.display.bold, color: colors.ink },
  sheetMeta: { fontSize: 14, fontFamily: fonts.ui.medium, color: colors.muted },
  input: { minHeight: 50, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.lg, paddingHorizontal: spacing.md, fontSize: 16, fontFamily: fonts.ui.medium, color: colors.ink, backgroundColor: colors.surface },
  error: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.danger },
});
