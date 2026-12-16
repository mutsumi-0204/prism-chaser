# CODE_GUIDE.md

## 1. このファイルについて

本ファイルは、Prism Chaserのプログラム構成と各ファイルの役割をまとめた内部向け資料である。

Claudeによるコードの修正・追加や、開発者自身がプログラムの構成を確認する際の参考資料として使用する。

各プログラムの詳細な実装については、それぞれのソースコードを参照すること。

## 2. ディレクトリ構成

```text
codes/
├── package.json
├── package-lock.json
├── server.js
├── CODE_GUIDE.md
│
├── public/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   ├── admin.html
│   ├── admin.css
│   └── admin.js
│
└── arduino/
    ├── prism_chaser.ino
    ├── secrets.h
    ├── secrets_example.h
    └── model_parameters_csr.h
```

※ `package-lock.json` は `npm install` などで生成されるファイルである。

※ `secrets.h` は `secrets_example.h` を名称変更して作成する設定ファイルであり、GitHubにはアップロードしない。

※ `model_parameters_csr.h` は、ニューラルネットワークの学習済みパラメータを格納するファイルである。

## 3. 各ファイルの役割

### 3.1 サーバー関連

#### `codes/package.json`

Node.jsプロジェクトの設定ファイル。

- 使用するパッケージの依存関係を管理する。
- WebSocket通信に使用する `ws` を依存パッケージとして指定する。
- `npm start` でサーバーを起動できるようにする。

ExpressやEJSは使用せず、Node.js標準のHTTP機能を利用する構成。

#### `codes/package-lock.json`

`npm install` 実行時に生成される依存パッケージのバージョン管理ファイル。

他の環境でも同じ依存関係を再現しやすくするために使用する。

#### `codes/server.js`

Prism Chaser全体の処理を管理するNode.jsサーバー。

主な役割は以下の通り。

- プレイヤー画面・管理者画面の配信
- プレイヤー、管理者、ArduinoとのWebSocket通信
- ランダムな目標色の決定
- プレイヤーの登録と測定状態の管理
- Arduinoへの測定開始・停止指示
- Arduinoから送信された測定値の受信
- MSEの計算と順位付け
- 結果発表や次のラウンドへの状態変更

WebSocketの接続先は以下の通り。

| 接続先 | パス |
|---|---|
| プレイヤー | `/ws/player` |
| 管理者 | `/ws/admin` |
| Arduino | `/ws/arduino` |

ブラウザ側にはゲームの状態を送信し、Arduinoとは測定開始・停止指示や測定結果などをやり取りする。

### 3.2 プレイヤー画面関連

#### `codes/public/index.html`

プレイヤーが使用するブラウザ画面のHTML。

目標色の表示、名前入力欄、測定開始ボタン、測定状況など、プレイヤーが操作・確認する画面の構造を定義する。

CSSとJavaScriptを読み込んで画面を構成する。

#### `codes/public/style.css`

プレイヤー画面のデザインを定義するCSS。

文字の大きさ、配置、色、ボタン、画面の表示状態などを管理する。

#### `codes/public/script.js`

プレイヤー画面の動作を管理するJavaScript。

主な役割は以下の通り。

- サーバーとのWebSocket接続
- 名前の送信と測定開始要求
- サーバーから受信したゲーム状態の反映
- 目標色や測定状況の表示
- 測定中・測定完了・待機中などの画面切り替え
- サーバーとの再接続処理

### 3.3 管理者画面関連

#### `codes/public/admin.html`

管理者が使用するブラウザ画面のHTML。

目標色の決定、Arduinoの接続状況、現在の測定状況、結果発表などを操作・確認する画面の構造を定義する。

#### `codes/public/admin.css`

管理者画面のデザインを定義するCSS。

#### `codes/public/admin.js`

管理者画面の動作を管理するJavaScript。

主な役割は以下の通り。

- サーバーとのWebSocket接続
- 目標色の決定要求
- 結果発表要求
- 次のラウンドへの移行要求
- 測定中のプレイヤーやArduinoの接続状況の表示
- 測定結果と順位の表示
- 必要に応じた測定の無効化

### 3.4 Arduino関連

#### `codes/arduino/prism_chaser.ino`

Arduino UNO R4 WiFiに書き込むメインプログラム。

カラーセンサーによる色の読み取り、ニューラルネットワークによる補正、サーバーとの通信などを担当する。

主な役割は以下の通り。

- Wi-Fiへの接続
- Node.jsサーバーとのWebSocket接続
- LEDを利用したRGB各成分の読み取り
- 黒・白基準値の取得による校正
- CSR形式の重みを使用したニューラルネットワークによる色補正
- 補正後のRGB値を0～255に変換
- 測定ボタンが押された際の測定値送信
- Wi-Fi・WebSocket切断時の再接続

#### `codes/arduino/secrets.h`

Wi-Fi接続情報とNode.jsサーバーの接続情報を記述する設定ファイル。

以下の情報を設定する。

- Wi-FiのSSID
- Wi-Fiのパスワード
- MacのIPアドレス
- サーバーのポート番号

このファイルには個人の接続情報が含まれるため、GitHubにはアップロードしない。

#### `codes/arduino/secrets.h.example`

`secrets.h` の記述例。

このファイルをコピーして `secrets.h` を作成し、実際のWi-Fi情報やMacのIPアドレスを設定する。

#### `codes/arduino/model_parameters_csr.h`

ニューラルネットワークの学習によって得られた重み・バイアスなどのパラメータを格納するヘッダーファイル。

CSR形式で圧縮された重みをArduino側の推論処理で使用する。

ニューラルネットワークの構造や配列のサイズ、変数名は、`.ino` 側の推論処理と一致している必要がある。

## 4. プログラム全体の処理の流れ

1. Mac上でNode.jsサーバーを起動する。
2. プレイヤーは各自のブラウザからプレイヤー画面にアクセスする。
3. 管理者は管理者画面から目標色を決定する。
4. プレイヤーは名前を入力し、測定を開始する。
5. サーバーはArduinoに測定開始を指示する。
6. Arduinoは黒・白基準値による校正を行う。
7. プレイヤーがArduinoの測定ボタンを押すと、色を読み取り、ニューラルネットワークで補正する。
8. Arduinoは補正後のRGB値をサーバーへ送信する。
9. サーバーは目標色と測定色のMSEを計算し、測定結果を保存する。
10. 全員の測定終了後、管理者が結果発表を行う。
11. サーバーがMSEに基づいて順位を決定し、管理者画面に結果を表示する。
12. 管理者が次のラウンドへ進めると、ゲームの状態が初期化される。

## 5. 開発・実行方法

Node.jsサーバーの操作は、ターミナルで `codes` ディレクトリに移動してから行う。

### 初回セットアップ

```bash
npm install
```

### サーバー起動

```bash
npm start
```

### Macのスリープを防止しながら起動する場合

```bash
caffeinate -i npm start
```

Arduino側は、`prism_chaser.ino` と必要なヘッダーファイルをArduino IDEなどで開き、Arduino UNO R4 WiFiに書き込む。

## 6. 修正・開発時の注意点

- ブラウザ画面、サーバー、ArduinoはWebSocketを介して連携しているため、通信メッセージの形式を変更する場合は関連するファイルをまとめて確認する。
- `server.js` のゲーム状態や通信仕様を変更した場合、`script.js` と `admin.js` の受信処理にも影響する可能性がある。
- Arduino側の通信仕様を変更する場合は、`server.js` と `prism_chaser.ino` の両方を確認する。
- ニューラルネットワークの層数や各層のニューロン数を変更する場合、学習済みパラメータも対応する構造で再生成する必要がある。
- `model_parameters_csr.h` の配列サイズ・変数名と、Arduino側の推論処理が一致していることを確認する。
- Wi-Fi接続情報を含む `secrets.h` はGitHubに公開しない。
- 現段階のプログラムは作成したコードをまとめた初期実装であり、Arduinoのコンパイルや実機を用いたWebSocket通信など、全体の動作確認が完了したものではない。実際に動作させる前に、各ファイル間の整合性や使用ライブラリの仕様を確認する必要がある。