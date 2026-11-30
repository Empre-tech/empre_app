import { request } from './client';
import type { Party } from './ledger';

// Pedidos bajo encargo (2026-11-29): lo que piden los clientes se junta en un pedido y se le compra al proveedor.
// Backend: /api/entities/:id/ledger/orders. Los ids los genera el teléfono: reenviar no duplica.

export type OrderStatus = 'open' | 'sent' | 'received' | 'done' | 'cancelled';

export interface OrderLine {
  id: string;
  order_id: string;
  item_id?: string;
  name: string;
  qty: number;
  unit_price?: number | null;
  party_id?: string;
  party?: Party;
  note: string;
  delivered: boolean;
  created_at: string;
}

export interface Order {
  id: string;
  entity_id: string;
  number: number;
  title: string;
  status: OrderStatus;
  supplier_id?: string;
  supplier?: Party;
  note: string;
  sent_at?: string;
  received_at?: string;
  closed_at?: string;
  lines: OrderLine[] | null;
  created_at: string;
  updated_at: string;
  units: number;
  customers: number;
  total: number;
  pending: number;
}

export interface OrderLineInput {
  id: string;
  item_id?: string;
  name?: string;
  qty: number;
  unit_price?: number | null;
  party_id?: string;
  party_name?: string;
  party_phone?: string;
  note?: string;
}

export interface OrderUpdate {
  title?: string;
  supplier_id?: string;
  clear_supplier?: boolean;
  note?: string;
  status?: OrderStatus;
}

const base = (id: string) => `/api/entities/${id}/ledger/orders`;

export const ordersApi = {
  list: async (entityId: string, history = false) =>
    (await request<{ items: Order[] | null }>(base(entityId), { query: history ? { history: '1' } : undefined })).items ?? [],
  get: (entityId: string, orderId: string) => request<Order>(`${base(entityId)}/${orderId}`),
  create: (entityId: string, input: { id: string; title?: string; supplier_id?: string; note?: string }) =>
    request<Order>(base(entityId), { method: 'POST', body: input }),
  update: (entityId: string, orderId: string, input: OrderUpdate) => request<Order>(`${base(entityId)}/${orderId}`, { method: 'PATCH', body: input }),
  addLines: (entityId: string, orderId: string, lines: OrderLineInput[]) =>
    request<Order>(`${base(entityId)}/${orderId}/lines`, { method: 'POST', body: { lines } }),
  updateLine: (entityId: string, orderId: string, lineId: string, input: { qty?: number; delivered?: boolean; note?: string }) =>
    request<Order>(`${base(entityId)}/${orderId}/lines/${lineId}`, { method: 'PATCH', body: input }),
  removeLine: (entityId: string, orderId: string, lineId: string) =>
    request<Order>(`${base(entityId)}/${orderId}/lines/${lineId}`, { method: 'DELETE' }),
};
