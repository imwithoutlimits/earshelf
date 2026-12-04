// The only file you edit to point this dashboard at your own setup. All three values are public by design (the "publishable" key is the same one
// your apps already ship with); nothing secret goes here.
window.ADMIN_CONFIG = {
  // The address of your API (the Coolify "api" service), with https:// and no slash at the end. Example: 'https://api.yourdomain.com'
  apiUrl: 'https://earshelf-api-tapestry.duckdns.org',
  // Your Supabase project address and its publishable (anon) key. The same values your apps use as VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.
  supabaseUrl: 'https://lrvfylpccilasaktkaxg.supabase.co',
  supabaseKey: 'sb_publishable_Z4yPUlZU1U2uRQtMYqTGsg_qRhKCrYT',
  // Show "Continue with Google" on the sign-in screen. Turn off if you only use email and password.
  google: true,
};
