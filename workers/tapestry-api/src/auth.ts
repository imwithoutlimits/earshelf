/**
 * Per-request Better Auth instance for Cloudflare Workers (WellGems).
 * Must be created inside the request handler (not at module top level).
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { bearer, emailOTP, magicLink } from "better-auth/plugins";
import { waitUntil } from "cloudflare:workers";
import { schema } from "./schema";
import { accountEmails } from "./emails";

export type AuthEnv = {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  /** Backward-compatible alias used by existing Cloudflare deployments. */
  VITE_AUTH_URL?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  /** Android spike preview only: trust the Capacitor WebView origin. Never set in prod. */
  SPIKE_TRUST_LOCALHOST?: string;
};


/**
 * Email one-time codes (sign-up verification + password reset) via Resend.
 * Codes are 6 digits, expire in 10 minutes, allow 3 attempts, and are stored
 * hashed (never plain) in Better Auth's verification table. Sending is
 * fire-and-forget through the Worker's background tasks: failures are logged
 * by status only, never with the code, and callers always see success so the
 * endpoints cannot be used to probe whether an account exists.
 * disableSignUp keeps sign-in codes from silently creating passwordless
 * accounts: sign-up stays email + password, then the code proves the inbox.
 */
function emailOtpPlugin(env: AuthEnv, brand: "Finishora" | "WellGems") {
  return emailOTP({
    otpLength: 6,
    expiresIn: 600,
    allowedAttempts: 3,
    storeOTP: "hashed",
    sendVerificationOnSignUp: true,
    disableSignUp: true,
    sendVerificationOTP: async ({ email, otp, type }) => {
      if (!env.RESEND_API_KEY) {
        console.warn("[auth] RESEND_API_KEY not set — email code not sent");
        return;
      }
      const subject =
        type === "forget-password"
          ? `Your ${brand} password reset code`
          : type === "sign-in"
            ? `Your ${brand} sign-in code`
            : `Confirm your ${brand} email`;
      const action =
        type === "forget-password"
          ? "reset your password"
          : type === "sign-in"
            ? "sign in"
            : "confirm your email address";
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.EMAIL_FROM ?? `${brand} <noreply@lehemnetwork.org>`,
          to: email,
          subject,
          text: `Your ${brand} code is ${otp}.\n\nEnter it in the app to ${action}. It expires in 10 minutes and can be used once.\n\nIf you did not ask for this, ignore this email — nobody can use the code without your inbox.`,
        }),
      }).catch(() => null);
      if (!res?.ok) console.error("[auth] Resend email-code send failed", res?.status);
    },
  });
}

export function createAuth(env: AuthEnv) {
  const authBaseUrl = (env.BETTER_AUTH_URL || env.VITE_AUTH_URL || '').trim().replace(/\/$/, '');
  if (!authBaseUrl) throw new Error('Missing BETTER_AUTH_URL (or VITE_AUTH_URL compatibility alias).');
  const db = drizzle(env.AUTH_DB, { schema });

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: authBaseUrl,
    trustedOrigins: [
      "https://wellgems.app",
      "https://www.wellgems.app",
      "https://web.wellgems.app",
      "https://admin.finishora.app",
      "https://admin.wellgems.app",
      "https://tapestry-29h.pages.dev",
      "https://*.tapestry-29h.pages.dev",
      "https://tapestry.lehemnetwork.org",
      "http://localhost:5174",
      "http://localhost:4174",
      "http://127.0.0.1:5174",
      // Android spike preview only (docs/android-spike-wellgems/AUTH-MAP.md AUTH-P0):
      // absent unless the preview Worker is deployed with SPIKE_TRUST_LOCALHOST=1.
      ...(env.SPIKE_TRUST_LOCALHOST === "1" ? ["https://localhost"] : []),
    ],
    ...accountEmails(env, "WellGems", "https://wellgems.app"),
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength: 8,
      requireEmailVerification: false,
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    plugins: [
      // Enables the Coolify API to validate WellGems Better Auth sessions using bearer tokens.
      bearer(),
      emailOtpPlugin(env, "WellGems"),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          if (!env.RESEND_API_KEY) {
            console.warn("[auth] RESEND_API_KEY not set — magic link not sent:", url);
            return;
          }
          const from = env.EMAIL_FROM ?? "WellGems <noreply@lehemnetwork.org>";
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: email,
              subject: "Your WellGems sign-in link",
              html: `
                <p>Click the link below to sign in to WellGems. It expires in a few minutes.</p>
                <p><a href="${url}">Sign in to WellGems</a></p>
                <p>If you did not request this, you can ignore this email.</p>
              `,
            }),
          });
          if (!res.ok) {
            const text = await res.text();
            console.error("[auth] Resend error", res.status, text);
            throw new Error("Failed to send magic link email");
          }
        },
      }),
    ],
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
      backgroundTasks: {
        handler: (promise: Promise<unknown>) => {
          waitUntil(promise);
        },
      },
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
      },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
