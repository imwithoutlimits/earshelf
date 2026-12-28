/**
 * Per-request Better Auth instance for Cloudflare Workers.
 * Must be created inside the request handler (not at module top level).
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { bearer, emailOTP, magicLink } from "better-auth/plugins";
import { waitUntil } from "cloudflare:workers";
import { schema } from "./schema";
import { accountEmails } from "./emails";

/**
 * Keep Better Auth's admin-only diagnostic logs useful without dumping request
 * objects, SQL parameters, cookies, OAuth state, or provider tokens.
 */
function safeErrorDetails(error: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 3 || error == null) return undefined;

  if (error instanceof Error) {
    const value = error as Error & { code?: unknown };
    const cause = safeErrorDetails(error.cause, depth + 1);
    return {
      name: error.name,
      message: error.message.slice(0, 500),
      ...(typeof value.code === "string" || typeof value.code === "number" ? { code: value.code } : {}),
      ...(cause ? { cause } : {}),
    };
  }

  if (typeof error === "string") return { message: error.slice(0, 500) };
  if (typeof error !== "object") return undefined;

  const value = error as { name?: unknown; message?: unknown; code?: unknown; cause?: unknown };
  const details: Record<string, unknown> = {};
  if (typeof value.name === "string") details.name = value.name.slice(0, 100);
  if (typeof value.message === "string") details.message = value.message.slice(0, 500);
  if (typeof value.code === "string" || typeof value.code === "number") details.code = value.code;
  const cause = safeErrorDetails(value.cause, depth + 1);
  if (cause) details.cause = cause;
  return Object.keys(details).length ? details : undefined;
}

function logAdminAuthError(level: string, message: string, ...args: unknown[]): void {
  const errors = args.map((arg) => safeErrorDetails(arg)).filter((item) => item !== undefined);
  console.error("[admin-auth][better-auth]", {
    level,
    message: message.slice(0, 500),
    errors,
  });
}

export type AuthEnv = {
  AUTH_DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
  /** Backward-compatible alias used by existing Cloudflare deployments. */
  VITE_AUTH_URL?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY?: string;
  /** From address, e.g. "Finishora <noreply@lehemnetwork.org>" */
  EMAIL_FROM?: string;
  /** Comma-separated owner emails allowed into the admin-only auth namespace. */
  ADMIN_SUPER_EMAILS?: string;
  /** Product D1 database containing the shared admins allowlist. */
  EARSHELF_DB?: D1Database;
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

export function createAuth(env: AuthEnv, options: { adminOnly?: boolean } = {}) {
  const authBaseUrl = (env.BETTER_AUTH_URL || env.VITE_AUTH_URL || '').trim().replace(/\/$/, '');
  if (!authBaseUrl) throw new Error('Missing BETTER_AUTH_URL (or VITE_AUTH_URL compatibility alias).');
  const db = drizzle(env.AUTH_DB, { schema });
  const adminOnly = options.adminOnly === true;
  const superEmails = new Set((env.ADMIN_SUPER_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  const allowedDuringProvisioning = new Set<string>();
  const isAdminEmail = async (email: string): Promise<boolean> => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) return false;
    if (superEmails.has(normalized)) return true;
    if (!env.EARSHELF_DB) return false;
    try {
      const row = await env.EARSHELF_DB.prepare(
        "SELECT role FROM admins WHERE lower(email) = ? LIMIT 1"
      ).bind(normalized).first<{ role: string }>();
      return row?.role === "admin" || row?.role === "super_admin";
    } catch (error) {
      console.error("[admin-auth] eligibility lookup failed; denying access:", error);
      return false;
    }
  };

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: authBaseUrl,
    ...(adminOnly ? { basePath: "/api/admin-auth" } : {}),
    ...(adminOnly ? {
      // Keep detailed Better Auth errors confined to the admin namespace. The
      // normal EarShelf /api/auth instance retains its existing logger behavior.
      logger: {
        level: "error" as const,
        log: logAdminAuthError,
      },
    } : {}),
    ...(adminOnly ? {
      // This namespace is isolated from normal product sign-in. New identities and
      // sessions are admitted only when the verified email is already on the admin allowlist.
      databaseHooks: {
        user: {
          create: {
            before: async (newUser) => {
              if (newUser.emailVerified !== true || !(await isAdminEmail(newUser.email))) {
                console.warn("[admin-auth] rejected new identity outside admin allowlist");
                return false;
              }
              allowedDuringProvisioning.add(newUser.id);
              return true;
            },
          },
        },
        session: {
          create: {
            before: async (newSession) => {
              if (allowedDuringProvisioning.has(newSession.userId)) return true;
              try {
                const account = await env.AUTH_DB.prepare(
                  'SELECT email, emailVerified FROM "user" WHERE id = ? LIMIT 1'
                ).bind(newSession.userId).first<{ email: string; emailVerified: number | boolean }>();
                if (!account || (account.emailVerified !== 1 && account.emailVerified !== true) || !(await isAdminEmail(account.email))) {
                  console.warn("[admin-auth] rejected session outside admin allowlist");
                  return false;
                }
                return true;
              } catch (error) {
                console.error("[admin-auth] session eligibility check failed; denying access:", error);
                return false;
              }
            },
          },
        },
      },
    } : {}),
    trustedOrigins: [
      "https://finishora.app",
      "https://www.finishora.app",
      "https://web.finishora.app",
      "https://earshelf.pages.dev",
      "https://admin.finishora.app",
      "https://admin.wellgems.app",
      "https://eartapadmin.pages.dev",
      "https://*.earshelf.pages.dev",
      "https://*.eartapadmin.pages.dev",
      "https://earshelf.lehemnetwork.org",
      "http://localhost:5173",
      "http://localhost:4173",
      "http://127.0.0.1:5173",
    ],
    ...(adminOnly ? {} : accountEmails(env, "Finishora", "https://finishora.app")),
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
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
      ...(adminOnly ? [] : [emailOtpPlugin(env, "Finishora")]),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          if (!env.RESEND_API_KEY) {
            console.warn("[auth] RESEND_API_KEY not set — magic link not sent:", url);
            return;
          }
          const from = env.EMAIL_FROM ?? "Finishora <noreply@lehemnetwork.org>";
          const res = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              from,
              to: email,
              subject: "Your Finishora sign-in link",
              html: `
                <p>Click the link below to sign in to Finishora. It expires in a few minutes.</p>
                <p><a href="${url}">Sign in to Finishora</a></p>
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
