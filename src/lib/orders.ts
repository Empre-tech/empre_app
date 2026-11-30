// Pedidos bajo encargo (2026-11-29): textos, cuentas y el mensaje para el proveedor. Sin imports: corre con `node --test`.

export type OrderStatus = 'open' | 'sent' | 'received' | 'done' | 'cancelled';

export interface LineLike {
  name: string;
  qty: number;
  delivered?: boolean;
  party?: { id?: string; name: string; phone?: string } | null;
  party_id?: string;
  unit_price?: number | null;
}

/** El estado en palabras del dueño. */
export const ORDER_STATUS: Record<OrderStatus, { label: string; hint: string }> = {
  open: { label: 'Recibiendo pedidos', hint: 'Anota lo que te piden. Cuando tengas suficiente, envíaselo a tu proveedor.' },
  sent: { label: 'Pedido al proveedor', hint: 'Cuando llegue la mercancía, márcalo como «Llegó».' },
  received: { label: 'Por entregar', hint: 'Marca a cada cliente a medida que le entregas.' },
  done: { label: 'Entregado', hint: 'Todos recibieron lo suyo.' },
  cancelled: { label: 'Cancelado', hint: 'Este pedido no se hizo.' },
};

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const qtyText = (q: number) => String(Math.round(q * 1000) / 1000).replace('.', ',');

/** Lo que hay que comprar: cada producto una vez, con la suma de lo que pidieron todos. */
export function shoppingList<T extends LineLike>(lines: T[]): { name: string; qty: number }[] {
  const map = new Map<string, { name: string; qty: number }>();
  for (const l of lines) {
    const k = norm(l.name);
    const row = map.get(k);
    if (row) row.qty += l.qty;
    else map.set(k, { name: l.name.trim(), qty: l.qty });
  }
  return [...map.values()];
}

/** El mensaje de WhatsApp para el proveedor: solo los productos y cuántos, sin los nombres de los clientes. */
export function supplierMessage<T extends LineLike>(lines: T[], opts: { business?: string; supplier?: string; number?: number; note?: string }): string {
  const hello = opts.supplier ? `Hola, ${opts.supplier.split(' ')[0]}.` : 'Hola.';
  const who = opts.business ? ` Te escribo de ${opts.business}.` : '';
  const head = `${hello}${who} Te hago este pedido${opts.number ? ` (n.º ${opts.number})` : ''}:`;
  const rows = shoppingList(lines).map((r) => `• ${qtyText(r.qty)} × ${r.name}`);
  const note = opts.note?.trim() ? [``, opts.note.trim()] : [];
  return [head, '', ...rows, ...note, '', '¿Me confirmas si lo tienes y cuánto sería? Gracias.'].join('\n');
}

/** Los renglones agrupados por cliente, en el orden en que llegaron. Los que no dicen para quién van al final. */
export function byCustomer<T extends LineLike>(lines: T[]): { key: string; name: string; phone?: string; lines: T[] }[] {
  const groups: { key: string; name: string; phone?: string; lines: T[] }[] = [];
  let loose: T[] = [];
  for (const l of lines) {
    const key = l.party_id ?? l.party?.id ?? '';
    if (!key) {
      loose = [...loose, l];
      continue;
    }
    const g = groups.find((x) => x.key === key);
    if (g) g.lines.push(l);
    else groups.push({ key, name: l.party?.name ?? 'Cliente', phone: l.party?.phone || undefined, lines: [l] });
  }
  if (loose.length) groups.push({ key: '', name: 'Sin cliente', lines: loose });
  return groups;
}

/** El mensaje para avisarle a un cliente que ya llegó lo suyo. */
export function readyMessage<T extends LineLike>(name: string, lines: T[], business?: string): string {
  const items = shoppingList(lines).map((r) => `${qtyText(r.qty)} × ${r.name}`).join(', ');
  return `Hola, ${name.split(' ')[0]}. ${business ? `Te escribo de ${business}: ya` : 'Ya'} llegó tu pedido (${items}). ¿Cuándo pasas por él?`;
}

// ---- Dictar lo que piden ----

const WORD_QTY: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, docena: 12, media: 0.5 };
const QTY_RE = /^(\d+(?:[.,]\d+)?|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|una docena de|media docena de)\s+/i;
const VERB_RE = /^\s*(?:(?:anota|anótale|anotale|apunta|apúntale|apuntale|agrega|agrégale|agregale|pon|ponle|añade|suma|pide|pidió|pidio|quiere|me pidió|me pidio)\s+)+/i;

export interface SpokenLine {
  qty: number;
  name: string;
  customer: string | null;
}

function parseQty(piece: string): { qty: number; rest: string } {
  const m = QTY_RE.exec(piece);
  if (!m) return { qty: 1, rest: piece };
  const w = m[1].toLowerCase();
  const qty = w === 'una docena de' ? 12 : w === 'media docena de' ? 6 : WORD_QTY[w] ?? Number(w.replace(',', '.'));
  return { qty: qty > 0 ? qty : 1, rest: piece.slice(m[0].length) };
}

const titleName = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 2 || /^[A-ZÁÉÍÓÚÑ]/.test(w) ? w.charAt(0).toLocaleUpperCase('es') + w.slice(1) : w))
    .join(' ');

/**
 * «2 camisas talla M para Juana, una gorra Puma para Carlos y 3 medias para Juana» o «Para Juana: 2 camisas y una
 * gorra». Cada renglón con su cantidad, qué es y para quién (null si no lo dijo).
 */
export function spokenOrderLines(text: string): SpokenLine[] {
  let t = text.replace(VERB_RE, '').trim();
  let shared: string | null = null;
  const lead = /^(?:a|para)\s+([^:,]+?)\s*:\s*(.+)$/i.exec(t);
  if (lead) {
    shared = titleName(lead[1]);
    t = lead[2];
  }
  const pieces: string[] = [];
  for (const chunk of t.split(/\s*[,;\n]+\s*/)) {
    // «… para Juana y 3 medias …»: se corta en cada «y» que sigue con una cantidad o con otro producto para alguien.
    const parts = chunk.split(/\s+y\s+(?=(?:\d|un\b|una\b|uno\b|dos\b|tres\b|cuatro\b|cinco\b|seis\b|siete\b|ocho\b|nueve\b|diez\b|media\b))/i);
    pieces.push(...parts);
  }
  return pieces
    .map((p) => p.replace(VERB_RE, '').trim().replace(/[.]+$/, ''))
    .filter(Boolean)
    .map((p) => {
      const { qty, rest } = parseQty(p);
      // El cliente va después del último «para» (2026-11-29): «yogures de fresa para Jesús David Olivera». Hasta 5
      // palabras; el dictado las escribe en minúscula y con nombres completos.
      const forWho = /^(.*)\s+para\s+(?:(?:el|la)\s+)?((?:[A-Za-zÁÉÍÓÚÑáéíóúñü.]+\s*){1,5})$/.exec(rest);
      const name = (forWho ? forWho[1] : rest).trim();
      const customer = forWho ? titleName(forWho[2]) : shared;
      return { qty, name: name.charAt(0).toLocaleUpperCase('es') + name.slice(1), customer };
    })
    .filter((l) => l.name.length >= 2);
}

/**
 * ¿Lo dicho es para un pedido? (2026-11-29, «Habla con Empre»). «Juana me encargó 2 yogures», «anota en el pedido 2
 * camisetas para Carlos», «pedido: una gorra para Rosa». Devuelve el texto listo para `spokenOrderLines`, o null.
 */
export function orderSaid(text: string): string | null {
  const t = text.trim().replace(/[.]+$/, '');
  const asked = /^(?:(?:la|el|don|doña|dona)\s+)?(.+?)\s+me\s+(?:encarg[oó]|encargaron|pidi[oó]\s+(?:que\s+le\s+(?:traiga|consiga|pida)|por\s+encargo|de\s+encargo))\s+(.+)$/i.exec(t);
  if (asked && asked[1].split(/\s+/).length <= 5) return `para ${asked[1]}: ${asked[2]}`;
  const into = /^(?:(?:anota|anótale|anotale|apunta|agrega|agrégale|agregale|pon|ponle|añade|mete)\s+)?(?:(?:(?:en|a)\s+(?:el|mi)|al)\s+pedido|(?:en|a)\s+(?:los|mis)\s+encargos?|pedido|encargo)\s*:?\s+(.+)$/i.exec(t);
  if (into) return into[1];
  const tail = /^(?:(?:anota|apunta|agrega|pon|añade)\s+)?(.+?)\s+(?:(?:(?:en|a)\s+(?:el|mi)|al)\s+pedido|(?:de|por)\s+encargo)$/i.exec(t);
  if (tail) return tail[1];
  return null;
}
