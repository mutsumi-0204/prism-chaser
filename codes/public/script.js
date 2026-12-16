"use strict";

/* ==============================
   Prism Chaser - Player Script
   ============================== */

// WebSocket接続
const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
const wsUrl = `${wsProtocol}//${location.host}/ws/player`;

let socket = null;
let reconnectTimer = null;

// プレイヤーIDをブラウザに保存
const PLAYER_ID_KEY = "prismChaserPlayerId";
let playerId = localStorage.getItem(PLAYER_ID_KEY);

// 現在のゲーム状態
let currentState = null;

// HTML要素
const elements = {
  waitingScreen: document.getElementById("waiting-screen"),
  gameScreen: document.getElementById("game-screen"),
  otherPlayerScreen: document.getElementById("other-player-screen"),
  resultScreen: document.getElementById("result-screen"),

  targetColor: document.getElementById("target-color"),
  targetCode: document.getElementById("target-code"),

  playerName: document.getElementById("player-name"),
  startButton: document.getElementById("start-button"),

  playerArea: document.getElementById("player-area"),
  measuringArea: document.getElementById("measuring-area"),
  measuringMessage: document.getElementById("measuring-message"),
  doneArea: document.getElementById("done-area"),
  invalidArea: document.getElementById("invalid-area"),

  rejoinButton: document.getElementById("rejoin-button"),
  activePlayerMessage: document.getElementById("active-player-message"),

  connectionStatus: document.getElementById("connection-status")
};


// ==============================
// 画面表示の共通処理
// ==============================

function showElement(element) {
  if (element) {
    element.classList.remove("hidden");
  }
}

function hideElement(element) {
  if (element) {
    element.classList.add("hidden");
  }
}

function showOnlyScreen(screen) {
  const screens = [
    elements.waitingScreen,
    elements.gameScreen,
    elements.otherPlayerScreen,
    elements.resultScreen
  ];

  screens.forEach(hideElement);
  showElement(screen);
}

function updateConnectionStatus(connected) {
  if (!elements.connectionStatus) return;

  if (connected) {
    elements.connectionStatus.textContent = "サーバー接続中";
    elements.connectionStatus.style.color = "#26965c";
  } else {
    elements.connectionStatus.textContent = "サーバー接続待ち...";
    elements.connectionStatus.style.color = "#d45b5b";
  }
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
    console.log("サーバーに接続しました。");
    updateConnectionStatus(true);

    // 接続時にプレイヤー情報を送信
    sendMessage({
      type: "hello",
      role: "player",
      playerId: playerId
    });
  });

  socket.addEventListener("message", (event) => {
    try {
      const message = JSON.parse(event.data);

      if (message.type === "state") {
        // サーバーから最新のゲーム状態を受信
        const state = message.state ?? message;
        updateGameState(state);
      }
    } catch (error) {
      console.error("受信データの解析に失敗しました。", error);
    }
  });

  socket.addEventListener("close", () => {
    console.log("サーバーとの接続が切れました。");
    updateConnectionStatus(false);

    // 5秒後に再接続
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectWebSocket, 5000);
  });

  socket.addEventListener("error", (error) => {
    console.error("WebSocketエラー:", error);
    updateConnectionStatus(false);
  });
}


// ==============================
// サーバーへのメッセージ送信
// ==============================

function sendMessage(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    alert("サーバーに接続されていません。接続を確認してください。");
    return false;
  }

  socket.send(JSON.stringify(message));
  return true;
}


// ==============================
// ゲーム状態の更新
// ==============================

function updateGameState(state) {
  currentState = state;

  const round = state.round ?? {};
  const measuring = state.measuring ?? null;
  const you = state.you ?? {};

  // プレイヤーIDを保存
  if (you.id) {
    playerId = you.id;
    localStorage.setItem(PLAYER_ID_KEY, playerId);
  }

  // お手本色の表示
  updateTargetColor(round.colorCode);

  // ラウンドの状態に応じて画面を切り替える
  if (round.phase === "idle") {
    showOnlyScreen(elements.waitingScreen);
    return;
  }

  if (round.phase === "result") {
    if (you.status === "done") {
      showOnlyScreen(elements.gameScreen);
      showPlayerStatus("done");
    } else {
      showOnlyScreen(elements.waitingScreen);
    }
    return;
  }

  if (round.phase !== "playing") {
    showOnlyScreen(elements.waitingScreen);
    return;
  }

  // 他のプレイヤーが測定中の場合
  if (you.status === "unregistered") {
    if (measuring && measuring.name) {
      showOnlyScreen(elements.otherPlayerScreen);

      if (elements.activePlayerMessage) {
        elements.activePlayerMessage.textContent =
          `${measuring.name} さんが測定中です。順番をお待ちください。`;
      }
    } else {
      showOnlyScreen(elements.gameScreen);
      showPlayerStatus("unregistered");
    }

    return;
  }

  // 自分の状態に応じた表示
  showOnlyScreen(elements.gameScreen);
  showPlayerStatus(you.status, measuring);
}


// ==============================
// お手本色の表示
// ==============================

function updateTargetColor(colorCode) {
  if (!colorCode) return;

  const normalizedCode = colorCode.startsWith("#")
    ? colorCode
    : `#${colorCode}`;

  if (elements.targetColor) {
    elements.targetColor.style.backgroundColor = normalizedCode;
  }

  if (elements.targetCode) {
    elements.targetCode.textContent = normalizedCode.toUpperCase();
  }
}


// ==============================
// プレイヤーの状態に応じた表示
// ==============================

function showPlayerStatus(status, measuring = null) {
  hideElement(elements.playerArea);
  hideElement(elements.measuringArea);
  hideElement(elements.doneArea);
  hideElement(elements.invalidArea);

  switch (status) {
    case "unregistered":
      showElement(elements.playerArea);

      if (elements.startButton) {
        elements.startButton.disabled = false;
      }

      break;

    case "measuring":
      showElement(elements.measuringArea);
      updateMeasuringMessage(measuring);
      break;

    case "done":
      showElement(elements.doneArea);
      break;

    case "invalid":
      showElement(elements.invalidArea);
      break;

    default:
      showElement(elements.playerArea);
      break;
  }
}


// ==============================
// 測定状況の表示
// ==============================

function updateMeasuringMessage(measuring) {
  if (!elements.measuringMessage) return;

  if (!measuring) {
    elements.measuringMessage.textContent =
      "カラーセンサーの準備をしています...";
    return;
  }

  if (measuring.connected === false) {
    elements.measuringMessage.textContent =
      "接続が切れました。復旧をお待ちください。";
    return;
  }

  switch (measuring.step) {
    case "black":
      elements.measuringMessage.textContent =
        "黒色の基準値を調整しています...";
      break;

    case "white":
      elements.measuringMessage.textContent =
        "白色の基準値を調整しています...";
      break;

    case "measure":
      elements.measuringMessage.textContent =
        "色を読み取っています...";
      break;

    case "done":
      elements.measuringMessage.textContent =
        "測定が完了しました！";
      break;

    default:
      elements.measuringMessage.textContent =
        "カラーセンサーの準備をしています...";
      break;
  }
}


// ==============================
// 測定開始ボタン
// ==============================

if (elements.startButton) {
  elements.startButton.addEventListener("click", () => {
    if (!currentState) {
      alert("ゲームの状態を取得できていません。");
      return;
    }

    const name = elements.playerName.value;

    if (currentState.round?.phase !== "playing") {
      alert("現在は測定を開始できません。");
      return;
    }

    if (currentState.you?.status !== "unregistered") {
      alert("現在の状態では測定を開始できません。");
      return;
    }

    // 名前をサーバーへ送信
    const sent = sendMessage({
      type: "start",
      name: name
    });

    if (sent) {
      elements.startButton.disabled = true;
      elements.playerName.disabled = true;
    }
  });
}


// ==============================
// 無効化後の再参加
// ==============================

if (elements.rejoinButton) {
  elements.rejoinButton.addEventListener("click", () => {
    const confirmed = confirm(
      "再参加しますか？名前を入力し直して測定を開始できます。"
    );

    if (!confirmed) return;

    // 保存しているプレイヤーIDを削除
    localStorage.removeItem(PLAYER_ID_KEY);
    playerId = null;

    // 古い接続を閉じ、新しいプレイヤーとして接続し直す
    if (socket) {
      socket.close();
    }

    location.reload();
  });
}


// ==============================
// 初期化
// ==============================

document.addEventListener("DOMContentLoaded", () => {
  connectWebSocket();
});
