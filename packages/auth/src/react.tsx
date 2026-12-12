/**
 * React bindings for Better Auth.
 * Drop-in replacement for the old Supabase session/context layer.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AuthClient } from "./client.ts";

/** Session shape the rest of the app expects (compatible with previous Supabase Session usage). */
export type AppSession = {
  user: {
    id: string;
    email?: string | null;
    name?: string | null;
    image?: string | null;
  };
  /** Better Auth session token — used by makeApi as Bearer. */
  token?: string;
} | null;

export const AuthContext = createContext<AppSession>(null);

/** The signed-in session shared by the whole app (null when signed out or device-only). */
export const useUser = () => useContext(AuthContext);

export function useSession(auth: AuthClient | null): { session: AppSession; ready: boolean } {
  const [session, setSession] = useState<AppSession>(null);
  const [ready, setReady] = useState(!auth);

  useEffect(() => {
    if (!auth) return;

    let cancelled = false;

    async function refresh() {
      try {
        const { data } = await auth!.getSession();
        if (cancelled) return;
        if (data?.session && data.user) {
          setSession({
            user: {
              id: data.user.id,
              email: data.user.email,
              name: data.user.name,
              image: data.user.image,
            },
            token: (data.session as { token?: string }).token,
          });
        } else {
          setSession(null);
        }
      } catch {
        if (!cancelled) setSession(null);
      } finally {
        if (!cancelled) setReady(true);
      }
    }

    void refresh();

    // Better Auth client exposes a session subscription in recent versions;
    // poll lightly as a reliable fallback for SPAs.
    const id = window.setInterval(() => void refresh(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [auth]);

  return { session, ready };
}

/** Google's official "G" mark. */
const GoogleG = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
    <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
  </svg>
);

function BrandMark({ brand }: { brand: string }) {
  const isTapestry = /tapestry/i.test(brand);
  return (
    <div className="auth-mark" aria-hidden="true">
      <span className="auth-mark-glow" />
      <span className="auth-mark-tile">
        {isTapestry ? (
          <svg viewBox="0 0 64 64" width="40" height="40">
            <path d="M18 44c0-12 6-20 14-20s14 8 14 20" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M22 28c4-8 10-12 16-10" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".7" />
            <circle cx="32" cy="18" r="4" fill="currentColor" />
          </svg>
        ) : (
          <svg viewBox="0 0 64 64" width="40" height="40">
            <rect x="14" y="18" width="36" height="28" rx="4" fill="none" stroke="currentColor" strokeWidth="3" />
            <path d="M20 28h24M20 36h16" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        )}
      </span>
    </div>
  );
}

type Mode = "in" | "up" | "link";

export function SignIn({
  auth,
  brand,
  blurb,
  onSkip,
  google = true,
}: {
  auth: AuthClient | null;
  brand: string;
  blurb: string;
  onSkip?: () => void;
  google?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  const title =
    mode === "in" ? "Welcome back" : mode === "up" ? "Create your account" : "Email me a link";
  const subtitle =
    mode === "in"
      ? "Sign in to continue"
      : mode === "up"
        ? "Takes less than a minute"
        : "No password needed";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!auth) {
      setMsg({ kind: "error", text: "Sign-in is not configured yet." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (mode === "link") {
        const { error } = await auth.signIn.magicLink({ email, callbackURL: window.location.origin });
        if (error) throw new Error(error.message ?? "Could not send link");
        setMsg({ kind: "ok", text: "Check your email for the sign-in link." });
      } else if (mode === "up") {
        const { error } = await auth.signUp.email({ email, password, name: email.split("@")[0] ?? "User" });
        if (error) throw new Error(error.message ?? "Could not create account");
        setMsg({ kind: "ok", text: "Account created. You are signed in." });
      } else {
        const { error } = await auth.signIn.email({ email, password });
        if (error) throw new Error(error.message ?? "Could not sign in");
        // Session will be picked up by useSession
      }
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle() {
    if (!auth) return;
    setBusy(true);
    setMsg(null);
    try {
      await auth.signIn.social({
        provider: "google",
        callbackURL: window.location.origin,
      });
      // Redirect happens; if it returns, show error
    } catch (err) {
      setBusy(false);
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "Google sign-in failed." });
    }
  }

  return (
    <main className="auth-screen">
      <form className="auth-card auth-card-v2 stack" onSubmit={(e) => void submit(e)}>
        <BrandMark brand={brand} />
        <div className="auth-hero">
          <h1 className="auth-title">{title}</h1>
          <p className="auth-sub">{subtitle}</p>
          <p className="hint auth-blurb">{blurb}</p>
        </div>

        {google && auth && (
          <>
            <button type="button" className="btn auth-google" disabled={busy} onClick={() => void onGoogle()}>
              <GoogleG /> Continue with Google
            </button>
            <p className="auth-or" aria-hidden="true">
              <span>or use your email</span>
            </p>
          </>
        )}

        <label className="field auth-field">
          <span className="sr-only">Email</span>
          <span className="auth-field-icon" aria-hidden>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
          </span>
          <input
            className="text-input auth-input"
            type="email"
            autoComplete="email"
            required
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {mode !== "link" && (
          <label className="field auth-field">
            <span className="sr-only">Password</span>
            <span className="auth-field-icon" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </span>
            <input
              className="text-input auth-input"
              type={showPassword ? "text" : "password"}
              autoComplete={mode === "up" ? "new-password" : "current-password"}
              required
              minLength={8}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="auth-eye"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
            {mode === "up" && <span className="hint">At least 8 characters.</span>}
          </label>
        )}

        {msg && (
          <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "hint"}>
            {msg.text}
          </p>
        )}

        <button className="btn primary auth-submit" type="submit" disabled={busy}>
          {busy ? "One moment…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : "Email me a link"}
        </button>

        <div className="auth-links">
          {mode !== "in" && (
            <button type="button" className="link-btn" onClick={() => setMode("in")}>
              I have an account
            </button>
          )}
          {mode !== "up" && (
            <button type="button" className="link-btn" onClick={() => setMode("up")}>
              Create an account
            </button>
          )}
          {mode !== "link" && (
            <button type="button" className="link-btn" onClick={() => setMode("link")}>
              Use an email link instead
            </button>
          )}
          {onSkip && (
            <button type="button" className="link-btn" onClick={onSkip}>
              Continue on this device only
            </button>
          )}
        </div>
      </form>
    </main>
  );
}

/** Provider that supplies the session to the whole tree. */
export function AuthProvider({
  auth,
  children,
}: {
  auth: AuthClient | null;
  children: ReactNode;
}) {
  const { session } = useSession(auth);
  return <AuthContext.Provider value={session}>{children}</AuthContext.Provider>;
}
