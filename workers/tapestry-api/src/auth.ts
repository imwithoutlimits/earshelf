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
};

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
      // Email one-time code sign-in (the OTP page in @wells/auth).
      emailOTP({
        otpLength: 6,
        expiresIn: 300,
        sendVerificationOTP: async ({ email, otp }) => {
          if (!env.RESEND_API_KEY) {
            console.warn("[auth] RESEND_API_KEY not set — sign-in code not sent for:", email);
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
              subject: `Your WellGems sign-in code: ${otp}`,
              html: `
                <p>Your WellGems sign-in code is:</p>
                <p style="font-size:32px;font-weight:700;letter-spacing:6px">${otp}</p>
                <p>It expires in 5 minutes. If you did not request this, you can ignore this email.</p>
              `,
            }),
          });
          if (!res.ok) {
            const text = await res.text();
            console.error("[auth] Resend error", res.status, text);
            throw new Error("Failed to send sign-in code email");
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
