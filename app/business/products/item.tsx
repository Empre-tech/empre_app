import { Ionicons } from '@/components/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { catalogApi } from '@/api/catalog';
import { entitiesApi } from '@/api/endpoints';
import { ledgerApi, type InventoryItem, type StockMode } from '@/api/ledger';
import { useAudienceEnabled, useEntitySections, type SectionPick } from '@/api/sections';
import { Button } from '@/components/Button';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { PhotoGuide } from '@/components/catalog/PhotoGuide';
import { ProductPhotos, readyIds, slotsFrom, type PhotoSlot } from '@/components/catalog/ProductPhotos';
import { ReadyChecklist } from '@/components/catalog/ReadyChecklist';
import { SectionSheet } from '@/components/catalog/SectionSheet';
import { QuickStockSheet } from '@/components/inventory/QuickStockSheet';
import { SupplyPicker, type NewSupply, type PickerChoice } from '@/components/inventory/SupplyPicker';
import { EXACT_IS_PRO } from '@/components/inventory/TrackModeChips';
import { Chip } from '@/components/ledger/parts';
import { LOCKED_OPACITY, ProTag } from '@/components/pro/ProTag';
import { SubScreenHeader } from '@/components/profile/SubScreenHeader';
import { TextField } from '@/components/TextField';
import { FEATURES } from '@/config';
import { examplesFor } from '@/lib/examples';
import { parseVariantInput, AUDIENCE_OPTIONS, audienceText, catalogCopy, defaultItemKind, parsePriceInput, type ItemKind } from '@/lib/catalog';
import { mediaUrl } from '@/lib/image';
import { fmtQty, itemLine, MODE_LABEL, splitTabs } from '@/lib/inventory';
import { formatPesos, newClientId } from '@/lib/ledger';
import { businessFamily, parseSpoken, starterItems } from '@/lib/family';
import { suggestSection } from '@/lib/sections';
import { groupOf, marginOf, NO_GROUP } from '@/lib/supplies';
import { useEntityPlan } from '@/lib/useProPlan';
import { useKeyboardHeight } from '@/lib/useKeyboardHeight';
import { colors, fonts, radius, spacing } from '@/theme';

const DURATIONS = [15, 30, 45, 60, 90];
const DOT: Record<string, string> = { ok: colors.finance, low: colors.ink, out: colors.danger };

// Cómo se lleva la cuenta: semáforo o cantidad exacta (de Empre Pro). Ya no se ofrece «No llevo».
const TRACK: { mode: StockMode; label: string; hint: string }[] = [
  { mode: 'light', label: 'Semáforo', hint: 'hay · poco · no' },
  { mode: 'exact', label: 'Cuento', hint: 'cuántos hay' },
];

type WizardStep = 'basico' | 'fotos' | 'detalles' | 'tuyo' | 'resumen';

/**
 * La ficha de un producto o servicio. Arriba, lo que ven los clientes (con una vista previa); después, lo que es solo
 * del dueño (costo con su ganancia y cómo lleva la cuenta); y plegado en «Más opciones», lo que usan pocos negocios.
 * Todo se guarda con un botón; los ajustes de existencias de un producto que ya existe se guardan al instante.
 */
export default function ItemScreen() {
  // kind: desde Inventario, «Nuevo servicio» abre la ficha ya como servicio (y «Nuevo producto», como producto).
  const { entityId: rawEntity, itemId, sectionId, sectionName, kind: kindParam } = useLocalSearchParams<{ entityId: string; itemId?: string; sectionId?: string; sectionName?: string; kind?: string }>();
  const entityId = rawEntity ?? '';
  const isNew = !itemId;
  const router = useRouter();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();

  const business = useQuery({ queryKey: ['entity', entityId], queryFn: () => entitiesApi.get(entityId), enabled: Boolean(entityId) });
  const copy = catalogCopy(business.data?.category?.name, business.data?.business_profile);
  // Los ejemplos de las casillas son del negocio (2026-11-29): una barbería ve «Corte clásico»; un fruver, «Aguacate Hass».
  const ex = examplesFor(business.data?.category?.name, business.data?.subcategories?.map((x) => x.name));
  const catalog = useQuery({ queryKey: ['catalog', entityId], queryFn: () => catalogApi.list(entityId), enabled: Boolean(entityId) });
  const inv = useQuery({ queryKey: ['ledger', entityId, 'inventory'], queryFn: () => ledgerApi.inventory(entityId), enabled: Boolean(entityId) && FEATURES.ledger });

  const existing = useMemo(() => (itemId ? (catalog.data ?? []).find((i) => i.id === itemId) ?? null : null), [catalog.data, itemId]);
  const stock: InventoryItem | null = useMemo(() => (itemId ? (inv.data?.items ?? []).find((i) => i.ref === itemId) ?? null : null), [inv.data, itemId]);
  const supplyChoices = useMemo(() => splitTabs(inv.data?.items ?? []).supplies.filter((s) => s.ref !== itemId), [inv.data, itemId]);
  const parent = useMemo(() => (existing?.parent_id ? (catalog.data ?? []).find((i) => i.id === existing.parent_id) ?? null : null), [catalog.data, existing]);
  const variants = useMemo(() => (itemId ? (inv.data?.items ?? []).filter((i) => i.parent_id === itemId) : []), [inv.data, itemId]);
  // Las secciones del negocio (las de su tipo de negocio y las que agregó), con cuántos productos tiene cada una.
  const sectionsQ = useEntitySections(entityId, 'sell');
  const sections = useMemo(() => sectionsQ.data ?? [], [sectionsQ.data]);

  const [kind, setKind] = useState<ItemKind>('product');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [from, setFrom] = useState(false);
  const [section, setSection] = useState<SectionPick | null>(null);
  // Para quién es (ropa, calzado, deporte).
  const audOn = useAudienceEnabled(entityId);
  const [audience, setAudience] = useState<string[]>([]);
  // Fotos (hasta 3): se suben al elegirlas y se guardan con la ficha.
  const [photos, setPhotos] = useState<PhotoSlot[]>([]);
  const [description, setDescription] = useState('');
  const [duration, setDuration] = useState<number | null>(null);
  const [customDuration, setCustomDuration] = useState('');
  const [bookable, setBookable] = useState(false);
  const [cost, setCost] = useState('');
  const [track, setTrack] = useState<StockMode>('light');
  const [initialCount, setInitialCount] = useState('');
  const [alsoSupply, setAlsoSupply] = useState(false);
  const [recipe, setRecipe] = useState<Record<string, string>>({});
  const [newVariant, setNewVariant] = useState('');
  // Cuántos hay de la variante nueva, en la misma fila (2026-11-24). Contar exacto es de Pro; en Base queda «Hay».
  const [newVariantQty, setNewVariantQty] = useState('');
  const [addingVariant, setAddingVariant] = useState(false);
  // Insumos nuevos elegidos aquí: se crean recién al guardar (si cancelas, no queda nada suelto).
  const [pendingSupplies, setPendingSupplies] = useState<NewSupply[]>([]);
  const [picker, setPicker] = useState(false);
  const [sectionSheet, setSectionSheet] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // «Escríbelo como lo dirías» (3.69): una línea que llena nombre, duración y precio.
  const [spoken, setSpoken] = useState('');
  // Crear por pasos: en cuál va y el desplazamiento (cada paso arranca arriba).
  const [stepIdx, setStepIdx] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  // Con el teclado abierto se esconde el botón de abajo (la app ya sube con el teclado: KeyboardRoot).
  const kb = useKeyboardHeight();
  // Contar cuántos hay es de Empre Pro: en Base, «Cuento» sale en gris con la corona.
  const plan = useEntityPlan(entityId, FEATURES.ledger);
  const [proNote, setProNote] = useState(false);
  const [confirm, setConfirm] = useState<'kind' | 'retire' | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Llena el formulario una vez que llegan los datos (o con los valores por defecto si es nuevo).
  useEffect(() => {
    if (loaded || business.isLoading || catalog.isLoading || (FEATURES.ledger && inv.isLoading)) return;
    if (isNew) {
      // Llenado único al llegar los datos (lo protege «loaded»): no hay cascada de renders.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setKind(kindParam === 'service' || kindParam === 'product' ? kindParam : defaultItemKind(copy));
      // Agregado desde una sección de la lista: ya nace en ella.
      if (sectionId && sectionName) setSection({ id: sectionId, name: sectionName });
      // Cómo llevar la cuenta: lo que recomendamos para este tipo de negocio.
      setTrack(inv.data?.mode === 'exact' ? 'exact' : 'light');
    } else if (existing) {
      setKind(existing.kind ?? (existing.duration_min || existing.bookable ? 'service' : 'product'));
      setName(existing.parent_id ? existing.variant_label ?? '' : existing.name);
      setPrice(existing.price == null || existing.price_inherited ? '' : String(existing.price));
      setFrom(existing.price_from);
      setSection(existing.section_id ? { id: existing.section_id, name: existing.section ?? '' } : null);
      setAudience(existing.audience ?? []);
      if (!existing.parent_id) setPhotos(slotsFrom(existing.photos));
      setDescription(existing.description ?? '');
      const d = existing.duration_min ?? null;
      setDuration(d);
      if (d && !DURATIONS.includes(d)) setCustomDuration(String(d));
      setBookable(Boolean(existing.bookable));
    }
    if (stock) {
      setCost(stock.cost == null ? '' : String(stock.cost));
      setAlsoSupply(Boolean(stock.also_supply));
      setRecipe(Object.fromEntries((stock.ingredients ?? []).map((g) => [g.ref, g.qty != null ? fmtQty(g.qty) : ''])));
      if (stock.also_supply) setMoreOpen(true);
    }
    setLoaded(true);
  }, [loaded, business.isLoading, catalog.isLoading, inv.isLoading, inv.data, isNew, existing, stock, copy, sectionId, sectionName]);

  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['catalog', entityId] }),
      qc.invalidateQueries({ queryKey: ['ledger', entityId] }),
      qc.invalidateQueries({ queryKey: ['sections', entityId] }),
    ]);
  };

  if (!loaded) {
    return (
      <View style={styles.screen}>
        <SubScreenHeader title={isNew ? (kindParam === 'service' ? 'Nuevo servicio' : 'Nuevo producto') : 'Cargando…'} />
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />
      </View>
    );
  }
  if (!isNew && !existing) {
    return (
      <View style={styles.screen}>
        <SubScreenHeader title="No encontrado" />
        <Text style={[styles.meta, { padding: spacing.lg }]}>Este ítem ya no está en tu lista.</Text>
      </View>
    );
  }

  const isService = kind === 'service';
  const isVariant = Boolean(existing?.parent_id);
  const isGroup = variants.length > 0;
  const withLedger = FEATURES.ledger;
  // En Base no hay cantidad exacta: lo recomendado «Cuento» queda en semáforo.
  const trackMode: StockMode = plan.base && track === 'exact' ? 'light' : track;
  const parsedPrice = parsePriceInput(price);
  const parsedCost = parsePriceInput(cost);
  const margin = marginOf(parsedPrice ?? null, parsedCost ?? null);
  const picked = Object.keys(recipe);
  const original = stock?.ingredients ?? [];
  const recipeChanged =
    picked.length !== original.length ||
    original.some((g) => !(g.ref in recipe) || (recipe[g.ref] ?? '') !== (g.qty != null ? fmtQty(g.qty) : ''));
  const ingredientWord = copy.kind === 'food' && !isService ? 'Ingredientes' : 'Insumos que usa';
  // En restaurantes y servicios los insumos son parte del día a día: van a la vista. En una tienda, plegados.
  const suppliesUpFront = copy.kind === 'food' || isService || original.length > 0;
  const showSupplies = withLedger && !isGroup;
  const showAlsoSupply = withLedger && !isService && !isGroup;
  const sectionInfo = section ? sections.find((s) => s.id === section.id) : undefined;
  // Sin sección elegida, se propone una por el nombre (el dueño confirma con un toque).
  const suggested = !section && !isVariant ? suggestSection(name, sections) : null;
  // Cuántos otros productos hay en la sección elegida (sin contar este).
  const othersInSection = sectionInfo ? Math.max(0, (sectionInfo.count ?? 0) - (existing?.section_id === sectionInfo.id ? 1 : 0)) : 0;
  const previewPrice = parsedPrice == null || parsedPrice === undefined ? 'Pregunta el precio' : `${from ? 'Desde ' : ''}${parsedPrice === 0 ? 'Gratis' : formatPesos(parsedPrice)}`;

  const choiceOf = (ref: string): PickerChoice | undefined => {
    const s = supplyChoices.find((x) => x.ref === ref);
    if (s) return { ref: s.ref, name: s.name, group: s.group, status: s.status };
    const p = pendingSupplies.find((x) => x.key === ref);
    return p ? { ref: p.key, name: p.name, group: p.group, status: 'none', pending: true } : undefined;
  };
  const pickerChoices: PickerChoice[] = [
    ...supplyChoices.map((s) => ({ ref: s.ref, name: s.name, group: s.group, status: s.status })),
    ...pendingSupplies.map((p) => ({ ref: p.key, name: p.name, group: p.group, status: 'none', pending: true })),
  ];
  const onPicked = (refs: string[], created: NewSupply[]) => {
    setRecipe((r) => Object.fromEntries(refs.map((ref) => [ref, r[ref] ?? ''])));
    setPendingSupplies((p) => [...p.filter((x) => refs.includes(x.key)), ...created]);
    setPicker(false);
  };
  const removeSupply = (ref: string) => {
    setRecipe((r) => {
      const next = { ...r };
      delete next[ref];
      return next;
    });
    setPendingSupplies((p) => p.filter((x) => x.key !== ref));
  };

  const priceN = Number(price.replace(/\D/g, ''));
  const save = async () => {
    const dur = isService ? (customDuration.trim() ? Number(customDuration.trim()) : duration ?? 0) : 0;
    if (name.trim().length < (isVariant ? 1 : 2)) return setError(isVariant ? 'Escribe la variante, por ejemplo Chocolate o Talla M.' : 'Escribe el nombre (mínimo 2 letras).');
    if (!isVariant && !section) return setError('Elige la sección en la que va.');
    if (photos.some((p) => p.uploading)) return setError('Espera a que terminen de subir las fotos.');
    if (parsedPrice === undefined) return setError('El precio debe ser un número, por ejemplo 25.000.');
    if (parsedCost === undefined) return setError('El costo debe ser un número, por ejemplo 18.000.');
    if (isService && (!Number.isInteger(dur) || (dur !== 0 && (dur < 5 || dur > 480)))) return setError('La duración va en minutos, de 5 a 480.');
    if (isService && bookable && !dur) return setError('Para reservar por Empre, elige cuánto dura.');
    const countText = initialCount.trim().replace(',', '.');
    const count = countText === '' ? null : Number(countText);
    if (count !== null && (!Number.isFinite(count) || count < 0)) return setError('Escribe cuántos tienes como un número, por ejemplo 12.');
    for (const ref of picked) {
      const t = recipe[ref].trim().replace(',', '.');
      if (t !== '' && !(Number(t) > 0)) return setError('La cantidad de cada insumo debe ser un número mayor que cero.');
    }

    setSaving(true);
    setError(null);
    try {
      const input = {
        name: name.trim(),
        description: description.trim(),
        price: parsedPrice,
        price_from: parsedPrice === null ? false : from,
        ...(isVariant || !section ? {} : { section_id: section.id }),
        ...(audOn && !isVariant ? { audience } : {}),
        ...(isService ? { duration_min: dur, bookable: FEATURES.agenda ? bookable && dur > 0 : undefined } : {}),
        ...(isVariant ? { variant_label: name.trim() } : {}),
      };
      const saved = isNew ? await catalogApi.create(entityId, { ...input, kind }) : await catalogApi.update(entityId, existing!.id, input);
      const problems: string[] = [];
      // Fotos: solo si cambiaron (y nunca en una variante, que usa las de su producto).
      const ids = readyIds(photos);
      const before = existing?.parent_id ? ids : existing?.photos ?? [];
      if (!isVariant && (ids.length !== before.length || ids.some((id, i) => id !== before[i]))) {
        try {
          await catalogApi.setPhotos(entityId, saved.id, ids);
        } catch (e) {
          problems.push(e instanceof Error ? e.message : 'no se guardaron las fotos');
        }
      }
      if (withLedger) {
        const tries: Promise<unknown>[] = [];
        if (!isService && parsedCost !== null && parsedCost !== (stock?.cost ?? null)) tries.push(ledgerApi.setItemCost(entityId, saved.id, parsedCost));
        if (!isService && isNew) {
          // Primero el modo y después el conteo (el conteo solo vale contando exacto).
          tries.push(
            ledgerApi.stockSettings(entityId, saved.id, { mode: trackMode }).then(() =>
              trackMode === 'exact' && count !== null ? ledgerApi.adjust(entityId, { client_id: newClientId(), ref: saved.id, counted: count }) : null,
            ),
          );
        }
        if (recipeChanged || (isNew && picked.length > 0)) {
          // Primero se crean los insumos nuevos; uno que choque con un producto (mismo nombre) se avisa y se omite.
          const lines: { ref: string; qty: number | null }[] = [];
          for (const ref of picked) {
            let real = ref;
            if (ref.startsWith('new:')) {
              const p = pendingSupplies.find((x) => x.key === ref);
              try {
                const sp = await ledgerApi.createSupply(entityId, { client_id: newClientId(), name: p?.name ?? '', mode: 'light', section_id: p?.sectionId });
                real = sp.id;
              } catch (e) {
                problems.push(e instanceof Error ? e.message : `No pudimos crear «${p?.name ?? 'el insumo'}»`);
                continue;
              }
            }
            const t = (recipe[ref] ?? '').trim().replace(',', '.');
            lines.push({ ref: real, qty: t === '' ? null : Number(t) });
          }
          tries.push(ledgerApi.setRecipe(entityId, saved.id, lines));
        }
        if (!isService && alsoSupply !== Boolean(stock?.also_supply)) tries.push(ledgerApi.stockSettings(entityId, saved.id, { also_supply: alsoSupply }));
        const results = await Promise.allSettled(tries);
        results.forEach((r) => r.status === 'rejected' && problems.push(r.reason instanceof Error ? r.reason.message : 'error'));
      }
      await refresh();
      if (problems.length > 0) {
        setError(`Se guardó, pero no todo: ${problems[0]}`);
        setSaving(false);
        return;
      }
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar.');
      setSaving(false);
    }
  };

  const addVariant = async () => {
    const label = newVariant.trim();
    if (!existing || label.length < 1) return;
    setAddingVariant(true);
    setError(null);
    try {
      // «Talla 40, Color vinotinto» queda como atributos (filtros y búsqueda); «Chocolate», como el nombre corto.
      const known = [...new Set((catalog.data ?? []).filter((i) => i.parent_id === existing.id).flatMap((i) => (i.attrs ?? []).map((a) => a.name)))];
      const parsed = parseVariantInput(label, known);
      const created = await catalogApi.create(
        entityId,
        parsed.attrs.length
          ? { name: label, price: null, price_from: false, parent_id: existing.id, attrs: parsed.attrs }
          : { name: label, price: null, price_from: false, parent_id: existing.id, variant_label: label },
      );
      if (withLedger) {
        const qty = Number(newVariantQty.replace(',', '.'));
        try {
          if (!plan.base && newVariantQty.trim() !== '' && Number.isFinite(qty) && qty >= 0) {
            await ledgerApi.stockSettings(entityId, created.id, { mode: 'exact' });
            await ledgerApi.adjust(entityId, { client_id: newClientId(), ref: created.id, counted: qty });
          } else if (plan.base) {
            await ledgerApi.stockSettings(entityId, created.id, { mode: 'light' });
            await ledgerApi.setLevel(entityId, created.id, newClientId(), 'ok');
          }
        } catch {
          // La variante ya quedó creada; la cantidad se puede ajustar desde su ficha.
        }
      }
      await refresh();
      setNewVariant('');
      setNewVariantQty('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos agregar la variante.');
    } finally {
      setAddingVariant(false);
    }
  };

  // Cambiar de tipo y quitar se confirman en una hoja que dice qué pasa (2026-11-24), no en una alerta nativa.
  const changeKind = () => {
    if (existing) setConfirm('kind');
  };
  const doChangeKind = async () => {
    if (!existing) return;
    const to: ItemKind = isService ? 'product' : 'service';
    setConfirmBusy(true);
    try {
      await catalogApi.setKind(entityId, existing.id, to);
      await refresh();
      setKind(to);
      if (to === 'product') {
        setDuration(null);
        setCustomDuration('');
        setBookable(false);
      }
      setConfirm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos cambiarlo.');
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const retire = () => {
    if (existing) setConfirm('retire');
  };
  const doRetire = async () => {
    if (!existing) return;
    setConfirmBusy(true);
    try {
      await catalogApi.retire(entityId, existing.id);
      await refresh();
      setConfirm(null);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos quitarlo.');
      setConfirm(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const step = (d: number) => {
    const n = Number(initialCount.replace(',', '.'));
    setInitialCount(fmtQty(Math.max(0, (Number.isFinite(n) ? n : 0) + d)));
  };

  const suppliesBlock = (
    <View style={{ gap: spacing.sm }}>
      <Text style={styles.meta}>
        {copy.kind === 'food' && !isService
          ? 'Te avisamos cuando falte alguno para prepararlo.'
          : isService
            ? 'Lo que gastas al atender (tinte, champú…). Te avisamos si se acaba.'
            : 'Para productos que armas tú, como una canasta o un combo. Te avisamos si falta alguno.'}{' '}
        Si pones cuánto lleva cada {isService ? 'servicio' : 'uno'}, también se descuenta al vender.
      </Text>
      {picked.map((ref) => {
        const c = choiceOf(ref);
        const s = supplyChoices.find((x) => x.ref === ref);
        const unit = !s?.unit || s.unit === 'unidad' ? 'und' : s.unit;
        const label = c?.name ?? 'Insumo';
        return (
          <View key={ref} style={styles.supplyRow}>
            <View style={[styles.dot, { backgroundColor: DOT[c?.status ?? ''] ?? colors.line }]} />
            <View style={{ flex: 1 }}>
              <Text style={styles.switchLabel} numberOfLines={1}>
                {label}
              </Text>
              <Text style={styles.metaSmall} numberOfLines={1}>
                {c?.pending ? `Nuevo${c.group ? ` · ${c.group}` : ''} · se crea al guardar` : groupOf(c ?? { name: '' }) === NO_GROUP ? 'Sin grupo' : groupOf(c!)}
              </Text>
            </View>
            <TextInput
              value={recipe[ref]}
              onChangeText={(t) => setRecipe((r) => ({ ...r, [ref]: t }))}
              keyboardType="decimal-pad"
              placeholder="—"
              placeholderTextColor={colors.placeholder}
              style={styles.qty}
              accessibilityLabel={`Cuánto ${label} lleva cada uno`}
            />
            <Text style={[styles.metaSmall, { width: 34 }]}>{unit}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${label}`} onPress={() => removeSupply(ref)} hitSlop={6} style={styles.remove}>
              <Ionicons name="close" size={18} color={colors.muted} />
            </Pressable>
          </View>
        );
      })}
      {picked.some((ref) => recipe[ref].trim() !== '') ? <Text style={styles.metaSmall}>La cantidad es opcional. Solo se descuenta de los insumos que cuentas en cantidad exacta.</Text> : null}
      <Pressable accessibilityRole="button" onPress={() => setPicker(true)} style={styles.pickBtn}>
        <Ionicons name="search" size={18} color={colors.primary} />
        <Text style={styles.pickText}>{picked.length ? 'Buscar o agregar insumos' : 'Elegir insumos'}</Text>
      </Pressable>
    </View>
  );

  const alsoSupplyRow = (
    <View style={styles.switchRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.switchLabel}>También lo uso yo</Text>
        <Text style={styles.metaSmall}>
          Lo vendes y además lo gastas en tu trabajo ({copy.kind === 'food' ? 'ej.: la gaseosa de tus combos' : 'ej.: el champú con el que lavas'}). Es una sola existencia: baja al venderlo y al usarlo.
        </Text>
      </View>
      <Switch value={alsoSupply} onValueChange={setAlsoSupply} accessibilityLabel="También lo uso yo" />
    </View>
  );

  // «Escríbelo como lo dirías»: cada cambio vuelve a leer la línea y llena los campos de abajo (que se pueden corregir).
  const heard = spoken.trim() ? parseSpoken(spoken) : null;
  const onSpoken = (text: string) => {
    setSpoken(text);
    const p = parseSpoken(text);
    setName(p.name);
    setPrice(p.price !== null ? String(p.price) : '');
    setFrom(p.from);
    if (p.duration !== null) {
      setKind('service');
      if (DURATIONS.includes(p.duration)) {
        setDuration(p.duration);
        setCustomDuration('');
      } else {
        setDuration(null);
        setCustomDuration(String(p.duration));
      }
    }
  };
  const family = businessFamily({ profile: business.data?.business_profile, category: business.data?.category?.name, items: catalog.data ?? [] });
  const have = new Set((catalog.data ?? []).map((i) => i.name.trim().toLowerCase()));
  const starters = starterItems(family, business.data?.category?.name).filter((s) => !have.has(s.name.toLowerCase()));
  const heardChips = heard
    ? [
        heard.name ? { ok: true, text: `Nombre: ${heard.name}` } : { ok: false, text: 'Falta el nombre' },
        ...(isService || heard.duration !== null ? [heard.duration !== null ? { ok: true, text: `Dura ${heard.duration} min` } : { ok: false, text: 'Sin duración' }] : []),
        heard.price !== null ? { ok: true, text: `Precio: ${heard.from ? 'desde ' : ''}${formatPesos(heard.price)}` } : { ok: false, text: 'Falta el precio' },
      ]
    : [];
  const spokenBlock = isNew ? (
    <View style={{ gap: spacing.sm }}>
      {/* Es la ayuda de Empre AI (2026-12-02): se presenta como tal y la explicación va antes, no después. */}
      <View style={styles.quickHead}>
        <Ionicons name="sparkles" size={16} color={colors.brand} />
        <Text style={styles.quickTitle}>Escríbelo rápido y Empre llena el resto</Text>
      </View>
      <TextField
        label={isService ? 'Nombre, duración y precio en una línea' : 'Nombre y precio en una línea'}
        placeholder={`Por ejemplo: ${ex.quick}`}
        value={spoken}
        onChangeText={onSpoken}
        autoCapitalize="none"
        maxLength={120}
      />
      {heardChips.length ? (
        <View style={styles.heardRow} accessibilityLiveRegion="polite">
          {heardChips.map((c) => (
            <View key={c.text} style={[styles.heard, !c.ok && styles.heardMissing]}>
              <Ionicons name={c.ok ? 'checkmark' : 'ellipse-outline'} size={13} color={c.ok ? colors.finance : colors.ink} />
              <Text style={[styles.heardText, !c.ok && { color: colors.ink }]}>{c.text}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.metaSmall}>{isService ? 'Así: «corte 20 mil, media hora». Abajo lo revisas y corriges.' : 'Así: «camiseta polo 45 mil». Abajo lo revisas y corriges.'}</Text>
      )}
      {starters.length && !spoken.trim() ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={styles.fieldLabel}>Lo que suelen tener negocios como el tuyo</Text>
          <View style={styles.heardRow}>
            {starters.map((s) => (
              <Pressable key={s.name} accessibilityRole="button" accessibilityLabel={`Empezar con ${s.name}, sin precio`} onPress={() => onSpoken(`${s.name.toLowerCase()}${s.duration ? ` ${s.duration} min` : ''} `)} style={styles.starter}>
                <Text style={styles.starterText}>{s.name}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.metaSmall}>Tócalo y solo te falta tu precio.</Text>
        </View>
      ) : null}
    </View>
  ) : null;

  const moreItems = [!suppliesUpFront && showSupplies ? 'insumos que lleva' : null, showAlsoSupply ? 'si también lo usas tú' : null].filter(Boolean) as string[];

  const kindSegment = (
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel="Qué vas a agregar">
      {(
        [
          ['product', 'Producto', 'Se cuenta y se agota'],
          ['service', 'Servicio', 'Un corte, una clase'],
        ] as const
      ).map(([k, label, hint]) => (
        <Pressable key={k} accessibilityRole="radio" accessibilityState={{ checked: kind === k }} onPress={() => setKind(k)} style={[styles.segBtn, kind === k && styles.segOn]}>
          <Text style={[styles.segLabel, kind === k && { color: colors.primary }]}>{label}</Text>
          <Text style={styles.segHint}>{hint}</Text>
        </Pressable>
      ))}
    </View>
  );

  const photosBlock = !isVariant ? (
    <>
      <PhotoGuide />
      <ProductPhotos value={photos} onChange={setPhotos} onError={setError} />
    </>
  ) : null;

  const nameField = (
    <TextField
      label={isVariant ? 'Variante' : 'Nombre'}
      placeholder={`Por ejemplo: ${isVariant ? ex.variant : ex.item}`}
      value={name}
      onChangeText={setName}
      autoCapitalize="sentences"
      maxLength={isVariant ? 40 : 80}
    />
  );

  const priceField = (
    <View style={{ gap: spacing.xs }}>
      <Text style={styles.fieldLabel}>{isVariant ? 'Precio (si es distinto)' : 'Precio'}</Text>
      <View style={styles.priceRow}>
        <View style={styles.money}>
          <Text style={styles.moneySign}>$</Text>
          <TextInput
            value={price}
            onChangeText={setPrice}
            keyboardType="numeric"
            placeholder={isVariant && parent?.price != null ? `${fmtQty(parent.price)} (igual)` : formatPesos(ex.price).slice(1)}
            placeholderTextColor={colors.placeholder}
            style={styles.moneyInput}
            accessibilityLabel="Precio"
          />
        </View>
        <View style={styles.miniSeg} accessibilityRole="radiogroup" accessibilityLabel="Tipo de precio">
          {(
            [
              [false, 'Fijo'],
              [true, 'Desde'],
            ] as const
          ).map(([v, label]) => (
            <Pressable
              key={label}
              accessibilityRole="radio"
              accessibilityState={{ checked: from === v, disabled: parsedPrice == null }}
              disabled={parsedPrice == null}
              onPress={() => setFrom(v)}
              style={[styles.miniBtn, from === v && styles.miniOn]}
            >
              <Text style={[styles.miniText, from === v && styles.miniTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Text style={styles.metaSmall}>
        {parsedPrice == null ? 'Vacío: tu perfil dice «Pregunta el precio».' : from ? `Tu perfil dice «Desde ${formatPesos(parsedPrice)}»: el precio final puede ser mayor.` : 'Siempre cuesta eso.'}
      </Text>
    </View>
  );

  const sectionField = !isVariant ? (
    <View style={{ gap: spacing.xs }}>
      <Text style={styles.fieldLabel}>Sección</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`Sección: ${section?.name || 'sin elegir'}. Cambiar`} onPress={() => setSectionSheet(true)} style={styles.select}>
        {section ? (
          <>
            <View style={styles.sectionPill}>
              <Text style={styles.sectionPillText}>{section.name}</Text>
            </View>
            <Text style={[styles.metaSmall, { flex: 1 }]} numberOfLines={1}>
              {othersInSection > 0 ? `con ${othersInSection} ${othersInSection === 1 ? 'producto más' : 'productos más'}` : 'aún sin otros productos'}
            </Text>
          </>
        ) : (
          <Text style={[styles.placeholder, { flex: 1 }]}>Elige la sección</Text>
        )}
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
      {suggested ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Usar la sección ${suggested.name}`} onPress={() => setSection({ id: suggested.id, name: suggested.name })} style={styles.suggest}>
          <Ionicons name="sparkles-outline" size={16} color={colors.primary} />
          <Text style={styles.suggestText}>
            ¿Va en <Text style={{ fontFamily: fonts.ui.extrabold }}>{suggested.name}</Text>? Toca para usarla.
          </Text>
        </Pressable>
      ) : null}
    </View>
  ) : null;

  const audienceField =
    audOn && !isVariant ? (
      <View style={{ gap: spacing.xs }}>
        <Text style={styles.fieldLabel}>
          ¿Para quién es? <Text style={styles.metaSmall}>(opcional)</Text>
        </Text>
        <View style={styles.audWrap}>
          {AUDIENCE_OPTIONS.map((o) => {
            const on = audience.includes(o.key);
            return <Chip key={o.key} label={o.label} icon={on ? 'checkmark' : undefined} selected={on} onPress={() => setAudience((a) => (on ? a.filter((x) => x !== o.key) : [...a, o.key]))} />;
          })}
        </View>
        <Text style={styles.metaSmall}>Puedes marcar más de uno. Tus clientes filtran por esto en tu perfil.</Text>
      </View>
    ) : null;

  const descriptionField = (
    <TextField
      label="Descripción (opcional)"
      placeholder={ex.detail}
      value={description}
      onChangeText={setDescription}
      autoCapitalize="sentences"
      maxLength={600}
      multiline
      style={{ minHeight: 72, textAlignVertical: 'top', paddingTop: spacing.sm }}
    />
  );

  const previewBlock =
    name.trim().length >= 2 ? (
      <View style={{ gap: spacing.xs }}>
        <Text style={styles.metaSmall}>Así se ve en tu perfil</Text>
        <View style={styles.preview}>
          {readyIds(photos)[0] ? (
            <Image source={{ uri: mediaUrl(readyIds(photos)[0]) }} style={styles.previewIcon} contentFit="cover" />
          ) : (
            <View style={styles.previewIcon}>
              <Ionicons name={isService ? 'cut-outline' : 'cube-outline'} size={20} color={colors.muted} />
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.previewName} numberOfLines={1}>
              {isVariant && parent ? `${parent.name} · ${name.trim()}` : name.trim()}
            </Text>
            {description.trim() || (audOn && audience.length > 0) ? (
              <Text style={styles.metaSmall} numberOfLines={1}>
                {[description.trim(), audOn ? audienceText(audience) : ''].filter(Boolean).join(' · ')}
              </Text>
            ) : null}
          </View>
          <Text style={[styles.previewPrice, parsedPrice == null && { color: colors.muted, fontSize: 12.5 }]}>{previewPrice}</Text>
        </View>
      </View>
    ) : null;

  const agendaCard = isService ? (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Agenda</Text>
      <Text style={styles.meta}>Cuánto dura</Text>
      <View style={styles.wrap}>
        {DURATIONS.map((d) => (
          <Chip
            key={d}
            label={d < 60 ? `${d} min` : d === 60 ? '1 h' : `${d / 60} h`.replace('.', ',')}
            selected={!customDuration && duration === d}
            onPress={() => {
              setCustomDuration('');
              setDuration(duration === d ? null : d);
            }}
          />
        ))}
      </View>
      <TextField label="Otra duración, en minutos (opcional)" placeholder="40" value={customDuration} onChangeText={setCustomDuration} keyboardType="number-pad" maxLength={3} />
      {FEATURES.agenda ? (
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.switchLabel}>Se puede reservar en Empre</Text>
            <Text style={styles.metaSmall}>Tus clientes eligen la hora desde tu perfil</Text>
          </View>
          <Switch value={bookable} onValueChange={setBookable} disabled={!duration && !customDuration.trim()} accessibilityLabel="Se puede reservar en Empre" />
        </View>
      ) : null}
    </View>
  ) : null;

  const ownerCard =
    !isService && withLedger ? (
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <Ionicons name="lock-closed-outline" size={16} color={colors.muted} />
          <Text style={styles.cardTitle}>Solo para ti · tus clientes no lo ven</Text>
        </View>

        <View style={{ gap: spacing.xs }}>
          <Text style={styles.fieldLabel}>¿Cuánto te cuesta a ti?</Text>
          <View style={styles.money}>
            <Text style={styles.moneySign}>$</Text>
            <TextInput value={cost} onChangeText={setCost} keyboardType="numeric" placeholder={formatPesos(Math.round((ex.price * 0.6) / 100) * 100).slice(1)} placeholderTextColor={colors.placeholder} style={styles.moneyInput} accessibilityLabel="Cuánto te cuesta" />
            <Text style={styles.metaSmall}>por unidad</Text>
          </View>
          {margin ? (
            <View style={[styles.margin, margin.amount < 0 ? styles.marginBad : styles.marginOk]}>
              <Ionicons name={margin.amount < 0 ? 'alert-circle-outline' : 'trending-up'} size={18} color={margin.amount < 0 ? '#2B2622' : '#0B7F3D'} />
              <Text style={[styles.marginText, { color: margin.amount < 0 ? '#2B2622' : '#0B7F3D' }]}>
                {margin.amount < 0
                  ? `Pierdes ${formatPesos(-margin.amount)} en cada uno. ¿Revisas el precio?`
                  : margin.amount === 0
                    ? 'Lo vendes al mismo precio que te cuesta: no ganas nada.'
                    : `Ganas ${formatPesos(margin.amount)} por cada uno (${margin.pct} %)`}
              </Text>
            </View>
          ) : parsedPrice == null && parsedCost ? (
            <Text style={styles.metaSmall}>Ponle precio y te decimos cuánto ganas.</Text>
          ) : null}
        </View>

        <View style={styles.divider} />

        {isGroup ? (
          <Text style={styles.meta}>Cada variante se cuenta por separado: ajústalas abajo, en Variantes.</Text>
        ) : isNew ? (
          <View style={{ gap: spacing.sm }}>
            <Text style={styles.fieldLabel}>¿Cómo llevas la cuenta?</Text>
            <View style={styles.trackRow} accessibilityRole="radiogroup">
              {TRACK.map((t) => {
                const locked = t.mode === 'exact' && plan.base;
                const on = trackMode === t.mode;
                return (
                  <Pressable
                    key={t.mode}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={locked ? `${t.label}. Es de Empre Pro` : undefined}
                    onPress={() => (locked ? setProNote(true) : setTrack(t.mode))}
                    style={[styles.trackBtn, on && styles.trackOn]}
                  >
                    <View style={{ alignItems: 'center', opacity: locked ? LOCKED_OPACITY : 1 }}>
                      <Text style={[styles.trackLabel, on && { color: colors.primary }]}>{t.label}</Text>
                      <Text style={[styles.trackHint, on && { color: colors.primary }]}>{t.hint}</Text>
                    </View>
                    {locked ? <ProTag /> : null}
                  </Pressable>
                );
              })}
            </View>
            {proNote && plan.base ? <Text style={styles.metaSmall}>{EXACT_IS_PRO}</Text> : null}
            {trackMode === 'exact' ? (
              <>
                <View style={styles.stepper}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Uno menos" onPress={() => step(-1)} style={styles.stepBtn}>
                    <Ionicons name="remove" size={22} color={colors.ink} />
                  </Pressable>
                  <View style={{ flex: 1, alignItems: 'center' }}>
                    <TextInput
                      value={initialCount}
                      onChangeText={setInitialCount}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      placeholderTextColor={colors.placeholder}
                      style={styles.count}
                      maxLength={7}
                      accessibilityLabel="Cuántos tienes hoy"
                    />
                    <Text style={styles.metaSmall}>tienes hoy</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Uno más" onPress={() => step(1)} style={styles.stepBtn}>
                    <Ionicons name="add" size={22} color={colors.ink} />
                  </Pressable>
                </View>
                <Text style={[styles.metaSmall, { textAlign: 'center' }]}>Baja solo cada vez que vendes uno.</Text>
              </>
            ) : (
              <Text style={styles.metaSmall}>Marcas «hay», «queda poco» o «se acabó» cuando cambie. Si se acaba, tus clientes lo ven agotado.</Text>
            )}
          </View>
        ) : stock ? (
          <View style={{ gap: spacing.sm }}>
            <Text style={styles.fieldLabel}>Cuántos tienes</Text>
            <Pressable accessibilityRole="button" onPress={() => setSheet(true)} style={styles.stockRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.stockBig}>{stock.mode === 'none' || stock.mode === 'unset' ? 'Sin control' : itemLine(stock)}</Text>
                <Text style={styles.metaSmall}>
                  {stock.mode === 'none' || stock.mode === 'unset' ? 'Toca para saber cuándo se acaba' : `Control: ${MODE_LABEL[stock.mode]} · se actualiza solo al vender`}
                </Text>
              </View>
              <Text style={styles.link}>Ajustar</Text>
            </Pressable>
            {stock.servings != null ? (
              <Text style={styles.meta}>
                Con tus insumos alcanza para {stock.servings}. Lo que limita: {stock.limit}.
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    ) : null;

  const variantsCard =
    !isService && !isNew && !isVariant ? (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Variantes (opcional)</Text>
        <Text style={styles.meta}>Sabores, tallas o tamaños. Cada una lleva su propia cantidad; si no le pones precio, usa el del producto.</Text>
        {variants.map((v) => (
          <Pressable key={v.ref} accessibilityRole="button" onPress={() => router.push({ pathname: '/business/products/item', params: { entityId, itemId: v.ref } })} style={styles.variantRow}>
            <Text style={[styles.switchLabel, { flex: 1 }]} numberOfLines={1}>
              {v.variant_label ?? v.name}
            </Text>
            <Text style={styles.metaSmall}>{v.mode === 'none' || v.mode === 'unset' ? 'Sin control' : itemLine(v)}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Pressable>
        ))}
        <View style={styles.inlineRow}>
          <TextInput
            value={newVariant}
            onChangeText={setNewVariant}
            placeholder={variants.length ? `Otra, por ejemplo: ${ex.variant}` : `Por ejemplo: ${ex.variant}`}
            placeholderTextColor={colors.placeholder}
            style={styles.input}
            maxLength={40}
            accessibilityLabel="Nombre de una variante nueva"
          />
          {withLedger && !plan.base ? (
            <TextInput
              value={newVariantQty}
              onChangeText={(v) => setNewVariantQty(v.replace(/[^0-9.,]/g, ''))}
              placeholder="Cuántos"
              placeholderTextColor={colors.placeholder}
              keyboardType="decimal-pad"
              style={[styles.input, { flex: 0, width: 92 }]}
              maxLength={6}
              accessibilityLabel="Cuántas hay de esta variante"
            />
          ) : null}
          <Button title="Agregar" variant="secondary" loading={addingVariant} disabled={newVariant.trim().length < 1} onPress={() => void addVariant()} />
        </View>
        <Text style={styles.metaSmall}>Escribe cada atributo con su nombre: «Talla 40, Color negro». Así se filtra y se encuentra en Empre.</Text>
        {withLedger && plan.base ? <Text style={styles.metaSmall}>Cada variante nueva queda en «Hay». Contar cuántas hay de cada una es de Empre Pro.</Text> : null}
        {variants.length === 0 && stock?.counted ? <Text style={styles.metaSmall}>Al agregar variantes, el producto deja de contarse: cuenta cada variante.</Text> : null}
      </View>
    ) : null;

  const suppliesCard =
    showSupplies && suppliesUpFront ? (
      <View style={styles.card}>
        <Text style={styles.cardTitle}>
          {ingredientWord}
          {picked.length ? ` · ${picked.length}` : ' (opcional)'}
        </Text>
        {suppliesBlock}
      </View>
    ) : null;

  const moreCard =
    moreItems.length > 0 ? (
      <View style={[styles.card, { padding: 0, gap: 0 }]}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: moreOpen }} onPress={() => setMoreOpen((v) => !v)} style={styles.moreHead}>
          <View style={{ flex: 1 }}>
            <Text style={styles.moreTitle}>Más opciones</Text>
            {!moreOpen ? <Text style={styles.metaSmall}>{moreItems.join(' · ').replace(/^./, (c) => c.toUpperCase())}</Text> : null}
          </View>
          {!moreOpen ? <Text style={styles.metaSmall}>{[!suppliesUpFront && picked.length ? `${picked.length} insumos` : null, alsoSupply ? 'Lo usas tú' : null].filter(Boolean).join(' · ') || 'Ninguna'}</Text> : null}
          <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Pressable>
        {moreOpen ? (
          <View style={styles.moreBody}>
            {!suppliesUpFront && showSupplies ? (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.fieldLabel}>¿Lleva insumos?</Text>
                {suppliesBlock}
              </View>
            ) : null}
            {!suppliesUpFront && showSupplies && showAlsoSupply ? <View style={styles.divider} /> : null}
            {showAlsoSupply ? alsoSupplyRow : null}
          </View>
        ) : null}
      </View>
    ) : null;

  const checklist =
    !isVariant && !isGroup ? (
      <ReadyChecklist
        items={[
          { key: 'foto', label: 'Foto, para salir en Ofertas', ok: readyIds(photos).length > 0, value: readyIds(photos).length > 0 ? 'Lista' : 'Falta' },
          { key: 'nombre', label: 'Nombre claro, de menos de 40 letras', ok: name.trim().length >= 3 && name.trim().length <= 40, value: name.trim().length > 40 ? 'Muy largo' : name.trim().length >= 3 ? 'Listo' : 'Falta' },
          { key: 'precio', label: 'Precio final en pesos', ok: priceN > 0 || from, value: priceN > 0 ? `$${priceN.toLocaleString('es-CO').replace(/,/g, '.')}` : from ? 'Desde' : 'Falta' },
          { key: 'seccion', label: 'Sección', ok: Boolean(section), value: section ? 'Lista' : 'Falta' },
          ...(isService
            ? [
                { key: 'dura', label: 'Duración', ok: Boolean(duration) || Number(customDuration) > 0, value: duration ? `${duration} min` : Number(customDuration) > 0 ? `${customDuration} min` : 'Falta' },
                ...(FEATURES.agenda ? [{ key: 'reserva', label: 'Se puede reservar', ok: bookable, value: bookable ? 'Sí' : 'Falta' }] : []),
              ]
            : []),
        ]}
      />
    ) : null;

  // Crear va por pasos (2026-11-22): lo básico, las fotos, los detalles, lo que es solo tuyo y un resumen para revisar
  // antes de agregar. Editar sigue en una sola página.
  const steps: { key: WizardStep; title: string }[] = [
    { key: 'basico', title: isService ? 'El servicio' : 'El producto' },
    { key: 'fotos', title: 'Fotos' },
    { key: 'detalles', title: 'Detalles' },
    ...(withLedger && (!isService || showSupplies) ? [{ key: 'tuyo' as const, title: 'Solo para ti' }] : []),
    { key: 'resumen', title: 'Resumen' },
  ];
  const at = Math.min(stepIdx, steps.length - 1);
  const current = steps[at].key;
  const lastStep = at === steps.length - 1;
  const stepProblem = (k: WizardStep): string | null => {
    if (k === 'basico') {
      if (name.trim().length < (isVariant ? 1 : 2)) return 'Escribe el nombre (mínimo 2 letras).';
      if (parsedPrice === undefined) return 'El precio debe ser un número, por ejemplo 25.000.';
      const dur = isService ? (customDuration.trim() ? Number(customDuration.trim()) : duration ?? 0) : 0;
      if (isService && (!Number.isInteger(dur) || (dur !== 0 && (dur < 5 || dur > 480)))) return 'La duración va en minutos, de 5 a 480.';
      if (isService && bookable && !dur) return 'Para reservar por Empre, elige cuánto dura.';
    }
    if (k === 'fotos' && photos.some((p) => p.uploading)) return 'Espera a que terminen de subir las fotos.';
    if (k === 'detalles' && !section) return 'Elige la sección en la que va.';
    if (k === 'tuyo' && parsedCost === undefined) return 'El costo debe ser un número, por ejemplo 18.000.';
    return null;
  };
  const goStep = (i: number) => {
    setError(null);
    setStepIdx(i);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const nextStep = () => {
    const p = stepProblem(current);
    if (p) return setError(p);
    goStep(at + 1);
  };
  const durText = duration ? `${duration} min` : Number(customDuration) > 0 ? `${customDuration} min` : 'Sin duración';
  const summaryRows: { label: string; value: string; step: WizardStep }[] = [
    { label: 'Qué es', value: isService ? 'Servicio' : 'Producto', step: 'basico' },
    { label: 'Nombre', value: name.trim() || 'Falta', step: 'basico' },
    { label: 'Precio', value: previewPrice, step: 'basico' },
    ...(isService ? [{ label: 'Duración', value: `${durText}${FEATURES.agenda && bookable ? ' · se reserva en Empre' : ''}`, step: 'basico' as const }] : []),
    { label: 'Fotos', value: readyIds(photos).length ? `${readyIds(photos).length} de 3` : 'Sin fotos', step: 'fotos' },
    { label: 'Sección', value: section?.name ?? 'Falta', step: 'detalles' },
    ...(audOn ? [{ label: 'Para quién', value: audience.length ? audienceText(audience) : 'Todos', step: 'detalles' as const }] : []),
    { label: 'Descripción', value: description.trim() || 'Sin descripción', step: 'detalles' },
    ...(steps.some((x) => x.key === 'tuyo')
      ? [
          ...(!isService ? [{ label: 'Te cuesta', value: parsedCost ? formatPesos(parsedCost) : 'Sin costo', step: 'tuyo' as const }] : []),
          ...(!isService
            ? [{ label: 'La cuenta', value: trackMode === 'exact' ? `Cantidad exacta${initialCount.trim() ? ` · ${initialCount.trim()} hoy` : ''}` : 'Semáforo', step: 'tuyo' as const }]
            : []),
          ...(showSupplies ? [{ label: ingredientWord, value: picked.length ? String(picked.length) : 'Ninguno', step: 'tuyo' as const }] : []),
        ]
      : []),
  ];
  const summaryCard = (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>Revisa antes de agregar</Text>
      {summaryRows.map((r, i) => (
        <Pressable
          key={r.label}
          accessibilityRole="button"
          accessibilityLabel={`${r.label}: ${r.value}. Cambiar`}
          onPress={() => goStep(steps.findIndex((x) => x.key === r.step))}
          style={[styles.sumRow, i > 0 && styles.sumRowLine]}
        >
          <Text style={styles.sumLabel}>{r.label}</Text>
          <Text style={styles.sumValue} numberOfLines={2}>
            {r.value}
          </Text>
          <Text style={styles.link}>Cambiar</Text>
        </Pressable>
      ))}
    </View>
  );

  const wizardBody =
    current === 'basico' ? (
      <>
        {kindSegment}
        {spokenBlock}
        <View style={styles.card}>
          {nameField}
          {priceField}
        </View>
        {agendaCard}
      </>
    ) : current === 'fotos' ? (
      <View style={styles.card}>
        <View style={styles.cardHead}>
          <Ionicons name="eye-outline" size={17} color={colors.muted} />
          <Text style={styles.cardTitle}>Lo que ven tus clientes</Text>
        </View>
        {photosBlock}
        <Text style={styles.metaSmall}>Puedes seguir sin fotos y agregarlas después.</Text>
      </View>
    ) : current === 'detalles' ? (
      <View style={styles.card}>
        {sectionField}
        {audienceField}
        {descriptionField}
      </View>
    ) : current === 'tuyo' ? (
      <>
        {ownerCard}
        {suppliesCard}
        {moreCard}
      </>
    ) : (
      <>
        <View style={styles.card}>{previewBlock}</View>
        {summaryCard}
        {checklist}
      </>
    );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SubScreenHeader
        title={isNew ? (isService ? 'Nuevo servicio' : 'Nuevo producto') : isVariant ? existing!.variant_label ?? existing!.name : existing!.name}
        subtitle={isNew ? `Paso ${at + 1} de ${steps.length} · ${steps[at].title}` : undefined}
      />
      {isNew ? (
        <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {steps.map((x, i) => (
            <View key={x.key} style={[styles.progressBit, i <= at && styles.progressOn]} />
          ))}
        </View>
      ) : null}
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
        {isNew ? (
          wizardBody
        ) : (
          <>
            <View style={styles.card}>
              <View style={styles.cardHead}>
                <Ionicons name="eye-outline" size={17} color={colors.muted} />
                <Text style={styles.cardTitle}>Lo que ven tus clientes</Text>
              </View>
              {isVariant && parent ? <Text style={styles.meta}>Variante de «{parent.name}»</Text> : null}
              {photosBlock}
              {nameField}
              {priceField}
              {sectionField}
              {audienceField}
              {descriptionField}
              {previewBlock}
            </View>
            {agendaCard}
            {ownerCard}
            {variantsCard}
            {suppliesCard}
            {moreCard}
            {stock && stock.sold_28 > 0 ? <Text style={styles.meta}>Vendiste {fmtQty(stock.sold_28)} en las últimas 4 semanas.</Text> : null}
            {checklist}
            <View style={{ gap: spacing.xs }}>
              {!isVariant && !isGroup ? <Button title={isService ? 'Cambiar a producto' : 'Cambiar a servicio'} variant="secondary" onPress={changeKind} /> : null}
              <Button title="Quitar" variant="ghost" onPress={retire} />
            </View>
          </>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: kb ? spacing.sm : insets.bottom + spacing.md }, kb && !isNew ? { display: 'none' } : null]}>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {isNew && !lastStep ? (
          <View style={styles.footRow}>
            {at > 0 ? <Button title="Atrás" variant="secondary" onPress={() => goStep(at - 1)} style={{ flex: 1 }} /> : null}
            <Button title="Siguiente" onPress={nextStep} style={{ flex: 2 }} />
          </View>
        ) : isNew ? (
          <View style={styles.footRow}>
            <Button title="Atrás" variant="secondary" onPress={() => goStep(at - 1)} style={{ flex: 1 }} />
            <Button title={isService ? 'Agregar servicio' : 'Agregar producto'} loading={saving} onPress={() => void save()} style={{ flex: 2 }} />
          </View>
        ) : (
          <Button title="Guardar" loading={saving} onPress={() => void save()} />
        )}
      </View>

      <QuickStockSheet entityId={entityId} item={sheet ? stock : null} onClose={() => setSheet(false)} onChanged={() => void refresh()} />
      <SupplyPicker visible={picker} entityId={entityId} forName={name.trim()} choices={pickerChoices} selected={picked} onClose={() => setPicker(false)} onDone={onPicked} />
      <ConfirmSheet
        visible={confirm === 'kind'}
        title={isService ? `¿Cambiar «${existing?.name ?? ''}» a producto?` : `¿Cambiar «${existing?.name ?? ''}» a servicio?`}
        points={
          isService
            ? [
                { icon: 'cube-outline', text: 'Vuelve a llevar inventario. Si antes tenía existencias, regresan con su historia.' },
                { icon: 'time-outline', text: 'Pierde la duración y ya no se puede reservar por la Agenda.' },
                { icon: 'storefront-outline', text: 'En tu perfil pasa a la pestaña de productos.' },
              ]
            : [
                { icon: 'cube-outline', text: 'Deja de llevar inventario: lo contado se guarda aparte por si vuelves a producto.' },
                { icon: 'eye-outline', text: 'Ya no sale «agotado» en tu perfil.' },
                { icon: 'calendar-outline', text: 'Le puedes poner duración y que tus clientes lo reserven.' },
              ]
        }
        confirmLabel={isService ? 'Sí, cambiar a producto' : 'Sí, cambiar a servicio'}
        loading={confirmBusy}
        onConfirm={() => void doChangeKind()}
        onClose={() => setConfirm(null)}
      />
      <ConfirmSheet
        visible={confirm === 'retire'}
        title={`¿Quitar «${existing?.name ?? ''}»?`}
        points={[
          { icon: 'eye-off-outline', text: 'Deja de verse en tu perfil, en tu catálogo y al buscar en Empre.' },
          { icon: 'receipt-outline', text: 'Sus ventas pasadas se quedan en Finance: tus números no cambian.' },
          { icon: 'refresh-outline', text: 'Si lo vuelves a vender, lo agregas de nuevo como producto o servicio.' },
        ]}
        confirmLabel="Sí, quitarlo"
        loading={confirmBusy}
        onConfirm={() => void doRetire()}
        onClose={() => setConfirm(null)}
      />
      <SectionSheet visible={sectionSheet} entityId={entityId} kind="sell" value={section?.id} onPick={setSection} onClose={() => setSectionSheet(false)} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  quickHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  quickTitle: { fontSize: 15, fontFamily: fonts.ui.bold, color: colors.ink },
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { gap: spacing.md, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { fontSize: 12, fontFamily: fonts.ui.extrabold, color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase' },
  fieldLabel: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  meta: { fontSize: 13, lineHeight: 18, fontFamily: fonts.ui.medium, color: colors.muted },
  metaSmall: { fontSize: 12, lineHeight: 17, fontFamily: fonts.ui.medium, color: colors.muted },
  placeholder: { fontSize: 15, fontFamily: fonts.ui.medium, color: colors.muted },
  heardRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  heard: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.financeSoft },
  heardMissing: { backgroundColor: '#FFF6DE' },
  heardText: { fontSize: 12.5, fontFamily: fonts.ui.extrabold, color: colors.finance },
  starter: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.surface, justifyContent: 'center' },
  starterText: { fontSize: 13.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  segment: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: radius.md, backgroundColor: '#EFF0F2' },
  segBtn: { flex: 1, minHeight: 52, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  segOn: { backgroundColor: colors.surface, elevation: 1, shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  segLabel: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.ink },
  segHint: { fontSize: 11.5, fontFamily: fonts.ui.bold, color: '#5B606B' },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  money: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 50, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.lg, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  moneySign: { fontSize: 16, fontFamily: fonts.ui.extrabold, color: colors.muted },
  moneyInput: { flex: 1, fontSize: 16, fontFamily: fonts.ui.extrabold, color: colors.ink, paddingVertical: 0 },
  miniSeg: { flexDirection: 'row', padding: 3, borderRadius: radius.md, backgroundColor: '#EFF0F2' },
  miniBtn: { minHeight: 44, paddingHorizontal: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  miniOn: { backgroundColor: colors.surface },
  miniText: { fontSize: 13, fontFamily: fonts.ui.bold, color: '#5B606B' },
  miniTextOn: { fontFamily: fonts.ui.extrabold, color: colors.ink },
  select: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.lg, paddingHorizontal: spacing.md },
  sectionPill: { minHeight: 30, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: colors.primarySoft, justifyContent: 'center' },
  audWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  suggest: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  suggestText: { flex: 1, fontSize: 13.5, fontFamily: fonts.ui.semibold, color: colors.primaryDark },
  sectionPillText: { fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.primaryDark },
  preview: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.well },
  previewIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  previewName: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.ink },
  previewPrice: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.ink },
  margin: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md },
  marginOk: { backgroundColor: '#E8F5EC' },
  marginBad: { backgroundColor: '#EFF0F2' },
  marginText: { flex: 1, fontSize: 13.5, fontFamily: fonts.ui.extrabold },
  divider: { height: 1, backgroundColor: '#EFF0F2' },
  trackRow: { flexDirection: 'row', gap: 6 },
  trackBtn: { flex: 1, minHeight: 56, gap: 4, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', padding: 6 },
  trackOn: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.primarySoft },
  trackLabel: { fontSize: 13.5, fontFamily: fonts.ui.extrabold, color: colors.ink },
  trackHint: { fontSize: 11, fontFamily: fonts.ui.bold, color: '#5B606B' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stepBtn: { width: 52, height: 52, borderRadius: 14, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.well, alignItems: 'center', justifyContent: 'center' },
  count: { fontSize: 26, fontFamily: fonts.display.bold, color: colors.ink, textAlign: 'center', minWidth: 120, paddingVertical: 0 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 },
  switchLabel: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stockRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.well, minHeight: 64 },
  stockBig: { fontSize: 18, fontFamily: fonts.display.bold, color: colors.ink },
  link: { fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.primary },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  supplyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, borderBottomWidth: 1, borderBottomColor: '#EFF0F2' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  remove: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  // Buscar o agregar insumos: botón en contorno rojo sobre blanco (la paleta de Empre, sin el verde de Finance).
  pickBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, minHeight: 48, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.surface },
  pickText: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.primary },
  variantRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderTopWidth: 1, borderTopColor: colors.line },
  qty: { width: 64, minHeight: 42, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: spacing.xs, fontSize: 15, fontFamily: fonts.ui.bold, color: colors.ink, textAlign: 'center', backgroundColor: colors.well },
  input: { flex: 1, minHeight: 48, borderWidth: 1.5, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: 15, fontFamily: fonts.ui.medium, color: colors.ink, backgroundColor: colors.well },
  moreHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 64, paddingHorizontal: spacing.md },
  moreTitle: { fontSize: 15, fontFamily: fonts.ui.extrabold, color: colors.ink },
  moreBody: { gap: spacing.md, padding: spacing.md, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: '#EFF0F2' },
  progress: { flexDirection: 'row', gap: 4, paddingHorizontal: spacing.lg, paddingBottom: spacing.xs },
  progressBit: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.line },
  progressOn: { backgroundColor: colors.primary },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: 6 },
  sumRowLine: { borderTopWidth: 1, borderTopColor: '#EFF0F2' },
  sumLabel: { width: 96, fontSize: 13, fontFamily: fonts.ui.semibold, color: colors.muted },
  sumValue: { flex: 1, fontSize: 14, fontFamily: fonts.ui.extrabold, color: colors.ink },
  footRow: { flexDirection: 'row', gap: spacing.sm },
  footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.sm, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.line },
  error: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.danger },
});
