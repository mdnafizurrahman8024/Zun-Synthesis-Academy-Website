/**
 * Zun Synthesis Academy — Supabase public configuration.
 *
 * These values are safe to ship in client-side code: the Supabase
 * publishable (anon) key is protected by Row Level Security.
 * NEVER put a service_role key or database password in this file.
 *
 * Override at deploy time by defining `window.ZSA_SUPABASE_URL` and
 * `window.ZSA_SUPABASE_PUBLISHABLE_KEY` before loading this script
 * (e.g. from an inline <script> injected by the server or build).
 */
(function (global) {
  "use strict";

  var SUPABASE_URL = "https://beqynrzrrmsklldivodc.supabase.co";
  var SUPABASE_PUBLISHABLE_KEY = "sb_publishable_boE13aqZoofpEDfJQieSlQ_mPJhJx2H";

  var config = {
    url: global.ZSA_SUPABASE_URL || SUPABASE_URL,
    publishableKey: global.ZSA_SUPABASE_PUBLISHABLE_KEY || SUPABASE_PUBLISHABLE_KEY,
    // CDN build of @supabase/supabase-js (pinned to the npm dependency ^2.120.1).
    supabaseJsCdn: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js",
    // Fingerprint of exactly that file: the browser refuses anything else. Change it together with the version.
    supabaseJsIntegrity: "sha384-FwcSWLQVADltHPNUvAcFYVAWQOxfo21+ooyn1d4/w2k41CctUzs4Fn9o3nO11RE7",
    // Public table used for certificate verification.
    certificatesTable: "certificates",
  };

  global.ZSA_SUPABASE_CONFIG = config;

  // Also expose as CommonJS for Node scripts / tests.
  if (typeof module !== "undefined" && module.exports) {
    module.exports = config;
  }
})(typeof window !== "undefined" ? window : globalThis);
