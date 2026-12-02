import { Ionicons } from '@/components/Icon';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { PartyBalance } from '@/api/ledger';
import { phoneProblem } from '@/lib/customerMessages';
import { colors, fonts, radius, spacing, typeScale } from '@/theme';
import { fold, knownCustomer, type OrderDraftLine } from './orderDraft';

const qtyText = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',');

/**
 * La revisión antes de agregar (2026-11-29): por cliente, con «cliente nuevo» y su celular (opcional, para avisarle
 * cuando llegue), y cada renglón con − y + o la × para quitarlo.
 */
export function OrderReview({
  drafts,
  setDrafts,
  customers,
  phones,
  setPhones,
}: {
  drafts: OrderDraftLine[];
  setDrafts: (fn: (d: OrderDraftLine[]) => OrderDraftLine[]) => void;
  customers: PartyBalance[];
  phones: Record<string, string>;
  setPhones: (fn: (p: Record<string, string>) => Record<string, string>) => void;
}) {
  const groups: { key: string; name: string | null; lines: OrderDraftLine[] }[] = [];
  for (const d of drafts) {
    const k = d.customer ? fold(d.customer) : '';
    const g = groups.find((x) => x.key === k);
    if (g) g.lines.push(d);
    else groups.push({ key: k, name: d.customer, lines: [d] });
  }
  const bump = (key: string, by: number) => setDrafts((l) => l.map((x) => (x.key === key ? { ...x, qty: Math.max(1, x.qty + by) } : x)));
  return (
    <View style={{ gap: spacing.md }}>
      {groups.map((g) => {
        const known = knownCustomer(customers, g.name);
        const isNew = Boolean(g.name) && !known;
        const phone = phones[g.key] ?? '';
        return (
          <View key={g.key || 'none'} style={styles.group}>
            <View style={styles.head}>
              <Ionicons name="person-circle-outline" size={20} color={colors.ink} />
              <Text style={styles.who} numberOfLines={1}>
                {g.name ?? 'Sin cliente'}
              </Text>
              {isNew ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>Cliente nuevo</Text>
                </View>
              ) : null}
            </View>
            {isNew ? (
              <View style={{ gap: 4 }}>
                <TextInput
                  value={phone}
                  onChangeText={(v) => setPhones((p) => ({ ...p, [g.key]: v }))}
                  placeholder={`Celular de ${(g.name ?? '').split(' ')[0]} (opcional)`}
                  placeholderTextColor={colors.placeholder}
                  keyboardType="phone-pad"
                  maxLength={20}
                  style={styles.input}
                  accessibilityLabel={`Celular de ${g.name}`}
                />
                <Text style={styles.hint}>{phone.trim() ? (phoneProblem(phone) ?? 'Le podrás avisar por WhatsApp cuando llegue.') : 'Con su celular le avisas por WhatsApp cuando llegue.'}</Text>
              </View>
            ) : null}
            {g.lines.map((d) => (
              <View key={d.key} style={styles.row}>
                <Pressable accessibilityRole="button" accessibilityLabel="Uno menos" onPress={() => bump(d.key, -1)} hitSlop={6} style={styles.step}>
                  <Ionicons name="remove" size={16} color={colors.ink} />
                </Pressable>
                <Text style={styles.qty}>{qtyText(d.qty)}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Uno más" onPress={() => bump(d.key, 1)} hitSlop={6} style={styles.step}>
                  <Ionicons name="add" size={16} color={colors.ink} />
                </Pressable>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.name} numberOfLines={2}>
                    {d.name}
                  </Text>
                  <Text style={styles.hint}>{d.itemId ? 'De tu inventario' : 'No está en tu inventario'}</Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${d.name}`} onPress={() => setDrafts((l) => l.filter((x) => x.key !== d.key))} hitSlop={10}>
                  <Ionicons name="close" size={18} color={colors.muted} />
                </Pressable>
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm, padding: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  who: { ...typeScale.title, flexShrink: 1, color: colors.ink },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.sand },
  badgeText: { ...typeScale.label, color: colors.ink },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, ...typeScale.body, color: colors.ink },
  hint: { ...typeScale.label, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.selectedSoft },
  step: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  qty: { ...typeScale.title, minWidth: 22, textAlign: 'center', color: colors.ink },
  name: { ...typeScale.body, fontFamily: fonts.ui.semibold, color: colors.ink },
});
