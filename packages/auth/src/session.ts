/**
 * Session helpers that replace every supabase.auth.getSession() call site.
 * Both apps import these instead of reaching into a Supabase client.
 */
import type { AuthClient } from "./client.ts";
import type { AppSession } from "./react.tsx";

export type SessionSnapshot = {
  session: AppSession;
  userId: string | null;
  token: string | null;
};

/** One-shot session read. Safe to call from any async path. */
export async function getSession(auth: AuthClient | null): Promise<SessionSnapshot> {
  if (!auth) return { session: null, userId: null, token: null };
  try {
    const { data } = await auth.getSession();
    if (data?.session && data.user) {
      const token = (data.session as { token?: string }).token ?? null;
      const session: AppSession = {
        user: {
          id: data.user.id,
          email: data.user.email,
          name: data.user.name,
          image: data.user.image,
        },
        token: token ?? undefined,
      };
      return { session, userId: data.user.id, token };
    }
  } catch {
    /* ignore */
  }
  return { session: null, userId: null, token: null };
}

/** True when a signed-in user is present. */
export async function isSignedIn(auth: AuthClient | null): Promise<boolean> {
  const { userId } = await getSession(auth);
  return !!userId;
}
