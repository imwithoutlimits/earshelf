/**
 * React bindings for Better Auth.
 * Shared session context for Better Auth.
 */
import { createContext, useContext, useState, type ReactNode } from "react";
import type { AuthClient } from "./client.ts";
import "./signin.css";

/** Shared session shape exposed by the Better Auth client. */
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

export function useSession(auth: AuthClient): { session: AppSession; ready: boolean } {
  const state = auth.useSession();
  const data = state.data as {
    user?: { id: string; email?: string | null; name?: string | null; image?: string | null };
    session?: { token?: string };
  } | null;

  const session: AppSession = data?.user && data.session ? {
    user: {
      id: data.user.id,
      email: data.user.email,
      name: data.user.name,
      image: data.user.image,
    },
    token: data.session.token,
  } : null;

  return { session, ready: !state.isPending };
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
  const isWellGems = /wellsgem/i.test(brand);
  return <div className="auth-mark"><img className="auth-brand-icon" src={isWellGems ? "/icons/wellsgem-icon-512.png" : "/icons/icon-512.png"} alt={isWellGems ? "WellGems" : "Finishora"} width="88" height="88" /></div>;
}

type Mode = "in" | "up" | "link" | "verify" | "forgot" | "reset";

export function SignIn({
  auth,
  brand,
  blurb,
  onSkip,
  google = true,
}: {
  auth: AuthClient;
  brand: string;
  blurb: string;
  onSkip?: () => void;
  google?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("in");
  const isWellGems = /wellsgem/i.test(brand);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "ok"; text: string } | null>(null);

  const title =
    mode === "in" ? "Welcome back"
    : mode === "up" ? "Create your account"
    : mode === "verify" ? "Check your email"
    : mode === "forgot" ? "Reset your password"
    : mode === "reset" ? "Choose a new password"
    : "Email me a link";
  const subtitle =
    mode === "in" ? "Sign in to continue"
    : mode === "up" ? "Takes less than a minute"
    : mode === "verify" ? "Enter the 6-digit code we just emailed you"
    : mode === "forgot" ? "We will email you a 6-digit code"
    : mode === "reset" ? "Enter the code and your new password"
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
      if (mode === "verify") {
        const { error } = await auth.emailOtp.verifyEmail({ email, otp: otp.trim() });
        if (error) throw new Error(error.message ?? "That code did not work. Check it and try again.");
        setOtp("");
        if (password) {
          const signedIn = await auth.signIn.email({ email, password });
          if (signedIn.error) { setMode("in"); setMsg({ kind: "ok", text: "Email confirmed. Sign in to continue." }); }
          // On success the session is picked up by useSession.
        } else {
          setMode("in");
          setMsg({ kind: "ok", text: "Email confirmed. Sign in to continue." });
        }
      } else if (mode === "forgot") {
        // Always the same message, whether or not the account exists.
        await auth.emailOtp.requestPasswordReset({ email });
        setOtp(""); setPassword("");
        setMode("reset");
        setMsg({ kind: "ok", text: "If that email has an account, a code is on its way." });
      } else if (mode === "reset") {
        const { error } = await auth.emailOtp.resetPassword({ email, otp: otp.trim(), password });
        if (error) throw new Error(error.message ?? "That code did not work. Check it and try again.");
        setOtp(""); setPassword("");
        setMode("in");
        setMsg({ kind: "ok", text: "Password changed. Sign in with your new password." });
      } else if (mode === "link") {
        const { error } = await auth.signIn.magicLink({ email, callbackURL: window.location.origin });
        if (error) throw new Error(error.message ?? "Could not send link");
        setMsg({ kind: "ok", text: "Check your email for the sign-in link." });
      } else if (mode === "up") {
        const { error } = await auth.signUp.email({ email, password, name: email.split("@")[0] ?? "User", callbackURL: window.location.origin });
        if (error) throw new Error(error.message ?? "Could not create account");
        setOtp("");
        setMode("verify");
        setMsg({ kind: "ok", text: "We emailed you a 6-digit code. It expires in 10 minutes." });
      } else {
        const { error } = await auth.signIn.email({ email, password });
        if (error && /confirm your email/i.test(error.message ?? "")) {
          // Account exists but the inbox was never proved: send a fresh code.
          await auth.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
          setOtp("");
          setMode("verify");
          setMsg({ kind: "ok", text: "Confirm your email first — we just sent you a new code." });
          return;
        }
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

  async function resendCode() {
    if (!auth || busy) return;
    setBusy(true); setMsg(null);
    try {
      if (mode === "reset") await auth.emailOtp.requestPasswordReset({ email });
      else await auth.emailOtp.sendVerificationOtp({ email, type: "email-verification" });
      setMsg({ kind: "ok", text: "A new code is on its way. The old one no longer works." });
    } catch {
      setMsg({ kind: "error", text: "Could not send a new code yet. Wait a minute and try again." });
    } finally { setBusy(false); }
  }

  return (
    <div className={`auth-screen ${isWellGems ? 'auth-screen--wellsgem' : 'auth-screen--earshelf'}`} role={isWellGems ? undefined : 'main'}>
      <div className="auth-layout">
        <section className="auth-story" aria-label={isWellGems ? 'About WellGems' : 'About Finishora'}>
          <BrandMark brand={brand} />
          <p className="auth-eyebrow">{isWellGems ? 'SCRIPTURE, HELD WITH CARE' : 'YOUR READING. YOUR RHYTHM.'}</p>
          <h2 className="auth-story-title">{isWellGems ? 'A place to return to the text.' : 'Make room for listening.'}</h2>
          <p className="auth-story-copy">{blurb}</p>
          <div className="auth-story-notes">
            <span>{isWellGems ? 'Gather passages into wells' : 'Bring your reading together'}</span>
            <span>{isWellGems ? 'Keep reflections close' : 'Read or listen, your way'}</span>
            <span>Continue across your devices</span>
          </div>
        </section>
        <form className="auth-card auth-card-v2 stack" onSubmit={(e) => void submit(e)}>
          <div className="auth-hero">
            <p className="auth-form-kicker">{mode === 'up' ? 'GET STARTED' : mode === 'link' ? 'PASSWORDLESS ACCESS' : mode === 'verify' || mode === 'forgot' || mode === 'reset' ? 'ONE-TIME CODE' : 'YOUR SPACE IS READY'}</p>
            <h1 className="auth-title">{title}</h1>
            <p className="auth-sub">{subtitle}</p>
          </div>

        {google && auth && (mode === "in" || mode === "up" || mode === "link") && (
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
            disabled={mode === "verify" || mode === "reset"}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {(mode === "in" || mode === "up" || mode === "reset") && (
          <label className="field auth-field">
            <span className="sr-only">{mode === "reset" ? "New password" : "Password"}</span>
            <span className="auth-field-icon" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </span>
            <input
              className="text-input auth-input"
              type={showPassword ? "text" : "password"}
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              required
              minLength={8}
              placeholder={mode === "reset" ? "New password" : "Password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              className="auth-eye"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.8 10.8 0 0112 5c5.2 0 9 4.8 9 7s-1.2 3.7-3.1 5.1M6.2 6.2C3.5 7.7 3 10.1 3 12c0 2.2 3.8 7 9 7 1.1 0 2.1-.2 3-.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.8 12s3.2-6.5 9.2-6.5 9.2 6.5 9.2 6.5-3.2 6.5-9.2 6.5S2.8 12 2.8 12z" fill="none" stroke="currentColor" strokeWidth="1.8"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8"/></svg>}
            </button>
            {(mode === "up" || mode === "reset") && <span className="hint">At least 8 characters.</span>}
          </label>
        )}

        {(mode === "verify" || mode === "reset") && (
          <label className="field auth-field">
            <span className="sr-only">6-digit code</span>
            <input
              className="text-input auth-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              minLength={6}
              maxLength={6}
              pattern="[0-9]{6}"
              placeholder="6-digit code"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
            />
          </label>
        )}

        {msg && (
          <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "error-text" : "hint"}>
            {msg.text}
          </p>
        )}

        <button className="btn primary auth-submit" type="submit" disabled={busy}>
          {busy ? "One moment…" : mode === "in" ? "Sign in" : mode === "up" ? "Create account" : mode === "verify" ? "Confirm email" : mode === "forgot" ? "Email me a code" : mode === "reset" ? "Change password" : "Email me a link"}
        </button>

        {(mode === "in" || mode === "up" || mode === "link") && (
        <div className="auth-mode-switch" aria-label="Account access">
          <button type="button" className={mode === "in" ? "is-active" : ""} aria-pressed={mode === "in"} onClick={() => setMode("in")}>Sign in</button>
          <button type="button" className={mode === "up" ? "is-active" : ""} aria-pressed={mode === "up"} onClick={() => setMode("up")}>Create account</button>
        </div>
        )}
        <div className="auth-secondary">
          {mode === "in" && <button type="button" className="link-btn" onClick={() => { setMsg(null); setMode("forgot"); }}>Forgot password?</button>}
          {(mode === "in" || mode === "up") && <button type="button" className="link-btn" onClick={() => setMode("link")}>Email me a sign-in link</button>}
          {mode === "link" && <button type="button" className="link-btn" onClick={() => setMode("in")}>Back to password sign-in</button>}
          {(mode === "verify" || mode === "reset") && <button type="button" className="link-btn" disabled={busy} onClick={() => void resendCode()}>Resend code</button>}
          {(mode === "verify" || mode === "forgot" || mode === "reset") && <button type="button" className="link-btn" onClick={() => { setMsg(null); setOtp(""); setMode("in"); }}>Back to sign in</button>}
          {onSkip && <button type="button" className="link-btn auth-device-link" onClick={onSkip}>Continue without an account</button>}
        </div>
        </form>
      </div>
    </div>
  );
}

/** Provider that supplies the session to the whole tree. */
export function AuthProvider({
  auth,
  children,
}: {
  auth: AuthClient;
  children: ReactNode;
}) {
  const { session } = useSession(auth);
  return <AuthContext.Provider value={session}>{children}</AuthContext.Provider>;
}
