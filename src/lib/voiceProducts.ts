// Dictar el catálogo (2026-11-29): «zapatos New Balance 204L a 350 mil, camiseta Adidas 80 mil y gorra Puma 50 mil» son
// tres productos. Cada uno sale con su nombre limpio, su precio y la sección que dice la palabra genérica («zapatos» va a
// Zapatos y el nombre queda «New Balance 204L»). Con reglas y sin modelo de lenguaje. Sin imports: corre con `node --test`.

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ñ/gi, 'n')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Palabras que dicen qué clase de cosa es y casi nunca son parte del nombre que se le muestra al cliente cuando ya hay
 * una sección para eso. Cada grupo son sinónimos: «tenis» encuentra la sección «Calzado».
 */
const NOUN_GROUPS: string[][] = [
  ['zapato', 'zapatilla', 'tenis', 'teni', 'calzado', 'sandalia', 'chancla', 'bota', 'botin', 'tacon', 'mocasin', 'baleta'],
  ['camiseta', 'camisa', 'polo', 'blusa', 'top', 'esqueleto'],
  ['pantalon', 'jean', 'short', 'bermuda', 'licra', 'leggin', 'jogger', 'sudadera'],
  ['vestido', 'enterizo', 'falda'],
  ['chaqueta', 'buzo', 'saco', 'chaleco', 'hoodie'],
  ['gorra', 'cachucha', 'sombrero', 'visera'],
  ['perfume', 'colonia', 'fragancia', 'locion', 'splash'],
  ['reloj'],
  ['bolso', 'cartera', 'morral', 'mochila', 'maleta', 'billetera', 'canguro', 'rinonera'],
  ['gafa', 'lente', 'montura'],
  ['celular', 'telefono', 'smartphone'],
  ['audifono', 'parlante', 'audio', 'diadema'],
  ['cargador', 'cable'],
  ['forro', 'funda', 'protector', 'vidrio'],
  ['collar', 'arete', 'anillo', 'pulsera', 'cadena', 'dije', 'bisuteria', 'tobillera'],
  ['balon', 'pelota'],
  ['labial', 'base', 'polvo', 'rubor', 'pestanina', 'delineador', 'sombra', 'maquillaje'],
  ['esmalte'],
  ['crema', 'locion corporal'],
  ['shampoo', 'champu', 'acondicionador'],
  ['proteina', 'creatina', 'suplemento', 'preentreno'],
  ['llanta', 'rin'],
  ['aceite', 'lubricante'],
];

const BRANDS = [
  'nike', 'adidas', 'new balance', 'puma', 'reebok', 'lacoste', 'vans', 'converse', 'fila', 'under armour', 'jordan', 'asics',
  'skechers', 'tommy', 'tommy hilfiger', 'levis', 'diesel', 'zara', 'gucci', 'dior', 'chanel', 'versace', 'carolina herrera',
  'paco rabanne', 'hugo boss', 'calvin klein', 'armani', 'polo ralph lauren', 'ralph lauren', 'nautica', 'columbia', 'north face',
  'the north face', 'timberland', 'crocs', 'havaianas', 'mizuno', 'umbro', 'kappa', 'oakley', 'ray ban', 'rayban', 'casio', 'invicta',
  'fossil', 'rolex', 'michael kors', 'samsung', 'apple', 'iphone', 'xiaomi', 'redmi', 'huawei', 'motorola', 'oppo', 'honor', 'realme',
  'lg', 'sony', 'jbl', 'hp', 'lenovo', 'asus', 'acer', 'dell', 'nivea', 'loreal', 'maybelline', 'vogue', 'esika', 'yanbal', 'natura',
  'avon', 'totto', 'arturo calle', 'studio f', 'bosi', 'velez', 'mario hernandez', 'pat primo', 'americanino', 'chevignon', 'quest',
  'gef', 'offcorss', 'koaj', 'michelin', 'pirelli', 'castrol', 'mobil', 'yamaha', 'honda', 'suzuki', 'bajaj', 'akt', 'boston',
];

/** Marcas que se escriben en mayúsculas o con su forma propia. */
const BRAND_CASE: Record<string, string> = { lg: 'LG', jbl: 'JBL', hp: 'HP', akt: 'AKT', gef: 'GEF', iphone: 'iPhone', loreal: "L'Oréal", velez: 'Vélez', esika: 'Ésika' };

const SMALL = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'con', 'para', 'en', 'sin', 'a']);

/** Misma palabra en singular o plural: «zapato», «zapatos»; «corte», «cortes»; «pantalón», «pantalones». */
function sameNoun(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  return x === y || x + 's' === y || y + 's' === x || x + 'es' === y || y + 'es' === x;
}

function groupOf(word: string): number {
  return NOUN_GROUPS.findIndex((g) => g.some((m) => sameNoun(m, word)));
}

const sectionWords = (section: string) =>
  norm(section)
    .split(' ')
    .filter((w) => w.length > 2 && !SMALL.has(w));

/** La sección que dice esta palabra genérica: primero la que se llama igual («zapatos» → Zapatos), luego un sinónimo («tenis» → Calzado). */
function sectionForNoun(noun: string, sections: string[]): string | null {
  const exact = sections.find((s) => sectionWords(s).some((w) => sameNoun(w, noun)));
  if (exact) return exact;
  const g = groupOf(noun);
  if (g < 0) return null;
  return sections.find((s) => sectionWords(s).some((w) => groupOf(w) === g)) ?? null;
}

const brandAt = (words: string[], i: number): number => {
  for (const b of BRANDS) {
    const parts = b.split(' ');
    if (parts.every((p, k) => norm(words[i + k] ?? '') === p)) return parts.length;
  }
  return 0;
};

/**
 * «new balance 204l» → «New Balance 204L». La primera palabra con mayúscula; la marca y lo que viene después (el modelo)
 * con mayúscula inicial; los modelos con números en mayúsculas. Lo que escribió con mayúsculas se respeta.
 */
export function tidyName(raw: string): string {
  const words = raw.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  let afterBrand = false;
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const n = brandAt(words, i);
    if (n > 0) afterBrand = true;
    const p = words[i];
    const key = norm(p);
    if (BRAND_CASE[key]) out.push(BRAND_CASE[key]);
    else if (/\d/.test(p) && /[a-z]/i.test(p) && p.length <= 8) out.push(p.toUpperCase());
    else if (p !== p.toLowerCase()) out.push(p);
    else if (i === 0 || (afterBrand && !SMALL.has(key))) out.push(p.charAt(0).toLocaleUpperCase('es') + p.slice(1));
    else out.push(p);
  }
  return out.join(' ');
}

function hasBrandOrModel(rest: string): boolean {
  const words = rest.split(/\s+/);
  if (words.some((_, i) => brandAt(words, i) > 0)) return true;
  return words.some((p) => /\d/.test(p) && /[a-z]/i.test(p));
}

export interface ProductName {
  /** El nombre que verá el cliente. */
  name: string;
  /** La sección que dijo la palabra genérica, si el negocio tiene una que le corresponda. */
  section: string | null;
}

/**
 * «zapatos new balance 204L» con la sección Zapatos → «New Balance 204L» en Zapatos. La palabra genérica solo se quita
 * cuando hay una sección que la diga y lo que queda es una marca o un modelo: «Corte clásico» sigue siendo «Corte clásico».
 */
export function productName(raw: string, sections: string[]): ProductName {
  const clean = raw.trim().replace(/\s+/g, ' ').replace(/^(?:(?:un|una|unos|unas|el|la|los|las|de|del)\s+)+/i, '');
  const words = clean.split(' ');
  if (words.length === 0 || !clean) return { name: '', section: null };
  // La palabra genérica puede venir con un «de» detrás: «zapatos de fútbol Nike».
  const noun = words[0];
  const section = sectionForNoun(noun, sections);
  const rest = words.slice(1).join(' ').replace(/^(?:de|del)\s+/i, '');
  if (section && rest && hasBrandOrModel(rest)) return { name: tidyName(rest), section };
  return { name: tidyName(clean), section };
}

// ---- Varios productos en una frase ----

const UNITS: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const TENS: Record<string, number> = { diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = { cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900 };
const NUM_WORD = [...Object.keys(UNITS), ...Object.keys(TENS), ...Object.keys(HUNDREDS), 'y'].join('|');

/** «doscientos cincuenta» → 250. null si alguna palabra no es número. */
function wordsToNumber(s: string): number | null {
  let n = 0;
  let any = false;
  for (const w of norm(s).split(' ')) {
    if (w === 'y') continue;
    const v = HUNDREDS[w] ?? TENS[w] ?? UNITS[w];
    if (v === undefined) return null;
    n += v;
    any = true;
  }
  return any ? n : null;
}

// El precio al final de cada producto: «a 350 mil», «en $80000», «50 lucas», «por doscientos mil pesos», «vale 12000».
const PRICE_AT_END = new RegExp(
  `(?:^|\\s+)(?:(?:a|en|por|de|vale|cuesta|valor|precio|sale a|lo vendo a|la vendo a|se vende a|a un precio de)\\s+)?(\\$\\s*)?` +
    `(\\d+(?:\\s*(?:mil|lucas?|k))?|(?:(?:${NUM_WORD})\\s+)*(?:${NUM_WORD})\\s+(?:mil|lucas?))(\\s*pesos?)?\\s*$`,
  'i',
);

/** El precio con que termina el texto y el texto sin él. Un número pequeño sin «mil» ni «$» es un modelo, no un precio. */
export function splitPrice(text: string): { rest: string; price: number | null } {
  const m = PRICE_AT_END.exec(text);
  if (!m) return { rest: text.trim(), price: null };
  const body = norm(m[2]);
  const thousands = /\b(mil|luca|lucas|k)$/.test(body) || /\d+k$/.test(body);
  const digits = /^(\d+)/.exec(body);
  let price: number | null = null;
  if (digits) price = Number(digits[1]) * (thousands ? 1000 : 1);
  else {
    const w = wordsToNumber(body.replace(/\s*(mil|lucas?)$/, ''));
    price = w === null ? null : w * 1000;
  }
  if (price === null) return { rest: text.trim(), price: null };
  const marked = Boolean(m[1] || m[3]) || thousands || /^\s*(?:a|en|por|vale|cuesta|valor|precio|sale a|lo vendo a|la vendo a|se vende a|a un precio de)\s/i.test(m[0]);
  if (!marked && price < 1000) return { rest: text.trim(), price: null };
  return { rest: text.slice(0, m.index).trim(), price };
}

export interface DictatedProduct {
  name: string;
  price: number | null;
  section: string | null;
}

/**
 * Los productos de una frase. Se separan por comas y por «y» cuando lo de antes ya dijo su precio («corte y barba 25 mil»
 * es uno solo). Sin comas ni precios, es un solo producto.
 */
export function dictatedProducts(text: string, sections: string[]): DictatedProduct[] {
  // Los miles con punto o coma («350.000», «$80,000») se juntan antes de cortar por comas.
  let t = text.replace(/(\d)[.,](?=\d{3}\b)/g, '$1').replace(/(\d)[.,](?=\d{3}\b)/g, '$1');
  t = t.replace(/^\s*(?:(?:estos|estas|los siguientes|las siguientes|varios|unos)\s+)?(?:productos?|cosas|articulos|artículos)\s*:?\s*/i, '');
  const chunks = t.split(/\s*[,;\n]+\s*|\s+(?:y tambi[eé]n|tambi[eé]n|adem[aá]s|luego|despu[eé]s)\s+/i).filter((c) => c.trim());
  const many = chunks.length > 1;
  const pieces: string[] = [];
  chunks.forEach((chunk, ci) => {
    let rest = chunk;
    // «… 350 mil y camiseta …»: se corta en cada «y» que viene después de un precio.
    for (;;) {
      const ys = [...rest.matchAll(/\s+(?:y|e)\s+/gi)];
      const cut = ys.find((y) => splitPrice(rest.slice(0, y.index)).price !== null);
      // En la última parte de una lista con comas, «camisa polo y gorra puma» también son dos.
      const lastOfList = !cut && many && ci === chunks.length - 1 && ys.length === 1 ? ys[0] : null;
      const at = cut ?? lastOfList;
      if (!at || at.index === undefined) break;
      pieces.push(rest.slice(0, at.index));
      rest = rest.slice(at.index + at[0].length);
    }
    pieces.push(rest);
  });
  return pieces
    .map((p) => {
      const { rest, price } = splitPrice(p.replace(/^\s*(?:otr[oa]s?|tambi[eé]n)\s+/i, ''));
      const named = productName(rest.replace(/[.:]+$/, ''), sections);
      return { name: named.name, price, section: named.section };
    })
    .filter((p) => p.name.length >= 2);
}

const ADD_VERB = /^\s*(?:(?:quiero|quisiera|voy a|vamos a|necesito|ay[uú]dame a|me ayudas a)\s+)?(?:incluir|incluye|agregar|agrega|agr[eé]gale|añadir|añade|anadir|anade|meter|mete|registrar|registra|crear|crea|subir|sube|poner|pon)\s+/i;

/** «Agrega a mi inventario: zapatos Nike 200 mil, …» → «zapatos Nike 200 mil, …», con sus comas. null si no pide agregar. */
export function addedProductsText(text: string): string | null {
  const v = ADD_VERB.exec(text);
  if (!v) return null;
  const t = text
    .slice(v[0].length)
    .replace(/^(?:(?:a|en|al)\s+)?(?:mi|el|mis)\s+(?:inventario|cat[aá]logo)\s*:?\s*/i, '')
    .replace(/\s+(?:a|en|al)\s+(?:mi|el|mis)\s+(?:inventario|cat[aá]logo)\s*\.?\s*$/i, '')
    .trim();
  return t || null;
}
