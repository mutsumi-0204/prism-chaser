const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const WebSocket = require("ws");

const PORT = 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

// --------------------------------------------------
// HTTPサーバー
// --------------------------------------------------

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;

  let filePath;

  if (pathname === "/") {
    filePath = path.join(PUBLIC_DIR, "index.html");
  } else if (pathname === "/admin") {
    filePath = path.join(PUBLIC_DIR, "admin.html");
  } else {
    // publicフォルダ外へのアクセスを防ぐ
    let relativePath;

    try {
      relativePath = decodeURIComponent(pathname).replace(/^\/+/, "");
    } catch {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    filePath = path.resolve(PUBLIC_DIR, relativePath);

    if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, {
        "Content-Type": "text/plain; charset=utf-8"
      });
      res.end(err.code === "ENOENT" ? "Not Found" : "Internal Server Error");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();

    const contentTypes = {
      ".html": "text/html; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".svg": "image/svg+xml"
    };

    res.writeHead(200, {
      "Content-Type": contentTypes[ext] || "application/octet-stream"
    });
    res.end(data);
  });
});

// --------------------------------------------------
// WebSocketサーバー
// --------------------------------------------------

const playerWss = new WebSocket.Server({ noServer: true });
const adminWss = new WebSocket.Server({ noServer: true });
const arduinoWss = new WebSocket.Server({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;

  let targetWss;

  if (pathname === "/ws/player") {
    targetWss = playerWss;
  } else if (pathname === "/ws/admin") {
    targetWss = adminWss;
  } else if (pathname === "/ws/arduino") {
    targetWss = arduinoWss;
  } else {
    socket.destroy();
    return;
  }

  targetWss.handleUpgrade(req, socket, head, (ws) => {
    targetWss.emit("connection", ws, req);
  });
});

// --------------------------------------------------
// MacのIPアドレス
// --------------------------------------------------

// MacのネットワークインターフェースからIPv4アドレスを取得する
function getIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const name of Object.keys(interfaces)) {
    for (const info of interfaces[name]) {
      if (info.family === "IPv4" && !info.internal) {
        addresses.push(info.address);
      }
    }
  }

  return addresses;
}

// 管理者画面に表示する、プレイヤー用のURL(1つだけ)
// 社内ネットワーク用のアドレス(192.168.x.x、10.x.x.x など)を優先する
function getPlayerUrl() {
  const addresses = getIPv4Addresses();

  const privateAddress = addresses.find((address) =>
    /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(address)
  );

  const address = privateAddress ?? addresses[0];

  return address ? `http://${address}:${PORT}/` : null;
}

// --------------------------------------------------
// ゲームの状態
// --------------------------------------------------

let round = {
  phase: "idle",
  colorCode: null
};

let players = [];
let nextPlayerId = 1;

// 現在測定中のプレイヤー
let activePlayer = null;

// 直近の測定状況
// 測定完了後も、次のプレイヤーが始めるまでは表示する
let measuring = null;

// Arduinoとの接続
let arduino = null;

// --------------------------------------------------
// 共通処理
// --------------------------------------------------

// 接続中のWebSocketにだけ送信する
function sendJson(ws, data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

// WebSocketのパスごとに接続中のクライアントを取得する
function getClients(wss) {
  return Array.from(wss.clients).filter(
    (ws) => ws.readyState === WebSocket.OPEN
  );
}

// --------------------------------------------------
// カラーコードの生成
// --------------------------------------------------

function getRandomColor() {
  const letters = "0123456789ABCDEF";
  let color = "#";

  for (let i = 0; i < 6; i++) {
    color += letters[Math.floor(Math.random() * 16)];
  }

  return color;
}

// カラーコードをRGB値に変換する
function hexToRgb(hex) {
  return {
    r: parseInt(hex.substring(1, 3), 16),
    g: parseInt(hex.substring(3, 5), 16),
    b: parseInt(hex.substring(5, 7), 16)
  };
}

// --------------------------------------------------
// MSEの計算
// --------------------------------------------------

function calculateMSE(target, measured) {
  return (
    (target.r - measured.r) ** 2 +
    (target.g - measured.g) ** 2 +
    (target.b - measured.b) ** 2
  ) / 3;
}

// --------------------------------------------------
// 結果の作成
// --------------------------------------------------

function createResults() {
  const completedPlayers = players
    .filter((player) => player.status === "done")
    .sort((a, b) => a.mse - b.mse);

  let previousMSE = null;
  let previousRank = 0;

  return completedPlayers.map((player, index) => {
    let rank;

    if (previousMSE !== null && player.mse === previousMSE) {
      rank = previousRank;
    } else {
      rank = index + 1;
    }

    previousMSE = player.mse;
    previousRank = rank;

    return {
      rank,
      name: player.name,
      mse: player.mse
    };
  });
}

// --------------------------------------------------
// ブラウザへ送信するstateの作成
// --------------------------------------------------

function createState(type, playerId = null) {
  const state = {
    type: "state",

    round: {
      phase: round.phase,
      colorCode: round.colorCode
    },

    arduino: {
      connected: arduino !== null &&
        arduino.readyState === WebSocket.OPEN
    }
  };

  // 測定中または直近の測定状況
  if (measuring !== null) {
    state.measuring = {
      name: measuring.name,
      step: measuring.step,
      connected: measuring.connected
    };
  }

  // プレイヤー用の情報
  if (type === "player") {
    const player = players.find((p) => p.id === playerId);

    state.you = {
      id: player ? player.id : null,
      status: player ? player.status : "unregistered"
    };
  }

  // 管理者用の情報
  if (type === "admin") {
    state.playerUrl = getPlayerUrl();

    // 結果は、結果発表のときだけ管理者に送る
    if (round.phase === "result") {
      state.results = createResults();
    }
  }

  return state;
}

// 全ブラウザへ最新状態を送信する
function broadcastState() {
  for (const ws of getClients(playerWss)) {
    sendJson(ws, createState("player", ws.playerId));
  }

  for (const ws of getClients(adminWss)) {
    sendJson(ws, createState("admin"));
  }
}

// --------------------------------------------------
// Arduinoへの送信
// --------------------------------------------------

function sendToArduino(data) {
  if (arduino && arduino.readyState === WebSocket.OPEN) {
    sendJson(arduino, data);
  }
}

// --------------------------------------------------
// プレイヤーの測定開始
// --------------------------------------------------

function startPlayer(ws, message) {
  // ラウンド開始前・結果発表後は受付しない
  if (round.phase !== "playing") return;

  // すでに誰かが測定中なら受付しない
  if (activePlayer !== null) return;

  // 同じ接続からの二重登録を防ぐ
  if (ws.playerId !== null && ws.playerId !== undefined) {
    const existing = players.find((p) => p.id === ws.playerId);
    if (existing && existing.status !== "invalid") return;
  }

  const player = {
    id: nextPlayerId++,
    name: typeof message.name === "string" ? message.name : "",
    status: "measuring",
    connected: true,
    rgb: null,
    mse: null
  };

  players.push(player);

  ws.playerId = player.id;
  activePlayer = player;

  measuring = {
    name: player.name,
    step: "black",
    connected: true
  };

  // Arduinoに測定開始を通知
  sendToArduino({ type: "start" });

  broadcastState();
}

// --------------------------------------------------
// プレイヤーの再接続
// --------------------------------------------------

function reconnectPlayer(ws, rawPlayerId) {
  // 文字列で届いても同じ番号として扱えるよう、数値に変換する
  const playerId = Number(rawPlayerId);

  if (
    rawPlayerId === null ||
    rawPlayerId === undefined ||
    !Number.isInteger(playerId)
  ) {
    ws.playerId = null;
    return;
  }

  const player = players.find((p) => p.id === playerId);

  if (!player) {
    ws.playerId = null;
    return;
  }

  ws.playerId = player.id;
  player.connected = true;

  if (activePlayer && activePlayer.id === player.id) {
    if (measuring) {
      measuring.connected = true;
    }
  }

  broadcastState();

  // 測定中にArduinoが再接続していた場合も、
  // Arduino側の校正を最初からやり直す
}

// --------------------------------------------------
// 管理者の操作
// --------------------------------------------------

function handleAdminMessage(message) {
  switch (message.type) {

    // お手本の色を決定
    case "decide_color": {
      if (round.phase !== "idle") return;

      round.colorCode = getRandomColor();
      round.phase = "playing";

      broadcastState();
      break;
    }

    // 結果発表
    case "reveal": {
      if (round.phase !== "playing") return;

      // 測定中のプレイヤーがいる場合は発表しない
      if (activePlayer !== null) return;

      round.phase = "result";

      broadcastState();
      break;
    }

    // 次のラウンド
    case "next_round": {
      if (round.phase !== "result") return;

      sendToArduino({ type: "stop" });

      round = {
        phase: "idle",
        colorCode: null
      };

      players = [];
      activePlayer = null;
      measuring = null;

      // nextPlayerIdはリセットしない。
      // 古いブラウザに残ったplayerIdとの衝突を防ぐ。

      broadcastState();
      break;
    }

    // 測定中のプレイヤーを無効にする
    case "invalidate": {
      if (activePlayer === null) return;

      activePlayer.status = "invalid";
      activePlayer = null;
      measuring = null;

      sendToArduino({ type: "stop" });

      broadcastState();
      break;
    }
  }
}

// --------------------------------------------------
// Arduinoからのメッセージ
// --------------------------------------------------

function handleArduinoMessage(message) {
  // 測定中のプレイヤーがいない場合は破棄
  if (activePlayer === null) return;

  if (round.phase !== "playing") return;

  switch (message.type) {

    // 黒・白の校正
    case "calib": {
      if (message.phase !== "black" && message.phase !== "white") {
        return;
      }

      // phaseは「記録した色」。次にやる手順を、状態として表示する
      //   black(黒を記録) → white(白の補正値測定中)
      //   white(白を記録) → measure(測定中)
      if (measuring) {
        measuring.step = message.phase === "black" ? "white" : "measure";
      }

      broadcastState();
      break;
    }

    // 色の測定
    case "measure": {
      // 黒と白の校正が終わった「測定中」の状態でなければ捨てる
      if (!measuring || measuring.step !== "measure") return;

      const { r, g, b } = message;

      // RGB値の形式を確認
      if (
        !Number.isInteger(r) ||
        !Number.isInteger(g) ||
        !Number.isInteger(b) ||
        r < 0 || r > 255 ||
        g < 0 || g > 255 ||
        b < 0 || b > 255
      ) {
        return;
      }

      // お手本のRGB値
      const target = hexToRgb(round.colorCode);

      // 測定したRGB値
      const measured = { r, g, b };

      // MSEを計算
      const mse = calculateMSE(target, measured);

      // プレイヤー情報を更新
      activePlayer.rgb = measured;
      activePlayer.mse = mse;
      activePlayer.status = "done";

      // 測定完了
      activePlayer = null;

      if (measuring) {
        measuring.step = "done";
      }

      sendToArduino({ type: "stop" });

      broadcastState();
      break;
    }
  }
}

// --------------------------------------------------
// プレイヤー接続
// --------------------------------------------------

playerWss.on("connection", (ws) => {
  ws.playerId = null;
  ws.isAlive = true;

  ws.on("error", (error) => {
    console.error("プレイヤー接続のエラー:", error.message);
  });

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (data) => {
    let message;

    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (!message || typeof message.type !== "string") return;

    switch (message.type) {
      case "hello":
        reconnectPlayer(ws, message.playerId);
        sendJson(ws, createState("player", ws.playerId));
        break;

      case "start":
        startPlayer(ws, message);
        break;
    }
  });

  ws.on("close", () => {
    if (ws.playerId === null) return;

    const player = players.find((p) => p.id === ws.playerId);

    if (player) {
      player.connected = false;

      if (activePlayer && activePlayer.id === player.id) {
        if (measuring) {
          measuring.connected = false;
        }
      }

      broadcastState();
    }
  });

  sendJson(ws, createState("player"));
});

// --------------------------------------------------
// 管理者接続
// --------------------------------------------------

adminWss.on("connection", (ws) => {
  ws.isAlive = true;

  ws.on("error", (error) => {
    console.error("管理者接続のエラー:", error.message);
  });

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (data) => {
    let message;

    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (!message || typeof message.type !== "string") return;

    if (message.type === "hello") {
      sendJson(ws, createState("admin"));
      return;
    }

    handleAdminMessage(message);
  });

  sendJson(ws, createState("admin"));
});

// --------------------------------------------------
// Arduino接続
// --------------------------------------------------

arduinoWss.on("connection", (ws) => {
  // 新しいArduino接続を採用し、古い接続を切断
  if (arduino && arduino !== ws) {
    arduino.terminate();
  }

  arduino = ws;
  ws.isAlive = true;

  ws.on("error", (error) => {
    console.error("Arduino接続のエラー:", error.message);
  });

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (data) => {
    let message;

    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (!message || typeof message.type !== "string") return;

    handleArduinoMessage(message);
  });

  ws.on("close", () => {
    // 古い接続のcloseイベントで新しい接続を消さない
    if (arduino === ws) {
      arduino = null;

      if (activePlayer && measuring) {
        // Arduinoの切断自体は測定中プレイヤーを解除しない
      }

      broadcastState();
    }
  });

  // 測定中にArduinoが再接続した場合は、校正値が失われているので黒の校正からやり直す
  if (activePlayer !== null && round.phase === "playing") {
    if (measuring) {
      measuring.step = "black";
    }

    sendToArduino({ type: "start" });
  }

  broadcastState();
});

// --------------------------------------------------
// WebSocketの接続確認（15秒ごと）
// --------------------------------------------------

const allWss = [playerWss, adminWss, arduinoWss];

setInterval(() => {
  for (const wss of allWss) {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }

      ws.isAlive = false;

      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }
  }
}, 15000);

// --------------------------------------------------
// サーバー起動
// --------------------------------------------------

server.listen(PORT, "0.0.0.0", () => {
  console.log("------------------------------------");
  console.log("Prism Chaser server started!");
  console.log("------------------------------------");
  console.log(`Local player URL: http://localhost:${PORT}/`);
  console.log(`Local admin URL : http://localhost:${PORT}/admin`);
  console.log("");

  const addresses = getIPv4Addresses();

  if (addresses.length > 0) {
    console.log("Player URLs:");
    for (const address of addresses) {
      console.log(`  http://${address}:${PORT}/`);
    }

    console.log("");
    console.log("Admin URLs:");
    for (const address of addresses) {
      console.log(`  http://${address}:${PORT}/admin`);
    }
  } else {
    console.log("No network IPv4 address was found.");
  }

  console.log("------------------------------------");
});
