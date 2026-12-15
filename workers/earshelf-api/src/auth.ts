/**
 * Per-request Better Auth instance for Cloudflare Workers.
 * Must be created inside the request handler (not at module top level).
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { bearer, magicLink } from "better-auth/plugins";
import { waitUntil } from "cloudflare:workers";
import { schema } from "./schema";

export type AuthEnv = {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  /** Backward-compatible alias used by existing Cloudflare deployments. */
  VITE_AUTH_URL?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY?: string;
  /** From address, e.g. "Earshelf <noreply@lehemnetwork.org>" */
  EMAIL_FROM?: string;
};

export function createAuth(env: AuthEnv) {
  // BETTER_AUTH_URL is the documented setting; VITE_AUTH_URL is kept as a
  // backward-compatible alias for deployments that used the Pages variable name.
  // When neither is set, Better Auth falls back to the request URL, which is how
  // the currently deployed Workers run — so never throw here: a missing variable
  // must not take sign-in down (a hard throw surfaces in the browser as an
  // opaque "Failed to fetch" on the sign-in buttons).
  const authBaseUrl = (env.BETTER_AUTH_URL || env.VITE_AUTH_URL || '').trim().replace(/\/$/, '');
  const db = drizzle(env.AUTH_DB, { schema });

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    secret: env.BETTER_AUTH_SECRET,
    ...(authBaseUrl ? { baseURL: authBaseUrl } : {}),
    trustedOrigins: [
      "https://earshelf.pages.dev",
      "https://earshelf.lehemnetwork.org",
      // Pages deploy previews (random hashes under the production pages.dev domain)
      // and local dev on any port. Better Auth enforces this list separately from
      // the Worker's CORS headers; a missing entry makes sign-in POSTs fail with 403,
      // which the browser shows as "Failed to fetch" on the sign-in buttons.
      /^https:\/\/[a-z0-9-]+\.earshelf\.pages\.dev$/i,
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i,
    ],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      requireEmailVerification: false, // set true once Resend is verified
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        // prompt select_account so users can switch Google accounts
        prompt: "select_account",
      },
    },
    plugins: [
      // Product API requests use the Better Auth session token as a Bearer token.
      bearer(),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          if (!env.RESEND_API_KEY) {
            console.warn("[auth] RESEND_API_KEY not set — magic link not sent:", url);
            return;
          }
          const from = env.EMAIL_FROM ?? "Earshelf <noreply@lehemnetwork.org>";
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: email,
              subject: "Your Earshelf sign-in link",
              html: `
                <p>Click the link below to sign in to Earshelf. It expires in a few minutes.</p>
                <p><a href="${url}">Sign in to Earshelf</a></p>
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
      // Cross-subdomain cookies if you later put API on api.earshelf...
      // crossSubDomainCookies: { enabled: false },
    },
  });
}

export type AuthInstance = ReturnType<typeof createAuth>;
