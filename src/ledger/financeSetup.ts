import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useSyncExternalStore } from 'react';
import { ledgerApi } from '@/api/ledger';
import { newClientId } from '@/lib/ledger';

/**
 * Lo que el dueño cuenta al empezar en Empre Finance: la caja de hoy, lo que se debía de antes y lo que paga cada mes.
 * Vive en este teléfono. Las deudas de antes (2026-12-02) solo esperan aquí hasta que haya señal: se mandan al servidor
 * (POST opening-debts) y salen de este archivo, para que su pago cuente como plata que entró.
 */
export interface OpeningDebt {
  id: string;
  kind: 'customer' | 'supplier';
  name: string;
  amount: number;
  phone: string;
  at: string;
  /** Identificador para mandarla al servidor sin duplicarla. */
  cid?: string;
}

export interface FinanceSetup {
  /** Ya pasó por las preguntas, las haya contestado o no. */
  done: boolean;
  cash: number | null;
  monthly: number | null;
  debts: OpeningDebt[];
}

const FILE = `${FileSystem.documentDirectory ?? ''}finance-setup.json`;
const EMPTY: FinanceSetup = { done: false, cash: null, monthly: null, debts: [] };

let byEntity: Record<string, FinanceSetup> = {};
let loaded = false;
const listeners = new Set<() => void>();

function publish(next: Record<string, FinanceSetup>) {
  byEntity = next;
  listeners.forEach((l) => l());
}

async function load() {
  if (loaded) return;
  loaded = true;
  if (!FileSystem.documentDirectory) return;
  try {
    const info = await FileSystem.getInfoAsync(FILE);
    if (!info.exists) return;
    const raw: unknown = JSON.parse(await FileSystem.readAsStringAsync(FILE));
    if (raw && typeof raw === 'object') publish({ ...(raw as Record<string, FinanceSetup>), ...byEntity });
  } catch {
    // Un archivo dañado no debe impedir usar Finanzas.
  }
}

export function saveFinanceSetup(entityId: string, patch: Partial<FinanceSetup>) {
  const next = { ...byEntity, [entityId]: { ...EMPTY, ...byEntity[entityId], ...patch } };
  publish(next);
  if (FileSystem.documentDirectory) void FileSystem.writeAsStringAsync(FILE, JSON.stringify(next)).catch(() => undefined);
}

export function addOpeningDebt(entityId: string, debt: Omit<OpeningDebt, 'id' | 'at'>) {
  const cur = byEntity[entityId] ?? EMPTY;
  saveFinanceSetup(entityId, { debts: [...cur.debts, { ...debt, id: `local:${Date.now()}`, at: new Date().toISOString(), cid: newClientId() }] });
  return syncOpeningDebts(entityId);
}

const syncing = new Map<string, Promise<Record<string, string>>>();

/**
 * Manda al servidor las deudas de antes que siguen en el teléfono. Devuelve, por id local, el id del cliente o
 * proveedor en el servidor. Lo que falla (sin señal) se queda para la próxima vez.
 */
export function syncOpeningDebts(entityId: string): Promise<Record<string, string>> {
  const running = syncing.get(entityId);
  if (running) return running;
  const job = (async () => {
    await load();
    const done: Record<string, string> = {};
    const pending = (byEntity[entityId] ?? EMPTY).debts;
    if (pending.length === 0) return done;
    // Primero el identificador, guardado, para que un reintento no la sume dos veces.
    if (pending.some((d) => !d.cid)) saveFinanceSetup(entityId, { debts: pending.map((d) => (d.cid ? d : { ...d, cid: newClientId() })) });
    for (const d of (byEntity[entityId] ?? EMPTY).debts) {
      try {
        const p = await ledgerApi.addOpeningDebt(entityId, { client_id: d.cid!, kind: d.kind, name: d.name, phone: d.phone || undefined, amount: d.amount });
        done[d.id] = p.id;
        const cur = byEntity[entityId] ?? EMPTY;
        saveFinanceSetup(entityId, { debts: cur.debts.filter((x) => x.id !== d.id) });
      } catch {
        // Sin señal o error: queda en el teléfono y se intenta luego.
      }
    }
    return done;
  })().finally(() => syncing.delete(entityId));
  syncing.set(entityId, job);
  return job;
}

/** Baja lo que se debe; si queda en cero, la nota desaparece. */
export function reduceOpeningDebt(entityId: string, id: string, paid: number) {
  const cur = byEntity[entityId] ?? EMPTY;
  saveFinanceSetup(entityId, { debts: cur.debts.map((d) => (d.id === id ? { ...d, amount: d.amount - paid } : d)).filter((d) => d.amount > 0) });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useFinanceSetup(entityId: string): FinanceSetup {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(subscribe, () => byEntity[entityId] ?? EMPTY);
}
