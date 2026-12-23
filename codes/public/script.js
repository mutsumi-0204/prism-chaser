"use strict";

/* ==============================
   Prism Chaser - Player Script
   ============================== */

// WebSocket接続
const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
const wsUrl = `${wsProtocol}//${location.host}/ws/player`;

let socket = null;
let reconnectTimer = null;

// プレイヤーの内部識別番号をブラウザに保存(再接続のときに同じ人として復帰するため)
const PLAYER_ID_KEY = "prismChaserPlayerId";

function loadPlayerId() {
  const saved = localStorage.getItem(PLAYER_ID_KEY);

  if (saved === null) return null;

  // localStorageは文字列で保存されるため、数値に戻す
  const id = Number(saved);

  return Number.isInteger(id) ? id : null;
}

let playerId = loadPlayerId();

// 現在のゲーム状態
let currentState = null;

// HTML要素
const elements = {
  waitingScreen: document.getElementById("waiting-screen"),
  waitingTitle: document.getElementById("waiting-title"),
  waitingText: document.getElementById("waiting-text"),
  gameScreen: document.getElementById("game-screen"),

  targetColor: document.getElementById("target-color"),
  targetCode: document.getElementById("target-code"),

  playerName: document.getElementById("player-name"),
  startButton: document.getElementById("start-button"),

  playerArea: document.getElementById("player-area"),
  busyMessage: document.getElementById("busy-message"),
  measuringArea: document.getElementById("measuring-area"),
  measuringMessage: document.getElementById("measuring-message"),
  doneArea: document.getElementById("done-area"),
  invalidArea: document.getElementById("invalid-area"),

  rejoinButton: document.getElementById("rejoin-button"),

  connectionStatus: document.getElementById("connection-status")
};


// ==============================
// 画面表示の共通処理
// ==============================

// HTMLのhidden属性とclass="hidden"のどちらで隠れていても、表示・非表示を切り替えられるようにする
function showElement(element) {
  if (!element) return;

  element.hidden = false;
  element.classList.remove("hidden");
}

function hideElement(element) {
  if (!element) return;

  element.hidden = true;
  element.classList.add("hidden");
}

function showOnlyScreen(screen) {
  [elements.waitingScreen, elements.gameScreen].forEach(hideElement);
  showElement(screen);
}

// 待機画面(お手本の色の決定前、結果発表中に参加していない人向け)
function showWaiting(title, text) {
  elements.waitingTitle.textContent = title;
  elements.waitingText.textContent = text;

  showOnlyScreen(elements.waitingScreen);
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

    // 接続時に、保存している内部識別番号を送る(同じプレイヤーとして復帰するため)
    sendQuietly({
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

// スマートフォンの画面ロックなどから復帰したときは、5秒待たずにすぐ再接続する
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;

  if (!socket || socket.readyState === WebSocket.CLOSED) {
    clearTimeout(reconnectTimer);
    connectWebSocket();
    return;
  }

  // 接続が残っているように見えても、最新の状態を受け取り直す
  if (socket.readyState === WebSocket.OPEN) {
    sendQuietly({
      type: "hello",
      role: "player",
      playerId: playerId
    });
  }
});


// ==============================
// サーバーへのメッセージ送信
// ==============================

// 操作に対する送信(失敗したときは知らせる)
function sendMessage(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    alert("サーバーに接続されていません。接続を確認してください。");
    return false;
  }

  socket.send(JSON.stringify(message));
  return true;
}

// 自動の送信(失敗しても知らせない)
function sendQuietly(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;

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

  // 内部識別番号を保存
  if (Number.isInteger(you.id)) {
    playerId = you.id;
    localStorage.setItem(PLAYER_ID_KEY, String(playerId));
  }

  // お手本色の表示
  updateTargetColor(round.colorCode);

  // お手本の色の決定前
  if (round.phase === "idle" || !round.phase) {
    showWaiting(
      "お手本の色が決まるまでお待ちください",
      "管理者がお手本の色を決定すると、ゲームが始まります。"
    );
    return;
  }

  // 結果発表中(結果は管理者の画面にだけ表示する)
  if (round.phase === "result") {
    if (you.status === "done") {
      showOnlyScreen(elements.gameScreen);
      showPlayerStatus("done");
    } else {
      // 測定していない人(未参加・無効)は、参加の受付が締め切られている
      showWaiting(
        "次の色が決まるまでお待ちください",
        "結果は管理者の画面で発表されます。"
      );
    }
    return;
  }

  // ゲーム中: 自分の状態に応じて表示する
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
      // 参加前
      showElement(elements.playerArea);
      updateJoinArea(measuring);
      break;
  }
}


// ==============================
// 参加前の表示(他の人が測定中のときは測定開始を押せない)
// ==============================

function updateJoinArea(measuring) {
  // 測定完了(step: "done")の人が残っているだけなら、測定中ではない
  const someoneMeasuring =
    measuring !== null &&
    measuring.step !== "done";

  // 名前入力欄と測定開始ボタンは、前のラウンドで無効にしたままにならないよう、毎回戻す
  elements.playerName.disabled = false;
  elements.startButton.disabled = someoneMeasuring;

  if (someoneMeasuring) {
    const name = measuring.name ? measuring.name : "名前未入力";

    elements.busyMessage.textContent =
      `${name} さんが測定中です。順番をお待ちください。`;

    showElement(elements.busyMessage);
  } else {
    hideElement(elements.busyMessage);
  }
}


// ==============================
// 測定状況の表示
// ==============================

function updateMeasuringMessage(measuring) {
  if (!elements.measuringMessage) return;

  if (!measuring) {
    elements.measuringMessage.textContent = "測定の準備をしています...";
    return;
  }

  if (measuring.connected === false) {
    elements.measuringMessage.textContent =
      "接続が切れました。復旧をお待ちください。";
    return;
  }

  // 仕様書の状態名に合わせる
  const stepNames = {
    black: "黒の補正値測定中",
    white: "白の補正値測定中",
    measure: "測定中",
    done: "測定完了"
  };

  elements.measuringMessage.textContent =
    stepNames[measuring.step] ?? "測定の準備をしています...";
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

    const name = elements.playerName.value.trim();

    if (currentState.round?.phase !== "playing") {
      alert("現在は測定を開始できません。");
      return;
    }

    if (currentState.you?.status !== "unregistered") {
      alert("現在の状態では測定を開始できません。");
      return;
    }

    // 名前をサーバーへ送信(名前は空でもよい)
    const sent = sendMessage({
      type: "start",
      name: name
    });

    if (sent) {
      // 二重に押されないよう、サーバーから状態が届くまで無効にする
      // (参加前の表示に戻るときは、updateJoinAreaが元に戻す)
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

    // 保存している内部識別番号を削除して、新しいプレイヤーとして接続し直す
    localStorage.removeItem(PLAYER_ID_KEY);
    playerId = null;

    location.reload();
  });
}


// ==============================
// 初期化
// ==============================

document.addEventListener("DOMContentLoaded", () => {
  connectWebSocket();
});
