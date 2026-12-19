// Simulates the browser: loads the CDN UMD bundle into a fake `window`,
// then runs js/supabase-config.js + js/supabase-client.js and calls
// ZSA.supabase.getCertificate("ZSA-2026-NGS001").
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const cdnUrl = require(
  path.join(root, 'js', 'supabase-config.js'),
).supabaseJsCdn;

(async () => {
  const res = await fetch(cdnUrl);
  if (!res.ok) throw new Error(`CDN fetch failed: ${res.status}`);
  const bundle = await res.text();

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    fetch,
    Headers,
    Request,
    Response,
    URL,
    AbortController,
    TextEncoder,
    TextDecoder,
    crypto: require('crypto').webcrypto,
    structuredClone,
    WebSocket:
      globalThis.WebSocket ||
      class WebSocketStub {
        constructor() {
          this.readyState = 3;
        }
        close() {}
        send() {}
        addEventListener() {}
        removeEventListener() {}
      },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  vm.runInContext(bundle, sandbox, { filename: 'supabase-cdn.js' });
  if (typeof sandbox.supabase?.createClient !== 'function') {
    throw new Error('CDN bundle did not expose supabase.createClient');
  }
  console.log('CDN bundle loaded OK (version 2.120.1)');

  vm.runInContext(
    fs.readFileSync(path.join(root, 'js', 'supabase-config.js'), 'utf8'),
    sandbox,
    {
      filename: 'supabase-config.js',
    },
  );
  vm.runInContext(
    fs.readFileSync(path.join(root, 'js', 'supabase-client.js'), 'utf8'),
    sandbox,
    {
      filename: 'supabase-client.js',
    },
  );

  try {
    const row = await sandbox.ZSA.supabase.getCertificate('ZSA-2026-NGS001');
    if (!row) {
      console.log(
        'Query executed, but ZSA-2026-NGS001 was not returned (row missing).',
      );
      process.exit(3);
    }
    console.log('READ OK:', JSON.stringify(row, null, 2));
  } catch (err) {
    console.error(
      'READ FAILED:',
      JSON.stringify({
        message: err?.message,
        code: err?.code,
        hint: err?.hint,
        details: err?.details,
      }),
    );
    process.exit(2);
  }
})().catch(e => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
