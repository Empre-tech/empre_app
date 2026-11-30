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

/** Agrega al pedido que está recibiendo pedidos; si no hay uno, lo abre (con el proveedor del último). */
export async function addToOpenOrder(entityId: string, lines: OrderLineInput[]): Promise<Order> {
  const active = await ordersApi.list(entityId);
  let target = active.find((o) => o.status === 'open');
  if (!target) target = await ordersApi.create(entityId, { id: newClientId(), supplier_id: active[0]?.supplier_id });
  return ordersApi.addLines(entityId, target.id, lines);
}
