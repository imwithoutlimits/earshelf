import { makePlanStore } from '@wells/billing/src/planStore.ts';
import { apiGet, apiPost, authClient } from './api';
import { isNativePlatform } from './native/capacitor';
import { nativeTabs } from './native/finishoraNative';

/** The person's plan and free trial. Plans are only ever unlocked by Creem's confirmed payment message to the server, never by this app. */
export const planStore = makePlanStore({ product: 'earshelf', getSession: () => authClient.getSession(), getPlan: () => apiGet('/v1/plan?product=earshelf') });

/** Asks the server for a Creem payment page for this person and goes there. */
export async function startCheckout(plan: 'plus' | 'pro', interval: 'month' | 'year'): Promise<void> {
  const { url } = await apiPost<{ url: string }>('/v1/billing/checkout', { product: 'earshelf', plan, interval });
  await openExternally(url);
}

/** Opens Creem's page where the person can cancel, switch monthly/yearly or change card. */
export async function openBillingPortal(): Promise<void> {
  const { url } = await apiPost<{ url: string }>('/v1/billing/portal', { product: 'earshelf' });
  await openExternally(url);
}

/**
 * Purchases stay web-only (Creem consumables; the spike adds no Play Billing and no
 * app-side entitlements). On the web the current tab navigates; inside the Finishora
 * shell the payment page must NOT take over the WebView, so it opens in a Custom Tab
 * and the plan refreshes from the server the next time the app asks. See
 * docs/android-spike/AUTH-MAP.md §6.
 */
async function openExternally(url: string): Promise<void> {
  if (!isNativePlatform()) { location.assign(url); return; }
  await nativeTabs.openUrl(url);
}
