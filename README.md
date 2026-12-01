# ラボいる? — LAB IRU?

研究室の「いま誰かいる?」を一目で解決する、J.A.R.V.I.S風ホログラムUIの在室共有Webアプリ。

「誰かいるなら行く、いないなら家で作業」— 全員がそう思って膠着する調整ゲームを、
ワンタップの自己申告で解決します。履歴は一切残さない設計(毎日リセット)なので心理的負担ゼロ。

## 特徴

- **LAB SPACE ビュー**: 2.5D射影のバーチャルラボにメンバーのホログラムが立つ
  - 在室 → 転送パッドの上 / 向かってる → ゴールドのポータルから歩いて登場 / 行くかも → 魔法陣の上でゴースト化
- **アバター工房**: 機体8種 × カラー8色 × アイテム6種 = 384通りの自分だけのボクセル3Dアバター
- **ワンタップ申告**: いまいる / 後で行く(ETA) / 行くかも / 行かない + 一言メモ(「見るだけ」モードにも対応)
- **PWA対応**: スマホのホーム画面に追加可、Service Workerでアプリシェルと3D/VFXモジュール一式をキャッシュ
- **運用機能**: メンバー管理(追加・編集・削除)、ラボ名設定、バックアップ(エクスポート/インポート)、日次自動リセット(JST)

## 技術スタック

- サーバー: Node.js (`>= 18.11`) + Express(単一ファイル `server.js`、DBはJSONファイル+アトミック書込+破損時バックアップ保護)
- フロント: Vanilla JS 単一HTML(フレームワークなし)
- アバター: 自作ボクセルレンダラ(`public/holo.js`)+ [pixelfx](https://github.com/patch-gg/pixelfx)(MIT)のピクセルVFX
- テスト: Node.js 標準テストランナー(`node --test`、追加パッケージ不要)
- 依存は **express のみ**。ビルド工程なし。

## 起動・開発方法

```bash
npm install
npm start          # 本番起動 → http://localhost:3000
npm run dev        # 開発起動(server.js 変更時に自動再起動)
npm test           # 自動テスト実行(API・JST日次リセット・PWA整合性)
```

初回起動時にデモメンバー入りの `db.json` が自動生成されます。
設定(⚙)からラボ名・メンバーを自分たちのものに変更してください。

## 環境変数とデプロイ

| 変数名 | 既定値 | 用途 |
|---|---|---|
| `PORT` | `3000` | HTTP待受ポート |
| `DB_PATH` | `./db.json` | JSON保存先パス(永続ボリューム `/data/db.json` 等の指定用) |
| `ADMIN_KEY` | 未設定(無効) | 設定時、ラボ名変更・メンバー削除・復元・日次手動リセットに管理キー(`X-Admin-Key`)を要求 |
| `CORS_ORIGIN` | 未設定(無効) | 外部フロントエンド(例: `https://kokilux.github.io`)からのAPI接続を許可するオリジン(カンマ区切り可) |

### 1. GitHub Pages + Supabase で公開する(標準・リアルタイム全員共有)

同梱の GitHub Actions (`.github/workflows/deploy-pages.yml`) と **Supabase (`vr-lab`)** により、サーバー管理・スリープ待ちゼロで全員のスマホ・PCからリアルタイム共有できます。

- **リアルタイム同期の仕組み**:
  - PostgREST RPC (`lab_get_state`, `lab_set_status`, `lab_add_member` 等) + **Supabase Realtime WebSocket** (`postgres_changes` + `broadcast`) で、誰かがステータスを変更した瞬間に全員の画面へ即時反映されます。
  - DB側(`supabase/schema.sql`)でも Row Level Security (RLS) と入力バリデーションを有効化し、Supabase Cron が毎日 **JST 0:00（UTC 15:00）** に全員のステータスを消去します。端末が開いていなくても日付が変わると全員が UNKNOWN（未定）になり、履歴も残りません。
- **モード切替**: 設定(⚙) → **CLOUD SYNC** から「Supabase リアルタイム共有」と「この端末のみ(LOCAL)」をワンタップで切り替え可能です。

### 2. Node.js ホスティングで公開する(Render / Railway / Fly.io 等)

Render / Railway / Fly.io などのNode.jsホスティングにそのまま載ります。
- **データ永続化**: エフェメラルディスク環境では再デプロイで `db.json` が初期化される場合があります。永続ボリュームをマウントして `DB_PATH` を指定するか、設定画面の「⬇ バックアップ保存 / ⬆ 復元」で名簿JSONを保全してください(在室履歴はそもそも保存しない設計)。
- **公開URL運用時の注意**: 本アプリは入力コストゼロを優先した性善説設計(パスワードログインなし)です。インターネット上に公開する場合は、URLを研究室内限定で共有し、`ADMIN_KEY` 環境変数の設定を推奨します。
- **フロントエンド変更時の注意**: `public/` 配下の静的アセットを追加・変更した場合は、サブパス運用(GitHub Pages)を壊さないよう `./` 始まりの相対パスを使用し、`public/sw.js` の `CACHE` バージョン名および `CORE` 配列を更新してください(`npm test` で自動検証されます)。

## ライセンス / クレジット

- `public/vendor/pixelfx/` は [patch-gg/pixelfx](https://github.com/patch-gg/pixelfx)(MIT License)のベンダリングです。同梱の LICENSE を参照。
- 背景画像・ロゴはAI生成アセット。

詳細な設計ドキュメントは [DESIGN.md](./DESIGN.md) を参照。
