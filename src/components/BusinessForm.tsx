import { examplesFor } from '@/lib/examples';
import { Ionicons } from '@/components/Icon';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  NativeSyntheticEvent,
  NativeScrollEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { categoriesApi, entitiesApi } from '@/api/endpoints';
import type {
  BusinessHour,
  BusinessProfile,
  Category,
  EntityDetail,
  EntityInput,
  ServiceMode,
  Subcategory,
  UploadableImage,
} from '@/api/types';
import { PROFILE_OPTIONS } from '@/lib/catalog';
import { hasLocation, type Coords } from '@/lib/geo';
import { resolveImageUrl } from '@/lib/image';
import { COLOMBIAN_CITIES } from '@/lib/cities';
import { pickImage } from '@/lib/images';
import { colors, fonts, radius, spacing } from '@/theme';
import { AIWritingAssist } from './AIWritingAssist';
import { Button } from './Button';
import { LocationPickerModal } from './LocationPickerModal';
import { TextField } from './TextField';
import { notify } from '@/upload/uploadStore';

/** Datos con los que el asistente de IA prellena el formulario de creación
 * (solo aplica cuando no hay `initial`, es decir, al crear un negocio nuevo). */
export interface BusinessDraft {
  name?: string;
  /** Nombres sugeridos por la IA, para elegir uno con un toque si el dueño
   * todavía no decidió el nombre. */
  nameSuggestions?: string[];
  description?: string;
  categoryId?: string;
  subcategoryIds?: string[];
  serviceMode?: ServiceMode;
  hours?: BusinessHour[];
  /** WhatsApp o celular que dijo al describir su negocio. */
  contact?: string;
  /** La zona o barrio que dijo («Taganga»): arranca la dirección. */
  address?: string;
}

/** Palabras sin tildes ni signos, para comparar lo escrito con las subcategorías. */
const foldWords = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
/** Lo que la gente escribe para cada subcategoría común. */
const SUB_SYNONYMS: Record<string, string[]> = {
  calzado: ['zapatos', 'zapato', 'tenis', 'sandalias', 'botas', 'chanclas'],
  ropa: ['camisetas', 'camisas', 'pantalones', 'jeans', 'vestidos', 'medias', 'blusas'],
  bisuteria: ['aretes', 'collares', 'pulseras', 'anillos', 'joyas', 'relojes', 'gafas', 'gorras', 'bolsos'],
  barberia: ['barba', 'cortes', 'corte', 'barbero'],
  unas: ['manicure', 'pedicure', 'semipermanente', 'acrilicas'],
  drogueria: ['medicamentos', 'farmacia', 'drogas'],
  panaderia: ['pan', 'panes', 'pandebono'],
  heladeria: ['helados', 'helado', 'paletas'],
};

interface Props {
  /** Si viene, el formulario edita ese negocio; si no, crea uno nuevo. */
  initial?: EntityDetail;
  /** Prellenado sugerido por el asistente de IA (solo al crear). El dueño
   * puede editar cualquier campo antes de guardar: la IA nunca guarda nada
   * directamente. */
  draft?: BusinessDraft;
}

type PhotoKind = 'profile' | 'banner';

// Crear un negocio usa un asistente por pasos; editar uno existente usa una
// sola vista con todo el formulario junto (ver `editing` más abajo).
const STEPS = ['Datos básicos', 'Ubicación', 'Fotos'] as const;

// Weekday sigue la numeración de Go time.Weekday (0=domingo ... 6=sábado),
// igual a Date.getDay() en JS, así que el índice del arreglo coincide con weekday.
const WEEKDAY_LABELS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const SERVICE_MODE_OPTIONS: { value: ServiceMode; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { value: 'in_place', label: 'En el lugar', icon: 'storefront-outline' },
  { value: 'delivery', label: 'A domicilio', icon: 'bicycle-outline' },
  { value: 'both', label: 'Ambos', icon: 'checkmark-done-outline' },
];

function defaultHours(initial?: BusinessHour[]): BusinessHour[] {
  return Array.from({ length: 7 }, (_, weekday) => {
    const existing = initial?.find((h) => h.weekday === weekday);
    if (existing) return { ...existing };
    return { weekday, closed: true, is_24h: false, open_time: '08:00', close_time: '18:00' };
  });
}

// true si los 7 días tienen exactamente la misma configuración (aparte del
// weekday): así decidimos si mostrar el editor "un solo horario para todos
// los días" o la lista completa día por día.
function allDaysEqual(hours: BusinessHour[]): boolean {
  return hours.every(
    (h) =>
      h.closed === hours[0].closed &&
      h.is_24h === hours[0].is_24h &&
      h.open_time === hours[0].open_time &&
      h.close_time === hours[0].close_time,
  );
}

export function BusinessForm({ initial, draft }: Props) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const editing = Boolean(initial);

  const categories = useQuery({ queryKey: ['categories'], queryFn: categoriesApi.list, staleTime: 5 * 60_000 });

  const [step, setStep] = useState(0);

  const [name, setName] = useState(initial?.name ?? draft?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? draft?.description ?? '');
  // Frase corta: la línea que la tarjeta de Descubre muestra bajo el nombre.
  const [tagline, setTagline] = useState(initial?.tagline ?? '');
  const [categoryId, setCategoryId] = useState(initial?.category?.id ?? draft?.categoryId ?? '');
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [cityPickerOpen, setCityPickerOpen] = useState(false);
  const [subcategoryIds, setSubcategoryIds] = useState<string[]>(
    initial ? (initial.subcategories ?? []).map((s) => s.id) : draft?.subcategoryIds ?? [],
  );
  const [subPickerOpen, setSubPickerOpen] = useState(false);
  const [address, setAddress] = useState(initial?.address ?? draft?.address ?? '');
  const [city, setCity] = useState(initial?.city ?? '');
  // Evita que la auto-detección por GPS (más abajo) pise una ciudad que el
  // dueño ya eligió a mano o que vino de ubicar el pin en el mapa.
  const manualCityRef = useRef(Boolean(initial?.city));

  // Negocio nuevo sin ciudad definida todavía: al abrir el formulario,
  // intenta ubicar al dueño por GPS y preseleccionar la ciudad más cercana
  // de la lista, en vez de dejarla vacía esperando a que el dueño la elija a mano.
  useEffect(() => {
    if (initial) return;
    let cancelled = false;
    (async () => {
      try {
        const permission = await Location.requestForegroundPermissionsAsync();
        if (cancelled || permission.status !== 'granted' || manualCityRef.current) return;
        const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low });
        if (cancelled || manualCityRef.current) return;
        const results = await Location.reverseGeocodeAsync({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
        const resolvedCity = results[0]?.city;
        if (cancelled || !resolvedCity || manualCityRef.current) return;
        const match = COLOMBIAN_CITIES.find((c) => c.toLowerCase() === resolvedCity.trim().toLowerCase());
        if (match) setCity(match);
      } catch {
        // Sin permiso, sin GPS o sin conexión: se queda en el valor por defecto.
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [contact, setContact] = useState(initial?.contact_info ?? draft?.contact ?? '');
  const [coords, setCoords] = useState<Coords | null>(
    initial && hasLocation(initial) ? { latitude: initial.latitude, longitude: initial.longitude } : null,
  );
  const [pickerOpen, setPickerOpen] = useState(false);

  const [serviceMode, setServiceMode] = useState<ServiceMode>(initial?.service_mode ?? draft?.serviceMode ?? '');
  // «¿Qué vendes principalmente?»: solo al editar; al crear, lo sugiere la categoría.
  const [bizProfile, setBizProfile] = useState<BusinessProfile | undefined>(initial?.business_profile);
  const [hours, setHours] = useState<BusinessHour[]>(() => defaultHours(initial?.hours ?? draft?.hours));
  // Por defecto, si los 7 días ya son iguales (caso más común, y el de un
  // negocio nuevo) mostramos un solo horario para todos los días en vez de
  // obligar a llenar 7 filas idénticas; si ya difieren (un negocio existente
  // con horarios distintos por día, o un horario con excepciones que ya armó
  // la IA), mostramos la lista completa.
  const [sameAllDays, setSameAllDays] = useState(() => allDaysEqual(defaultHours(initial?.hours ?? draft?.hours)));
  // Selector de hora (en vez de texto libre): qué campo de qué control de
  // horario está esperando que el dueño elija una hora de la lista.
  const [timePicker, setTimePicker] = useState<{ value: string; onPick: (time: string) => void } | null>(null);

  const updateHour = (weekday: number, patch: Partial<BusinessHour>) => {
    setHours((prev) => prev.map((h) => (h.weekday === weekday ? { ...h, ...patch } : h)));
  };

  const applyToAllDays = (patch: Partial<BusinessHour>) => {
    setHours((prev) => prev.map((h) => ({ ...h, ...patch })));
  };

  const copyFirstDayToAll = () => {
    const template = hours[0];
    setHours((prev) => prev.map((h) => ({ ...template, weekday: h.weekday })));
  };

  const toggleSameAllDays = () => {
    if (!sameAllDays) copyFirstDayToAll();
    setSameAllDays((v) => !v);
  };

  // Fotos nuevas elegidas en este formulario; se suben al guardar. La galería
  // (y las publicaciones) se maneja directamente desde el perfil del negocio,
  // tanto al crear como al editar, así que aquí solo hay perfil y banner.
  const [profile, setProfile] = useState<UploadableImage | null>(null);
  const [banner, setBanner] = useState<UploadableImage | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedCategory = (categories.data ?? []).find((c) => c.id === categoryId) ?? null;
  const availableSubcategories: Subcategory[] = selectedCategory?.subcategories ?? [];
  const selectedSubcategories = availableSubcategories.filter((s) => subcategoryIds.includes(s.id));
  const said = foldWords(`${draft?.description ?? ''} ${description}`);
  const suggestedSubs = availableSubcategories.filter((sc) => !subcategoryIds.includes(sc.id) && foldWords(sc.name).some((w) => w.length > 3 && said.some((x) => x === w || x.startsWith(w.slice(0, -1)) || (SUB_SYNONYMS[w] ?? []).includes(x)))).slice(0, 4);
  // Los ejemplos siguen a la categoría elegida (2026-11-29).
  const ex = examplesFor(selectedCategory?.name, selectedSubcategories.map((x) => x.name));

  const selectCategory = (category: Category) => {
    setCategoryId(category.id);
    // Al cambiar de categoría, las subcategorías de la anterior ya no aplican.
    setSubcategoryIds((prev) => prev.filter((id) => (category.subcategories ?? []).some((s) => s.id === id)));
    setCategoryPickerOpen(false);
  };

  const choose = async (kind: PhotoKind) => {
    setError(null);
    try {
      const image = await pickImage(kind === 'profile' ? { aspect: [1, 1], maxWidth: 800 } : { aspect: [16, 9] });
      if (!image) return;
      if (kind === 'profile') setProfile(image);
      else setBanner(image);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos abrir la galería.');
    }
  };

  const goToBusiness = (id: string) => {
    if (editing && router.canGoBack()) router.back();
    else if (editing) router.replace({ pathname: '/business/[id]', params: { id } });
    // Recién creado: «Listo» con un solo siguiente paso (tablero «Primera vez», teléfono 5).
    else router.replace({ pathname: '/business/listo', params: { id } });
  };

  const goBack = () => {
    router.canGoBack() ? router.back() : router.replace('/(tabs)');
  };

  // Solo se usa en el asistente (crear): valida antes de pasar al siguiente paso.
  const stepError = (target: number): string | null => {
    if (target > 0 && name.trim().length < 2) return 'Escribe el nombre del negocio.';
    if (target > 0 && !categoryId) return 'Elige una categoría.';
    // Ya no hay una ciudad por defecto (antes arrancaba fija en "Cartagena"):
    // se pide explícitamente para no asumir ninguna región por el dueño.
    if (target > 1 && !city.trim()) return 'Elige una ciudad.';
    return null;
  };

  const goNext = () => {
    const err = stepError(step + 1);
    if (err) return setError(err);
    setError(null);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const goBackStep = () => {
    setError(null);
    if (step === 0) {
      goBack();
      return;
    }
    setStep((s) => Math.max(s - 1, 0));
  };

  const onSubmit = async () => {
    if (name.trim().length < 2) return setError('Escribe el nombre del negocio.');
    if (!categoryId) return setError('Elige una categoría.');

    setSaving(true);
    setError(null);
    try {
      const input: EntityInput = {
        name: name.trim(),
        description: description.trim(),
        tagline: tagline.trim(),
        category: categoryId,
        subcategory_ids: subcategoryIds,
        address: address.trim(),
        city: city.trim(),
        contact_info: contact.trim(),
        latitude: coords?.latitude ?? 0,
        longitude: coords?.longitude ?? 0,
        service_mode: serviceMode || undefined,
        business_profile: initial ? bizProfile : undefined,
        hours: hours.map((h) =>
          h.closed
            ? { weekday: h.weekday, closed: true, is_24h: false, open_time: '', close_time: '' }
            : h.is_24h
              ? { weekday: h.weekday, closed: false, is_24h: true, open_time: '', close_time: '' }
              : { weekday: h.weekday, closed: false, is_24h: false, open_time: h.open_time.trim(), close_time: h.close_time.trim() },
        ),
      };

      let id: string;
      if (initial) {
        await entitiesApi.update(initial.id, input);
        id = initial.id;
      } else {
        id = (await entitiesApi.create(input)).id;
      }

      // Las fotos van aparte: el negocio ya está guardado aunque alguna falle.
      const failed: string[] = [];
      const upload = async (label: string, task: () => Promise<unknown>) => {
        try {
          await task();
        } catch (e) {
          const detail = e instanceof Error ? e.message : null;
          failed.push(detail ? `${label} (${detail})` : label);
        }
      };
      if (profile) await upload('la foto de perfil', () => entitiesApi.uploadImage(id, 'profile', profile));
      if (banner) await upload('el banner', () => entitiesApi.uploadImage(id, 'banner', banner));

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        queryClient.invalidateQueries({ queryKey: ['my-entities'] }),
        queryClient.invalidateQueries({ queryKey: ['entity', id] }),
        queryClient.invalidateQueries({ queryKey: ['ledger', id] }),
      ]);

      if (failed.length === 0) notify(initial ? 'Cambios guardados ✓' : 'Negocio creado ✓');
      if (failed.length > 0) {
        Alert.alert(
          'Negocio guardado',
          `No pudimos subir ${failed.join(', ')}. Puedes intentarlo de nuevo desde "Editar negocio".`,
          [{ text: 'Entendido', onPress: () => goToBusiness(id) }],
        );
      } else {
        goToBusiness(id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No pudimos guardar el negocio.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!initial) return;
    Alert.alert('Eliminar negocio', `¿Seguro que quieres eliminar "${initial.name}"? Esta acción no se puede deshacer.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: async () => {
          setSaving(true);
          try {
            await entitiesApi.remove(initial.id);
            queryClient.removeQueries({ queryKey: ['entity', initial.id] });
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ['entities'] }),
              queryClient.invalidateQueries({ queryKey: ['my-entities'] }),
            ]);
            router.replace('/(tabs)/negocios');
          } catch (e) {
            setError(e instanceof Error ? e.message : 'No pudimos eliminar el negocio.');
            setSaving(false);
          }
        },
      },
    ]);
  };

  // Cuando se confirma una ubicación (búsqueda, toque en el mapa o "Usar mi
  // ubicación actual"), autocompletamos la Dirección con lo que se pudo
  // resolver automáticamente (reverse geocoding), sin bloquear si falla.
  // También derivamos la Ciudad del mismo resultado: antes quedaba fija en el
  // valor por defecto ("Cartagena") aunque el pin estuviera en otra ciudad
  // (hallazgo de UI: dirección y pin en Santa Marta, pero Ciudad en Cartagena).
  const onLocationConfirmed = (point: Coords, resolvedAddress: string | null, resolvedCity: string | null) => {
    setCoords(point);
    if (resolvedAddress) setAddress(resolvedAddress);
    if (resolvedCity) {
      const match = COLOMBIAN_CITIES.find((c) => c.toLowerCase() === resolvedCity.trim().toLowerCase());
      if (match) {
        setCity(match);
        manualCityRef.current = true;
      }
    }
    setPickerOpen(false);
  };

  const categoryField = (
    <View style={styles.field}>
      <Text style={styles.label}>Categoría</Text>
      {categories.isLoading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (categories.data ?? []).length === 0 ? (
        <Text style={styles.muted}>Todavía no hay categorías disponibles.</Text>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setCategoryPickerOpen(true)} style={styles.dropdown}>
          {selectedCategory ? (
            <View style={styles.dropdownSelected}>
              <Ionicons name={selectedCategory.icon as keyof typeof Ionicons.glyphMap} size={16} color={colors.primary} />
              <Text style={styles.dropdownText} numberOfLines={1}>
                {selectedCategory.name}
              </Text>
            </View>
          ) : (
            <Text style={styles.dropdownText} numberOfLines={1}>
              Elegir categoría
            </Text>
          )}
          <Ionicons name="chevron-down" size={18} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );

  const subcategoryField =
    categoryId && availableSubcategories.length > 0 ? (
      <View style={styles.field}>
        <Text style={styles.label}>Subcategorías</Text>
        <Pressable accessibilityRole="button" onPress={() => setSubPickerOpen(true)} style={styles.dropdown}>
          <Text style={styles.dropdownText} numberOfLines={1}>
            {selectedSubcategories.length > 0
              ? selectedSubcategories.map((s) => s.name).join(', ')
              : 'Elegir subcategorías (opcional)'}
          </Text>
          <Ionicons name="chevron-down" size={18} color={colors.muted} />
        </Pressable>
        {suggestedSubs.length ? (
          // Sugeridas por lo que escribió el dueño (2026-12-02): «ropa, zapatos» → Ropa, Calzado. Un toque y queda.
          <View style={styles.subSuggest}>
            <Text style={styles.subSuggestLabel}>Por lo que escribiste:</Text>
            {suggestedSubs.map((sc) => (
              <Pressable key={sc.id} accessibilityRole="button" accessibilityLabel={`Agregar ${sc.name}`} onPress={() => setSubcategoryIds((prev) => [...prev, sc.id])} style={styles.subChip}>
                <Ionicons name="add" size={14} color={colors.ink} />
                <Text style={styles.subChipText}>{sc.name}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    ) : null;

  const cityField = (
    <View style={styles.field}>
      <Text style={styles.label}>Ciudad</Text>
      <Pressable accessibilityRole="button" onPress={() => setCityPickerOpen(true)} style={styles.dropdown}>
        <Text style={styles.dropdownText} numberOfLines={1}>
          {city || 'Elegir ciudad'}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.muted} />
      </Pressable>
    </View>
  );

  const serviceModeField = (
    <View style={styles.field}>
      <Text style={styles.label}>¿Cómo prestas el servicio?</Text>
      <View style={styles.serviceModeRow}>
        {SERVICE_MODE_OPTIONS.map((opt) => {
          const active = serviceMode === opt.value;
          return (
            <Pressable
              key={opt.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setServiceMode(active ? '' : opt.value)}
              style={[styles.serviceModeOption, active && styles.serviceModeOptionActive]}
            >
              <Ionicons name={opt.icon} size={18} color={active ? colors.primary : colors.muted} />
              <Text style={[styles.serviceModeText, active && styles.serviceModeTextActive]} numberOfLines={1}>
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const profileField = initial ? (
    <View style={styles.field}>
      <Text style={styles.label}>¿Qué vendes principalmente?</Text>
      <Text style={styles.profileHint}>Ajusta los textos y las sugerencias al agregar lo que vendes. Igual puedes vender de todo.</Text>
      {PROFILE_OPTIONS.map((opt) => {
        const active = bizProfile === opt.value;
        return (
          <Pressable
            key={opt.value}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
            onPress={() => setBizProfile(opt.value)}
            style={[styles.profileOption, active && styles.serviceModeOptionActive]}
          >
            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={active ? colors.primary : colors.muted} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.serviceModeText, active && styles.serviceModeTextActive]}>{opt.label}</Text>
              <Text style={styles.profileHint}>{opt.hint}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  // Controles de un día (switches + horas), reutilizados tanto por el editor
  // "un horario para todos los días" (onChange escribe en los 7) como por
  // cada fila de la lista día por día (onChange escribe solo en ese día).
  const renderDayControls = (h: BusinessHour, onChange: (patch: Partial<BusinessHour>) => void) => (
    <>
      <View style={styles.hourControls}>
        <View style={styles.hourToggle}>
          <Text style={styles.hourToggleLabel}>Cerrado</Text>
          <Switch
            value={h.closed}
            onValueChange={(v) => onChange({ closed: v, is_24h: v ? false : h.is_24h })}
            trackColor={{ true: colors.primary + '55', false: colors.line }}
            thumbColor={h.closed ? colors.primary : '#fff'}
          />
        </View>
        {!h.closed ? (
          <View style={styles.hourToggle}>
            <Text style={styles.hourToggleLabel}>24 horas</Text>
            <Switch
              value={h.is_24h}
              onValueChange={(v) => onChange({ is_24h: v })}
              trackColor={{ true: colors.primary + '55', false: colors.line }}
              thumbColor={h.is_24h ? colors.primary : '#fff'}
            />
          </View>
        ) : null}
      </View>
      {!h.closed && !h.is_24h ? (
        <View style={styles.hourTimes}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setTimePicker({ value: h.open_time || '08:00', onPick: (time) => onChange({ open_time: time }) })}
            style={styles.hourTimeInput}
          >
            <Text style={styles.hourTimeInputText}>{h.open_time || '08:00'}</Text>
          </Pressable>
          <Text style={styles.muted}>a</Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setTimePicker({ value: h.close_time || '18:00', onPick: (time) => onChange({ close_time: time }) })}
            style={styles.hourTimeInput}
          >
            <Text style={styles.hourTimeInputText}>{h.close_time || '18:00'}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );

  const hoursField = (
    <View style={styles.field}>
      <Text style={styles.label}>Horario de atención</Text>

      <Pressable accessibilityRole="button" onPress={toggleSameAllDays} style={styles.hoursModeToggle}>
        <Ionicons name={sameAllDays ? 'checkbox' : 'square-outline'} size={20} color={colors.primary} />
        <Text style={styles.hoursModeText}>Usar el mismo horario todos los días</Text>
      </Pressable>

      {sameAllDays ? (
        <View style={styles.hourRow}>
          <Text style={styles.hourDay}>Todos los días</Text>
          {renderDayControls(hours[0], applyToAllDays)}
        </View>
      ) : (
        <>
          <Pressable accessibilityRole="button" onPress={copyFirstDayToAll} style={styles.hoursCopyLink}>
            <Ionicons name="copy-outline" size={14} color={colors.primary} />
            <Text style={styles.hoursCopyLinkText}>
              Copiar el horario de {WEEKDAY_LABELS[hours[0].weekday]} a todos los días
            </Text>
          </Pressable>
          <View style={styles.hoursList}>
            {hours.map((h) => (
              <View key={h.weekday} style={styles.hourRow}>
                <Text style={styles.hourDay}>{WEEKDAY_LABELS[h.weekday]}</Text>
                {renderDayControls(h, (patch) => updateHour(h.weekday, patch))}
              </View>
            ))}
          </View>
        </>
      )}

      <Text style={styles.muted}>
        Usa el formato de 24 horas (ej. 18:00). Si el negocio cruza la medianoche, escribe la hora de cierre del día
        siguiente (ej. 18:00 a 02:00).
      </Text>
    </View>
  );

  const locationField = (
    <View style={styles.field}>
      <Text style={styles.label}>Ubicación en el mapa</Text>
      {coords ? (
        <View style={styles.locationPreviewMap}>
          <MapView
            style={styles.locationPreviewMapInner}
            pointerEvents="none"
            scrollEnabled={false}
            zoomEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            region={{ ...coords, latitudeDelta: 0.01, longitudeDelta: 0.01 }}
          >
            <Marker coordinate={coords} />
          </MapView>
        </View>
      ) : (
        <Text style={styles.muted}>Sin ubicación: el negocio solo aparecerá en la lista, no en el mapa.</Text>
      )}
      <Button title={coords ? 'Cambiar ubicación' : 'Elegir en el mapa'} variant="secondary" onPress={() => setPickerOpen(true)} />
    </View>
  );

  const modals = (
    <>
      <LocationPickerModal
        visible={pickerOpen}
        initial={coords}
        onCancel={() => setPickerOpen(false)}
        onConfirm={onLocationConfirmed}
      />

      <TimePickerModal
        visible={!!timePicker}
        initial={timePicker?.value ?? '08:00'}
        onClose={() => setTimePicker(null)}
        onPick={(time) => {
          timePicker?.onPick(time);
          setTimePicker(null);
        }}
      />

      <CategoryPickerModal
        visible={categoryPickerOpen}
        options={categories.data ?? []}
        selectedId={categoryId}
        onSelect={selectCategory}
        onClose={() => setCategoryPickerOpen(false)}
      />

      <SubcategoryPickerModal
        visible={subPickerOpen}
        categoryName={selectedCategory?.name ?? ''}
        options={availableSubcategories}
        selectedIds={subcategoryIds}
        onClose={() => setSubPickerOpen(false)}
        onToggle={(id) =>
          setSubcategoryIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
        }
      />

      <CityPickerModal
        visible={cityPickerOpen}
        selected={city}
        onSelect={(value) => {
          setCity(value);
          manualCityRef.current = true;
          setCityPickerOpen(false);
        }}
        onClose={() => setCityPickerOpen(false)}
      />
    </>
  );

  // ---- Editar: una sola vista con todo el formulario junto ----
  if (editing) {
    return (
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={goBack} style={styles.headerButton}>
            <Ionicons name="chevron-back" size={24} color={colors.ink} />
          </Pressable>
          <Text style={styles.headerTitle}>Editar negocio</Text>
        </View>

        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.sectionTitle}>Fotos</Text>
          <View style={styles.field}>
            <View style={styles.photoRow}>
              <PhotoSlot
                label="Perfil"
                shape="square"
                uri={profile?.uri ?? resolveImageUrl(initial?.profile_url)}
                onPress={() => void choose('profile')}
              />
              <PhotoSlot
                label="Banner"
                shape="wide"
                uri={banner?.uri ?? resolveImageUrl(initial?.banner_url)}
                onPress={() => void choose('banner')}
              />
            </View>
            <Text style={styles.muted}>Las demás fotos y publicaciones se administran desde el perfil del negocio.</Text>
          </View>

          <Text style={styles.sectionTitle}>Información</Text>
          <TextField
            label="Nombre del negocio"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            placeholder={`Por ejemplo: ${ex.business}`}
          />

          {categoryField}
          {subcategoryField}

          <TextField
            label="Descripción"
            value={description}
            onChangeText={setDescription}
            autoCapitalize="sentences"
            multiline
            placeholder={`Qué ofreces y qué te hace diferente. Por ejemplo: ${ex.item}, ${ex.detail.charAt(0).toLocaleLowerCase('es') + ex.detail.slice(1)}.`}
            style={styles.multiline}
            labelAccessory={
              <AIWritingAssist
                kind="business_description"
                label={description.trim() ? 'Mejorar con Empre AI' : 'Redactar con Empre AI'}
                currentText={description}
                businessName={name}
                categoryName={selectedCategory?.name}
                onApply={setDescription}
                entityId={initial?.id}
              />
            }
          />

          <TextField
            label="Frase corta"
            value={tagline}
            onChangeText={setTagline}
            autoCapitalize="sentences"
            maxLength={80}
            placeholder={`Por ejemplo: ${ex.tagline}`}
            labelAccessory={
              <AIWritingAssist
                kind="business_tagline"
                label={tagline.trim() ? 'Mejorar' : 'Sugerir con Empre AI'}
                currentText={tagline || description}
                businessName={name}
                categoryName={selectedCategory?.name}
                onApply={(t) => setTagline(t.slice(0, 80))}
                entityId={initial?.id}
              />
            }
            // Contador debajo; arriba, la sugerencia de Empre AI (2026-12-02).
            hint={`${tagline.length}/80 · sale en Descubre`}
          />

          <Text style={styles.sectionTitle}>Ubicación y horario</Text>
          <TextField label="Dirección" value={address} onChangeText={setAddress} autoCapitalize="words" placeholder="Calle, barrio o referencia" />
          {cityField}
          <TextField
            label="Teléfono de contacto"
            value={contact}
            onChangeText={setContact}
            placeholder="300 123 4567"
            maxLength={10}
          />

          {locationField}
          {serviceModeField}
          {profileField}
          {hoursField}

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Button title="Guardar cambios" onPress={onSubmit} loading={saving} />
          <Button title="Eliminar negocio" variant="ghost" onPress={confirmDelete} disabled={saving} />
        </ScrollView>

        {modals}
      </KeyboardAvoidingView>
    );
  }

  // ---- Crear: asistente por pasos ----
  const isLastStep = step === STEPS.length - 1;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={goBackStep} style={styles.headerButton}>
          <Ionicons name="chevron-back" size={24} color={colors.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>Nuevo negocio</Text>
      </View>

      <View style={styles.stepper}>
        {STEPS.map((label, index) => {
          const active = index === step;
          const done = index < step;
          return (
            <View key={label} style={styles.stepItem}>
              <View style={[styles.stepDot, active && styles.stepDotActive, done && styles.stepDotDone]}>
                {done ? (
                  <Ionicons name="checkmark" size={12} color="#fff" />
                ) : (
                  <Text style={[styles.stepDotText, active && styles.stepDotTextActive]}>{index + 1}</Text>
                )}
              </View>
              <Text style={[styles.stepLabel, active && styles.stepLabelActive]} numberOfLines={1}>
                {label}
              </Text>
              {index < STEPS.length - 1 ? <View style={styles.stepLine} /> : null}
            </View>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxl }]}
        keyboardShouldPersistTaps="handled"
      >
        {step === 0 ? (
          <>
            <TextField
              label="Nombre del negocio"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              placeholder={`Por ejemplo: ${ex.business}`}
            />

            {draft?.nameSuggestions && draft.nameSuggestions.length > 0 ? (
              <View style={styles.nameSuggestions}>
                <Text style={styles.nameSuggestionsLabel}>Sugerencias de la IA:</Text>
                <View style={styles.nameSuggestionsRow}>
                  {draft.nameSuggestions.map((suggestion) => (
                    <Pressable
                      key={suggestion}
                      accessibilityRole="button"
                      onPress={() => setName(suggestion)}
                      style={[styles.nameSuggestionChip, name === suggestion && styles.nameSuggestionChipActive]}
                    >
                      <Text
                        style={[
                          styles.nameSuggestionChipText,
                          name === suggestion && styles.nameSuggestionChipTextActive,
                        ]}
                      >
                        {suggestion}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {categoryField}
            {subcategoryField}

            <TextField
              label="Descripción"
              value={description}
              onChangeText={setDescription}
              autoCapitalize="sentences"
              multiline
              placeholder={`Qué ofreces y qué te hace diferente. Por ejemplo: ${ex.item}, ${ex.detail.charAt(0).toLocaleLowerCase('es') + ex.detail.slice(1)}.`}
              style={styles.multiline}
              labelAccessory={
                <AIWritingAssist
                  kind="business_description"
                  label={description.trim() ? 'Mejorar con Empre AI' : 'Redactar con Empre AI'}
                  currentText={description}
                  businessName={name}
                  categoryName={selectedCategory?.name}
                  onApply={setDescription}
                  entityId={initial?.id}
                />
              }
            />

            <TextField
              label="Frase corta"
              value={tagline}
              onChangeText={setTagline}
              autoCapitalize="sentences"
              maxLength={80}
              placeholder={`Por ejemplo: ${ex.tagline}`}
              labelAccessory={
                <AIWritingAssist
                  kind="business_tagline"
                  label={tagline.trim() ? 'Mejorar' : 'Sugerir con Empre AI'}
                  currentText={tagline || description}
                  businessName={name}
                  categoryName={selectedCategory?.name}
                  onApply={(t) => setTagline(t.slice(0, 80))}
                  entityId={initial?.id}
                />
              }
              // Contador debajo; arriba, la sugerencia de Empre AI (2026-12-02).
              hint={`${tagline.length}/80 · sale en Descubre`}
            />

            {serviceModeField}
          </>
        ) : null}

        {step === 1 ? (
          <>
            <TextField label="Dirección" value={address} onChangeText={setAddress} autoCapitalize="words" placeholder="Calle, barrio o referencia" />
            {cityField}
            <TextField
              label="Teléfono de contacto"
              value={contact}
              onChangeText={setContact}
              placeholder="300 123 4567"
              maxLength={10}
            />

            {locationField}
            {hoursField}
          </>
        ) : null}

        {step === 2 ? (
          <View style={styles.field}>
            <Text style={styles.label}>Fotos</Text>
            <View style={styles.photoRow}>
              <PhotoSlot
                label="Perfil"
                shape="square"
                uri={profile?.uri ?? null}
                onPress={() => void choose('profile')}
              />
              <PhotoSlot label="Banner" shape="wide" uri={banner?.uri ?? null} onPress={() => void choose('banner')} />
            </View>
            <Text style={styles.muted}>
              Las fotos de la galería y las publicaciones las agregas después, desde el perfil del negocio.
            </Text>
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View style={styles.navRow}>
          {step > 0 ? (
            <Button title="Atrás" variant="secondary" onPress={() => setStep((s) => Math.max(s - 1, 0))} style={styles.navButton} disabled={saving} />
          ) : null}
          {isLastStep ? (
            <Button title="Crear negocio" onPress={onSubmit} loading={saving} style={styles.navButton} />
          ) : (
            <Button title="Continuar" onPress={goNext} style={styles.navButton} />
          )}
        </View>

        {isLastStep ? (
          <Text style={styles.muted}>Tu negocio quedará en revisión hasta que verifiquemos tu identidad.</Text>
        ) : null}
      </ScrollView>

      {modals}
    </KeyboardAvoidingView>
  );
}

const WHEEL_ITEM_HEIGHT = 44;
const WHEEL_VISIBLE_COUNT = 5;
const WHEEL_HEIGHT = WHEEL_ITEM_HEIGHT * WHEEL_VISIBLE_COUNT;
// Relleno arriba/abajo para que el primer y último valor también puedan
// llegar al centro de la rueda (donde está la selección).
const WHEEL_PADDING = WHEEL_ITEM_HEIGHT * Math.floor(WHEEL_VISIBLE_COUNT / 2);

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

/** Una rueda deslizable (como la de un reloj despertador) para elegir un
 * valor de una lista corta: se desliza y el valor se "engancha" al llegar
 * al centro, resaltado entre dos líneas guía. */
function Wheel({ data, value, onChange }: { data: string[]; value: string; onChange: (v: string) => void }) {
  const listRef = useRef<FlatList<string>>(null);
  const index = Math.max(0, data.indexOf(value));

  const snapToIndex = (i: number) => {
    const clamped = Math.max(0, Math.min(data.length - 1, i));
    const picked = data[clamped];
    if (picked !== undefined && picked !== value) onChange(picked);
  };

  const onMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    snapToIndex(Math.round(event.nativeEvent.contentOffset.y / WHEEL_ITEM_HEIGHT));
  };

  return (
    <View style={styles.wheel}>
      <View pointerEvents="none" style={styles.wheelHighlight} />
      <FlatList
        ref={listRef}
        data={data}
        keyExtractor={(item) => item}
        showsVerticalScrollIndicator={false}
        snapToInterval={WHEEL_ITEM_HEIGHT}
        decelerationRate="fast"
        getItemLayout={(_, i) => ({ length: WHEEL_ITEM_HEIGHT, offset: WHEEL_ITEM_HEIGHT * i, index: i })}
        initialScrollIndex={index}
        contentContainerStyle={{ paddingVertical: WHEEL_PADDING }}
        onMomentumScrollEnd={onMomentumEnd}
        renderItem={({ item }) => (
          <Pressable
            style={styles.wheelItem}
            accessibilityRole="button"
            onPress={() => {
              const i = data.indexOf(item);
              listRef.current?.scrollToIndex({ index: i, animated: true });
              snapToIndex(i);
            }}
          >
            <Text style={[styles.wheelItemText, item === value && styles.wheelItemTextActive]}>{item}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

/** Selector de hora tipo "rueda" (como un reloj despertador), en vez de
 * texto libre: evita horas inválidas como "25:99" que antes se podían
 * escribir a mano, y es más rápido de usar que una lista larga. */
function TimePickerModal({
  visible,
  initial,
  onClose,
  onPick,
}: {
  visible: boolean;
  initial: string;
  onClose: () => void;
  onPick: (time: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const [hh, mm] = initial.split(':');
  const [hour, setHour] = useState(hh || '08');
  const [minute, setMinute] = useState(mm || '00');
  // Cambia en cada apertura (onShow) para forzar que las ruedas se vuelvan a
  // montar con la posición de scroll correcta; si no, al reabrir con un
  // valor distinto (p. ej. pasar de "Apertura" a "Cierre") se quedaban
  // mostrando la posición de la vez anterior.
  const [openId, setOpenId] = useState(0);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
      onShow={() => {
        const [h, m] = initial.split(':');
        setHour(h || '08');
        setMinute(m || '00');
        setOpenId((id) => id + 1);
      }}
    >
      <Pressable style={styles.modalBackdrop} onPress={onClose} />
      <View style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.modalTitle}>Elige una hora</Text>
        <View style={styles.wheelRow}>
          <Wheel key={`h-${openId}`} data={HOURS} value={hour} onChange={setHour} />
          <Text style={styles.wheelColon}>:</Text>
          <Wheel key={`m-${openId}`} data={MINUTES} value={minute} onChange={setMinute} />
        </View>
        <Button title="Confirmar" onPress={() => onPick(`${hour}:${minute}`)} />
      </View>
    </Modal>
  );
}

function CategoryPickerModal({
  visible,
  options,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  options: Category[];
  selectedId: string;
  onSelect: (category: Category) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose} />
      <View style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.modalTitle}>Elige una categoría</Text>
        <ScrollView style={styles.modalList} contentContainerStyle={{ gap: spacing.xs }}>
          {options.map((category) => {
            const active = category.id === selectedId;
            return (
              <Pressable
                key={category.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onSelect(category)}
                style={[styles.modalOption, active && styles.modalOptionActive]}
              >
                <View style={styles.modalOptionLeft}>
                  <Ionicons name={category.icon as keyof typeof Ionicons.glyphMap} size={18} color={active ? colors.primary : colors.muted} />
                  <Text style={[styles.modalOptionText, active && styles.modalOptionTextActive]}>{category.name}</Text>
                </View>
                {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

function SubcategoryPickerModal({
  visible,
  categoryName,
  options,
  selectedIds,
  onToggle,
  onClose,
}: {
  visible: boolean;
  categoryName: string;
  options: Subcategory[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose} />
      <View style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.modalTitle}>Subcategorías de {categoryName}</Text>
        <Text style={styles.muted}>Puedes elegir varias.</Text>
        <ScrollView style={styles.modalList} contentContainerStyle={{ gap: spacing.xs }}>
          {options.map((sub) => {
            const active = selectedIds.includes(sub.id);
            return (
              <Pressable
                key={sub.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onToggle(sub.id)}
                style={[styles.modalOption, active && styles.modalOptionActive]}
              >
                <Text style={[styles.modalOptionText, active && styles.modalOptionTextActive]}>{sub.name}</Text>
                {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
        <Button title="Listo" onPress={onClose} />
      </View>
    </Modal>
  );
}

function CityPickerModal({
  visible,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selected: string;
  onSelect: (city: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const normalizedSelected = selected.trim().toLowerCase();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.modalBackdrop} onPress={onClose} />
      <View style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.modalTitle}>Elige una ciudad</Text>
        <ScrollView style={styles.modalList} contentContainerStyle={{ gap: spacing.xs }}>
          {COLOMBIAN_CITIES.map((option) => {
            const active = option.toLowerCase() === normalizedSelected;
            return (
              <Pressable
                key={option}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onSelect(option)}
                style={[styles.modalOption, active && styles.modalOptionActive]}
              >
                <Text style={[styles.modalOptionText, active && styles.modalOptionTextActive]}>{option}</Text>
                {active ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

function PhotoSlot({
  label,
  uri,
  shape,
  onPress,
}: {
  label: string;
  uri: string | null;
  shape: 'square' | 'wide';
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Elegir foto: ${label}`}
      onPress={onPress}
      style={[styles.slot, shape === 'square' ? styles.slotSquare : styles.slotWide]}
    >
      {uri ? (
        <>
          <Image accessible={false} source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
          <View style={styles.editBadge}>
            <Ionicons name="pencil" size={14} color="#fff" />
          </View>
        </>
      ) : (
        <View style={styles.slotEmpty}>
          <Ionicons name="image-outline" size={24} color={colors.muted} />
          <Text style={styles.slotText}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  subSuggest: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  subSuggestLabel: { fontSize: 12.5, fontFamily: fonts.ui.semibold, color: colors.muted },
  subChip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 34, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.line },
  subChipText: { fontSize: 13, fontFamily: fonts.ui.semibold, color: colors.ink },
  screen: { flex: 1, backgroundColor: colors.bg },
  counter: { fontSize: 11.5, fontFamily: fonts.ui.semibold, color: colors.muted },
  locationPreviewMap: {
    height: 120,
    borderRadius: radius.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.line,
  },
  locationPreviewMapInner: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  headerButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '700', fontFamily: fonts.ui.bold, color: colors.ink },
  // Con su borde de abajo: al bajar, el formulario pasa por debajo y no parece tapado (revisión 2026-12-02).
  stepper: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.bg,
  },
  stepItem: { flex: 1, alignItems: 'center' },
  stepDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  stepDotActive: { borderWidth: 2, borderColor: colors.selected },
  stepDotDone: { backgroundColor: colors.finance, borderColor: colors.finance },
  stepDotText: { fontSize: 12, fontFamily: fonts.ui.bold, color: colors.muted },
  stepDotTextActive: { color: colors.selected },
  stepLabel: { fontSize: 11, fontFamily: fonts.ui.medium, color: colors.muted, marginTop: 4, textAlign: 'center' },
  stepLabelActive: { color: colors.ink, fontFamily: fonts.ui.semibold },
  stepLine: {
    position: 'absolute',
    top: 11,
    left: '62%',
    right: '-38%',
    height: 1.5,
    backgroundColor: colors.line,
  },
  content: { padding: spacing.lg, gap: spacing.lg },
  field: { gap: spacing.sm },
  label: { fontSize: 14, fontWeight: '600', fontFamily: fonts.ui.semibold, color: colors.ink },
  sectionTitle: {
    fontSize: 12,
    fontFamily: fonts.ui.bold,
    color: colors.primary,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: spacing.md,
  },
  subLabel: { marginTop: spacing.sm },
  muted: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.muted },
  error: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.danger },
  multiline: { minHeight: 96, textAlignVertical: 'top', paddingTop: 12, fontFamily: fonts.ui.regular, fontSize: 15, lineHeight: 21 },
  dropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.well,
  },
  dropdownSelected: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dropdownText: { flex: 1, fontSize: 15, fontFamily: fonts.ui.medium, color: colors.ink, marginRight: spacing.sm },
  photoRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  slot: {
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  slotSquare: { width: 96, height: 96 },
  slotWide: { flex: 1, height: 96 },
  slotEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  slotText: { fontSize: 12, fontFamily: fonts.ui.semibold, color: colors.muted },
  editBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameSuggestions: { gap: spacing.xs, marginTop: -spacing.sm },
  nameSuggestionsLabel: { fontSize: 12, fontFamily: fonts.ui.medium, color: colors.muted },
  nameSuggestionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  nameSuggestionChip: {
    paddingHorizontal: spacing.sm,
    height: 32,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  nameSuggestionChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  nameSuggestionChipText: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.ink },
  nameSuggestionChipTextActive: { fontFamily: fonts.ui.bold, color: colors.onPrimary},
  serviceModeRow: { flexDirection: 'row', gap: spacing.sm },
  serviceModeOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 44,
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.xs,
    backgroundColor: colors.well,
  },
  serviceModeOptionActive: { borderColor: colors.primary, backgroundColor: colors.primary + '1A' },
  profileOption: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, marginTop: spacing.sm },
  profileHint: { fontSize: 12.5, fontFamily: fonts.ui.medium, color: colors.muted },
  serviceModeText: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.muted },
  serviceModeTextActive: { fontFamily: fonts.ui.semibold, color: colors.primary },
  hoursModeToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  hoursModeText: { fontSize: 13, fontFamily: fonts.ui.medium, color: colors.ink },
  hoursCopyLink: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
  hoursCopyLinkText: { fontSize: 12, fontFamily: fonts.ui.semibold, color: colors.primary },
  hoursList: { gap: spacing.sm },
  hourRow: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
    backgroundColor: colors.surface,
  },
  hourDay: { fontSize: 14, fontFamily: fonts.ui.semibold, color: colors.ink },
  hourControls: { flexDirection: 'row', gap: spacing.lg },
  hourToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  hourToggleLabel: { fontSize: 12, fontFamily: fonts.ui.medium, color: colors.muted },
  hourTimes: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  hourTimeInput: {
    minHeight: 40,
    minWidth: 72,
    borderWidth: 1.5,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hourTimeInputText: { fontSize: 15, fontFamily: fonts.ui.medium, color: colors.ink },
  navRow: { flexDirection: 'row', gap: spacing.sm },
  navButton: { flex: 1 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  modalSheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
    maxHeight: '70%',
  },
  modalTitle: { fontSize: 17, fontFamily: fonts.display.semibold, color: colors.ink },
  modalList: { marginVertical: spacing.sm },
  wheelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginVertical: spacing.md,
  },
  wheel: { width: 88, height: WHEEL_HEIGHT },
  wheelHighlight: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: WHEEL_PADDING,
    height: WHEEL_ITEM_HEIGHT,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  wheelItem: { height: WHEEL_ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  wheelItemText: { fontSize: 18, fontFamily: fonts.ui.medium, color: colors.muted },
  wheelItemTextActive: { fontSize: 22, fontFamily: fonts.ui.bold, color: colors.primary },
  wheelColon: { fontSize: 22, fontFamily: fonts.ui.bold, color: colors.ink },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  modalOptionLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  modalOptionActive: { backgroundColor: colors.primary + '1A' },
  modalOptionText: { fontSize: 15, fontFamily: fonts.ui.medium, color: colors.ink },
  modalOptionTextActive: { fontFamily: fonts.ui.semibold, color: colors.primary },
});
