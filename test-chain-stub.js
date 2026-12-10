'use strict';
// Test-only fetch stub for the Ring of 12 chain tests (test.js).
// Loaded with `node -r ./test-chain-stub.js start.js` BEFORE the server
// starts, so the server's global fetch is replaced and NO provider is ever
// contacted: every LLM call is answered here from dummy data, and every hit
// is logged to RING_TEST_STUB_LOG as JSON lines. No real keys, no network.
//   RING_TEST_STUB_LOG  path to the JSONL hit log (created if missing)
//   RING_TEST_STUB_FAIL comma-separated provider names to fail with HTTP 500
// Node's global fetch serialises a real FormData body as multipart/form-data;
// here the stub receives the FormData object itself, so the test reads the
// `text` field straight off it with body.get('text').
const fs = require('fs');

const LOG = process.env.RING_TEST_STUB_LOG || '';
const FAIL = new Set(String(process.env.RING_TEST_STUB_FAIL || '').split(',').map((s) => s.trim()).filter(Boolean));

const BY_HOST = {
  'openrouter.ai': 'openrouter',
  'api.xiaomimimo.com': 'mimo',
  'api.deepseek.com': 'deepseek',
  'generativelanguage.googleapis.com': 'gemini',
  'api.x.ai': 'grok',
  'api.deepai.org': 'deepai',
  'api.fireworks.ai': 'fireworks'
};

function logHit(hit) {
  if (!LOG) return;
  try { fs.appendFileSync(LOG, JSON.stringify(hit) + '\n'); } catch (e) { /* hit log is best-effort */ }
}

function response(ok, status, body) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

globalThis.fetch = async (url, init) => {
  const u = String(url);
  let host = '';
  try { host = new URL(u).hostname; } catch (e) { host = ''; }
  const provider = BY_HOST[host] || 'unknown';
  const headers = (init && init.headers) || {};
  const hit = { provider, url: u, authorization: headers.Authorization || null, apiKey: headers['api-key'] || null, text: null, body: null };
  try { if (init && typeof init.body === 'string') hit.body = JSON.parse(init.body); } catch (e) { hit.body = null; }
  if (provider === 'deepai' && init && init.body && typeof init.body.get === 'function') {
    hit.text = init.body.get('text');
  }
  logHit(hit);
  if (provider === 'unknown') {
    return response(false, 500, 'stubbed unknown host');
  }
  if (FAIL.has(provider)) {
    return response(false, 500, 'stubbed provider failure');
  }
  if (provider === 'deepai') {
    return response(true, 200, { output: 'DEEPAI-ANSWER: ' + (hit.text || '') });
  }
  return response(true, 200, { choices: [{ message: { content: 'ANSWER-FROM-' + provider.toUpperCase() } }] });
};
