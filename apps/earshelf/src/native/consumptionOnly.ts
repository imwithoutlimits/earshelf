import { isNativeShell } from './capacitor.ts';

/**
 * D19 — consumption-only in the native shell.
 *
 * Inside the Android build there must be NO reachable Creem checkout, billing
 * portal, or steering toward buying elsewhere (Play payments policy for a
 * consumption-only v1): plan status is shown, entitlements earned elsewhere
 * simply work, and every purchase surface is hidden behind this flag.
 * The plain web build is unaffected.
 */
export function consumptionOnly(native: boolean = isNativeShell()): boolean {
  return native;
}

/** Defence in depth: even if a purchase control were rendered, it cannot run. */
export function assertPurchaseAllowed(native: boolean = isNativeShell()): void {
  if (consumptionOnly(native)) {
    throw new Error('Purchases are not available in this app.');
  }
}
