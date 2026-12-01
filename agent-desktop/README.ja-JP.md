<p align="center">
  <img width="360" alt="Cubecloud" src="build/branding/cubecloud-logo.svg" />
</p>

# Cubecloud Agent Desktop — バイナリ

> **これはデスクトップバイナリのインストールと機能のドキュメントです。** agentic-OS モノレポの README は
> [`../README.md`](../README.md) に、「これは何であるか、なぜこのようになっているか、次に何を見るべきか」の総合インデックスは
> [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md) にあります。

Cubecloud Agent Desktop は、ネイティブの Electron デスクトップで、単一オペレーターに対し**ランタイム選択**、**プロバイダー選択**、**スキル**、**メモリ**、**スケジュール**、**オプションのコードインテリジェンス**を統合したコントロールプレーンを提供します。ホスト型ラッパーや単一ベンダ CLI にワークフローを縛り付けません。

**最新リリース：[v2.10.86](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.86)** —
ランタイム統合（IronClaw / OpenClaw の削除）、console kernel と compose スタック、
Helix Foundry、Vector → Loki 可観測性、コンテナと Windows リリースの CI 修正を含みます。

## ユーザーに見えるもの

- 初回起動時の**ランタイムピッカー** — Hermes（デフォルト、ポート 8642）、
  DeepSeek Harness（オプションの stdio レーン）、Raven（18792 の
  WebSocket-RPC、WebUI は 18793）の各レーンから選択。ランタイムとプロバイダーは
  別々に選びます。
- **プロバイダーレイヤー** — ローカルプロバイダー（Ollama、LM Studio、vLLM、llama.cpp、あらゆる OpenAI 互換エンドポイント）とリモート API（OpenAI、Anthropic、Google Gemini、Azure OpenAI、OpenRouter、その他オペレーター独自のゲートウェイ）に接続。
- **Models ページ** — `127.0.0.1` 上のローカルサーバーをスキャンし、Ollama / LM Studio をワンクリックで提案。各カードに 30 秒間隔のプローブによるヘルスドットを表示。
- **チャット UI** — SSE ストリーミング、Markdown レンダリング、シンタックスハイライト、トークン使用量のフッター表示。
- **セッション管理** — 全文検索（SQLite FTS5）、日付グルーピング履歴、会話横断の復元と検索。
- **プロファイル切替** — プロバイダー、セッション、状態をプロファイルごとに分離。
- **オプション sidecar** — CodeGraph（セマンティックコード解析）、EverOS（メモリ + ハーネス）、Headroom（コンテキスト圧縮）。いずれもユーザー主導で有効化し、サイレントインストールはしません。
- **スキル、メモリ、スケジュール、カンバン、プラン**の各画面 — ユーザーが確認できる JSON レジストリで支えられています。
- **自動アップデータ** — `electron-updater` 経由で本リポジトリの GitHub Releases フィードを参照。
- **i18n** — i18next により 8 ロケールを配線。

## プレビュー

以下の各画像は現在のデスクトップビルドの全ページキャプチャです。ギャラリーは初回起動、ランタイム検出、サイドバーで公開されている主要なオペレーター画面を網羅しています。

<table>
<tr>
<td width="50%" align="center"><b>ようこそ &amp; 初回起動</b><br/><img width="100%" alt="ようこそ" src="previews/welcome.png" /></td>
<td width="50%" align="center"><b>リモートゲートウェイ接続</b><br/><img width="100%" alt="リモートゲートウェイ" src="previews/welcome-remote.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>SSH トンネル引き渡し</b><br/><img width="100%" alt="SSH 引き渡し" src="previews/welcome-ssh.png" /></td>
<td width="50%" align="center"><b>ランタイム検出</b><br/><img width="100%" alt="ランタイム検出" src="previews/runtime-detection.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>チャット（SSE ストリーミング）</b><br/><img width="100%" alt="チャット" src="previews/chat.png" /></td>
<td width="50%" align="center"><b>セッション（SQLite FTS5）</b><br/><img width="100%" alt="セッション" src="previews/sessions.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>プロファイル</b><br/><img width="100%" alt="プロファイル" src="previews/agents.png" /></td>
<td width="50%" align="center"><b>ペルソナ（レガシー）</b><br/><img width="100%" alt="ペルソナ" src="previews/persona.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>プラン</b><br/><img width="100%" alt="プラン" src="previews/plans.png" /></td>
<td width="50%" align="center"><b>CodeGraph（オプション sidecar）</b><br/><img width="100%" alt="CodeGraph" src="previews/codegraph.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>EverOS（オプション sidecar）</b><br/><img width="100%" alt="EverOS" src="previews/everos.png" /></td>
<td width="50%" align="center"><b>Headroom（オプション sidecar）</b><br/><img width="100%" alt="Headroom" src="previews/headroom.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Models（Ollama + LM Studio スキャン）</b><br/><img width="100%" alt="Models" src="previews/models.png" /></td>
<td width="50%" align="center"><b>プロバイダー</b><br/><img width="100%" alt="プロバイダー" src="previews/providers.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>スキル</b><br/><img width="100%" alt="スキル" src="previews/skills.png" /></td>
<td width="50%" align="center"><b>メモリ</b><br/><img width="100%" alt="メモリ" src="previews/memory.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>ツール</b><br/><img width="100%" alt="ツール" src="previews/tools.png" /></td>
<td width="50%" align="center"><b>ワークスペース</b><br/><img width="100%" alt="ワークスペース" src="previews/workspace.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>スケジュール</b><br/><img width="100%" alt="スケジュール" src="previews/schedules.png" /></td>
<td width="50%" align="center"><b>ゲートウェイ</b><br/><img width="100%" alt="ゲートウェイ" src="previews/gateway.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>MCP</b><br/><img width="100%" alt="MCP" src="previews/mcp.png" /></td>
<td width="50%" align="center"><b>設定</b><br/><img width="100%" alt="設定" src="previews/settings.png" /></td>
</tr>
</table>

## Skills エコシステム —— 3 層構成

Skills サーフェスは、互いに独立した 3 つのスキルツリーから成り立ちます。それぞれライフサイクルが異なり、**重複は意図的に存在しません**。対象読者と目的が異なります。

### 第 1 層 —— デスクトップ内蔵（48 スキル、asar に同梱）

**Skills → Browse** には 48 スキルが表示されます。各スキルはパッケージ内の
`agent-desktop/.agents/skills/<name>/SKILL.md` に置かれ、初回起動からオフラインで利用できます。

現行バンドルは実際に使われる作業面をカバーします。

| カテゴリ | 代表スキル |
|---|---|
| ランタイムとワークフロー | `sp-plan`、`sp-execute`、`sp-debug`、`sp-verify`、`sp-finish-branch` |
| 自律実行 | `fable-mode`、`sp-parallel`、`sp-subagents`、`full-output-enforcement` |
| エンジニアリング | `karpathy-guidelines`、`po-tdd`、`po-diagnose`、`gstack-qa`、`gstack-investigate` |
| デザインと品質 | `design-taste-frontend`、`high-end-visual-design`、`industrial-brutalist-ui` |
| 画像とブランド | `brandkit`、`image-to-code`、`imagegen-frontend-mobile`、`imagegen-frontend-web` |

ディレクトリが唯一の事実源で、Browse タブは手書きリストではなく
パッケージ済み frontmatter を読み取ります。

### 第 2 層 —— Hermes 内蔵（ランタイム導入時に追加）

Hermes ランタイムをインストールすると（初回ローカル導入時）、デスクトップは hermes-agent リポジトリ内に同梱されているスキルを検出します。配置先は `<HERMES_REPO>/skills/<category>/<name>/SKILL.md`。これらは Skills → Browse タブにデスクトップ内蔵分と一緒に表示され、`source: "bundled"` タグが付きます。数は Hermes のバージョンにより変動し、ランタイム導入後は概ね 100+ 件になります。

### 第 3 層 —— Monorepo 開発者向け（48 スキル、ソースのみ）

ルート `.agents/skills/` には 8 個の上流リポジトリから適合された 48 件のスキルがあります。これらは**バイナリには同梱されません**。本 monorepo 内で Copilot / Claude Code / 他のエージェントを動かす貢献者向けにソースツリー内に存在します。デスクトップからは見えず、エンドユーザー向けではなく貢献者向けです。

スキルごとの全明細は monorepo README の ["What ships in this repo"](../README.md#what-ships-in-this-repo) を参照してください。

## インストール

最新の安定版インストーラーは **v2.10.86** です。公開先：
<https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.86>。
過去のリリースは
[Releases ページ](https://github.com/JZKK720/cubecloud-agentic-os/releases)
に掲載。v0.6.0 と v0.6.1 は廃止済みの `apps/desktop-shell/` ラッパーツリーからビルドされたため、プレリリースとしてマークされています。**v2.10.86 以降を使用してください**。

### Windows

[v2.10.86 リリース](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.86)
から `cubecloud-agent-desktop-2.10.86-setup.exe` をダウンロードして実行してください。NSIS インストーラーはユーザーごとにワンクリックで、Windows の「プログラムと機能」に `cubecloud-agent-desktop` を登録します。

> **Windows ユーザーへ：** インストーラーはコード署名されていません。Windows SmartScreen が初回起動時に警告を表示します。**詳細情報** → **実行** をクリックしてください。コード署名は既知のフォローアップ項目です。企業証明書を含む OEM ビルドパスは
> [`../docs/legal/COMMERCIAL_LICENSE.md`](../docs/legal/COMMERCIAL_LICENSE.md) を参照してください。

インストーラーを避けたい場合は `cubecloud-agent-desktop-2.10.86-portable.exe` をダウンロードしてください。インストール不要の単一ファイル版です。

### macOS / Linux

v2.10.82 以降、macOS / Linux のリリースジョブは削除されています。Apple の
公証と Linux の署名資格情報が本リポジトリにないため、失敗を残し続けるより
Windows のみの配布に切り替えました。`build:mac` と Linux のリリースターゲットは
現在サポートされません。

## 仕組み

初回起動時に、アプリは次の手順を踏みます：

1. エージェントを**ローカル**で実行するか（`127.0.0.1:<port>` でランタイムを起動）、HTTPS 経由で**リモート**ゲートウェイに接続するか、SSH トンネルで**SSH フォワード**するかを尋ねます。
2. **ローカルモード：** 選択したランタイムが既に動作しているかを確認します。動作していない場合は、依存関係解決と進捗表示付きで公式インストーラーを実行します。
3. **リモート / SSH モード：** ゲートウェイ URL の入力を求め、選択した
   ランタイムの実際の転送契約（Hermes は HTTPS/SSE、Raven は
   WebSocket-RPC）を検証し、ローカルインストールをスキップします。
4. **プロバイダー**（ローカルモデルエンドポイントまたはリモート API）の入力を求め、認証情報をプロファイル単位の資格情報プールに保存します。
5. セットアップ完了後にメインワークスペースを起動します。

Hermes のチャットは既定の HTTP/SSE ゲートウェイ
`http://127.0.0.1:8642` を使います。DeepSeek Harness は HTTP ゲートウェイではなく、
子プロセスの JSON-RPC stdio ランタイムです。Raven は 18792 の
WebSocket-RPC に接続し、18793 の独自 WebUI が対話画面になります。
レンダラーは選択したランタイムが実際に公開する転送方式だけを解析します。

## サポートされるランタイムとプロバイダー

### ランタイムプロバイダー（3 種類）

| ランタイム | 役割 | エンドポイント | 統合モード |
|---|---|---|---|
| **Hermes** | 既定の HTTP/SSE チャットランタイム | 127.0.0.1:8642 | `native-core` |
| **DeepSeek Harness** | オプションの子プロセス stdio ランタイム | `dsh --profile sdk` JSON-RPC | `optional-stdio` |
| **Raven** | オプションの EverOS バックエンド接続レーン | WebSocket RPC :18792、WebUI :18793 | `optional-gateway` |

Hermes が既定のチャット経路です。DeepSeek Harness と Raven は異なる転送方式を使う
オプションレーンであり、Hermes の OpenAI 互換別名ではありません。

### プロバイダー種別（ループバック / リモート）

- **ローカル / ループバック：** Ollama、LM Studio、vLLM、llama.cpp、および `127.0.0.1` 上で動作するあらゆる OpenAI 互換エンドポイント。Models ページ（V2.10.60）がこれらをスキャンし、ワンクリックで提案します。
- **リモート（HTTPS）：** OpenAI、Anthropic、Google Gemini、Azure OpenAI、OpenRouter、その他オペレーターが設定する OpenAI 互換 API。

ローカルサーバー探索はデフォルトでループバックのみです。LAN ホストを含めるには、レンダラーの `scanLocalServers` 呼び出しに `extraHosts` 引数を渡して有効化します。

## オプション sidecar（ユーザー主導、内蔵なし）

- **CodeGraph**（`pip install codegraph` + `codegraph init`） — セマンティックコード解析パス。詳細は
  [`../docs/CODEGRAPH-RUNTIME.md`](../docs/CODEGRAPH-RUNTIME.md)。
- **EverOS**（`pip install everos`） — メモリ + ハーネス sidecar。詳細は
  [`../docs/EVEROS-SIDECAR.md`](../docs/EVEROS-SIDECAR.md)。
- **Headroom**（`pip install headroom-ai`） — コンテキスト圧縮プロキシ。詳細は
  [`../docs/agent-skills-bundle/HEADROOM.md`](../docs/agent-skills-bundle/HEADROOM.md)
  およびリポジトリ同梱のワークフロースキル
  [`../.github/skills/headroom-workflow/`](../.github/skills/headroom-workflow/)。

これらはすべて任意です。サイドカーなしでもデスクトップは完全に動作します。統合はユーザー単位で opt-in です。

## 開発

### 前提条件

- Node.js 22（`.github/workflows/ci.yml` で固定されたバージョン）
- npm 10+（Node 22 同梱）
- Windows 10/11 — NSIS / ポータブルビルドターゲット用
- Unix 系シェル — 開発モード（macOS、Linux、WSL で動作）

### 依存関係のインストール

```bash
cd agent-desktop
npm install
```

インストールは `agent-desktop/node_modules/` に 930 個のランタイムパッケージを配置します。これは**スタンドアロンインストール**であり、モノレポルートはデスクトップの `node_modules/` を管理しません。

### 開発モードでの起動

```bash
cd agent-desktop
npm run dev
```

`electron-vite dev` が、ホットリロード対応の Vite レンダラー、自動再起動対応の Electron メインプロセス、preload ブリッジを起動します。

### 注目テストの実行

```bash
cd agent-desktop
npm run test
```

フルスイートは約 95 個の Vitest ファイルです。CI ではリリースをゲートする 3 件のテスト（`App.gateway.dom.test.tsx`、`App.kanban.dom.test.tsx`、`runtimeSessions.test.ts`）を実行します。

### Windows インストーラーのビルド

```bash
cd agent-desktop
npm run build:win
```

`electron-builder` が `agent-desktop/dist/` 配下に NSIS インストーラーとポータブル版を生成します。Windows が必要です。

### パッケージ済み asar の検証

```bash
cd agent-desktop
npm run verify:bundle
```

`release-bundle.test.ts` スイートを実行し、asar に期待される `node_modules/`、`out/main/index.js`、`out/preload/index.js` の各エントリと、`BrowserWindow` / `createWindow` / `whenReady` 参照の存在を検証します。

## 次にどこを見るか

- **agentic-OS モノレポ README** — [`../README.md`](../README.md)
- **統合ハンドブック** — [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md)（1 画面ツアー）
- **長編の分野別ドキュメント** — [`../docs/handbook/`](../docs/handbook/)（アーキテクチャ、開発、オペレーション）
- **ライセンス / ブランド** — [`../LICENSE`](../LICENSE) と [`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md)
- **ライブ / スクラッチパッド / ミラー索引** — [`../docs/RETIRED_AND_LEGACY.md`](../docs/RETIRED_AND_LEGACY.md)
- **スキルエコシステム** — [`../.agents/skills/README.md`](../.agents/skills/README.md)（35 個のスキル、`~/.agents/skills/` にミラー）
- **ランタイムオーケストレーション詳細** — [`../docs/handbook/ARCHITECTURE.md`](../docs/handbook/ARCHITECTURE.md#runtime-orchestration-deep)
- **Hermes 接続 smoke** — [`../docs/hermes-agent-attach.smoke.md`](../docs/hermes-agent-attach.smoke.md)。
  オプションランタイムは現行のランタイムカタログとオーケストレーションテストで検証します。

## ライセンス

Cubecloud 独自の成果物は **AGPL-3.0-or-later、Apache-2.0、MIT** のいずれかを任意に選択するデュアルライセンスです。Cubecloud 独自モジュールをホストする継承された `hermes-desktop` フレームワークコードは、ハード MIT のままです。パス単位の内訳とバージョン単位の移行履歴は [`../LICENSE`](../LICENSE) と [`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md) を参照してください。
