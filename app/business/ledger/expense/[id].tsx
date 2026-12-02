import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@/components/Icon';
import { ledgerApi, type InventoryItem } from '@/api/ledger';
import { DoneMark, FLOW_SETTLE_MS, FlowHeader, Pop, useFlowBack, useFlowStep } from '@/components/ledger/Flow';
import { AmountField, Chip, LedgerReceipt, PartyPicker, type PartyChoice } from '@/components/ledger/parts';
import { PayDeck } from '@/components/ledger/PayDeck';
import { fmtQty, normalize, packToUnits } from '@/lib/inventory';
import { categoryLabel, EXPENSE_CATEGORIES, formatPesos, METHOD_LABEL, newClientId, type PayMethod } from '@/lib/ledger';
import { queueExpense, queueVoid } from '@/ledger/ledgerStore';
import { colors, fonts, radius, softShadow, spacing } from '@/theme';

const PAY_ALL: PayMethod[] = ['cash', 'transfer', 'card', 'credit'];
const PANES = ['what', 'pay', 'done'] as const;

/** Un producto o insumo que se compró. Los textos son lo que el dueño escribe; se convierten al guardar. */
interface BuyLine {
  item: InventoryItem;
  qty: string;
  cost: string;
  /** Compró en pacas/bultos: la cantidad son pacas y el costo es el de la paca. */
  pack: boolean;
}

const num = (t: string) => Number(t.replace(/\./g, '').replace(',', '.'));

/** Resultado de una línea en unidades y costo por unidad (null si está incompleta). */
function lineUnits(l: BuyLine): { qty: number; unitCost: number } | null {
  const q = num(l.qty);
  const c = num(l.cost);
  if (!(q > 0) || !Number.isFinite(c) || c < 0) return null;
  if (l.pack) return l.item.pack_size ? packToUnits(q, l.item.pack_size, c) : null;
  return { qty: q, unitCost: Math.round(c) };
}

/**
 * Registrar un gasto, con las mismas tres etapas y el mismo movimiento que una venta:
 * 1 · Qué compraste o pagaste: el tipo de gasto y, si es mercancía, lo que entró al inventario.
 * 2 · Cuánto y cómo: el mazo de pago (sale de tu caja, de tu cuenta o queda a crédito).
 * 3 · Listo: el visto, el comprobante, «Nuevo gasto» o volver.
 */
export default function NewExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entityId = id ?? '';
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [pane, setPane] = useState<'what' | 'pay'>('what');

  const inv = useQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), enabled: Boolean(entityId), staleTime: 60_000 });
  const [buy, setBuy] = useState<BuyLine[]>([]);
  const [find, setFind] = useState('');
  const [manual, setManual] = useState<number | null>(null);
  const [category, setCategory] = useState('mercancia');
  // Lo comprado solo cuenta en «mercancía»: si cambia a otro tipo, las líneas se guardan por si vuelve, pero no suman
  // al monto ni frenan el paso (antes quedaban ocultas y bloqueaban «Seguir» con un error que no se podía corregir).
  const activeBuy = category === 'mercancia' ? buy : [];
  const done = activeBuy.map(lineUnits).filter((x): x is { qty: number; unitCost: number } => x !== null);
  const linesTotal = done.reduce((t, x) => t + Math.round(x.qty * x.unitCost), 0);
  const amount = manual ?? linesTotal;
  const setAmount = (n: number) => setManual(n);

  const matches = useMemo(() => {
    const q = normalize(find);
    if (!q) return [];
    return (inv.data?.items ?? []).filter((i) => !i.is_service && !buy.some((b) => b.item.ref === i.ref) && normalize(i.name).includes(q)).slice(0, 6);
  }, [find, inv.data, buy]);

  const lowSupplies = useMemo(
    () => (inv.data?.items ?? []).filter((i) => !i.is_service && (i.status === 'low' || i.status === 'out') && !buy.some((b) => b.item.ref === i.ref)).slice(0, 6),
    [inv.data, buy],
  );

  const addLine = (item: InventoryItem) => {
    setBuy((l) => [...l, { item, qty: item.last_purchase ? String(item.last_purchase) : '', cost: item.cost ? String(item.cost) : '', pack: false }]);
    setFind('');
    setManual(null);
  };
  const patchLine = (ref: string, p: Partial<BuyLine>) => {
    setBuy((l) => l.map((x) => (x.item.ref === ref ? { ...x, ...p } : x)));
    setManual(null);
  };

  const [method, setMethod] = useState<PayMethod>('cash');
  const [supplier, setSupplier] = useState<PartyChoice | null>(null);
  const [note, setNote] = useState('');
  const [editAmount, setEditAmount] = useState(false);
  const [saved, setSaved] = useState<{ clientId: string; amount: number; text: string; voided: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { shown, style: flowStyle } = useFlowStep<(typeof PANES)[number]>(saved ? 'done' : pane, PANES);
  // El campo del monto llega cuando el paso ya entró: enfocarlo a mitad del movimiento corre la pantalla de lado.
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  const reset = () => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    setManual(null);
    setBuy([]);
    setFind('');
    setCategory('mercancia');
    setMethod('cash');
    setSupplier(null);
    setNote('');
    setEditAmount(false);
    setSaved(null);
    setPane('what');
    setError(null);
  };

  const save = () => {
    if (saved) {
      reset();
      return;
    }
    if (activeBuy.some((b) => lineUnits(b) === null)) return setError('Completa la cantidad y el costo de cada producto, o quítalo.');
    if (amount <= 0) return setError('Escribe cuánto fue el gasto.');
    if (method === 'credit' && !supplier) return setError('Una compra a crédito necesita el proveedor.');
    const clientId = newClientId();
    queueExpense(entityId, {
      client_id: clientId,
      amount,
      category,
      method,
      party_id: supplier?.id,
      note: note.trim() || undefined,
      lines:
        activeBuy.length > 0
          ? activeBuy.map((b) => {
              const u = lineUnits(b) as { qty: number; unitCost: number };
              return b.item.kind === 'supply'
                ? { stock_item_id: b.item.ref, name: b.item.name, qty: u.qty, unit_cost: u.unitCost }
                : { item_id: b.item.item_id ?? b.item.ref, name: b.item.name, qty: u.qty, unit_cost: u.unitCost };
            })
          : undefined,
    });
    setError(null);
    const mText = method === 'credit' ? `A crédito${supplier ? ` · ${supplier.name}` : ''}` : METHOD_LABEL[method];
    setSaved({ clientId, amount, text: `${categoryLabel(category)} · ${mText}`, voided: false });
  };

  const waitingSupplier = method === 'credit' && !supplier;
  const payDisabled = amount <= 0 || waitingSupplier;
  const primaryTitle = amount <= 0 ? 'Escribe cuánto fue' : waitingSupplier ? '¿A quién le debes?' : method === 'credit' ? `Anotar ${formatPesos(amount)} a ${supplier?.name ?? ''}` : `Guardar gasto ${formatPesos(amount)}`;

  const backToWhat = useCallback(() => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    setPane('what');
  }, []);
  useFlowBack(!saved && pane === 'pay' ? backToWhat : null);
  const switchKind = (k: 'sale' | 'expense') => {
    if (k === 'sale') router.replace({ pathname: '/business/ledger/sale/[id]', params: { id: entityId } });
  };
  /** Elegir un tipo de gasto lleva al siguiente paso; en «mercancía» aún puedes anotar qué compraste. */
  const pickCategory = (key: string) => {
    setCategory(key);
    if (key !== 'mercancia') goPay(key);
  };
  /** `forCategory`: el tipo recién tocado, porque el estado aún no se actualizó en este mismo toque. */
  const goPay = (forCategory: string = category) => {
    const lines = forCategory === 'mercancia' ? buy : [];
    if (lines.some((b) => lineUnits(b) === null)) return setError('Completa la cantidad y el costo de cada producto, o quítalo.');
    setError(null);
    const nextAmount = manual ?? lines.map(lineUnits).reduce((t, x) => t + (x ? Math.round(x.qty * x.unitCost) : 0), 0);
    setEditAmount(false);
    if (focusTimer.current) clearTimeout(focusTimer.current);
    if (nextAmount <= 0) focusTimer.current = setTimeout(() => setEditAmount(true), FLOW_SETTLE_MS);
    setPane('pay');
  };
  const stepN = saved ? 3 : pane === 'pay' ? 2 : 1;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FlowHeader title={saved ? 'Listo' : pane === 'pay' ? categoryLabel(category) : 'Nuevo gasto'} step={stepN} steps={3} label={saved ? 'Listo' : pane === 'pay' ? 'Cuánto y cómo' : 'Qué compraste o pagaste'} onBack={!saved && pane === 'pay' ? backToWhat : undefined} kind={!saved && pane === 'what' ? 'expense' : undefined} onKind={switchKind} />
      <Animated.View style={[{ flex: 1 }, flowStyle]}>
        {shown === 'done' && saved ? (
          <ScrollView contentContainerStyle={styles.doneBody}>
            <DoneMark voided={saved.voided} />
            <View style={styles.doneText}>
              <Text style={styles.doneTitle} accessibilityRole="header">
                {saved.voided ? 'Gasto anulado' : 'Gasto registrado'}
              </Text>
              <Text style={styles.doneTotal}>{formatPesos(saved.amount)}</Text>
              <Text style={styles.doneSub}>{saved.text}</Text>
            </View>
            <View style={{ alignSelf: 'stretch' }}>
              <LedgerReceipt
                title={saved.voided ? 'Gasto anulado' : 'Guardado en Finanzas'}
                subtitle={saved.voided ? 'Se revirtió también el inventario' : `${formatPesos(saved.amount)} · ${saved.text}`}
                voided={saved.voided}
                onVoid={() => {
                  queueVoid('expense', entityId, saved.clientId, 'Deshecho al momento');
                  setSaved((prev) => (prev ? { ...prev, voided: true } : null));
                }}
              />
            </View>
          </ScrollView>
        ) : shown === 'pay' ? (
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <View style={{ gap: 10 }}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                ¿Cómo lo pagaste?
              </Text>
              <PayDeck out methods={PAY_ALL} value={method} onChange={(m) => { setMethod(m); if (amount > 0) setEditAmount(false); }} amount={amount} party={supplier?.name} onEdit={() => setEditAmount((v) => !v)} />
              {editAmount ? <AmountField value={amount} onChange={setAmount} autoFocus={amount <= 0} /> : null}
            </View>
            {method === 'credit' ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.label}>Proveedor (lo recordamos)</Text>
                <PartyPicker entityId={entityId} kind="supplier" value={supplier} onChange={setSupplier} />
                {supplier ? <Text style={styles.hintText}>Queda como deuda con {supplier.name}. La ves en Cuentas y la pagas cuando quieras.</Text> : null}
              </View>
            ) : null}
            <TextInput value={note} onChangeText={setNote} placeholder="Agregar una nota (opcional)" placeholderTextColor={colors.placeholder} style={styles.note} maxLength={200} accessibilityLabel="Nota del gasto" />
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            <Text style={styles.question} accessibilityRole="header">
              ¿Qué compraste o pagaste?
            </Text>
            <View style={styles.methods}>
              {EXPENSE_CATEGORIES.map((c) => {
                const on = category === c.key;
                return (
                  <Pressable key={c.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => pickCategory(c.key)} style={[styles.catTile, on && styles.methodOn]}>
                    <Text style={styles.methodText}>{c.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {category === 'mercancia' ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.label}>¿Qué compraste? (opcional)</Text>
                <Text style={styles.hintText}>Si lo anotas, tu inventario sube solo y se actualiza lo que te cuesta cada producto.</Text>
            {lowSupplies.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.eyebrow}>SE ESTÁN ACABANDO</Text>
                <View style={styles.wrap}>
                  {lowSupplies.map((m) => (
                    <Chip key={m.ref} icon="add" label={m.name} selected={false} onPress={() => addLine(m)} />
                  ))}
                </View>
              </View>
            ) : null}
            {buy.map((b) => {
              const u = lineUnits(b);
              return (
                <View key={b.item.ref} style={styles.buyRow}>
                  <View style={styles.buyHead}>
                    <Text style={styles.buyName} numberOfLines={1}>
                      {b.item.name}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Quitar ${b.item.name}`}
                      onPress={() => {
                        if (saved) return;
                        setBuy((l) => l.filter((x) => x.item.ref !== b.item.ref));
                        setManual(null);
                      }}
                      hitSlop={10}
                    >
                      <Ionicons name="close" size={20} color={colors.muted} />
                    </Pressable>
                  </View>
                  <View style={styles.buyInputs}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.tiny}>{b.pack ? 'Pacas' : 'Cantidad'}</Text>
                      <TextInput
                        value={b.qty}
                        editable={!saved}
                        onChangeText={(t) => patchLine(b.item.ref, { qty: t })}
                        keyboardType="decimal-pad"
                        placeholder="0"
                        placeholderTextColor={colors.placeholder}
                        style={styles.buyInput}
                        accessibilityLabel={`Cantidad de ${b.item.name}`}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.tiny}>{b.pack ? 'Costo de la paca' : 'Costo de cada uno'}</Text>
                      <TextInput
                        value={b.cost}
                        editable={!saved}
                        onChangeText={(t) => patchLine(b.item.ref, { cost: t })}
                        keyboardType="number-pad"
                        placeholder="$"
                        placeholderTextColor={colors.placeholder}
                        style={styles.buyInput}
                        accessibilityLabel={`Costo de ${b.item.name}`}
                      />
                    </View>
                  </View>
                  {b.item.pack_size ? (
                    <Chip
                      label={b.pack ? `En pacas de ${b.item.pack_size}` : `Compré en pacas de ${b.item.pack_size}`}
                      selected={b.pack}
                      onPress={() => !saved && patchLine(b.item.ref, { pack: !b.pack, cost: '' })}
                    />
                  ) : null}
                  {u ? <Text style={styles.tiny}>Entran {fmtQty(u.qty)} unidades · {formatPesos(u.unitCost)} c/u</Text> : null}
                </View>
              );
            })}
            <TextInput
              value={find}
              editable={!saved}
              onChangeText={setFind}
              placeholder="Busca un producto o insumo"
              placeholderTextColor={colors.placeholder}
              style={styles.note}
              accessibilityLabel="Buscar lo que compraste"
            />
            {matches.length > 0 ? (
              <View style={styles.wrap}>
                {matches.map((m) => (
                  <Chip key={m.ref} icon="add" label={m.name} selected={false} onPress={() => addLine(m)} />
                ))}
              </View>
            ) : null}
              </View>
            ) : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </ScrollView>
        )}
      </Animated.View>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        {saved ? (
          <>
            <Pressable accessibilityRole="button" onPress={reset} style={styles.primaryBtn}>
              <Text style={styles.primaryBtnText}>Nuevo gasto</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} style={styles.secondaryBtn}>
              <Text style={styles.secondaryBtnText}>Volver a Finanzas</Text>
            </Pressable>
          </>
        ) : pane === 'pay' ? (
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: payDisabled }} disabled={payDisabled} onPress={save} style={[styles.primaryBtn, payDisabled && styles.primaryBtnDisabled]}>
            <Text style={[styles.primaryBtnText, payDisabled && styles.primaryBtnTextDisabled]}>{primaryTitle}</Text>
          </Pressable>
        ) : (
          <Pressable accessibilityRole="button" accessibilityLabel={amount > 0 ? `Seguir con ${formatPesos(amount)}` : 'Seguir'} onPress={() => goPay()} style={[styles.primaryBtn, styles.nextBtn]}>
            <Pop value={amount}>
              <Text style={styles.primaryBtnText}>{amount > 0 ? `Seguir · ${formatPesos(amount)}` : 'Seguir'}</Text>
            </Pop>
            <Ionicons name="arrow-forward" size={18} color={colors.ink} />
          </Pressable>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  question: { fontSize: 22, lineHeight: 26, letterSpacing: -0.4, fontFamily: fonts.display.bold, color: colors.ink },
  sectionTitle: { fontSize: 19, lineHeight: 23, fontFamily: fonts.display.bold, color: colors.ink },
  methods: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  catTile: { width: '48.5%', minHeight: 64, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, borderRadius: 20, backgroundColor: colors.surface, ...softShadow },
  methodOn: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySoft },
  methodText: { textAlign: 'center', fontSize: 13.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  doneBody: { alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingTop: 24, paddingBottom: 24 },
  doneText: { alignItems: 'center', gap: 2 },
  doneTitle: { fontSize: 19, lineHeight: 23, fontFamily: fonts.display.bold, color: colors.ink },
  doneTotal: { fontSize: 40, lineHeight: 46, fontFamily: fonts.display.bold, color: colors.ink, fontVariant: ['tabular-nums'] },
  doneSub: { textAlign: 'center', fontSize: 14.5, lineHeight: 20, fontFamily: fonts.ui.semibold, color: colors.muted },
  secondaryBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.ink },
  nextBtn: { flexDirection: 'row', gap: 8 },
  // Mismas medidas que «Nueva venta»: al cambiar Venta ↔ Gasto la pantalla no salta.
  body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 24, gap: 16 },
  label: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.ink },
  eyebrow: { fontSize: 12, fontFamily: fonts.ui.extrabold, letterSpacing: 0.8, color: colors.faint },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  note: { minHeight: 52, paddingHorizontal: 14, borderRadius: 16, fontSize: 14.5, fontFamily: fonts.ui.medium, color: colors.ink, backgroundColor: colors.surface, ...softShadow },
  hintText: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.ui.medium, color: colors.muted },
  buyRow: { gap: spacing.sm, padding: 14, borderRadius: 20, backgroundColor: colors.surface, ...softShadow },
  buyHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  buyName: { flex: 1, fontSize: 14.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  buyInputs: { flexDirection: 'row', gap: spacing.sm },
  buyInput: { minHeight: 46, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 16, fontFamily: fonts.ui.bold, color: colors.ink, backgroundColor: colors.well },
  tiny: { fontSize: 12.5, fontFamily: fonts.ui.medium, color: colors.muted },
  error: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.danger },
  footer: { gap: 8, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.hairline, backgroundColor: colors.surface },
  primaryBtn: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.brandRef },
  primaryBtnDisabled: { backgroundColor: colors.hairline },
  primaryBtnText: { fontSize: 15.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  primaryBtnTextDisabled: { color: colors.faint },
});
