'use strict';
// Ring of 12 boot smoke test (EE-2026-11-20-001).
// package.json already ran "node test.js", but the file did not exist, so
// "npm test" failed. This adds it. No keys, no network calls to any model:
// it starts the server on a free port with no LLM key, checks the public
// status routes answer, then stops it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = String(30000 + Math.floor(Math.random() * 20000));

function waitForListen(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start in 20s')), 20000);
    child.stdout.on('data', (d) => {
      if (String(d).includes('listening on port')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('server exited early: ' + code)); });
  });
}

test('Ring of 12 starts and answers its status routes without keys', async () => {
  const env = { ...process.env, PORT };
  delete env.LLM_API_KEY;
  delete env.FIREWORKS_API_KEY;
  delete env.MIMO_API_KEY;
  delete env.DEEPSEEK_API_KEY;
  delete env.GEMINI_API_KEY;
  delete env.XAI_API_KEY;
  delete env.DEEPAI_API_KEY;
  const child = spawn(process.execPath, [path.join(__dirname, 'start.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await waitForListen(child);
    const root = await fetch(`http://127.0.0.1:${PORT}/`);
    assert.equal(root.status, 200);
    const body = await root.json();
    assert.equal(body.status, 'ok');
    assert.ok(Array.isArray(body.endpoints) && body.endpoints.includes('/ask'));
    assert.equal(body.llmConfigured, false);
    const quota = await fetch(`http://127.0.0.1:${PORT}/quota`);
    assert.equal(quota.status, 200);
    const quotaBody = await quota.json();
    assert.deepEqual(quotaBody.providers, []);
  } finally {
    child.kill();
  }
});

/* ── Five-provider chain tests (PR #13 must-fix, Grok review) ───────────────
 * The server is spawned with a stubbed global fetch (test-chain-stub.js,
 * loaded with `node -r` before start.js), so no provider is ever contacted
 * and no real key is used: every provider answers from dummy data and every
 * hit is logged. Dummy keys only.
 *   1. Provider order: MiMo, DeepSeek, Gemini, Grok, DeepAI, Fireworks last.
 *   2. Skip-when-unset: providers with no key are skipped.
 *   3. Failover: when the first provider fails, the next one answers.
 *   4. DeepAI adapter: the form-data `text` field carries the full question,
 *      the `api-key` header is sent, and the adapter returns the output. */
const os = require('node:os');
const fsSync = require('node:fs');

const DUMMY_KEYS = {
  OPENROUTER_API_KEY: 'dummy-openrouter-key',
  MIMO_API_KEY: 'dummy-mimo-key',
  DEEPSEEK_API_KEY: 'dummy-deepseek-key',
  GEMINI_API_KEY: 'dummy-gemini-key',
  XAI_API_KEY: 'dummy-xai-key',
  DEEPAI_API_KEY: 'dummy-deepai-key',
  FIREWORKS_API_KEY: 'dummy-fireworks-key'
};
const OWNER_TOKEN = 'test-owner-token';

function chainEnv(keys, fail) {
  const env = { ...process.env, PORT: String(30000 + Math.floor(Math.random() * 20000)), OWNER_TOKEN, PROVIDER_TIMEOUT_MS: '5000' };
  for (const k of Object.keys(DUMMY_KEYS)) delete env[k];
  delete env.LLM_API_KEY;
  for (const k of keys) env[k] = DUMMY_KEYS[k];
  env.RING_TEST_STUB_LOG = '';
  env.RING_TEST_STUB_FAIL = fail || '';
  return env;
}

async function spawnChainServer(keys, fail) {
  const logPath = path.join(os.tmpdir(), 'ring-chain-stub-' + Date.now() + '-' + Math.floor(Math.random() * 1e9) + '.jsonl');
  const env = chainEnv(keys, fail);
  env.RING_TEST_STUB_LOG = logPath;
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'test-chain-stub.js'), path.join(__dirname, 'start.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  await waitForListen(child);
  return { child, base: 'http://127.0.0.1:' + env.PORT, logPath };
}

function readHits(logPath) {
  if (!fsSync.existsSync(logPath)) return [];
  return fsSync.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

async function postSingle(base, question) {
  const r = await fetch(base + '/single', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-owner-token': OWNER_TOKEN },
    body: JSON.stringify({ question })
  });
  assert.equal(r.status, 200, 'expected /single to answer, got ' + r.status);
  return r.json();
}

async function getQuota(base) {
  const r = await fetch(base + '/quota');
  assert.equal(r.status, 200);
  return r.json();
}

test('Chain order is OpenRouter free, MiMo, DeepSeek, Gemini, Grok, DeepAI, Fireworks last', async () => {
  const { child, base, logPath } = await spawnChainServer(Object.keys(DUMMY_KEYS), '');
  try {
    const quota = await getQuota(base);
    assert.deepEqual(quota.providers, ['openrouter', 'mimo', 'deepseek', 'gemini', 'grok', 'deepai', 'fireworks']);
    const out = await postSingle(base, 'What is the capital of France?');
    assert.equal(out.answer, 'ANSWER-FROM-OPENROUTER');
    const hits = readHits(logPath);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].provider, 'openrouter');
    assert.equal(hits[0].authorization, 'Bearer dummy-openrouter-key');
    assert.equal(hits[0].body.model, 'openrouter/free');
    assert.deepEqual(hits[0].body.reasoning, { enabled: false });
  } finally {
    child.kill();
    try { fsSync.unlinkSync(logPath); } catch (e) { /* best-effort */ }
  }
});

test('Providers with no key set are skipped from the chain', async () => {
  const { child, base, logPath } = await spawnChainServer(['MIMO_API_KEY', 'GEMINI_API_KEY', 'DEEPAI_API_KEY'], '');
  try {
    const quota = await getQuota(base);
    assert.deepEqual(quota.providers, ['mimo', 'gemini', 'deepai']);
    const out = await postSingle(base, 'What is the capital of France?');
    assert.equal(out.answer, 'ANSWER-FROM-MIMO');
    const hits = readHits(logPath);
    assert.deepEqual(hits.map((h) => h.provider), ['mimo']);
  } finally {
    child.kill();
    try { fsSync.unlinkSync(logPath); } catch (e) { /* best-effort */ }
  }
});

test('Failover: when OpenRouter (daily free cap, error or empty) fails, MiMo answers next; then DeepSeek', async () => {
  const first = await spawnChainServer(Object.keys(DUMMY_KEYS), 'openrouter');
  try {
    const out = await postSingle(first.base, 'What is the capital of France?');
    assert.equal(out.answer, 'ANSWER-FROM-MIMO');
    assert.deepEqual(readHits(first.logPath).map((h) => h.provider), ['openrouter', 'mimo']);
  } finally {
    first.child.kill();
    try { fsSync.unlinkSync(first.logPath); } catch (e) { /* best-effort */ }
  }
  const { child, base, logPath } = await spawnChainServer(Object.keys(DUMMY_KEYS), 'openrouter,mimo');
  try {
    const out = await postSingle(base, 'What is the capital of France?');
    assert.equal(out.answer, 'ANSWER-FROM-DEEPSEEK');
    assert.deepEqual(readHits(logPath).map((h) => h.provider), ['openrouter', 'mimo', 'deepseek']);
  } finally {
    child.kill();
    try { fsSync.unlinkSync(logPath); } catch (e) { /* best-effort */ }
  }
});

test('Failover: when MiMo fails (OpenRouter not set), DeepSeek answers next', async () => {
  const { child, base, logPath } = await spawnChainServer(Object.keys(DUMMY_KEYS).filter((k) => k !== 'OPENROUTER_API_KEY'), 'mimo');
  try {
    const out = await postSingle(base, 'What is the capital of France?');
    assert.equal(out.answer, 'ANSWER-FROM-DEEPSEEK');
    const hits = readHits(logPath);
    assert.deepEqual(hits.map((h) => h.provider), ['mimo', 'deepseek']);
  } finally {
    child.kill();
    try { fsSync.unlinkSync(logPath); } catch (e) { /* best-effort */ }
  }
});

test('DeepAI adapter sends the full question as form-data text and returns the output', async () => {
  const question = 'What is the capital of France for the DeepAI check?';
  const { child, base, logPath } = await spawnChainServer(['DEEPAI_API_KEY'], '');
  try {
    const quota = await getQuota(base);
    assert.deepEqual(quota.providers, ['deepai']);
    const out = await postSingle(base, question);
    assert.match(out.answer, /DEEPAI-ANSWER/);
    assert.ok(out.answer.includes(question), 'the DeepAI output should carry the full question');
    assert.ok(out.answer.includes('single perspective'), 'the text field should include the system prompt');
    const hits = readHits(logPath);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].provider, 'deepai');
    assert.equal(hits[0].apiKey, 'dummy-deepai-key');
    assert.ok(hits[0].text && hits[0].text.includes(question), 'the form-data text field should carry the full question');
    assert.ok(hits[0].text.includes('single perspective'), 'the form-data text field should include the system prompt');
    assert.ok(hits[0].text.trim().length > 0, 'the form-data text field must not be blank');
  } finally {
    child.kill();
    try { fsSync.unlinkSync(logPath); } catch (e) { /* best-effort */ }
  }
});

test('Free-first routing helpers: hard tasks keep OpenRouter last; DeepSeek stays in place', () => {
  // server.js starts a listener on require, so check the source text instead of importing it.
  const src = fsSync.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  assert.match(src, /name: 'openrouter'[^\n]*free: true/);
  assert.match(src, /hard \? \[\.\.\.rest, \.\.\.free\] : \[\.\.\.free, \.\.\.rest\]/);
  assert.match(src, /name: 'deepseek'[^\n]*key: process\.env\.DEEPSEEK_API_KEY[^\n]*model: 'deepseek-chat'/);
});
