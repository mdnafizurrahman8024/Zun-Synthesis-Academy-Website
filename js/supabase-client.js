/**
 * Zun Synthesis Academy — shared Supabase browser client.
 *
 * Usage (after loading js/supabase-config.js):
 *   <script src="/js/supabase-config.js"></script>
 *   <script src="/js/supabase-client.js"></script>
 *   const client = await ZSA.supabase.getClient();
 *   const cert = await ZSA.supabase.getCertificate("ZSA-2026-NGS001");
 *
 * The Supabase JS library is loaded on demand from the CDN pinned in
 * js/supabase-config.js unless a global `supabase` object already exists
 * (for example when the library is bundled locally).
 */
(function (global) {
  'use strict';

  var config = global.ZSA_SUPABASE_CONFIG;
  if (!config && typeof require === 'function') {
    try {
      config = require('./supabase-config.js');
    } catch (_) {
      config = null;
    }
  }
  if (!config) {
    throw new Error(
      'ZSA Supabase config missing: load js/supabase-config.js first.',
    );
  }

  var cachedClient = null;
  var loadingPromise = null;

  function loadSupabaseLibrary() {
    if (global.supabase && typeof global.supabase.createClient === 'function') {
      return Promise.resolve(global.supabase);
    }
    if (loadingPromise) return loadingPromise;

    loadingPromise = new Promise(function (resolve, reject) {
      var script = global.document.createElement('script');
      script.src = config.supabaseJsCdn;
      script.async = true;
      script.onload = function () {
        if (
          global.supabase &&
          typeof global.supabase.createClient === 'function'
        ) {
          resolve(global.supabase);
        } else {
          reject(
            new Error(
              'Supabase JS loaded but global `supabase` is unavailable.',
            ),
          );
        }
      };
      script.onerror = function () {
        reject(
          new Error(
            'Failed to load @supabase/supabase-js from CDN: ' +
              config.supabaseJsCdn,
          ),
        );
      };
      global.document.head.appendChild(script);
    });

    return loadingPromise;
  }

  async function getClient() {
    if (cachedClient) return cachedClient;
    var lib = await loadSupabaseLibrary();
    cachedClient = lib.createClient(config.url, config.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    return cachedClient;
  }

  /**
   * Fetch a single public certificate row by its verification code.
   * Returns the row or null when not found. Throws on network/RLS errors.
   */
  async function getCertificate(verifyCode) {
    var code = String(verifyCode || '').trim();
    if (!code) throw new Error('A certificate verification code is required.');

    var client = await getClient();
    var result = await client
      .from(config.certificatesTable)
      .select(
        'verify_code, student_name, student_email, course_title, issue_date, certificate_type, signatories, status',
      )
      .eq('verify_code', code)
      .maybeSingle();

    if (result.error) throw result.error;
    return result.data || null;
  }

  var api = {
    getClient: getClient,
    getCertificate: getCertificate,
    config: config,
  };

  global.ZSA = global.ZSA || {};
  global.ZSA.supabase = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
