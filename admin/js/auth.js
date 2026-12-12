/**
 * Admin panel auth — uses Better Auth session from the Earshelf Worker
 * (shared users). Replace SUPABASE_* with the Worker URL.
 */
const API_BASE = (window.ADMIN_CONFIG && window.ADMIN_CONFIG.apiUrl) || "https://earshelf-api.buildingsaasapps.workers.dev";

async function getSession() {
  try {
    const res = await fetch(`${API_BASE}/api/auth/get-session`, {
      credentials: "include",
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.session && data?.user ? { session: data.session, user: data.user } : null;
  } catch {
    return null;
  }
}

export async function requireAuth() {
  const s = await getSession();
  if (!s) {
    // Simple redirect to a login page or show a message
    document.body.innerHTML = `
      <main style="font-family:system-ui;max-width:24rem;margin:4rem auto;padding:1.5rem">
        <h1>Admin</h1>
        <p>Sign in required. Open the Earshelf or Tapestry app, sign in, then return here.</p>
        <p><a href="${API_BASE}/api/auth/ok">Check auth service</a></p>
      </main>`;
    return null;
  }
  return s;
}

export async function signOut() {
  await fetch(`${API_BASE}/api/auth/sign-out`, {
    method: "POST",
    credentials: "include",
  });
  location.reload();
}
