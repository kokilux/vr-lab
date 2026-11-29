/**
 * ラボいる? — 研究室在室共有アプリ サーバ v1.3
 * 設計方針: 20人規模の身内ツール。依存最小・運用ゼロ・履歴を持たない。
 * v1.3: ボクセル3Dアバター(model/color/item) / DB破損時バックアップ保護 /
 *       DB_PATH・ADMIN_KEY 環境変数対応 / テスト用ファクトリ分離
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DEFAULT_DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, 'db.json');

const VALID_STATUSES = ['here', 'coming', 'maybe', 'absent', 'left'];
const AV_MODELS = ['droid', 'neko', 'mecha', 'drone', 'slim', 'titan', 'usagi', 'ghost'];
const AV_COLORS = ['cyan', 'gold', 'magenta', 'green', 'red', 'violet', 'orange', 'white'];
const AV_ITEMS  = ['none', 'halo', 'hat', 'jet', 'sword', 'flag'];

const ETA_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F?\u20E3)/u;
const graphemeSegmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });

function id6() {
  return crypto.randomBytes(4).toString('hex');
}

// ---------- 日付(Asia/Tokyo 基準) ----------
function todayJST(now = new Date()) {
  return now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

// ---------- バリデーション ----------
const cleanName = (s) => (typeof s === 'string' ? s.trim().slice(0, 20) : '');

function cleanEmoji(s) {
  if (typeof s !== 'string') return '';
  const trimmed = s.trim();
  if (!trimmed) return '';
  const first = graphemeSegmenter.segment(trimmed)[Symbol.iterator]().next().value?.segment || '';
  if (!first || first.length > 16 || !EMOJI_RE.test(first)) return '';
  return first;
}

function cleanAvatar(a) {
  if (typeof a === 'string') a = { model: a }; // 旧形式(文字列)を移行
  if (!a || typeof a !== 'object') a = {};
  return {
    model: AV_MODELS.includes(a.model) ? a.model : 'droid',
    color: AV_COLORS.includes(a.color) ? a.color : 'cyan',
    item:  AV_ITEMS.includes(a.item)   ? a.item  : 'none',
  };
}

function isValidEta(eta) {
  return typeof eta === 'string' && ETA_RE.test(eta);
}

function safeTimingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------- アプリ生成 ----------
function createApp(options = {}) {
  const dbPath = options.dbPath ? path.resolve(options.dbPath) : DEFAULT_DB_PATH;
  const adminKey = options.adminKey !== undefined
    ? String(options.adminKey || '')
    : String(process.env.ADMIN_KEY || '');
  const rawCorsOrigin = options.corsOrigin !== undefined
    ? String(options.corsOrigin || '')
    : String(process.env.CORS_ORIGIN || '');
  const allowedCorsOrigins = new Set(
    rawCorsOrigin
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean)
  );
  const getNow = typeof options.now === 'function' ? options.now : () => new Date();

  function defaultDb() {
    return {
      config: { labName: '' },
      members: [
        { id: id6(), name: '田中', emoji: '🦉', avatar: cleanAvatar() },
        { id: id6(), name: '佐藤', emoji: '🐧', avatar: cleanAvatar() },
        { id: id6(), name: '鈴木', emoji: '🦊', avatar: cleanAvatar() },
        { id: id6(), name: '高橋', emoji: '🐸', avatar: cleanAvatar() }
      ],
      days: {}
    };
  }

  // 書込中クラッシュでもDBが壊れないよう tmp → rename
  function writeAtomic(data) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const tmp = `${dbPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, dbPath);
  }

  function normalizeLoadedDb(d) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) {
      throw new SyntaxError('DB root must be a JSON object');
    }
    if (!d.config || typeof d.config !== 'object' || Array.isArray(d.config)) {
      d.config = { labName: '' };
    } else {
      d.config = {
        labName: typeof d.config.labName === 'string' ? d.config.labName.trim().slice(0, 30) : ''
      };
    }
    if (!Array.isArray(d.members)) d.members = [];
    d.members = d.members
      .filter((m) => m && typeof m === 'object')
      .map((m) => ({
        id: typeof m.id === 'string' && /^[0-9a-f]{8}$/.test(m.id) ? m.id : id6(),
        name: cleanName(m.name) || 'メンバー',
        emoji: cleanEmoji(m.emoji) || '🙂',
        avatar: cleanAvatar(m.avatar),
      }));
    if (!d.days || typeof d.days !== 'object' || Array.isArray(d.days)) d.days = {};
    return d;
  }

  function loadDb() {
    let raw;
    try {
      raw = fs.readFileSync(dbPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const seeded = defaultDb();
        writeAtomic(seeded);
        return seeded;
      }
      console.error(`Failed to read DB file at ${dbPath}:`, err.message);
      throw err;
    }

    try {
      return normalizeLoadedDb(JSON.parse(raw));
    } catch (err) {
      const backupPath = `${dbPath}.corrupt.${Date.now()}`;
      try {
        fs.copyFileSync(dbPath, backupPath);
        console.error(`Corrupted DB detected at ${dbPath}; backed up to ${backupPath} (${err.message})`);
      } catch (copyErr) {
        console.error(`Corrupted DB detected at ${dbPath}; backup failed (${copyErr.message})`);
        throw err;
      }
      const seeded = defaultDb();
      writeAtomic(seeded);
      return seeded;
    }
  }

  let db = loadDb();
  let saveTimer = null;
  let dirty = false;

  function saveDb() {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!dirty) return;
      try {
        writeAtomic(db);
        dirty = false;
      } catch (e) {
        console.error('db save failed:', e.message);
      }
    }, 200);
  }

  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirty) return;
    try {
      writeAtomic(db);
      dirty = false;
    } catch (e) {
      console.error('final flush failed:', e.message);
    }
  }

  // 履歴を持たない設計: 今日以外のエントリは消す
  function pruneOldDays() {
    const today = todayJST(getNow());
    let changed = false;
    for (const d of Object.keys(db.days)) {
      if (d !== today) {
        delete db.days[d];
        changed = true;
      }
    }
    if (changed) saveDb();
  }
  pruneOldDays();
  const pruneTimer = setInterval(pruneOldDays, 60 * 1000);
  pruneTimer.unref();

  function nameTaken(name, exceptId) {
    return db.members.some((m) => m.name === name && m.id !== exceptId);
  }

  function isAllowedCorsOrigin(origin) {
    if (!origin || !allowedCorsOrigins.size) return false;
    if (allowedCorsOrigins.has('*')) return true;
    return allowedCorsOrigins.has(origin.trim().replace(/\/+$/, '').toLowerCase());
  }

  // GitHub Pages 等の外部静的フロントエンド連携用 CORS(CORS_ORIGIN 設定時のみ有効)
  function handleCors(req, res, next) {
    const origin = req.get('origin');
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  }

  // Cross-Site Request Forgery 防御(同一オリジン + 許可済み CORS オリジン検証)
  function verifySameOrigin(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    const origin = req.get('origin');
    if (origin && isAllowedCorsOrigin(origin)) {
      return next();
    }
    const fetchSite = req.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
      return res.status(403).json({ error: '不正なオリジンからのリクエストです' });
    }
    if (origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        return res.status(403).json({ error: '不正なOriginヘッダーです' });
      }
      const allowedHosts = new Set();
      const hostHeader = req.get('host');
      if (hostHeader) allowedHosts.add(hostHeader.toLowerCase());
      const fwdHost = req.get('x-forwarded-host');
      if (fwdHost) {
        for (const h of fwdHost.split(',')) {
          const trimmed = h.trim().toLowerCase();
          if (trimmed) allowedHosts.add(trimmed);
        }
      }
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        return res.status(403).json({ error: 'オリジンが一致しません' });
      }
    }
    return next();
  }

  // 管理操作保護(ADMIN_KEY 設定時のみ有効)
  function requireAdmin(req, res, next) {
    if (!adminKey) return next();
    const provided = req.get('x-admin-key') || '';
    if (!safeTimingEqual(provided, adminKey)) {
      return res.status(401).json({ error: '管理キーが必要です' });
    }
    return next();
  }

  const app = express();
  app.use('/api', handleCors);
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', verifySameOrigin);
  app.use(express.static(path.join(__dirname, 'public')));

  // 今日の全状態
  app.get('/api/state', (req, res) => {
    pruneOldDays();
    const now = getNow();
    const today = todayJST(now);
    res.json({
      today,
      now: now.toISOString(),
      adminRequired: Boolean(adminKey),
      config: db.config,
      members: db.members,
      statuses: db.days[today] || {}
    });
  });

  // ラボ設定
  app.post('/api/config', requireAdmin, (req, res) => {
    const labName = (typeof req.body?.labName === 'string' ? req.body.labName : '').trim().slice(0, 30);
    db.config.labName = labName;
    saveDb();
    res.json(db.config);
  });

  // 自分の状態を更新
  app.post('/api/status', (req, res) => {
    const { memberId, status, eta, note } = req.body || {};
    const member = db.members.find((m) => m.id === memberId);
    if (!member) return res.status(404).json({ error: 'メンバーが見つかりません' });

    const now = getNow();
    const today = todayJST(now);
    db.days[today] = db.days[today] || {};

    if (status === null || status === 'undecided') {
      delete db.days[today][memberId];
    } else {
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: '不正なステータスです' });
      }
      const normalizedEta = typeof eta === 'string' ? eta.trim().slice(0, 5) : '';
      db.days[today][memberId] = {
        status,
        eta: status === 'coming' && isValidEta(normalizedEta) ? normalizedEta : null,
        note: typeof note === 'string' ? note.slice(0, 60) : '',
        updatedAt: now.toISOString()
      };
    }
    saveDb();
    res.json({ ok: true });
  });

  // 今日の全員の状態をリセット(管理用)
  app.post('/api/day/clear', requireAdmin, (req, res) => {
    db.days[todayJST(getNow())] = {};
    saveDb();
    res.json({ ok: true });
  });

  // メンバー追加
  app.post('/api/members', (req, res) => {
    const name = cleanName(req.body?.name);
    const emoji = cleanEmoji(req.body?.emoji) || '🙂';
    if (!name) return res.status(400).json({ error: '名前を入力してください' });
    if (nameTaken(name)) return res.status(409).json({ error: '同じ名前のメンバーがいます' });
    if (db.members.length >= 60) return res.status(400).json({ error: 'メンバー数の上限です' });
    const member = { id: id6(), name, emoji, avatar: cleanAvatar(req.body?.avatar) };
    db.members.push(member);
    saveDb();
    res.json(member);
  });

  // メンバー編集(名前・絵文字・アバター)
  app.patch('/api/members/:id', (req, res) => {
    const m = db.members.find((x) => x.id === req.params.id);
    if (!m) return res.status(404).json({ error: 'メンバーが見つかりません' });
    if (req.body?.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name) return res.status(400).json({ error: '名前を入力してください' });
      if (nameTaken(name, m.id)) return res.status(409).json({ error: '同じ名前のメンバーがいます' });
      m.name = name;
    }
    if (req.body?.emoji !== undefined) {
      m.emoji = cleanEmoji(req.body.emoji) || m.emoji;
    }
    if (req.body?.avatar !== undefined) {
      m.avatar = cleanAvatar(req.body.avatar);
    }
    saveDb();
    res.json(m);
  });

  // メンバー削除
  app.delete('/api/members/:id', requireAdmin, (req, res) => {
    const i = db.members.findIndex((m) => m.id === req.params.id);
    if (i === -1) return res.status(404).json({ error: 'メンバーが見つかりません' });
    db.members.splice(i, 1);
    for (const d of Object.values(db.days)) delete d[req.params.id];
    saveDb();
    res.json({ ok: true });
  });

  // ---------- バックアップ ----------
  // エクスポート(名簿+設定のみ。在室状態は履歴を持たない設計なので含めない)
  app.get('/api/export', (req, res) => {
    const now = getNow();
    res.setHeader('Content-Disposition', `attachment; filename="labiru-backup-${todayJST(now)}.json"`);
    res.json({
      app: 'labiru',
      version: 1,
      exportedAt: now.toISOString(),
      config: db.config,
      members: db.members
    });
  });

  // インポート(名簿+設定を復元)
  app.post('/api/import', requireAdmin, (req, res) => {
    const b = req.body;
    if (!b || b.app !== 'labiru' || !Array.isArray(b.members)) {
      return res.status(400).json({ error: 'バックアップファイルの形式が正しくありません' });
    }
    const members = [];
    const seenNames = new Set();
    const seenIds = new Set();
    for (const m of b.members.slice(0, 60)) {
      const name = cleanName(m?.name);
      if (!name || seenNames.has(name)) continue;
      seenNames.add(name);
      const validId = typeof m.id === 'string' && /^[0-9a-f]{8}$/.test(m.id) && !seenIds.has(m.id)
        ? m.id
        : id6();
      seenIds.add(validId);
      members.push({
        id: validId,
        name,
        emoji: cleanEmoji(m?.emoji) || '🙂',
        avatar: cleanAvatar(m?.avatar)
      });
    }
    if (!members.length) return res.status(400).json({ error: '有効なメンバーがいません' });
    db.members = members;
    db.config.labName = (typeof b.config?.labName === 'string' ? b.config.labName : '').trim().slice(0, 30);
    db.days = {};
    saveDb();
    res.json({ ok: true, count: members.length });
  });

  function close() {
    clearInterval(pruneTimer);
    flushSave();
  }

  return { app, flushSave, close, pruneOldDays };
}

if (require.main === module) {
  const { app, close } = createApp();

  // 終了時: デバウンス中の未書込データをフラッシュしてから終了
  function flushAndExit() {
    close();
    process.exit(0);
  }
  process.on('SIGTERM', flushAndExit);
  process.on('SIGINT', flushAndExit);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ラボいる? server listening on 0.0.0.0:${PORT}`);
  });
}

module.exports = {
  createApp,
  cleanName,
  cleanEmoji,
  cleanAvatar,
  isValidEta,
  todayJST,
};
