import { makePlanStore } from '@wells/billing/src/planStore.ts';
import { usePlanInfo } from '@wells/billing/src/react.tsx';
import type { Plan } from '@wells/billing/src/plans.ts';
import { api, authClient } from './api';
import { assertPurchaseAllowed } from './native/consumptionOnly';

/** The person's WellGems plan and free trial. Plans are only ever unlocked by Creem's confirmed payment message to the server, never by this app. */
export const planStore = makePlanStore({ product: 'tapestry', getSession: () => authClient.getSession(), getPlan: () => api.apiGet('/v1/plan?product=tapestry') });
export const usePlan = (): Plan => usePlanInfo(planStore).plan;
export const usePlanDetails = () => usePlanInfo(planStore);

/** Asks the server for a Creem payment page for this person and goes there. */
export async function startCheckout(plan: 'plus' | 'pro', interval: 'month' | 'year'): Promise<void> {
  assertPurchaseAllowed(); // D19: no checkout reachable in the native shell
  const { url } = await api.apiPost<{ url: string }>('/v1/billing/checkout', { product: 'tapestry', plan, interval });
  location.assign(url);
}

/** Opens Creem's page where the person can cancel, switch monthly/yearly or change card. */
export async function openBillingPortal(): Promise<void> {
  assertPurchaseAllowed(); // D19: no billing portal reachable in the native shell
  const { url } = await api.apiPost<{ url: string }>('/v1/billing/portal', { product: 'tapestry' });
  location.assign(url);
}
