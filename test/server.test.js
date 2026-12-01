const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  createApp,
  cleanName,
  cleanEmoji,
  cleanAvatar,
  isValidEta,
  todayJST,
} = require('../server');

async function startTestServer(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labiru-test-'));
  const dbPath = options.dbPath || path.join(tmpDir, 'db.json');
  const instance = createApp({ ...options, dbPath });

  const server = await new Promise((resolve) => {
    const srv = instance.app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(route, init = {}) {
    const headers = { ...(init.headers || {}) };
    let body = init.body;
    if (body !== undefined && typeof body !== 'string') {
      body = JSON.stringify(body);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${route}`, { ...init, headers, body });
    const json = await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, json };
  }

  async function cleanup() {
    instance.close();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { dbPath, tmpDir, baseUrl, request, instance, cleanup };
}

test('unit validators: emoji graphemes, ETA clock bounds, avatar whitelist', () => {
  assert.equal(cleanEmoji('🦉'), '🦉');
  assert.equal(cleanEmoji('🧑‍🔬'), '🧑‍🔬');
  assert.equal(cleanEmoji('👨‍💻✨'), '👨‍💻');
  assert.equal(cleanEmoji('🇯🇵'), '🇯🇵');
  assert.equal(cleanEmoji('<svg'), '');
  assert.equal(cleanEmoji("');"), '');
  assert.equal(cleanEmoji('ABCD'), '');

  assert.equal(isValidEta('00:00'), true);
  assert.equal(isValidEta('09:30'), true);
  assert.equal(isValidEta('23:59'), true);
  assert.equal(isValidEta('24:00'), false);
  assert.equal(isValidEta('99:99'), false);
  assert.equal(isValidEta('9:00'), false);

  assert.deepEqual(cleanAvatar('neko'), { model: 'neko', color: 'cyan', item: 'none' });
  assert.deepEqual(cleanAvatar({ model: 'invalid', color: 'gold', item: 'bad' }), {
    model: 'droid',
    color: 'gold',
    item: 'none',
  });
  assert.equal(cleanName('  山田 太郎  '), '山田 太郎');
  assert.equal(todayJST(new Date('2026-11-29T15:30:00Z')), '2026-11-30');
});

test('fresh DB seed initializes normalized avatar objects on ENOENT', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.cleanup());

  const { status, json } = await ctx.request('/api/state');
  assert.equal(status, 200);
  assert.equal(json.members.length, 4);
  assert.equal(json.adminRequired, false);
  for (const m of json.members) {
    assert.deepEqual(m.avatar, { model: 'droid', color: 'cyan', item: 'none' });
  }
});

test('corrupted db.json is backed up instead of silently overwritten without trace', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labiru-corrupt-'));
  const dbPath = path.join(tmpDir, 'db.json');
  fs.writeFileSync(dbPath, '{ broken json !!!');

  const ctx = await startTestServer({ dbPath });
  t.after(async () => {
    await ctx.cleanup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const files = fs.readdirSync(tmpDir);
  const backup = files.find((f) => f.startsWith('db.json.corrupt.'));
  assert.ok(backup, 'expected db.json.corrupt.<timestamp> backup file');
  assert.equal(fs.readFileSync(path.join(tmpDir, backup), 'utf8'), '{ broken json !!!');

  const { status, json } = await ctx.request('/api/state');
  assert.equal(status, 200);
  assert.equal(json.members.length, 4);
});

test('legacy db.json schema migrates string avatars and missing config', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'labiru-legacy-'));
  const dbPath = path.join(tmpDir, 'db.json');
  fs.writeFileSync(dbPath, JSON.stringify({
    members: [{ id: 'a1b2c3d4', name: '旧メンバー', emoji: '🦉', avatar: 'usagi' }],
  }));

  const ctx = await startTestServer({ dbPath });
  t.after(async () => {
    await ctx.cleanup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const { status, json } = await ctx.request('/api/state');
  assert.equal(status, 200);
  assert.deepEqual(json.config, { labName: '' });
  assert.equal(json.members.length, 1);
  assert.deepEqual(json.members[0].avatar, { model: 'usagi', color: 'cyan', item: 'none' });
});

test('status lifecycle, ETA validation, and daily JST reset (pruneOldDays)', async (t) => {
  let currentNow = new Date('2026-11-29T05:00:00Z'); // 2026-11-29 14:00 JST
  const ctx = await startTestServer({ now: () => currentNow });
  t.after(() => ctx.cleanup());

  const init = await ctx.request('/api/state');
  const memberId = init.json.members[0].id;

  // Invalid status rejected
  const bad = await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId, status: 'flying' },
  });
  assert.equal(bad.status, 400);

  // Coming with invalid ETA "99:99" normalizes eta to null
  await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId, status: 'coming', eta: '99:99', note: 'テストメモ' },
  });
  let st = await ctx.request('/api/state');
  assert.equal(st.json.statuses[memberId].status, 'coming');
  assert.equal(st.json.statuses[memberId].eta, null);
  assert.equal(st.json.statuses[memberId].note, 'テストメモ');

  // Coming with valid ETA "15:30"
  await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId, status: 'coming', eta: '15:30', note: 'ゼミ前' },
  });
  st = await ctx.request('/api/state');
  assert.equal(st.json.statuses[memberId].eta, '15:30');

  // Reset to undecided deletes status entry
  await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId, status: 'undecided' },
  });
  st = await ctx.request('/api/state');
  assert.equal(st.json.statuses[memberId], undefined);

  // Set "here", then advance clock past 00:00 JST -> auto reset purges yesterday
  await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId, status: 'here', note: '実験中' },
  });
  currentNow = new Date('2026-11-29T15:05:00Z'); // 2026-11-30 00:05 JST
  st = await ctx.request('/api/state');
  assert.equal(st.json.today, '2026-11-30');
  assert.deepEqual(st.json.statuses, {});
});

test('member CRUD, ZWJ emoji preservation, XSS emoji rejection, and export/import round-trip', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.cleanup());

  // Add member with multi-codepoint ZWJ emoji 🧑‍🔬
  const added = await ctx.request('/api/members', {
    method: 'POST',
    body: { name: '研究者A', emoji: '🧑‍🔬', avatar: { model: 'drone', color: 'violet', item: 'halo' } },
  });
  assert.equal(added.status, 200);
  assert.equal(added.json.emoji, '🧑‍🔬');
  assert.deepEqual(added.json.avatar, { model: 'drone', color: 'violet', item: 'halo' });

  // Duplicate name returns 409
  const dup = await ctx.request('/api/members', {
    method: 'POST',
    body: { name: '研究者A', emoji: '🦉' },
  });
  assert.equal(dup.status, 409);

  // HTML/XSS string in emoji falls back safely
  const xssEm = await ctx.request('/api/members', {
    method: 'POST',
    body: { name: "');alert(1)//", emoji: '<svg' },
  });
  assert.equal(xssEm.status, 200);
  assert.equal(xssEm.json.emoji, '🙂');

  // Export & Import round-trip
  await ctx.request('/api/config', { method: 'POST', body: { labName: '量子情報研' } });
  const exp = await ctx.request('/api/export');
  assert.equal(exp.status, 200);
  assert.equal(exp.json.app, 'labiru');
  assert.equal(exp.json.config.labName, '量子情報研');

  const imp = await ctx.request('/api/import', {
    method: 'POST',
    body: {
      ...exp.json,
      members: [
        ...exp.json.members,
        { id: exp.json.members[0].id, name: 'ID重複テスト', emoji: '🦊' },
      ],
    },
  });
  assert.equal(imp.status, 200);
  const afterImp = await ctx.request('/api/state');
  const uniqueIds = new Set(afterImp.json.members.map((m) => m.id));
  assert.equal(uniqueIds.size, afterImp.json.members.length);
});

test('CSRF same-origin verification and optional ADMIN_KEY protection', async (t) => {
  const ctx = await startTestServer({ adminKey: 'secret-pin-123' });
  t.after(() => ctx.cleanup());

  const st = await ctx.request('/api/state');
  assert.equal(st.json.adminRequired, true);
  const memberId = st.json.members[0].id;

  // Cross-site request blocked with 403
  const csrf = await ctx.request('/api/status', {
    method: 'POST',
    headers: { 'Sec-Fetch-Site': 'cross-site' },
    body: { memberId, status: 'here' },
  });
  assert.equal(csrf.status, 403);

  const badOrigin = await ctx.request('/api/status', {
    method: 'POST',
    headers: { Origin: 'https://evil.example.com' },
    body: { memberId, status: 'here' },
  });
  assert.equal(badOrigin.status, 403);

  // Reverse-proxy forwarded host allowed
  const proxyOk = await ctx.request('/api/status', {
    method: 'POST',
    headers: {
      Origin: 'https://3000-sandbox.e2b.app',
      'X-Forwarded-Host': '3000-sandbox.e2b.app',
      'Sec-Fetch-Site': 'same-origin',
    },
    body: { memberId, status: 'here' },
  });
  assert.equal(proxyOk.status, 200);

  // Admin routes require X-Admin-Key when ADMIN_KEY is configured
  const noKey = await ctx.request('/api/day/clear', { method: 'POST', body: {} });
  assert.equal(noKey.status, 401);

  const wrongKey = await ctx.request('/api/config', {
    method: 'POST',
    headers: { 'X-Admin-Key': 'wrong' },
    body: { labName: 'NG' },
  });
  assert.equal(wrongKey.status, 401);

  const validKey = await ctx.request('/api/config', {
    method: 'POST',
    headers: { 'X-Admin-Key': 'secret-pin-123' },
    body: { labName: 'OK研' },
  });
  assert.equal(validKey.status, 200);
  assert.equal(validKey.json.labName, 'OK研');
});

test('member rename conflict, deletion status cleanup, and 60-member roster cap', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.cleanup());

  const st0 = await ctx.request('/api/state');
  const [m0, m1] = st0.json.members;

  // Rename to an existing member's name -> 409
  const conflict = await ctx.request(`/api/members/${m0.id}`, {
    method: 'PATCH',
    body: { name: m1.name },
  });
  assert.equal(conflict.status, 409);

  // Set status on m0, then delete m0 -> status entry is also cleaned up
  await ctx.request('/api/status', {
    method: 'POST',
    body: { memberId: m0.id, status: 'here' },
  });
  const del = await ctx.request(`/api/members/${m0.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const stAfterDel = await ctx.request('/api/state');
  assert.equal(stAfterDel.json.statuses[m0.id], undefined);

  // Fill roster up to 60 and verify 61st is rejected with 400
  const currentCount = stAfterDel.json.members.length;
  for (let i = currentCount; i < 60; i++) {
    const r = await ctx.request('/api/members', {
      method: 'POST',
      body: { name: `メンバー${i}` },
    });
    assert.equal(r.status, 200);
  }
  const overCap = await ctx.request('/api/members', {
    method: 'POST',
    body: { name: '上限超過メンバー' },
  });
  assert.equal(overCap.status, 400);
});

test('CORS_ORIGIN allows GitHub Pages frontend while blocking unlisted cross-site origins', async (t) => {
  const ctx = await startTestServer({ corsOrigin: 'https://kokilux.github.io' });
  t.after(() => ctx.cleanup());

  const st = await ctx.request('/api/state');
  const memberId = st.json.members[0].id;

  // Preflight OPTIONS from allowed GitHub Pages origin
  const preflight = await fetch(`${ctx.baseUrl}/api/status`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://kokilux.github.io' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://kokilux.github.io');

  // Cross-site POST from allowed GitHub Pages origin succeeds
  const allowedPost = await ctx.request('/api/status', {
    method: 'POST',
    headers: {
      Origin: 'https://kokilux.github.io',
      'Sec-Fetch-Site': 'cross-site',
    },
    body: { memberId, status: 'here' },
  });
  assert.equal(allowedPost.status, 200);

  // Cross-site POST from unlisted origin still blocked with 403
  const blockedPost = await ctx.request('/api/status', {
    method: 'POST',
    headers: {
      Origin: 'https://attacker.example.com',
      'Sec-Fetch-Site': 'cross-site',
    },
    body: { memberId, status: 'here' },
  });
  assert.equal(blockedPost.status, 403);
});

test('GitHub Pages compatibility, PWA manifest icon dimensions, Service Worker precache, and HTML script syntax', () => {
  const repoRoot = path.join(__dirname, '..');
  const publicDir = path.join(repoRoot, 'public');

  // 0. GitHub Pages deployment files exist (.nojekyll prevents _lib.js 404s)
  assert.ok(fs.existsSync(path.join(publicDir, '.nojekyll')), 'public/.nojekyll must exist for _lib.js on GitHub Pages');
  assert.ok(
    fs.existsSync(path.join(repoRoot, '.github', 'workflows', 'deploy-pages.yml')),
    '.github/workflows/deploy-pages.yml must exist'
  );

  // 1. Validate manifest.json uses relative paths & icons match actual PNG dimensions
  const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  for (const icon of manifest.icons) {
    assert.ok(icon.src.startsWith('./'), `manifest icon must use relative ./ path for GitHub Pages: ${icon.src}`);
    const filePath = path.join(publicDir, icon.src);
    assert.ok(fs.existsSync(filePath), `manifest icon missing: ${icon.src}`);
    const png = fs.readFileSync(filePath);
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.equal(`${width}x${height}`, icon.sizes, `manifest icon size mismatch for ${icon.src}`);
  }

  // 2. Validate every URL in sw.js CORE uses relative ./ paths & exists on disk
  const swSource = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
  const coreMatch = swSource.match(/const\s+CORE\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(coreMatch, 'CORE array not found in sw.js');
  const urls = [...coreMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(urls.length >= 25, 'expected holo.js + pixelfx modules in CORE');
  for (const u of urls) {
    assert.ok(u.startsWith('./'), `SW precache URL must be relative (./...) for GitHub Pages subpath: ${u}`);
    const rel = u === './' ? 'index.html' : u.replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(publicDir, rel)), `SW precache asset missing on disk: ${u}`);
  }

  // 3. Validate index.html has no root-absolute static asset paths & inline script parses cleanly
  const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.equal(
    /['"]\/(assets|sw\.js|manifest\.json|holo\.js|vendor)\b/.test(html),
    false,
    'index.html must not contain root-absolute asset paths that break GitHub Pages subpath'
  );
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'inline <script> block not found in index.html');
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1], { filename: 'public/index.html' }));

  // 4. Stage hierarchy & UX features: homeHud, av-note, onboard member deletion, and no portal warp-hole
  assert.ok(html.includes('id="homeHud"'), 'stage must include #homeHud for AT HOME (absent) members');
  assert.ok(html.includes('class="av-note"'), 'stage avatars must display one-line memo (av-note)');
  assert.ok(html.includes('delMemberOnboard'), 'onboard modal must allow deleting default/existing members');
  const holoSrc = fs.readFileSync(path.join(publicDir, 'holo.js'), 'utf8');
  assert.equal(holoSrc.includes('fxPortal'), false, 'coming status must not use flashy fxPortal warp-hole');

  // 5. Supabase Realtime integration & secret-safety checks
  assert.ok(fs.existsSync(path.join(repoRoot, 'supabase', 'schema.sql')), 'supabase/schema.sql must exist');
  assert.ok(html.includes('connectSupabaseRealtime'), 'index.html must include Supabase Realtime WebSocket sync');
  assert.ok(html.includes('supabaseRpc'), 'index.html must include Supabase PostgREST RPC client');
  const schema = fs.readFileSync(path.join(repoRoot, 'supabase', 'schema.sql'), 'utf8');
  assert.match(schema, /cron\.schedule\([\s\S]*?'0 15 \* \* \*'[\s\S]*?public\.lab_clear_day\(\)/, 'Supabase Cron must clear all statuses at 00:00 JST');
  assert.equal(
    /service_role|sb_secret_/i.test(html),
    false,
    'client HTML must never contain service_role or sb_secret keys'
  );
});
