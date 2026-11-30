import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { catalogApi } from '@/api/catalog';
import { ledgerApi, type PartyBalance } from '@/api/ledger';
import { ordersApi, type Order, type OrderLineInput } from '@/api/orders';
import { waPhone } from '@/lib/customerMessages';
import { newClientId } from '@/lib/ledger';
import { spokenOrderLines } from '@/lib/orders';
import { similarItems } from '@/lib/voiceNewItem';

/** Un renglón antes de agregarlo al pedido: qué, cuántos y para quién (por nombre). */
export interface OrderDraftLine {
  key: string;
  qty: number;
  name: string;
  itemId?: string;
  price?: number | null;
  customer: string | null;
}

export const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

export interface CatalogPick {
  ref: string;
  name: string;
  kind: 'product';
  price: number | null;
}

/** El inventario y los clientes del negocio, y cómo leer lo dictado con ellos. */
export function useOrderData(entityId: string) {
  const catalog = useQuery({ queryKey: ['catalog', entityId], queryFn: () => catalogApi.list(entityId), enabled: Boolean(entityId), staleTime: 60_000 });
  const customersQ = useQuery({ queryKey: ['ledger', entityId, 'parties', 'customer'], queryFn: () => ledgerApi.parties(entityId, { kind: 'customer' }), enabled: Boolean(entityId), staleTime: 30_000 });
  const items = useMemo<CatalogPick[]>(() => (catalog.data ?? []).filter((i) => !i.parent_id).map((i) => ({ ref: i.id, name: i.name, kind: 'product' as const, price: i.price ?? null })), [catalog.data]);
  const customers = customersQ.data ?? [];
  const read = (text: string): OrderDraftLine[] =>
    spokenOrderLines(text).map((l) => {
      const exact = items.find((i) => fold(i.name) === fold(l.name));
      const match = exact ?? (similarItems(l.name, items, 1)[0] as CatalogPick | undefined);
      // Solo se enlaza al inventario si se parece de verdad: uno contiene al otro.
      const linked = match && (exact || fold(l.name).includes(fold(match.name)) || fold(match.name).includes(fold(l.name))) ? match : undefined;
      return { ...l, key: newClientId(), itemId: linked?.ref, name: linked?.name ?? l.name, price: linked?.price ?? null };
    });
  return { items, customers, read, loading: catalog.isLoading || customersQ.isLoading };
}

/** El cliente guardado con ese nombre exacto (sin tildes ni mayúsculas), si hay uno solo. */
export function knownCustomer(customers: PartyBalance[], name: string | null): PartyBalance | undefined {
  if (!name) return undefined;
  const same = customers.filter((c) => fold(c.name) === fold(name));
  return same.length === 1 ? same[0] : undefined;
}

/** Los renglones listos para el servidor. Un cliente nuevo va con su nombre y, si se puso, su celular. */
export function toLineInputs(drafts: OrderDraftLine[], customers: PartyBalance[], phones: Record<string, string>): OrderLineInput[] {
  return drafts.map((d) => {
    const who = knownCustomer(customers, d.customer);
    const phone = d.customer ? waPhone(phones[fold(d.customer)]) : null;
    return {
      id: d.key,
      qty: d.qty,
      name: d.name,
      ...(d.itemId ? { item_id: d.itemId } : {}),
      ...(who ? { party_id: who.id } : d.customer ? { party_name: d.customer, ...(phone ? { party_phone: phone } : {}) } : {}),
    };
  });
}

/** El pedido abierto al que se anotó por última vez: con varios proveedores puede haber varios abiertos. */
export function latestOpen(orders: Order[]): Order | undefined {
  return orders.filter((o) => o.status === 'open').sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
}

/** Cómo se llama un pedido en una lista corta: por su proveedor, o por su número si aún no tiene. */
export function orderLabel(o: Order): string {
  return o.supplier?.name ? `${o.supplier.name} · n.º ${o.number}` : `Pedido n.º ${o.number}`;
}

/**
 * Agrega a un pedido: el elegido (`orderId`), uno nuevo (`'new'`) o, sin decir, el último abierto. Si no hay ninguno
 * abierto, abre uno.
 */
export async function addToOpenOrder(entityId: string, lines: OrderLineInput[], orderId?: string): Promise<Order> {
  let id = orderId && orderId !== 'new' ? orderId : undefined;
  if (!id && orderId !== 'new') id = latestOpen(await ordersApi.list(entityId))?.id;
  if (!id) id = (await ordersApi.create(entityId, { id: newClientId() })).id;
  return ordersApi.addLines(entityId, id, lines);
}
