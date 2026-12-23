"use strict";

/* ==============================
   Prism Chaser - Admin Script
   ============================== */

// WebSocket接続
const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
const wsUrl = `${wsProtocol}//${location.host}/ws/admin`;

let socket = null;
let reconnectTimer = null;

// 現在のゲーム状態
let currentState = null;

// HTML要素
const elements = {
  playerUrl: document.getElementById("player-url"),

  serverStatus: document.getElementById("server-status"),
  arduinoStatus: document.getElementById("arduino-status"),

  targetColor: document.getElementById("target-color"),
  targetCode: document.getElementById("target-code"),
  decideColorButton: document.getElementById("decide-color-button"),
  roundStatus: document.getElementById("round-status"),

  measuringPlayer: document.getElementById("measuring-player"),
  measuringStep: document.getElementById("measuring-step"),
  measuringConnection: document.getElementById("measuring-connection"),
  invalidateButton: document.getElementById("invalidate-button"),

  revealButton: document.getElementById("reveal-button"),
  resultsArea: document.getElementById("results-area"),
  resultsBody: document.getElementById("results-body"),
  nextRoundButton: document.getElementById("next-round-button"),

  connectionStatus: document.getElementById("connection-status")
};


// ==============================
// 初期設定
// ==============================

function initialize() {
  // WebSocket接続(プレイヤー用のURLは、サーバーから状態が届いたときに表示する)
  connectWebSocket();
}


// ==============================
// プレイヤー用URLの表示
// ==============================

function updatePlayerUrl(playerUrl) {
  // サーバーからURLが届かないときは、今開いているアドレスで代用する
  const url = playerUrl ?? `${location.origin}/`;

  elements.playerUrl.href = url;
  elements.playerUrl.textContent = url;
}


// ==============================
// WebSocket接続
// ==============================

function connectWebSocket() {
  if (
    socket &&
    (socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  socket = new WebSocket(wsUrl);

  socket.addEventListener("open", () => {
    console.log("管理者画面がサーバーに接続しました。");

    updateServerStatus(true);

    // 管理者として接続したことを通知
    sendMessage({
      type: "hello",
      role: "admin"
    });
  });

  socket.addEventListener("message", (event) => {
    try {
      const message = JSON.parse(event.data);

      if (message.type === "state") {
        const state = message.state ?? message;
        updateGameState(state);
      }
    } catch (error) {
      console.error("受信データの解析に失敗しました。", error);
    }
  });

  socket.addEventListener("close", () => {
    console.log("サーバーとの接続が切れました。");

    updateServerStatus(false);

    // サーバーと切れている間は、Arduinoの状態も分からない
    elements.arduinoStatus.textContent = "不明";
    elements.arduinoStatus.style.color = "#888";

    clearTimeout(reconnectTimer);

    // 5秒後に再接続
    reconnectTimer = setTimeout(connectWebSocket, 5000);
  });

  socket.addEventListener("error", (error) => {
    console.error("WebSocketエラー:", error);
    updateServerStatus(false);
  });
}


// ==============================
// サーバーへのメッセージ送信
// ==============================

function sendMessage(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    alert("サーバーに接続されていません。");
    return false;
  }

  socket.send(JSON.stringify(message));
  return true;
}


// ==============================
// 接続状態の表示
// ==============================

function updateServerStatus(connected) {
  elements.serverStatus.textContent =
    connected ? "接続中" : "未接続";

  elements.serverStatus.style.color =
    connected ? "#26965c" : "#d45b5b";

  elements.connectionStatus.textContent =
    connected ? "サーバー接続中" : "サーバー接続待ち...";
}


// ==============================
// ゲーム状態の更新
// ==============================

function updateGameState(state) {
  currentState = state;

  const round = state.round ?? {};
  const arduino = state.arduino ?? {};
  const measuring = state.measuring ?? null;

  // 各情報を更新
  updatePlayerUrl(state.playerUrl);
  updateArduinoStatus(arduino.connected);
  updateTargetColor(round.colorCode);
  updateRoundStatus(round.phase);
  updateMeasuringStatus(measuring);
  updateResults(state.results, round.phase);

  // ボタンの有効・無効を更新
  updateButtons(round.phase, measuring);
}


// ==============================
// Arduinoの接続状態
// ==============================

function updateArduinoStatus(connected) {
  if (connected) {
    elements.arduinoStatus.textContent = "接続中";
    elements.arduinoStatus.style.color = "#26965c";
  } else {
    elements.arduinoStatus.textContent = "未接続";
    elements.arduinoStatus.style.color = "#d45b5b";
  }
}


// ==============================
// お手本色の表示
// ==============================

function updateTargetColor(colorCode) {
  if (!colorCode) {
    elements.targetColor.style.backgroundColor = "#eeeeee";
    elements.targetCode.textContent = "未決定";
    return;
  }

  const normalizedCode = colorCode.startsWith("#")
    ? colorCode
    : `#${colorCode}`;

  elements.targetColor.style.backgroundColor = normalizedCode;
  elements.targetCode.textContent = normalizedCode.toUpperCase();
}


// ==============================
// ラウンドの状態表示
// ==============================

function updateRoundStatus(phase) {
  switch (phase) {
    case "idle":
      elements.roundStatus.textContent =
        "お手本色がまだ決定されていません。";
      break;

    case "playing":
      elements.roundStatus.textContent =
        "ゲーム進行中です。";
      break;

    case "result":
      elements.roundStatus.textContent =
        "結果発表済みです。";
      break;

    default:
      elements.roundStatus.textContent =
        "ゲームの状態を確認しています...";
      break;
  }
}


// ==============================
// 測定状況の表示
// ==============================

function updateMeasuringStatus(measuring) {
  if (!measuring) {
    elements.measuringPlayer.textContent =
      "現在、測定中のプレイヤーはいません。";

    elements.measuringStep.textContent =
      "測定状況：待機中";

    elements.measuringConnection.textContent =
      "プレイヤー接続：-";

    return;
  }

  elements.measuringPlayer.textContent =
    `プレイヤー：${measuring.name ? measuring.name : "名前未入力"}`;

  // 測定ステップ
  const stepNames = {
    black: "黒の補正値測定中",
    white: "白の補正値測定中",
    measure: "測定中",
    done: "測定完了"
  };

  elements.measuringStep.textContent =
    `測定状況：${stepNames[measuring.step] ?? "確認中"}`;

  // プレイヤーの接続状態
  if (measuring.connected === true) {
    elements.measuringConnection.textContent =
      "プレイヤー接続：接続中";
  } else if (measuring.connected === false) {
    elements.measuringConnection.textContent =
      "プレイヤー接続：接続切れ";
  } else {
    elements.measuringConnection.textContent =
      "プレイヤー接続：不明";
  }
}


// ==============================
// ボタンの有効・無効
// ==============================

function updateButtons(phase, measuring) {
  const isMeasuring =
    measuring !== null &&
    measuring.step !== "done";

  // お手本色の決定
  elements.decideColorButton.disabled =
    phase !== "idle";

  // 測定の無効化
  elements.invalidateButton.disabled =
    phase !== "playing" || !isMeasuring;

  // 結果発表
  elements.revealButton.disabled =
    phase !== "playing" || isMeasuring;

  // 次のラウンド
  elements.nextRoundButton.disabled =
    phase !== "result";
}


// ==============================
// 結果の表示
// ==============================

function updateResults(results, phase) {
  if (phase !== "result") {
    elements.resultsArea.classList.add("hidden");
    return;
  }

  elements.resultsArea.classList.remove("hidden");

  // 以前の結果を消去
  elements.resultsBody.replaceChildren();

  if (!Array.isArray(results) || results.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 3;
    cell.textContent = "結果がありません。";

    row.appendChild(cell);
    elements.resultsBody.appendChild(row);

    return;
  }

  // 結果を表に追加
  results.forEach((result) => {
    const row = document.createElement("tr");

    const rankCell = document.createElement("td");
    const nameCell = document.createElement("td");
    const mseCell = document.createElement("td");

    rankCell.textContent = `${result.rank}位`;
    nameCell.textContent = result.name ? result.name : "（未入力）";
    mseCell.textContent =
      Number(result.mse).toFixed(2);

    row.appendChild(rankCell);
    row.appendChild(nameCell);
    row.appendChild(mseCell);

    elements.resultsBody.appendChild(row);
  });
}


// ==============================
// お手本色決定ボタン
// ==============================

elements.decideColorButton.addEventListener("click", () => {
  if (!currentState || currentState.round?.phase !== "idle") {
    return;
  }

  const confirmed = confirm(
    "お手本色を決定しますか？"
  );

  if (!confirmed) return;

  sendMessage({
    type: "decide_color"
  });
});


// ==============================
// 測定無効化ボタン
// ==============================

elements.invalidateButton.addEventListener("click", () => {
  if (!currentState) return;

  const confirmed = confirm(
    "現在のプレイヤーの測定を無効にしますか？"
  );

  if (!confirmed) return;

  sendMessage({
    type: "invalidate"
  });
});


// ==============================
// 結果発表ボタン
// ==============================

elements.revealButton.addEventListener("click", () => {
  if (!currentState) return;

  const confirmed = confirm(
    "結果を発表しますか？\n発表後は現在のラウンドに戻れません。"
  );

  if (!confirmed) return;

  sendMessage({
    type: "reveal"
  });
});


// ==============================
// 次のラウンドボタン
// ==============================

elements.nextRoundButton.addEventListener("click", () => {
  if (!currentState || currentState.round?.phase !== "result") {
    return;
  }

  const confirmed = confirm(
    "次の色で勝負を開始しますか？"
  );

  if (!confirmed) return;

  sendMessage({
    type: "next_round"
  });
});


// ==============================
// 初期化
// ==============================

document.addEventListener("DOMContentLoaded", initialize);
