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
 * Distinct ambience per app (never the same scene recoloured):
 * WellGems — figure seated in shade, back rested against the trunk,
 * canopy overhead, dappled light, sound drifting into branches.
 * Finishora — reader in an armchair beside a bookshelf/stack, headphones
 * on, finish-line progress ring and completion check.
 */
function AmbienceArt({ wellGems }: { wellGems: boolean }) {
  if (wellGems) {
    return (
      <svg className="auth-art" viewBox="0 0 360 240" role="img" aria-label="A reader with headphones resting in the shade, back against a tree trunk" focusable="false">
        <path className="auth-art-ground" d="M8 214 C90 196 150 226 224 212 C282 201 326 210 352 204 L352 240 L8 240 Z" />
        {/* shade pool the figure sits inside */}
        <ellipse className="auth-art-shade" cx="176" cy="216" rx="118" ry="17" />
        {/* trunk directly behind the figure's back */}
        <path className="auth-art-trunk" d="M150 218 C154 176 152 140 142 108 L166 102 C172 138 174 178 178 218 Z" />
        <path className="auth-art-trunk" d="M156 128 C128 112 106 92 96 66 L110 60 C120 84 138 102 160 114 Z" />
        <path className="auth-art-trunk" d="M162 120 C192 106 214 88 226 62 L212 56 C202 82 184 100 160 108 Z" />
        {/* canopy overhead, covering figure — no exposed sun */}
        <circle className="auth-art-leaf auth-art-leaf--deep" cx="104" cy="66" r="46" />
        <circle className="auth-art-leaf" cx="164" cy="42" r="52" />
        <circle className="auth-art-leaf auth-art-leaf--deep" cx="226" cy="66" r="44" />
        <circle className="auth-art-leaf auth-art-leaf--accent" cx="132" cy="82" r="30" />
        <circle className="auth-art-leaf" cx="198" cy="84" r="32" />
        <circle className="auth-art-fruit" cx="112" cy="58" r="5" />
        <circle className="auth-art-fruit" cx="176" cy="36" r="5" />
        <circle className="auth-art-fruit" cx="228" cy="72" r="5" />
        {/* dappled light through leaves */}
        <circle className="auth-art-dapple" cx="120" cy="150" r="7" />
        <circle className="auth-art-dapple" cx="238" cy="140" r="6" />
        <circle className="auth-art-dapple" cx="206" cy="196" r="8" />
        {/* sound drifting up into branches */}
        <path className="auth-art-sound" d="M238 104 q14 14 0 30" />
        <path className="auth-art-sound auth-art-sound--accent" d="M222 116 q10 10 0 20" />
        {/* figure: back rested on trunk (x~164), legs stretched in shade */}
        <circle className="auth-art-head" cx="182" cy="140" r="16" />
        <path className="auth-art-body" d="M156 218 C156 188 164 162 182 158 C198 162 206 186 204 218 Z" />
        <path className="auth-art-legs" d="M184 208 C214 210 238 214 256 220 L252 231 C228 226 204 224 182 222 Z" />
        <path className="auth-art-book" d="M170 194 C182 187 193 187 200 194 C207 187 218 187 230 194 L230 212 C218 206 207 206 200 212 C193 206 182 206 170 212 Z" />
        <path className="auth-art-book-spine" d="M200 194 L200 212" />
        <path className="auth-art-phones" d="M165 140 a17 17 0 0 1 34 0" />
        <rect className="auth-art-phone-cup" x="160" y="136" width="10" height="18" rx="5" />
        <rect className="auth-art-phone-cup" x="194" y="136" width="10" height="18" rx="5" />
      </svg>
    );
  }
  return (
    <svg className="auth-art" viewBox="0 0 360 240" role="img" aria-label="A reader with headphones in an armchair beside a stack of finished books" focusable="false">
      <path className="auth-art-ground" d="M8 220 L352 220 L352 240 L8 240 Z" />
      {/* bookshelf */}
      <rect className="auth-art-shelf" x="28" y="42" width="104" height="178" rx="8" />
      <path className="auth-art-shelf-line" d="M28 102 L132 102 M28 162 L132 162" />
      <rect className="auth-art-spine auth-art-spine--a" x="40" y="58" width="14" height="44" rx="3" />
      <rect className="auth-art-spine auth-art-spine--b" x="58" y="52" width="14" height="50" rx="3" />
      <rect className="auth-art-spine auth-art-spine--c" x="76" y="62" width="14" height="40" rx="3" />
      <rect className="auth-art-spine auth-art-spine--b" x="40" y="118" width="14" height="44" rx="3" />
      <rect className="auth-art-spine auth-art-spine--c" x="58" y="112" width="14" height="50" rx="3" />
      <rect className="auth-art-spine auth-art-spine--a" x="76" y="122" width="14" height="40" rx="3" />
      <rect className="auth-art-spine auth-art-spine--c" x="40" y="178" width="14" height="42" rx="3" />
      <rect className="auth-art-spine auth-art-spine--a" x="58" y="172" width="14" height="48" rx="3" />
      {/* progress ring + completion check: finish what you save */}
      <circle className="auth-art-ring-track" cx="292" cy="62" r="30" />
      <path className="auth-art-ring" d="M292 32 a30 30 0 1 1 -21 51" />
      <path className="auth-art-check" d="M278 62 l10 10 l20 -22" />
      {/* armchair */}
      <path className="auth-art-chair" d="M176 220 L176 138 C176 118 192 106 214 106 L238 106 C260 106 274 118 274 138 L274 220 L252 220 L252 178 L198 178 L198 220 Z" />
      <rect className="auth-art-chair-arm" x="164" y="156" width="30" height="52" rx="14" />
      <rect className="auth-art-chair-arm" x="258" y="156" width="30" height="52" rx="14" />
      {/* reader in chair */}
      <circle className="auth-art-head" cx="226" cy="128" r="16" />
      <path className="auth-art-body" d="M200 180 C200 154 210 140 226 140 C242 140 252 154 252 180 Z" />
      <path className="auth-art-book" d="M196 168 C208 161 219 161 226 168 C233 161 244 161 256 168 L256 186 C244 180 233 180 226 186 C219 180 208 180 196 186 Z" />
      <path className="auth-art-book-spine" d="M226 168 L226 186" />
      <path className="auth-art-phones" d="M209 128 a17 17 0 0 1 34 0" />
      <rect className="auth-art-phone-cup" x="204" y="124" width="10" height="18" rx="5" />
      <rect className="auth-art-phone-cup" x="238" y="124" width="10" height="18" rx="5" />
      {/* sound waves toward shelf */}
      <path className="auth-art-sound" d="M176 104 q-14 14 0 30" />
      <path className="auth-art-sound auth-art-sound--accent" d="M160 94 q-20 24 0 50" />
      {/* finished stack */}
      <rect className="auth-art-spine auth-art-spine--b" x="292" y="204" width="52" height="12" rx="4" />
      <rect className="auth-art-spine auth-art-spine--a" x="298" y="190" width="44" height="12" rx="4" />
      <rect className="auth-art-spine auth-art-spine--c" x="304" y="176" width="36" height="12" rx="4" />
    </svg>
  );
}

type Mode = "in" | "up" | "forgot";
/** What the code on the OTP screen is for. */
type OtpPurpose = "sign-in" | "verify" | "reset";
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
  const [otpPurpose, setOtpPurpose] = useState<OtpPurpose>("sign-in");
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
      if (mode === "forgot") {
        // Always the same message, whether or not the account exists.
        await auth.emailOtp.requestPasswordReset({ email: email.trim() });
        setPassword("");
        setCode(Array(OTP_LENGTH).fill(""));
        setOtpPurpose("reset");
        setResendIn(RESEND_SECONDS);
        setStep("otp");
        setMsg({ kind: "ok", text: "If that email has an account, a code is on its way." });
      } else if (mode === "up") {
        const { error } = await auth.signUp.email({ email, password, name: email.split("@")[0] ?? "User", callbackURL: window.location.origin });
        if (error) throw new Error(error.message ?? "Could not create account");
        // Sign-up emails a 6-digit code (emailOTP plugin); confirm it here,
        // then sign in with the password just chosen.
        setCode(Array(OTP_LENGTH).fill(""));
        setOtpPurpose("verify");
        setResendIn(RESEND_SECONDS);
        setStep("otp");
        setMsg({ kind: "ok", text: "We emailed you a 6-digit code. It expires in 10 minutes." });
      } else {
        const { error } = await auth.signIn.email({ email, password });
        if (error && /confirm your email/i.test(error.message ?? "")) {
          // Account exists but the inbox was never proved: send a fresh code.
          await auth.emailOtp.sendVerificationOtp({ email: email.trim(), type: "email-verification" });
          setCode(Array(OTP_LENGTH).fill(""));
          setOtpPurpose("verify");
          setResendIn(RESEND_SECONDS);
          setStep("otp");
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
      setOtpPurpose("sign-in");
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

  async function resendCode() {
    if (!auth || busy) return;
    if (otpPurpose === "sign-in") return sendCode();
    setBusy(true);
    setMsg(null);
    try {
      if (otpPurpose === "reset") await auth.emailOtp.requestPasswordReset({ email: email.trim() });
      else await auth.emailOtp.sendVerificationOtp({ email: email.trim(), type: "email-verification" });
      setCode(Array(OTP_LENGTH).fill(""));
      setResendIn(RESEND_SECONDS);
      setMsg({ kind: "ok", text: "A new code is on its way. The old one no longer works." });
    } catch {
      setMsg({ kind: "error", text: "Could not send a new code yet. Wait a minute and try again." });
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
      if (otpPurpose === "verify") {
        const { error } = await auth.emailOtp.verifyEmail({ email: email.trim(), otp });
        if (error) throw new Error(error.message ?? "That code did not work. Check it and try again.");
        setCode(Array(OTP_LENGTH).fill(""));
        if (password) {
          const signedIn = await auth.signIn.email({ email: email.trim(), password });
          if (!signedIn.error) return; // Session will be picked up by useSession
        }
        setMode("in");
        setStep("form");
        setMsg({ kind: "ok", text: "Email confirmed. Sign in to continue." });
        return;
      }
      if (otpPurpose === "reset") {
        const { error } = await auth.emailOtp.resetPassword({ email: email.trim(), otp, password });
        if (error) throw new Error(error.message ?? "That code did not work. Check it and try again.");
        setCode(Array(OTP_LENGTH).fill(""));
        setPassword("");
        setMode("in");
        setStep("form");
        setMsg({ kind: "ok", text: "Password changed. Sign in with your new password." });
        return;
      }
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
        {!wellGems && <p className="auth-tagline">Your personal reading, listening, and research library.</p>}

        {step === "choice" && (
          <section className="auth-panel auth-choice" aria-label={`Sign in or create a ${appName} account`}>
            <AmbienceArt wellGems={wellGems} />
            <h1 className="auth-title">{wellGems ? "A place to return to the text." : "Read deeply. Listen anywhere."}</h1>
            <p className="auth-sub">{blurb}</p>
            {!wellGems && <p className="auth-local-badge"><strong>Local library ready</strong> · Sign in to sync documents, flashcards, and research across devices</p>}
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
                  {wellGems ? "Continue without an account" : "Continue locally on this device"}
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
            <h1 className="auth-title">{mode === "in" ? "Welcome back" : mode === "forgot" ? "Reset your password" : "Create your account"}</h1>
            <p className="auth-sub">{mode === "in" ? `Sign in to continue to ${appName}` : mode === "forgot" ? "We will email you a 6-digit code" : "Takes less than a minute"}</p>
            {!wellGems && mode !== "forgot" && <p className="auth-local-badge"><strong>Local library ready</strong> · Sign in to sync documents, flashcards, and research across devices</p>}

            {google && auth && mode !== "forgot" && (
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

            {mode !== "forgot" && (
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
            )}

            {message}

            <button className="auth-btn auth-btn--primary auth-submit" type="submit" disabled={busy}>
              {busy ? "One moment…" : mode === "in" ? "Sign in" : mode === "forgot" ? "Email me a code" : "Create account"}
            </button>

            {mode === "forgot" ? (
              <p className="auth-switch">
                Remembered it? <button type="button" className="auth-link auth-link--strong" onClick={() => go("form", "in")}>Back to sign in</button>
              </p>
            ) : (
              <>
                <div className="auth-secondary">
                  <button type="button" className="auth-link" disabled={busy} onClick={() => void sendCode()}>
                    Email me a code instead
                  </button>
                  <button type="button" className="auth-link" disabled={busy} onClick={() => void sendLink()}>
                    Email me a sign-in link
                  </button>
                  {mode === "in" && (
                    <button type="button" className="auth-link" disabled={busy} onClick={() => go("form", "forgot")}>
                      Forgot password?
                    </button>
                  )}
                </div>
                <p className="auth-switch">
                  {mode === "in" ? (
                    <>New to {appName}? <button type="button" className="auth-link auth-link--strong" onClick={() => go("form", "up")}>Sign up</button></>
                  ) : (
                    <>Already have an account? <button type="button" className="auth-link auth-link--strong" onClick={() => go("form", "in")}>Sign in</button></>
                  )}
                </p>
              </>
            )}
            {onSkip && (
              <button type="button" className="auth-link auth-skip" onClick={onSkip}>
                {wellGems ? "Continue without an account" : "Continue locally on this device"}
              </button>
            )}
          </form>
        )}

        {step === "otp" && (
          <form className="auth-panel auth-card auth-otp" onSubmit={(e) => void verifyCode(e)}>
            <button type="button" className="auth-back" onClick={() => go("form")} aria-label="Back">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <h1 className="auth-title">{otpPurpose === "reset" ? "Choose a new password" : "Check your email"}</h1>
            <p className="auth-sub">
              {otpPurpose === "reset" ? (
                <>Enter the {OTP_LENGTH}-digit code we emailed to <strong>{email.trim()}</strong> and your new password. The code expires in 10 minutes.</>
              ) : (
                <>We sent a {OTP_LENGTH}-digit code to <strong>{email.trim()}</strong>. It expires in 10 minutes.</>
              )}
            </p>

            <div className="auth-code" role="group" aria-label={`${OTP_LENGTH}-digit code`}>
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

            {otpPurpose === "reset" && (
              <label className="auth-field">
                <span className="auth-label">New password</span>
                <span className="auth-password">
                  <input
                    className="auth-input"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    placeholder="New password"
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
                <span className="auth-hint">At least 8 characters.</span>
              </label>
            )}

            {message}

            <button className="auth-btn auth-btn--primary auth-submit" type="submit" disabled={busy || code.join("").length < OTP_LENGTH || (otpPurpose === "reset" && password.length < 8)}>
              {busy ? "Checking…" : otpPurpose === "verify" ? "Confirm email" : otpPurpose === "reset" ? "Change password" : "Verify and sign in"}
            </button>

            <p className="auth-switch">
              Didn't get it?{" "}
              {resendIn > 0 ? (
                <span className="auth-hint">Resend in {resendIn}s</span>
              ) : (
                <button type="button" className="auth-link auth-link--strong" disabled={busy} onClick={() => void resendCode()}>
                  Resend code
                </button>
              )}
            </p>
            <button type="button" className="auth-link" onClick={() => go("form", otpPurpose === "sign-in" ? undefined : "in")}>
              {otpPurpose === "sign-in" ? "Use a different email" : "Back to sign in"}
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
