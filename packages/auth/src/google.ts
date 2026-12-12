/** Better Auth Google sign-in helper. */
import type { AuthClient } from "./client.ts";

export async function signInWithGoogle(auth: AuthClient, callbackURL = window.location.origin): Promise<{ error: string | null }> {
  try {
    const result = await auth.signIn.social({ provider: "google", callbackURL });
    return { error: result.error?.message ?? null };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Google sign-in failed." };
  }
}

export const googleErrorText = (message: string): string =>
  /provider is not enabled|unsupported provider/i.test(message)
    ? "Google sign-in is not enabled on this server. Use email sign-in for now."
    : message;
