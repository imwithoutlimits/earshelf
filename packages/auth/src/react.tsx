/**
 * React bindings for Better Auth.
 * Shared session context and the shared sign-in / sign-up / email-code screens
 * for Finishora and WellGems. All auth styling lives in signin.css and is
 * scoped under .auth-screen so neither app's theme can repaint it.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { AuthClient } from "./client.ts";
import { brandIconPath, isWellGemsBrand } from "./brand.ts";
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
  const wellGems = isWellGemsBrand(brand);
  const name = wellGems ? "WellGems" : "Finishora";
  return (
    <div className="auth-mark">
      <img
        className="auth-brand-icon"
        src={brandIconPath(brand)}
        alt=""
        aria-hidden="true"
        width="72"
        height="72"
      />
      <span className="auth-brand-name">{name}</span>
    </div>
  );
}

/** Layered brand-colour waves across the top of the screen. Pure SVG. */
function WaveHeader() {
  return (
    <svg className="auth-waves" viewBox="0 0 1440 320" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <path className="auth-wave auth-wave--accent" d="M0,64 C240,160 420,16 720,72 C1020,128 1200,224 1440,128 L1440,0 L0,0 Z" />
      <path className="auth-wave auth-wave--primary" d="M0,0 L1440,0 L1440,72 C1180,176 980,64 720,104 C460,144 220,224 0,144 Z" />
      <path className="auth-wave auth-wave--deep" d="M0,0 L1440,0 L1440,40 C1160,120 940,28 700,60 C460,92 210,160 0,96 Z" />
      <circle className="auth-wave-dot" cx="1180" cy="150" r="10" />
      <circle className="auth-wave-dot auth-wave-dot--small" cx="300" cy="196" r="6" />
    </svg>
  );
}

/**
 * Ambience illustration: a reader with headphones under a tree, sound
 * drifting up into the branches. Inline SVG in brand colours only.
 */
function AmbienceArt() {
  return (
    <svg className="auth-art" viewBox="0 0 360 240" role="img" aria-label="A reader with headphones resting under a tree" focusable="false">
      <circle className="auth-art-sun" cx="302" cy="46" r="24" />
      <path className="auth-art-ground" d="M8 214 C90 196 150 226 224 212 C282 201 326 210 352 204 L352 240 L8 240 Z" />
      {/* tree */}
      <path className="auth-art-trunk" d="M96 214 C100 178 98 150 88 124 L104 118 C110 146 112 178 116 214 Z" />
      <path className="auth-art-trunk" d="M100 140 C78 126 62 108 56 88 L68 82 C76 100 88 114 104 124 Z" />
      <path className="auth-art-trunk" d="M104 132 C126 120 140 104 146 84 L134 78 C128 98 116 112 100 120 Z" />
      <circle className="auth-art-leaf auth-art-leaf--deep" cx="72" cy="76" r="38" />
      <circle className="auth-art-leaf" cx="118" cy="52" r="44" />
      <circle className="auth-art-leaf auth-art-leaf--deep" cx="156" cy="84" r="34" />
      <circle className="auth-art-leaf auth-art-leaf--accent" cx="96" cy="96" r="26" />
      <circle className="auth-art-fruit" cx="76" cy="66" r="5" />
      <circle className="auth-art-fruit" cx="128" cy="44" r="5" />
      <circle className="auth-art-fruit" cx="150" cy="88" r="5" />
      {/* sound drifting from reader to branches */}
      <path className="auth-art-sound" d="M212 96 q14 14 0 30" />
      <path className="auth-art-sound" d="M228 86 q20 24 0 50" />
      <path className="auth-art-sound auth-art-sound--accent" d="M196 108 q10 10 0 20" />
      {/* reader */}
      <circle className="auth-art-head" cx="252" cy="134" r="17" />
      <path className="auth-art-body" d="M224 214 C224 184 234 158 252 154 C270 158 280 184 280 214 Z" />
      <path className="auth-art-book" d="M222 196 C236 188 248 188 256 196 C264 188 276 188 290 196 L290 216 C276 209 264 209 256 216 C248 209 236 209 222 216 Z" />
      <path className="auth-art-book-spine" d="M256 196 L256 216" />
      {/* headphones */}
      <path className="auth-art-phones" d="M234 134 a18 18 0 0 1 36 0" />
      <rect className="auth-art-phone-cup" x="229" y="130" width="10" height="18" rx="5" />
      <rect className="auth-art-phone-cup" x="265" y="130" width="10" height="18" rx="5" />
    </svg>
  );
}

type Mode = "in" | "up";
type Step = "choice" | "form" | "otp";
const OTP_LENGTH = 6;
const RESEND_SECONDS = 30;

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
  const wellGems = isWellGemsBrand(brand);
  const appName = wellGems ? "WellGems" : "Finishora";
  const [step, setStep] = useState<Step>("choice");
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [code, setCode] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [resendIn, setResendIn] = useState(0);
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  useEffect(() => {
    if (step === "otp") codeRefs.current[0]?.focus();
  }, [step]);

  function go(next: Step, nextMode?: Mode) {
    if (nextMode) setMode(nextMode);
    setMsg(null);
    setStep(next);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!auth) {
      setMsg({ kind: "error", text: "Sign-in is not configured yet." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      if (mode === "up") {
        const { error } = await auth.signUp.email({ email, password, name: email.split("@")[0] ?? "User", callbackURL: window.location.origin });
        if (error) throw new Error(error.message ?? "Could not create account");
        setMsg({ kind: "ok", text: "Check your email to confirm your address, then sign in." });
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

  async function sendCode() {
    if (!auth) {
      setMsg({ kind: "error", text: "Sign-in is not configured yet." });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setMsg({ kind: "error", text: "Enter your email address first, then we can send a code." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await auth.emailOtp.sendVerificationOtp({ email: email.trim(), type: "sign-in" });
      if (error) throw new Error(error.message ?? "Could not send the code");
      setCode(Array(OTP_LENGTH).fill(""));
      setResendIn(RESEND_SECONDS);
      setStep("otp");
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "Could not send the code." });
    } finally {
      setBusy(false);
    }
  }

  async function sendLink() {
    if (!auth) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setMsg({ kind: "error", text: "Enter your email address first, then we can send a link." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await auth.signIn.magicLink({ email: email.trim(), callbackURL: window.location.origin });
      if (error) throw new Error(error.message ?? "Could not send link");
      setMsg({ kind: "ok", text: "Check your email for the sign-in link." });
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "Could not send link." });
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault();
    const otp = code.join("");
    if (otp.length < OTP_LENGTH) {
      setMsg({ kind: "error", text: `Enter the ${OTP_LENGTH}-digit code from your email.` });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await auth.signIn.emailOtp({ email: email.trim(), otp });
      if (error) throw new Error(error.message ?? "That code did not work");
      // Session will be picked up by useSession
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "That code did not work." });
      setCode(Array(OTP_LENGTH).fill(""));
      codeRefs.current[0]?.focus();
    } finally {
      setBusy(false);
    }
  }

  function onCodeChange(i: number, value: string) {
    const digits = value.replace(/\D/g, "");
    if (!digits) {
      setCode((c) => c.map((d, j) => (j === i ? "" : d)));
      return;
    }
    // Typing or pasting: fill forward from this box.
    setCode((c) => {
      const next = [...c];
      digits.slice(0, OTP_LENGTH - i).split("").forEach((d, k) => { next[i + k] = d; });
      return next;
    });
    const target = Math.min(i + digits.length, OTP_LENGTH - 1);
    codeRefs.current[target]?.focus();
    codeRefs.current[target]?.select();
  }

  function onCodeKeyDown(i: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace" && !code[i] && i > 0) {
      e.preventDefault();
      setCode((c) => c.map((d, j) => (j === i - 1 ? "" : d)));
      codeRefs.current[i - 1]?.focus();
    }
    if (e.key === "ArrowLeft" && i > 0) codeRefs.current[i - 1]?.focus();
    if (e.key === "ArrowRight" && i < OTP_LENGTH - 1) codeRefs.current[i + 1]?.focus();
  }

  const message = msg && (
    <p role={msg.kind === "error" ? "alert" : "status"} className={msg.kind === "error" ? "auth-msg auth-msg--error" : "auth-msg auth-msg--ok"}>
      {msg.text}
    </p>
  );

  return (
    <div className={`auth-screen ${wellGems ? "auth-screen--wellgems" : "auth-screen--finishora"}`}>
      <WaveHeader />
      <div className="auth-layout">
        <BrandMark brand={brand} />

        {step === "choice" && (
          <section className="auth-panel auth-choice" aria-label={`Sign in or create a ${appName} account`}>
            <AmbienceArt />
            <h1 className="auth-title">{wellGems ? "A place to return to the text." : "Make room for listening."}</h1>
            <p className="auth-sub">{blurb}</p>
            {message}
            <div className="auth-choice-actions">
              <button type="button" className="auth-btn auth-btn--primary" onClick={() => go("form", "in")}>
                Sign in
              </button>
              <button type="button" className="auth-btn auth-btn--outline" onClick={() => go("form", "up")}>
                Sign up
              </button>
              {google && auth && (
                <button type="button" className="auth-btn auth-btn--google" disabled={busy} onClick={() => void onGoogle()}>
                  <GoogleG /> Continue with Google
                </button>
              )}
              {onSkip && (
                <button type="button" className="auth-link" onClick={onSkip}>
                  Continue without an account
                </button>
              )}
            </div>
          </section>
        )}

        {step === "form" && (
          <form className="auth-panel auth-card" onSubmit={(e) => void submit(e)}>
            <button type="button" className="auth-back" onClick={() => go("choice")} aria-label="Back">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <h1 className="auth-title">{mode === "in" ? "Welcome back" : "Create your account"}</h1>
            <p className="auth-sub">{mode === "in" ? `Sign in to continue to ${appName}` : "Takes less than a minute"}</p>

            {google && auth && (
              <>
                <button type="button" className="auth-btn auth-btn--google" disabled={busy} onClick={() => void onGoogle()}>
                  <GoogleG /> Continue with Google
                </button>
                <p className="auth-or" aria-hidden="true"><span>or use your email</span></p>
              </>
            )}

            <label className="auth-field">
              <span className="auth-label">Email</span>
              <input
                className="auth-input"
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>

            <label className="auth-field">
              <span className="auth-label">Password</span>
              <span className="auth-password">
                <input
                  className="auth-input"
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
                  {showPassword ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.2A10.8 10.8 0 0112 5c5.2 0 9 4.8 9 7s-1.2 3.7-3.1 5.1M6.2 6.2C3.5 7.7 3 10.1 3 12c0 2.2 3.8 7 9 7 1.1 0 2.1-.2 3-.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.8 12s3.2-6.5 9.2-6.5 9.2 6.5 9.2 6.5-3.2 6.5-9.2 6.5S2.8 12 2.8 12z" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}
                </button>
              </span>
              {mode === "up" && <span className="auth-hint">At least 8 characters.</span>}
            </label>

            {message}

            <button className="auth-btn auth-btn--primary auth-submit" type="submit" disabled={busy}>
              {busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}
            </button>

            <div className="auth-secondary">
              <button type="button" className="auth-link" disabled={busy} onClick={() => void sendCode()}>
                Email me a code instead
              </button>
              <button type="button" className="auth-link" disabled={busy} onClick={() => void sendLink()}>
                Email me a sign-in link
              </button>
            </div>
            <p className="auth-switch">
              {mode === "in" ? (
                <>New to {appName}? <button type="button" className="auth-link auth-link--strong" onClick={() => go("form", "up")}>Sign up</button></>
              ) : (
                <>Already have an account? <button type="button" className="auth-link auth-link--strong" onClick={() => go("form", "in")}>Sign in</button></>
              )}
            </p>
            {onSkip && (
              <button type="button" className="auth-link auth-skip" onClick={onSkip}>
                Continue without an account
              </button>
            )}
          </form>
        )}

        {step === "otp" && (
          <form className="auth-panel auth-card auth-otp" onSubmit={(e) => void verifyCode(e)}>
            <button type="button" className="auth-back" onClick={() => go("form")} aria-label="Back">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <h1 className="auth-title">Check your email</h1>
            <p className="auth-sub">
              We sent a {OTP_LENGTH}-digit code to <strong>{email.trim()}</strong>. It expires in 5 minutes.
            </p>

            <div className="auth-code" role="group" aria-label={`${OTP_LENGTH}-digit sign-in code`}>
              {code.map((digit, i) => (
                <input
                  key={i}
                  ref={(el) => { codeRefs.current[i] = el; }}
                  className="auth-code-box"
                  type="text"
                  inputMode="numeric"
                  autoComplete={i === 0 ? "one-time-code" : "off"}
                  aria-label={`Digit ${i + 1} of ${OTP_LENGTH}`}
                  maxLength={OTP_LENGTH}
                  value={digit}
                  onChange={(e) => onCodeChange(i, e.target.value)}
                  onKeyDown={(e) => onCodeKeyDown(i, e)}
                  onFocus={(e) => e.target.select()}
                />
              ))}
            </div>

            {message}

            <button className="auth-btn auth-btn--primary auth-submit" type="submit" disabled={busy || code.join("").length < OTP_LENGTH}>
              {busy ? "Checking…" : "Verify and sign in"}
            </button>

            <p className="auth-switch">
              Didn't get it?{" "}
              {resendIn > 0 ? (
                <span className="auth-hint">Resend in {resendIn}s</span>
              ) : (
                <button type="button" className="auth-link auth-link--strong" disabled={busy} onClick={() => void sendCode()}>
                  Resend code
                </button>
              )}
            </p>
            <button type="button" className="auth-link" onClick={() => go("form")}>
              Use a different email
            </button>
          </form>
        )}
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
