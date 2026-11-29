/**
 * ラボいる? — 研究室在室共有アプリ サーバ v1.1
 * 設計方針: 20人規模の身内ツール。依存最小・運用ゼロ・履歴を持たない。
 * v1.1: メンバー編集 / ラボ設定 / バックアップ(export・import) / アトミック書込
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'db.json');
const VALID_STATUSES = ['here', 'coming', 'maybe', 'absent', 'left'];

// ---------- 永続化(JSONファイル・アトミック書込) ----------
const AV_MODELS = ['droid', 'neko', 'mecha', 'drone', 'slim', 'titan', 'usagi', 'ghost'];
const AV_COLORS = ['cyan', 'gold', 'magenta', 'green', 'red', 'violet', 'orange', 'white'];
const AV_ITEMS  = ['none', 'halo', 'hat', 'jet', 'sword', 'flag'];

let db = loadDb();

function defaultDb() {
  return {
    config: { labName: '' },
    members: [
      { id: id6(), name: '田中', emoji: '🦉' },
      { id: id6(), name: '佐藤', emoji: '🐧' },
      { id: id6(), name: '鈴木', emoji: '🦊' },
      { id: id6(), name: '高橋', emoji: '🐸' }
    ],
    days: {}
  };
}

function loadDb() {
  try {
    const d = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    // 旧バージョンのDBをマイグレーション
    if (!d.config) d.config = { labName: '' };
    if (!Array.isArray(d.members)) d.members = [];
    if (!d.days || typeof d.days !== 'object') d.days = {};
    for (const m of d.members) m.avatar = cleanAvatar(m.avatar);  // 旧形式を移行
    return d;
  } catch {
    const seeded = defaultDb();
    writeAtomic(seeded);
    return seeded;
  }
}

// 書込中クラッシュでもDBが壊れないよう tmp → rename
function writeAtomic(data) {
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DB_PATH);
}

let saveTimer = null;
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { writeAtomic(db); } catch (e) { console.error('db save failed:', e.message); }
  }, 200);
}

function id6() { return crypto.randomBytes(4).toString('hex'); }

// ---------- 日付(Asia/Tokyo 基準) ----------
function todayJST() {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
}

// 履歴を持たない設計: 今日以外のエントリは消す
function pruneOldDays() {
  const today = todayJST();
  let changed = false;
  for (const d of Object.keys(db.days)) {
    if (d !== today) { delete db.days[d]; changed = true; }
  }
  if (changed) saveDb();
}
pruneOldDays();
setInterval(pruneOldDays, 60 * 1000);

// ---------- バリデーション ----------
const cleanName = (s) => (typeof s === 'string' ? s.trim().slice(0, 20) : '');
const cleanEmoji = (s) => (typeof s === 'string' ? s.trim().slice(0, 4) : '');
function cleanAvatar(a) {
  if (typeof a === 'string') a = { model: a };          // 旧形式(文字列)を移行
  if (!a || typeof a !== 'object') a = {};
  return {
    model: AV_MODELS.includes(a.model) ? a.model : 'droid',
    color: AV_COLORS.includes(a.color) ? a.color : 'cyan',
    item:  AV_ITEMS.includes(a.item)  ? a.item  : 'none',
  };
}
function nameTaken(name, exceptId) {
  return db.members.some((m) => m.name === name && m.id !== exceptId);
}

// ---------- アプリ ----------
const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 今日の全状態
app.get('/api/state', (req, res) => {
  pruneOldDays();
  const today = todayJST();
  res.json({
    today,
    now: new Date().toISOString(),
    config: db.config,
    members: db.members,
    statuses: db.days[today] || {}
  });
});

// ラボ設定
app.post('/api/config', (req, res) => {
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

  const today = todayJST();
  db.days[today] = db.days[today] || {};

  if (status === null || status === 'undecided') {
    delete db.days[today][memberId];
  } else {
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ error: '不正なステータスです' });
    }
    db.days[today][memberId] = {
      status,
      eta: status === 'coming' && typeof eta === 'string' && /^\d{2}:\d{2}$/.test(eta.slice(0, 5)) ? eta.slice(0, 5) : null,
      note: typeof note === 'string' ? note.slice(0, 60) : '',
      updatedAt: new Date().toISOString()
    };
  }
  saveDb();
  res.json({ ok: true });
});

// 今日の全員の状態をリセット(管理用)
app.post('/api/day/clear', (req, res) => {
  db.days[todayJST()] = {};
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

// メンバー編集(名前・絵文字)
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
app.delete('/api/members/:id', (req, res) => {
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
  res.setHeader('Content-Disposition', `attachment; filename="labiru-backup-${todayJST()}.json"`);
  res.json({ app: 'labiru', version: 1, exportedAt: new Date().toISOString(),
             config: db.config, members: db.members });
});

// インポート(名簿+設定を復元)
app.post('/api/import', (req, res) => {
  const b = req.body;
  if (!b || b.app !== 'labiru' || !Array.isArray(b.members)) {
    return res.status(400).json({ error: 'バックアップファイルの形式が正しくありません' });
  }
  const members = [];
  const seen = new Set();
  for (const m of b.members.slice(0, 60)) {
    const name = cleanName(m?.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    members.push({ id: typeof m.id === 'string' && /^[0-9a-f]{8}$/.test(m.id) ? m.id : id6(),
                   name, emoji: cleanEmoji(m?.emoji) || '🙂', avatar: cleanAvatar(m?.avatar) });
  }
  if (!members.length) return res.status(400).json({ error: '有効なメンバーがいません' });
  db.members = members;
  db.config.labName = (typeof b.config?.labName === 'string' ? b.config.labName : '').trim().slice(0, 30);
  db.days = {};
  saveDb();
  res.json({ ok: true, count: members.length });
});

// 終了時: デバウンス中の未書込データをフラッシュしてから終了
function flushAndExit() {
  clearTimeout(saveTimer);
  try { writeAtomic(db); } catch (e) { console.error('final flush failed:', e.message); }
  process.exit(0);
}
process.on('SIGTERM', flushAndExit);
process.on('SIGINT', flushAndExit);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ラボいる? server listening on 0.0.0.0:${PORT}`);
});
