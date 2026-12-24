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
  "use strict";

  var config = global.ZSA_SUPABASE_CONFIG;
  if (!config && typeof require === "function") {
    try {
      config = require("./supabase-config.js");
    } catch (_) {
      config = null;
    }
  }
  if (!config) {
    throw new Error("ZSA Supabase config missing: load js/supabase-config.js first.");
  }

  var cachedClient = null;
  var loadingPromise = null;

  function loadSupabaseLibrary() {
    if (global.supabase && typeof global.supabase.createClient === "function") {
      return Promise.resolve(global.supabase);
    }
    if (loadingPromise) return loadingPromise;

    loadingPromise = new Promise(function (resolve, reject) {
      var script = global.document.createElement("script");
      script.src = config.supabaseJsCdn;
      if (config.supabaseJsIntegrity) { script.integrity = config.supabaseJsIntegrity; script.crossOrigin = 'anonymous'; }
      script.async = true;
      script.onload = function () {
        if (global.supabase && typeof global.supabase.createClient === "function") {
          resolve(global.supabase);
        } else {
          reject(new Error("Supabase JS loaded but global `supabase` is unavailable."));
        }
      };
      script.onerror = function () {
        reject(new Error("Failed to load @supabase/supabase-js from CDN: " + config.supabaseJsCdn));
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

  var PUBLIC_COLUMNS =
    "verify_code, student_name, course_title, course_description, issue_date, program_tier, certificate_type, show_seal, collaboration_logos, signatories, status";

  function escapeLike(value) {
    return String(value || "").replace(/[\\%_]/g, "\\$&");
  }

  function digitsOnly(value) {
    return String(value || "").replace(/\D+/g, "");
  }

  function isLikelyPhone(value) {
    var trimmed = String(value || "").trim();
    if (!trimmed || trimmed.indexOf("@") !== -1) return false;
    if (/[a-zA-Z]/.test(trimmed)) return false;
    return digitsOnly(trimmed).length >= 6;
  }

  /**
   * Fetch a single public certificate row by its verification code.
   * Returns the row or null when not found. Throws on network/RLS errors.
   */
  async function getCertificate(verifyCode) {
    var code = String(verifyCode || "").trim();
    if (!code) throw new Error("A certificate verification code is required.");

    var client = await getClient();
    // Use SECURITY DEFINER RPC so anonymous QR scans stay privacy-masked.
    try {
      var rpcRes = await client.rpc("verify_certificates_public", { search_query: code });
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        var exact = rpcRes.data.find(function (row) {
          return String(row.verify_code || "").toLowerCase() === code.toLowerCase();
        });
        return exact || rpcRes.data[0] || null;
      }
    } catch (_) {}

    var result = await client
      .from(config.certificatesTable)
      .select(PUBLIC_COLUMNS)
      .ilike("verify_code", escapeLike(code))
      .limit(1)
      .maybeSingle();

    if (result.error) throw result.error;
    return result.data || null;
  }

  /**
   * Multi-field public certificate lookup:
   * - Certificate ID (verify_code, exact case-insensitive)
   * - Email (student_email, exact case-insensitive)
   * - Phone (student_phone, digit-normalized match)
   * - Full Name (student_name, partial case-insensitive)
   *
   * Never returns raw email or phone in result rows.
   */
  async function searchCertificates(query) {
    var raw = String(query || "").trim();
    if (!raw) throw new Error("Enter a Certificate ID, name, email, or phone number.");

    var client = await getClient();
    var table = config.certificatesTable;

    // Prefer privacy-safe SECURITY DEFINER RPC (returns masked email/phone).
    try {
      var rpcRes = await client.rpc("verify_certificates_public", { search_query: raw });
      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        return rpcRes.data;
      }
    } catch (_) {}

    if (raw.indexOf("@") !== -1) {
      var emailRes = await client
        .from(table)
        .select(PUBLIC_COLUMNS)
        .ilike("student_email", escapeLike(raw))
        .order("issue_date", { ascending: false })
        .limit(20);
      if (emailRes.error) throw emailRes.error;
      return emailRes.data || [];
    }

    if (isLikelyPhone(raw)) {
      var needle = digitsOnly(raw);
      var tail = needle.slice(-6);
      var phoneRes = await client
        .from(table)
        .select(PUBLIC_COLUMNS + ", student_phone")
        .not("student_phone", "is", null)
        .ilike("student_phone", "%" + escapeLike(tail.slice(-4)) + "%")
        .order("issue_date", { ascending: false })
        .limit(50);
      if (phoneRes.error) throw phoneRes.error;

      var rows = phoneRes.data || [];
      return rows
        .filter(function (row) {
          var rowDigits = digitsOnly(row.student_phone);
          return rowDigits && (rowDigits.indexOf(needle) !== -1 || needle.indexOf(rowDigits) !== -1);
        })
        .slice(0, 20)
        .map(function (row) {
          var copy = Object.assign({}, row);
          delete copy.student_phone;
          return copy;
        });
    }

    var exactIdRes = await client
      .from(table)
      .select(PUBLIC_COLUMNS)
      .ilike("verify_code", escapeLike(raw))
      .limit(1);
    if (exactIdRes.error) throw exactIdRes.error;
    if (exactIdRes.data && exactIdRes.data.length > 0) {
      return exactIdRes.data;
    }

    var nameRes = await client
      .from(table)
      .select(PUBLIC_COLUMNS)
      .ilike("student_name", "%" + escapeLike(raw) + "%")
      .order("issue_date", { ascending: false })
      .limit(20);
    if (nameRes.error) throw nameRes.error;
    return nameRes.data || [];
  }

  async function getAcademyStats() {
    var client = await getClient();
    var res = await client.rpc("get_academy_stats");
    if (res.error) throw res.error;
    var row = Array.isArray(res.data) ? res.data[0] : res.data;
    return row || { total_programs: 0, total_enrollments: 0, certificates_issued: 0, waiver_recipients: 0 };
  }

  var api = {
    getClient: getClient,
    getCertificate: getCertificate,
    searchCertificates: searchCertificates,
    getAcademyStats: getAcademyStats,
    config: config,
  };

  global.ZSA = global.ZSA || {};
  global.ZSA.supabase = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
