/* PoliteAsk — public site configuration.
   These values are NOT secrets: the Supabase anon key is designed to be
   shipped in browsers (row-level security is what protects the data).
   The service-role key must NEVER appear here or anywhere in this repo.

   Until supabaseUrl / supabaseAnonKey are filled in (see DEPLOY.md), the
   app runs exactly like v0: local-first free mode only, no accounts. */
window.POLITEASK_CONFIG = {
  // e.g. "https://abcdefghijklmnopqrst.supabase.co"
  supabaseUrl: "",
  // The project's anon (public) API key from the Supabase dashboard.
  supabaseAnonKey: "",
  // Where the "Go Pro" buttons send people: the Gumroad membership
  // product page for the $19/mo plan, e.g. "https://nadiaguostudio.gumroad.com/l/politeask"
  gumroadCheckoutUrl: ""
};
