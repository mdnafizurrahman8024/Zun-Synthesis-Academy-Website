// One-off verification: read ZSA-2026-NGS001 from public.certificates
// using the publishable (anon) key. Usage: node scripts/test-supabase-read.js
const path = require('path');
const fs = require('fs');

function loadEnv() {
  const p = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(p)) return {};
  const out = {};
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

(async () => {
  const env = loadEnv();
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    console.error('Missing SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY in .env');
    process.exit(1);
  }
  const { createClient } = require('@supabase/supabase-js');
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase
    .from('certificates')
    .select(
      'verify_code, student_name, student_email, course_title, issue_date, certificate_type, signatories, status',
    )
    .eq('verify_code', 'ZSA-2026-NGS001')
    .maybeSingle();

  if (error) {
    console.error('READ FAILED:', JSON.stringify(error));
    process.exit(2);
  }
  if (!data) {
    console.error('READ OK but ZSA-2026-NGS001 was not found.');
    process.exit(3);
  }
  console.log('READ OK:', JSON.stringify(data, null, 2));
})();
