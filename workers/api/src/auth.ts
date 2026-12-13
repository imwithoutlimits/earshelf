import { betterAuth } from "better-auth";
import { Kysely } from "kysely";
import { D1Dialect } from "kysely-d1";

export interface Env {
  AUTH_DB: D1Database;
  APP_DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  TRUSTED_ORIGINS?: string;
  KOKORO_TTS_URL: string;
  KOKORO_API_KEY?: string;
  R2_PUBLIC_BASE_URL: string;
  APP_BRAND?: string; // "earshelf" | "tapestry"
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

/**
 * Creates a request-scoped Better Auth instance bound to Cloudflare D1.
 * Avoids module-level singletons that cause D1 I/O context errors in Workers.
 */
export function createAuth(env: Env, request?: Request) {
  const db = new Kysely<any>({
    dialect: new D1Dialect({ database: env.AUTH_DB }),
  });

  const defaultOrigins = [
    "http://localhost:5173",
    "http://localhost:4173",
    "https://earshelf.pages.dev",
    "https://tapestry.pages.dev",
  ];

  const extraOrigins = env.TRUSTED_ORIGINS
    ? env.TRUSTED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean)
    : [];

  const originHeader = request?.headers.get("Origin");
  const trustedOrigins = Array.from(
    new Set([...defaultOrigins, ...extraOrigins, ...(originHeader ? [originHeader] : [])])
  );

  return betterAuth({
    database: {
      db,
      type: "sqlite",
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/api/auth",
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      autoSignIn: true,
    },
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
            },
          }
        : undefined,
    user: {
      additionalFields: {
        signup_source: {
          type: "string",
          required: false,
          defaultValue: env.APP_BRAND || "tapestry",
          input: true,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days
      updateAge: 60 * 60 * 24, // refresh daily
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5, // 5 min stateless cookie cache
      },
    },
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
      defaultCookieAttributes: {
        sameSite: "none",
        secure: true,
        httpOnly: true,
        partitioned: true,
      },
    },
  });
}
