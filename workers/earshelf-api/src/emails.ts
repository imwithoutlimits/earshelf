/** Verify first, then welcome. Identical in both workers. */
import { APIError, createEmailVerificationToken } from "better-auth/api";

// Only accounts created from this moment must confirm their email, so nobody already using the apps is locked out.
const REQUIRE_FROM = Date.parse("2026-12-25T00:00:00Z");

export function accountEmails(env: any, app: "WellsGem" | "Tapestry" | "Earshelf", appUrl: string) {
  const send = async (to: string, subject: string, text: string) => {
    if (!env.RESEND_API_KEY) return;
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env.EMAIL_FROM ?? `${app} <noreply@lehemnetwork.org>`, to, subject, text }) }).catch(() => null);
    if (!r?.ok) console.error("[emails] send failed", subject, r?.status);
  };
  const verify = (to: string, url: string) => send(to, `Confirm your ${app} email`, `Confirm this is your email address:\n\n${url}\n\nThe link expires in one hour. If you did not create an account, ignore this message.`);
  const firstStep = (app === "WellsGem" || app === "Tapestry") ? "open a Well and press play, then write one private note" : "add your first document and press play";
  const welcome = (to: string) => send(to, `Welcome to ${app}`, `Welcome to ${app}.\n\nA good first step: ${firstStep}.\n\nOpen ${app}: ${appUrl}`);
  return {
    emailVerification: {
      sendOnSignUp: true,
      expiresIn: 3600,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => { await verify(user.email, url); },
      afterEmailVerification: async (user: { email: string }) => { await welcome(user.email); },
    },
    databaseHooks: {
      // Google and magic-link accounts arrive already verified.
      user: { create: { after: async (user: any) => { if (user.emailVerified) await welcome(user.email); } } },
      session: {
        create: {
          before: async (session: any, ctx: any) => {
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            if (!env.RESEND_API_KEY || !user || user.emailVerified || new Date(user.createdAt).getTime() < REQUIRE_FROM) return;
            const token = await createEmailVerificationToken(ctx.context.secret, user.email, undefined, 3600);
            await verify(user.email, `${ctx.context.baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent(appUrl)}`);
            throw new APIError("FORBIDDEN", { message: "Please confirm your email first. We have just sent you a new link." });
          },
        },
      },
    },
  };
}
