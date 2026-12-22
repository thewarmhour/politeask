/* PoliteAsk — public site configuration.
   These values are NOT secrets: the Supabase anon key is designed to be
   shipped in browsers (row-level security is what protects the data).
   The service-role key must NEVER appear here or anywhere in this repo.

   Until supabaseUrl / supabaseAnonKey are filled in (see DEPLOY.md), the
   app runs exactly like v0: local-first free mode only, no accounts. */
window.POLITEASK_CONFIG = {
  // e.g. "https://abcdefghijklmnopqrst.supabase.co"
  supabaseUrl: "https://lcvqchadywvbvbkeziia.supabase.co",
  // The project's anon (public) API key from the Supabase dashboard.
  supabaseAnonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxjdnFjaGFkeXd2YnZia2V6aWlhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5MTAwMTcsImV4cCI6MjExMzQ4NjAxN30.QgnyZA3TeCbAwMO1oZgfmf5OICPxdgjlK5KmGBJXUmk",
  // Where the "Go Pro" buttons send people: the Gumroad membership
  // product page for the $19/mo plan, e.g. "https://nadiaguostudio.gumroad.com/l/politeask"
  gumroadCheckoutUrl: "https://gumroad.com/l/ztsawo"
};
