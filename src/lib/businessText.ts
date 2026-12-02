import type { BusinessHour } from '@/api/types';

/**
 * «¿Qué negocio tienes? Escríbelo como lo dirías» (tablero «Primera vez», teléfono 3). Se entiende con reglas, sin
 * modelo de lenguaje: el tipo de negocio, los días y el horario, y el nombre si lo dice. Lo que no se entiende no se
 * inventa: queda para el formulario.
 */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// Palabras de todos los días que apuntan a una categoría (se compara con su nombre, sin tildes).
const HINTS: [RegExp, string[]][] = [
  [/\b(barberia|barbero|peluqueria|corte de pelo|cortes)\b/, ['barberia', 'peluqueria', 'belleza']],
  [/\b(unas|manicure|pedicure|spa|maquillaje|estetica)\b/, ['belleza', 'unas', 'estetica']],
  [/\b(restaurante|almuerzo|almuerzos|comida|corrientazo|asadero|pizzeria|hamburguesa|empanadas|fritos)\b/, ['restaurante', 'comida', 'alimentos']],
  [/\b(cafe|cafeteria|panaderia|pasteleria|reposteria|tortas)\b/, ['panaderia', 'cafe', 'comida']],
  [/\b(ropa|zapatos|calzado|tenis|boutique|accesorios)\b/, ['ropa', 'moda', 'tienda']],
  [/\b(tienda|minimercado|supermercado|abarrotes|miscelanea)\b/, ['tienda', 'mercado']],
  [/\b(taller|mecanico|motos|llantas|lavadero)\b/, ['taller', 'vehiculos', 'motos']],
  [/\b(drogueria|farmacia)\b/, ['drogueria', 'farmacia', 'salud']],
];

const DAYS: [RegExp, number][] = [
  [/^lun/, 1], [/^mar/, 2], [/^mie/, 3], [/^jue/, 4], [/^vie/, 5], [/^sab/, 6], [/^dom/, 0],
];
const DAY_NAMES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

function dayOf(word: string): number | null {
  const w = norm(word);
  for (const [re, d] of DAYS) if (re.test(w)) return d;
  return null;
}

/** «9», «9:30», «8 pm» → minutos desde la medianoche; `after` ayuda a leer «de 9 a 8» como 9 am a 8 pm. */
function toMin(h: string, m: string | undefined, ampm: string | undefined, after?: number): number {
  let hour = Number(h);
  const min = m ? Number(m) : 0;
  const ap = ampm ? norm(ampm).replace(/\./g, '') : '';
  if (ap.startsWith('p') && hour < 12) hour += 12;
  if (ap.startsWith('a') && hour === 12) hour = 0;
  let t = hour * 60 + min;
  if (!ap && after !== undefined && t <= after) t += 12 * 60;
  return t;
}

const hhmm = (t: number) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
const clock = (t: number) => {
  const h = Math.floor(t / 60) % 24;
  const m = t % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
};

export interface ParsedHours {
  hours: BusinessHour[];
  text: string;
}

/** Los días y el horario: «de lunes a sábado de 9 a 8», «lunes a viernes 8am a 6pm», «todos los días de 7 a 7». */
export function parseHours(text: string): ParsedHours | null {
  const t = norm(text);
  // Los números sueltos, no pedazos de un celular («312-684…»).
  const time = t.match(/(de\s+|desde\s+)?(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?\s*(?:a|hasta|-)\s*(\d{1,2})(?::(\d{2}))?(?!\d)\s*(a\.?\s?m\.?|p\.?\s?m\.?)?/);
  if (!time) return null;
  time.splice(1, 1);
  const open = toMin(time[1], time[2], time[3]);
  const close = toMin(time[4], time[5], time[6], open);
  if (close <= open || close - open > 20 * 60) return null;

  let days: number[] = [];
  const range = t.match(/(lun\w*|mar\w*|mie\w*|jue\w*|vie\w*|sab\w*|dom\w*)\s*(?:a|hasta|-)\s*(lun\w*|mar\w*|mie\w*|jue\w*|vie\w*|sab\w*|dom\w*)/);
  // Sin días («abro de 12 a 8»): todos los días, solo si se nota que es un horario (se puede cambiar después).
  const saysHours = /\b(abr[oe]|abrimos|atiend[oe]|atendemos|horario|trabajo|trabajamos)\b/.test(t) || Boolean(t.match(/(?:de|desde)\s+\d{1,2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)?\s*(?:a|hasta)\s+\d/));
  if (/todos los dias|toda la semana|de lunes a domingo/.test(t) || (!range && saysHours)) days = [0, 1, 2, 3, 4, 5, 6];
  else if (range) {
    const a = dayOf(range[1]);
    const b = dayOf(range[2]);
    if (a === null || b === null) return null;
    for (let d = a; ; d = (d + 1) % 7) {
      days.push(d);
      if (d === b || days.length > 7) break;
    }
  } else return null;

  const hours: BusinessHour[] = Array.from({ length: 7 }, (_, weekday) =>
    days.includes(weekday)
      ? { weekday, closed: false, is_24h: false, open_time: hhmm(open), close_time: hhmm(close) }
      : { weekday, closed: true, is_24h: false, open_time: '', close_time: '' },
  );
  const span = days.length === 7 ? 'Todos los días' : `${cap(DAY_NAMES[days[0]])} a ${DAY_NAMES[days[days.length - 1]]}`;
  return { hours, text: `${span} · ${clock(open)} a ${clock(close)}` };
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** El tipo de negocio entre las categorías de Empre: por su nombre en el texto o por palabras de todos los días. */
export function guessCategory<T extends { id: string; name: string }>(text: string, categories: T[]): T | null {
  const t = norm(text);
  // Palabras completas (2026-11-24): «barbería» contiene «bar», pero no es un bar. Primero los nombres más largos.
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const whole = (w: string) => new RegExp(`(^|[^a-z0-9])${esc(w)}($|[^a-z0-9])`).test(t);
  const starts = (w: string) => new RegExp(`(^|[^a-z0-9])${esc(w)}`).test(t);
  const byName = [...categories]
    .sort((x, y) => y.name.length - x.name.length)
    .find((c) => {
      const n = norm(c.name);
      return whole(n) || n.split(/[\s,/]+/).some((w) => w.length >= 5 && w !== 'y' && starts(w));
    });
  if (byName) return byName;
  for (const [re, keys] of HINTS) {
    if (!re.test(t)) continue;
    const hit = categories.find((c) => keys.some((k) => norm(c.name).includes(k)));
    if (hit) return hit;
  }
  return null;
}

/** El nombre, solo si lo dice: «se llama Barbería El Prado», «mi negocio es Casa Canoas». */
export function guessName(text: string): string | null {
  const m = text.match(/(?:se llama|se llamar[aá]|mi negocio es|el nombre es)\s+[«"']?([^,.«»"'\n]{2,40})/i);
  return m ? m[1].trim() : null;
}

export interface Understood {
  name: string | null;
  categoryId: string | null;
  categoryName: string | null;
  hours: ParsedHours | null;
  /** El WhatsApp o celular, si lo dijo («300 123 4567»). */
  phone: string | null;
  /** Si dijo que hace domicilios (true), que no hace (false) o no lo dijo (null). */
  delivery: boolean | null;
  /** El barrio o la zona, si lo dijo («en Taganga», «en el centro»). */
  zone: string | null;
  chips: { k: string; v: string }[];
  /** Lo que falta para que lo encuentren y le escriban (revisión 2026-12-02). */
  missing: ('Zona' | 'Horario' | 'WhatsApp' | 'Domicilios')[];
}

/** El celular colombiano que dijo, en 10 dígitos («300 123 4567», «+57 3001234567»). */
export function guessPhone(text: string): string | null {
  const m = text.replace(/[\s.-]/g, '').match(/(?:\+?57)?(3\d{9})/);
  return m ? m[1] : null;
}

const WORD = '[A-Za-zÁÉÍÓÚÑáéíóúñü]+';
// Palabras que cortan la zona: «barrio Manga y abro…», «en Crespo de 9 a 5».
const ZONE_STOP = /^(y|de|del|desde|con|abro|abrimos|atiendo|hago|no|mi|el|la|los|las|para|por|todos|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|whatsapp|celular|numero|número)$/i;

const titleCase = (z: string) =>
  z
    .split(/\s+/)
    .map((w, i) => (i > 0 && /^(de|del|la|las|los|el)$/i.test(w) ? w.toLowerCase() : w.charAt(0).toLocaleUpperCase('es') + w.slice(1).toLowerCase()))
    .join(' ');

/** La zona: «barrio Santa Mónica», «estoy ubicado en el barrio Manga», «en Taganga», «en el centro». No toma «en línea». */
export function guessZone(text: string): string | null {
  const take = (rest: string) => {
    const words: string[] = [];
    for (const w of rest.split(/\s+/)) {
      const clean = w.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñü]/g, '');
      if (!clean || (words.length > 0 && ZONE_STOP.test(clean)) || words.length >= 3) break;
      words.push(clean);
      if (/[,.;]$/.test(w)) break;
    }
    return words.join(' ');
  };
  // 1) «barrio …», «sector …», «urbanización …» (con o sin mayúscula)
  const b = text.match(new RegExp(`\\b(?:barrio|sector|urbanizaci[oó]n|conjunto)\\s+(${WORD}(?:[\\s,.;]+${WORD}){0,3})`, 'i'));
  if (b) {
    const z = take(b[1]);
    if (z) return titleCase(z);
  }
  // 2) «en el centro»
  if (/\ben\s+el\s+centro\b/i.test(text)) return 'El centro';
  // 3) «ubicado en …», «queda en …», «estamos en …» y «en Taganga» (este último solo con mayúscula)
  const u = text.match(new RegExp(`\\b(?:ubicad[oa]s?|queda|quedamos|estamos|estoy)\\s+en\\s+(${WORD}(?:\\s+${WORD}){0,3})`, 'i'));
  const e = u ?? text.match(new RegExp(`\\ben\\s+([A-ZÁÉÍÓÚÑ]${WORD.slice(0, -1)}*(?:\\s+[A-ZÁÉÍÓÚÑ]${WORD.slice(0, -1)}*)?)`));
  if (!e) return null;
  const z = take(e[1]);
  return !z || /^(l[ií]nea|casa|internet|el|la)$/i.test(z) ? null : titleCase(z);
}

/** Domicilios: «hago domicilios» → true; «no hago domicilios», «sin domicilio» → false; si no lo dice, null. */
export function guessDelivery(text: string): boolean | null {
  const t = norm(text);
  if (!/domicili/.test(t)) return null;
  return /\b(no|sin|tampoco|nunca)\b[^.,;]{0,25}domicili/.test(t) ? false : true;
}

export function understandBusiness<T extends { id: string; name: string }>(text: string, categories: T[]): Understood {
  const cat = guessCategory(text, categories);
  const hours = parseHours(text);
  const name = guessName(text);
  const phone = guessPhone(text);
  const delivery = guessDelivery(text);
  const zone = guessZone(text);
  const chips = [
    ...(name ? [{ k: 'Nombre', v: name }] : []),
    ...(cat ? [{ k: 'Tipo', v: cat.name }] : []),
    ...(zone ? [{ k: 'Zona', v: zone }] : []),
    ...(hours ? [{ k: 'Horario', v: hours.text }] : []),
    ...(phone ? [{ k: 'WhatsApp', v: phone.replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3') }] : []),
    ...(delivery !== null ? [{ k: 'Domicilios', v: delivery ? 'Sí' : 'No' }] : []),
  ];
  const missing = [...(zone ? [] : ['Zona' as const]), ...(hours ? [] : ['Horario' as const]), ...(phone ? [] : ['WhatsApp' as const]), ...(delivery !== null ? [] : ['Domicilios' as const])];
  return { name, categoryId: cat?.id ?? null, categoryName: cat?.name ?? null, hours, phone, delivery, zone, chips, missing };
}
