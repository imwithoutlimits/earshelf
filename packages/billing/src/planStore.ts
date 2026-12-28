import { resolvePlan, type PlanInfo } from './trial.ts';

export type ProductName = 'earshelf' | 'tapestry';
export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export interface PlanStore {
  get(): PlanInfo;
  uid(): string;
  subscribe(fn: () => void): () => void;
  refresh(): Promise<void>;
  waitForPaid(opts?: { everyMs?: number; maxMs?: number }): Promise<boolean>;
  start(): () => void;
}

interface PlanStoreOptions {
  product: ProductName;
  getSession: () => Promise<{ data?: { user?: { id?: string } | null; session?: unknown } | null; error?: unknown }>;
  getPlan: () => Promise<PlanInfo>;
  storage?: KeyValue | null;
  now?: () => Date;
}

const same = (a: PlanInfo, b: PlanInfo) => a.plan === b.plan && a.source === b.source && a.paidPlan === b.paidPlan && a.trial.status === b.trial.status && a.trial.daysLeft === b.trial.daysLeft && a.trial.endsAt === b.trial.endsAt;

/** Better Auth + server-authoritative billing store. Trial creation and entitlement reads happen in GET /v1/plan. */
export function makePlanStore(opts: PlanStoreOptions): PlanStore {
  const { product } = opts;
  const storage: KeyValue | null = opts.storage === undefined ? (typeof localStorage !== 'undefined' ? localStorage : null) : opts.storage;
  const now = opts.now ?? (() => new Date());
  const key = `wells:plan:${product}`;
  const listeners = new Set<() => void>();
  let uid = '';
  let snapshot = resolvePlan(null, null, now());
  let snapshotAt = 0;
  // Do not restore a cached plan before Better Auth identifies the user; that could briefly expose another account's entitlement on a shared device. The server remains authoritative.
  const emit = () => { snapshotAt = 0; listeners.forEach((fn) => fn()); };

  async function refresh() {
    const auth = await opts.getSession();
    // A transient session-check failure must not strip a signed-in person's
    // paid plan (natural voice fell back to device voice). Only an explicit
    // signed-out answer clears entitlement.
    if ((auth as { error?: unknown })?.error && uid) return;
    const nextUid = auth.data?.user?.id ?? '';
    if (!nextUid) {
      const changed = !!uid || snapshot.plan !== 'free' || snapshot.trial.status !== 'none';
      uid = '';
      snapshot = resolvePlan(null, null, now());
      try { storage?.removeItem(key); } catch { /* ignore */ }
      if (changed) emit();
      return;
    }
    uid = nextUid;
    // Restore this same user's cached plan immediately so paid features stay
    // on while the server re-check runs; never another account's cache.
    try {
      const cached = JSON.parse(storage?.getItem(key) ?? 'null');
      if (cached?.uid === uid && cached.info?.plan && !same(snapshot, cached.info)) { snapshot = cached.info; emit(); }
    } catch { /* ignore */ }
    // The API uses the Better Auth bearer token and owns trial initialization and entitlement resolution.
    const info = await opts.getPlan();
    if (!info || !info.trial || !info.plan) throw new Error('The billing API returned an invalid plan response.');
    if (!same(snapshot, info)) snapshot = info;
    try { storage?.setItem(key, JSON.stringify({ uid, info })); } catch { /* ignore unavailable storage */ }
    emit();
  }

  const store: PlanStore = {
    get() {
      const t = Date.now();
      if (t - snapshotAt > 1000) { snapshotAt = t; }
      return snapshot;
    },
    uid: () => uid,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    refresh,
    async waitForPaid({ everyMs = 3000, maxMs = 60_000 } = {}) {
      const stop = Date.now() + maxMs;
      const before = store.get().paidPlan;
      while (Date.now() < stop) {
        await refresh();
        const paid = store.get().paidPlan;
        if (paid !== 'free' && paid !== before) return true;
        await new Promise((resolve) => setTimeout(resolve, everyMs));
      }
      return false;
    },
    start() {
      void refresh().catch(() => {});
      const again = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') void refresh().catch(() => {}); };
      if (typeof window !== 'undefined') { window.addEventListener('online', again); window.addEventListener('focus', again); }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', again);
      const timer = setInterval(again, 5 * 60_000);
      const tick = setInterval(emit, 60_000);
      return () => {
        clearInterval(timer); clearInterval(tick);
        if (typeof window !== 'undefined') { window.removeEventListener('online', again); window.removeEventListener('focus', again); }
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', again);
      };
    },
  };
  return store;
}
