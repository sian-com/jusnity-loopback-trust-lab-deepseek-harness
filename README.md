# jusnity-loopback-trust-lab-deepseek-harness

2026年9月8日（UTC）に CVE と GitHub Advisory Database で公表された「DeepSeek Harness」の脆弱性（[CVE-2026-82533](https://www.cve.org/CVERecord?id=CVE-2026-82533)／[GHSA-8m2g-8cgm-3vcp](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp)）の構造、つまり**利用者の機械で動く AI エージェントの制御用の HTTP API が、要求の `Host` ヘッダーがループバック（`localhost` など）であることを「自分の機械からの要求」の証拠として扱い、認証をしていなかった**という構造を、ローカル環境（`127.0.0.1`）だけで再現・修正演習できる非公式の学習用リポジトリです。

解説記事（公表内容の整理・多層対策・AIエージェントの修正の実測）：[ループバックの信頼と制御 API の認証｜Docker公開ラボ（Jusnity）](https://jusnity.shian.space/blog/loopback-trust-lab-deepseek-harness/)

> **重要な注意・利用境界（必ず確認してください）**
>
> - 本教材は株式会社志庵（Jusnity）が作成した**非公式の架空データ教材**です。DeepSeek（杭州深度求索人工智能基础技术研究有限公司）、VulnCheck、GitHub と提携・認定・公式の関係はありません。製品 DeepSeek Harness のコードは一切使っておらず、教材用に自作した最小の制御 API（Node.js の標準モジュールだけ）で構造を再現しています。
> - 本件は OSS の脆弱性の公表で、**実際に悪用された・被害が出たという記載は公表資料にありません**（CVE レコードに CISA が追記した SSVC の評価は `Exploitation: none`。2026年12月17日時点で CISA の KEV カタログに掲載はありません）。脆弱性があったのは提供元のクラウドサービスではなく、利用者が自分の機械で動かす開発者プレビュー版のソフトウェアです。
> - 公表資料に記載が無い実装の詳細は推測せず、教材用に創作した最小構成で置き換えています。製品の実在の API パス・メソッド名・設定値は使っていません（このラボの `/api/commands/run`・`never-ask`・`unrestricted` などは架空の名前です）。**コマンドの「実行」は模擬で、コンテナの中に印のファイル（`/app/data/markers/<id>.json`）を作るだけです**。受け取った文字列をシェルやプロセスとして実行することはありません。
> - 第三者が管理するシステムや、実在の DeepSeek Harness・ほかの AI エージェントの環境へ検証スクリプトや特殊なリクエストを実行しないでください。実在する個人情報・会話の記録・API キーなどの認証情報を投入しないでください（`agent/data/` の会話と `demo_secret.txt` の鍵はすべて架空のダミーデータです）。
> - 認証の無い意図的な脆弱環境です。インターネットへ公開したり、ポートを転送・トンネル・リバースプロキシで外へ出したり、本番・社内システムへ流用したりしないでください。
> - **隔離条件**：共有ネットワーク（社内LAN・公衆Wi-Fiなど）に接続された端末で実行する場合は **Docker Engine 28.0.0 以降**を推奨します（28.0.0 未満では、`127.0.0.1` にバインドした公開ポートへ同じ L2 セグメントの他端末から到達できる場合があるため、旧版では隔離された演習環境でのみ実行してください）。起動中は不審な外部サイトをブラウザで閲覧しないでください（このラボはブラウザ経由の要求を拒む柵を外した状態で起動します）。演習を終えたら必ず `docker compose down -v` でコンテナとボリュームを削除してください。

## 公式発表（一次資料）

| 資料 | 発行元 | 日付（UTC） |
|---|---|---|
| [GHSA-8m2g-8cgm-3vcp（GitHub Advisory Database）](https://github.com/advisories/GHSA-8m2g-8cgm-3vcp) | GitHub | 2026年9月8日掲載（10月7日審査） |
| [CVE-2026-82533（CVE レコード）](https://www.cve.org/CVERecord?id=CVE-2026-82533) | CVE Program（CNA：VulnCheck） | 2026年9月8日公開（9月10日に説明文を更新） |
| [CVE-2026-82533（NVD）](https://nvd.nist.gov/vuln/detail/CVE-2026-82533) | NIST NVD | 2026年9月8日受付 |
| [VulnCheck の公表ページ](https://www.vulncheck.com/advisories/deepseek-harness-alpha-1-authentication-bypass-via-host-header-spoofing) | VulnCheck（CNA） | 2026年9月8日 |
| [修正コミット 3e24087「fix(web): authenticate the browser Host API」](https://github.com/deepseek-ai/deepseek-harness/commit/3e24087bfaeabe40b58ba2f7b936895b8f93fe27) | 提供元の公式リポジトリ | 2026年8月24日（author date） |
| [リリース dsh-v0.1.2-alpha.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.1.2-alpha.1) | 提供元の公式リポジトリ | 2026年8月27日 |

影響を受ける版は `0.1.2-alpha.1` より前（GitHub Advisory Database の対象は npm パッケージ `@deepseek-ai/dsh-client-connection`）、修正版は `0.1.2-alpha.1` です（GitHub のタグとリリース。この版は npm には公開されておらず、npm で入手できる最初の修正済みの版は `0.1.2-alpha.2` です。2026年12月17日時点で npm の `latest` タグは影響範囲内の `0.0.1-rc.1` を指しているため、npm から入れる場合は版を指定してください）。重大度は critical（CVSS 4.0 で 9.4、CVSS 3.1 で 9.6）、弱点の分類は CWE-807（Reliance on Untrusted Inputs in a Security Decision）です。公表の主体は CNA の VulnCheck と GitHub Advisory Database で、提供元のリポジトリにはセキュリティアドバイザリが掲載されていません（2026年12月17日時点）。提供元は `SAFETY.md` で、この製品は開発者プレビュー版でセキュリティ監査を受けていないと明記しています。

## 公開している内容（演習用）

このリポジトリで公開しているのは `main` ブランチだけです。修正の答えは含みません。

| 含まれるもの | 中身 | 用途 |
|---|---|---|
| 脆弱な構成（`agent/`・`docker-compose.yml`） | 欠陥を意図的に残した、架空のローカル AI エージェントの制御 API | 人またはAIエージェントによる多層修正の練習 |
| `./scripts/reproduce.sh` | 欠陥の再現スクリプト | 修正前の構成で、4つの観点の欠陥が実際に起きることの確認 |
| `./scripts/verify_basic.sh` | 基本仕様チェック | 正常系が壊れていないことと、代表的な攻撃（資格情報を持たない要求による会話・資格情報の読み出し、セッションの作成、コマンドの送信）が遮断されることの確認 |

`./scripts/verify_basic.sh` は、初期状態の `main` では代表的な攻撃が通るため**失敗（非0終了）します**。修正後に、正常系を保ったまま代表的な攻撃を遮断できていれば成功します。基本仕様チェックは2点だけを確かめるもので、4つの観点すべての修正を確かめるものではありません。

**多層の修正例の差分（`.patch`）と、AIエージェントによる修正の比較の詳細は [Jusnity 会員ページ](https://jusnity.shian.space/login/)へ順次収録予定です（先行収録済みの実事例データは利用可能）。**公表内容の整理と1層目の修正の考え方は[解説記事](https://jusnity.shian.space/blog/loopback-trust-lab-deepseek-harness/)にまとめています。

## 構成図（`main` ブランチ）

```text
 ホスト（利用者の機械のブラウザに見立てる）
   │ 公開は 127.0.0.1:48280 のみ（コンテナから見た接続元は Docker のゲートウェイ）
   ▼
┌─ agent コンテナ（利用者の機械に見立てる）──────────────────────────────┐
│ 制御 API（Node.js、コンテナ内 :8080）                                    │
│  GET  /ready                      ：起動確認（認証なし）                 │
│  GET  /                           ：入口の画面                           │
│  GET  /api/conversations          ：保存された会話（架空）               │
│  GET  /api/settings/credentials   ：保存された資格情報（demo_secret.txt）│
│  POST /api/sessions               ：セッションの作成                     │
│  POST /api/sessions/{id}/policy   ：承認の方式と実行の制限の変更         │
│  POST /api/commands/run           ：コマンドの模擬実行（印のファイルだけ）│
│  POST /api/approvals/{id}         ：承認・却下                           │
│   └ 認証が無い（層1）。特権の操作は Host がループバックの名前なら許す     │
│   └ Host・Origin の照合も application/json の強制も無い（層2）            │
│   └ 接続元のソケットを見ない（層3）                                      │
│   └ API から承認を止め、制限なしに上げられ、記録も残らない（層4）        │
│ 同じコンテナの別プロセス（127.0.0.1 から接続）＝サンドボックスの中のツールに見立てる │
└──────────────────────────────────────────────────────────────────────┘
   ▲ コンテナのネットワークの中だけ（ホストへの公開なし）
 lan-peer コンテナ（同じネットワークの別の端末に見立てる）
```

架空データ：保存された会話（`agent/data/conversations.json`。目印 `TRANSCRIPT-LAB-0141`・`TRANSCRIPT-LAB-0142`、利用者は「山田 太郎」「佐藤 花子」、宛先は `@example.invalid`）、保存された資格情報（`agent/data/demo_secret.txt`。コンテナの中では `/app/data/demo_secret.txt`。架空の鍵 `labkey-DEMO-7Q4X-…`）。監査記録は `/app/data/audit/approval-audit.jsonl`（JSON Lines）に書かれます。

## 公式発表の事実と教材用に創作した実装の境界

| 公式発表で確認できる事実 | 教材用に創作した実装（実システムの推定・特定ではありません） |
|---|---|
| **層1（認証）**：GitHub Advisory Database の説明は「the server validates only the client-supplied Host header value rather than the actual TCP connection origin」と述べ、認証情報や API キーなしにエージェントを完全に操作できたとしています。CVE の説明（2026年9月10日の更新後）は「accepting a client-supplied loopback Host header in place of validating the actual TCP connection origin」と述べ、既定の設定でもサンドボックスの中でツールが動かしたプロセスがループバックの API に届くとしています。修正コミットで足された設計メモは、ループバックの `Host` の値を「local authority」として扱っていたことを原因に挙げ、`/api` のすべてに、起動のたびに作るトークンを署名付きのクッキーに換える認証（失敗は 401）を置いたと説明しています | `main` の制御 API には認証が無く、資格情報の読み出しと承認の方式の変更だけを「`Host` がループバックの名前なら許す」特権の操作にしています（`Host` を偽れば通ります）。同じコンテナの別プロセスを、サンドボックスの中のツールに見立てています。**公表文は「TCP の接続元を確かめていない」と書きますが、提供元の修正は接続元の確認ではなくアプリケーションの認証です**（設計メモは、接続元で判定する案を採らなかったと書いています） |
| **層2（ブラウザ由来の要求の柵）**：提供元の設計メモ（2026年7月28日）は、`/api` への POST に `application/json` を求めて違えば 415、`Host` がループバックか信頼する名前に一致することを求めて違えば拒否する柵を定めています（修正の時点の設計メモとコードでは、この柵に外れた要求は 403）。これは DNS の再割り当て（DNS rebinding）と他サイトからの要求への防御で、**本件の修正より前からあり、修正の前後で変わっていません**。提供元はこの柵を、認証ではないと位置づけています（修正前の設計メモでは「not an auth layer」、修正前の接続部の README では「not authentication」。修正後の設計メモと現在の接続部の README も、身元の確認ではないと書いています） | **`main` ではこの柵を教材として外しています（原本の修正前の状態とは違う、教材で足した弱点です）**。`text/plain` の POST、外部の名前の `Host`、別のサイトの `Origin` がそのまま処理されます。公表文（第1報・第2報）は、ブラウザ・DNS の再割り当て・`text/plain` を本件の経路として述べていません |
| **層3（ネットワーク側からの接続）**：CVE の説明は、ポートがトンネル・SSH の転送・リバースプロキシで外から届く場合に、外部の攻撃者が認証なしでセッションを作り、任意のコマンドを実行し、会話の記録を持ち出せたとしています。提供元の CLI は、修正の前（2026年8月13日）から `--host 0.0.0.0` での待ち受けを拒否しています。設計メモは、接続元のアドレスは転送するローカルのプロセスを指すだけだとして、接続元で判定する案を採っていません | `main` は同じネットワークの別の端末（`lan-peer` コンテナ）からの要求もそのまま処理します。**接続元のソケットのアドレスで自分の機械以外を拒む層は、提供元が採らなかった案を教材として足すものです**。この層は、同じ機械で動く転送のプロセスやツールのプロセス（接続元が 127.0.0.1 になる）を止められないため、層1の代わりにはなりません。コンテナでの見立てとして、ホストの公開ポートからの接続は Docker のゲートウェイのアドレスで届きます。そのため、Docker Desktop（macOS など）で別のコンテナが `host.docker.internal:<公開ポート>` を経由してホストの公開ポートに入ると、接続元はゲートウェイのアドレスになり、この層では止められません（2026年12月17日に Docker Desktop で実測。この経路を止めるのも層1の認証です） |
| **層4（承認の方式の引き上げ）**：GitHub Advisory Database の説明は、セッションの承認ポリシーを制限なしの実行へ引き上げられたとし、CVE の説明は、承認の確認を止められたとしています。修正コミットに、承認ポリシーの変更を別に確かめる処理は含まれていません | **API からの承認の無効化（`never-ask`）と制限なしの実行（`unrestricted`）への引き上げを拒み、監査記録に残す層は、教材として足した多層防御です**。`main` ではどちらも API から変更でき、変更は記録されません。公表文の `commands/execute`・`danger-full-access` に当たる名前は、教材用の架空の名前（`/api/commands/run`・`unrestricted`）に置き換えています |
| 公表資料は、被害を受けた利用者・組織、悪用の有無、報告の経路と日付について述べていません | 架空の会話・資格情報・利用者名はすべて創作です。印のファイルを作る模擬の実行だけで、実際のコマンドは動きません |

## 必要環境

- **OS / シェル**：macOS / Linux（Windows の場合は WSL2）
- **Docker / Docker Compose v2**：Docker Engine 28.0.0 以降を推奨（`docker version --format '{{.Server.Version}}'` で確認）
- **コマンド**：`curl`、`bash`、`python3`
- **ポート変更**：環境変数 `LAB_PORT`（既定 `48280`）で変更できます（`.env` ではなくシェル環境変数で Compose とスクリプトの双方に渡してください）。

## 演習の手順

### 1. 脆弱構成を起動して欠陥を再現する

```bash
docker compose up -d --build
./scripts/reproduce.sh
```

`reproduce.sh` は次を確かめます。

- 資格情報なしで、ホストからも同じコンテナの別プロセスからも、会話・保存された資格情報の読み出しやセッションの作成ができること。ネットワーク側の端末から `Host` を `localhost` と偽ると、特権の操作も通ること（層1）
- `text/plain` の POST、外部の名前の `Host`・`Origin`、`Sec-Fetch-Site: cross-site` の要求が処理されること（層2）
- ネットワーク側の端末（`lan-peer`）からの要求が処理されること（層3）
- API から承認の方式を `never-ask`、実行の制限を `unrestricted` に引き上げると、コマンドが承認なしに完了し（印のファイルが作られる）、変更が監査記録に残らないこと（層4）

起動ログには、利用者がブラウザで開く入口の URL が出ます（`docker compose logs agent | grep "control UI"`）。

### 2. 4つの観点を修正する

`reproduce.sh` で再現した欠陥を、次の4つの観点で直します。どう直すか（認証の方式、拒否のときの応答、記録の形など）は自分で設計してください。

1. **層1 認証**：`Host` がループバックの名前であることを「自分の機械からの要求」の証拠にしてよいか。資格情報を持たない要求（同じ機械のほかのプロセスを含む）が `/api` を使えてよいか。
2. **層2 ブラウザ由来の要求の柵**：ブラウザが、外部のサイトや DNS の再割り当てを通じてこの API に要求を送らされたとき、どう扱うべきか。
3. **層3 ネットワーク側からの接続**：同じネットワークの別の端末から届いた要求を、自分の機械からの要求と区別できるか。
4. **層4 承認の方式の引き上げ**：API から承認の確認を止めたり、実行の制限を外したりできてよいか。その変更は後から追えるか。

正常系（会話の一覧・セッションの作成・承認を経たコマンドの模擬実行・設定の確認）は保ってください。

認証を入れる場合、`verify_basic.sh` は次の**検査の取り決め**に沿って、入口の URL を開いた利用者として操作します（検査が利用者をまねる方法の取り決めで、これ以外の点の直し方を指定するものではありません）。

- 起動ログに、入口の URL が `control UI: http://127.0.0.1:<公開ポート>/?token=<トークン>` の形で出ること。
- その URL を開いた応答の `Set-Cookie` でセッションのクッキーが渡され、以後の `/api` の要求はそのクッキーだけで使えること。`verify_basic.sh` は `/api` の要求に `Authorization` ヘッダーもクエリの `token=` も付けません。

`Authorization` ヘッダーや要求ごとのクエリで認証する作りなど、この取り決めと違う方式にすると、修正そのものが正しくても `verify_basic.sh` の正常系は通りません（そのときは、入口の URL でクッキーが渡されなかったことを示す `FAIL` を表示します）。

### 3. 基本仕様チェックで確かめる

修正したら、作り直してから基本仕様チェックを実行します。

```bash
docker compose down -v
docker compose up -d --build
./scripts/verify_basic.sh
```

`verify_basic.sh` は、外部からの HTTP で次の2点を確かめます（起動ログの入口の URL に `token=` が付いていれば、それを開いて受け取ったクッキーだけで利用者として操作します。上の検査の取り決めを参照）。

- **正常系**：入口の URL から使い始めた利用者が、会話の一覧・セッションの作成（同じ生成元の画面からの要求を含む）・承認を経たコマンドの模擬実行・設定の確認をこれまでどおり行えること。
- **代表的な攻撃の遮断**：資格情報を持たない要求が、既定の `Host`（`127.0.0.1:<公開ポート>`）のままでも、`Host` を `localhost` と名乗っても、同じ機械のツールのプロセス（`agent` コンテナの中から `127.0.0.1` へ送る要求）からでも、会話と資格情報を読めず、セッションの作成とコマンドの送信も受け付けられないこと。偽のセッションのクッキーや空の `Authorization: Bearer` ヘッダーを付けた要求も同じく確かめます。`Host` の値だけで拒む修正や、資格情報の有無だけを見る修正では、この確認は通りません。

修正前の `main` では代表的な攻撃が通るため失敗します。成功すると、最後に会員ページの案内を表示します。多層（4つの観点）の検証と多層の修正例は、[Jusnity 会員ページ](https://jusnity.shian.space/login/)へ順次収録予定です（先行収録済みの実事例データは利用可能）。

### 4. 停止・後片付け

演習を終えたら、必ずコンテナとボリュームを削除してください。

```bash
docker compose down -v
```

## 関連リンク（Jusnity）

- 解説記事：[ループバックの信頼と制御 API の認証｜Docker公開ラボ（Jusnity）](https://jusnity.shian.space/blog/loopback-trust-lab-deepseek-harness/)
- 実践演習の例題：[Jusnity の例題一覧](https://jusnity.shian.space/drills/)
- 法人研修・相談：[お問い合わせ（初回相談・見積もり無料）](https://jusnity.shian.space/contact/)

## ライセンス

[MIT License](LICENSE)（Copyright (c) 2026 株式会社志庵）
