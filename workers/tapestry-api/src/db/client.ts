import { drizzle } from "drizzle-orm/d1";

export type ProductEnv = {
  AUTH_DB: D1Database;
  TAPESTRY_DB: D1Database;
  SHARED_DB: D1Database;
  MEDIA: R2Bucket;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
};

export function productDb(env: ProductEnv) {
  return drizzle(env.TAPESTRY_DB);
}
