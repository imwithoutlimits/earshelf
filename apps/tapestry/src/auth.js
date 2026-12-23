/** Admin authentication through the shared Better Auth Worker (Bearer plugin). */
const AUTH_BASE = (window.ADMIN_CONFIG && window.ADMIN_CONFIG.authUrl) || "https://earshelf-api.buildingsaasapps.workers.dev";
const TOKEN_KEY = "better-auth-bearer-token";
const AUTH_PATH = "/api/admin-auth";
export class AuthError extends Error {}
export async function accessToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
async function request(path, body) {
  const token = await accessToken();
  let res;
  try {
    res = await fetch(`${AUTH_BASE}${AUTH_PATH}/${path}`, {
      method: body ? "POST" : "GET", credentials: "include",
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    throw new AuthError(`Could not reach the authentication service. Check your connection and try again.${detail ? ` (${detail})` : ""}`);
  }
  const setToken = res.headers.get("set-auth-token");
  if (setToken) { try { localStorage.setItem(TOKEN_KEY, setToken); } catch {} }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError(data.message || data.error || `Authentication failed (${res.status}).`);
  return data;
}
export async function getSession() {
  try {
    const data = await request("get-session");
    const value = data?.data ?? data;
    if (!value?.session || !value?.user) return null;
    // After Google sign-in the session exists only as a cookie, but the API needs a Bearer token.
    if (value.session.token) { try { localStorage.setItem(TOKEN_KEY, value.session.token); } catch {} }
    return { session: value.session, user: value.user };
  } catch { return null; }
}
export async function passwordSignIn(email, password) {
  await request("sign-in/email", { email, password, rememberMe: true });
  if (!(await getSession())) throw new AuthError("Sign-in succeeded but the session could not be verified.");
}
export async function hasPasswordCredential() {
  const data = await request("list-accounts");
  const accounts = data?.data ?? data;
  if (!Array.isArray(accounts)) throw new AuthError("Could not verify the account's sign-in methods.");
  return accounts.some((account) => account?.providerId === "credential");
}
export async function setAccountPassword(newPassword) {
  await request("set-password", { newPassword });
}
export async function googleSignIn() {
  const data = await request("sign-in/social", { provider: "google", callbackURL: location.origin + location.pathname + location.hash });
  const url = data?.url || data?.data?.url;
  if (!url) throw new AuthError("Google sign-in did not return a redirect URL. Check the Google OAuth configuration on the authentication Worker.");
  location.assign(url);
}
export function authRedirectError() {
  const params = new URLSearchParams(location.search);
  const code = params.get("error");
  if (!code) return "";
  const description = params.get("error_description") || params.get("message");
  return description ? `Google sign-in failed: ${description}` : `Google sign-in failed (${code}). Check the Google OAuth redirect URI and client configuration.`;
}
export function consumeRedirect() { return new URLSearchParams(location.search).has("callbackURL"); }
export async function signOut() {
  try { await request("sign-out", {}); } finally { try { localStorage.removeItem(TOKEN_KEY); } catch {} }
}
export async function requireAuth() { const s = await getSession(); return s; }
