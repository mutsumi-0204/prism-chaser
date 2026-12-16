#include <Arduino.h>
#include <WiFiS3.h>
#include <ArduinoHttpClient.h>

#include "secrets.h"
#include "model_parameters_csr.h"

// ==============================
// 基本設定
// ==============================

// RGB LED点灯時間
#define RGB_FLASH_DELAY 200

// ピン割り当て
#define PIN_IN A0
#define LED_R_PIN 8
#define LED_G_PIN 6
#define LED_B_PIN 7
#define BUTTON_MEASURE_PIN 3
#define BUTTON_CALIB_PIN 2

// ニューラルネットワークの構造
#define INPUT_SIZE 3
#define HIDDEN_SIZE1 200
#define HIDDEN_SIZE2 200
#define OUTPUT_SIZE 3

// 再接続間隔
const unsigned long RECONNECT_INTERVAL = 5000;

// ボタンのチャタリング対策
const unsigned long DEBOUNCE_INTERVAL = 200;


// ==============================
// Wi-Fi / WebSocket
// ==============================

WiFiClient wifiClient;

WebSocketClient webSocket(
  wifiClient,
  SERVER_ADDRESS,
  SERVER_PORT
);

bool websocketConnected = false;
unsigned long lastReconnectAttempt = 0;


// ==============================
// ボタン割り込み
// ==============================

volatile bool measureButtonPressed = false;
volatile bool calibButtonPressed = false;

unsigned long lastButtonPress = 0;


// ==============================
// 測定状態
// ==============================

bool measurementActive = false;
bool blackCalibrated = false;
bool whiteCalibrated = false;
bool measurementSent = false;

// 校正段階
// 0: 黒の校正待ち
// 1: 白の校正待ち
// 2: 校正完了
int calibrationPhase = 0;


// ==============================
// RGB測定・補正用変数
// ==============================

float rgb[3] = {0, 0, 0};

float RGBInput[3] = {0, 0, 0};
float RGBOutput[3] = {0, 0, 0};

float r_min = 0;
float g_min = 0;
float b_min = 0;

float r_max = 512;
float g_max = 512;
float b_max = 512;


// ==============================
// 割り込み処理
// ==============================

void measureButtonISR() {
  measureButtonPressed = true;
}

void calibButtonISR() {
  calibButtonPressed = true;
}


// ==============================
// RGBセンサー読み取り
// ==============================

void readColorSensor() {

  // 赤
  analogWrite(LED_R_PIN, 255);
  analogWrite(LED_G_PIN, 0);
  analogWrite(LED_B_PIN, 0);

  delay(RGB_FLASH_DELAY);
  rgb[0] = analogRead(PIN_IN);


  // 緑
  analogWrite(LED_R_PIN, 0);
  analogWrite(LED_G_PIN, 255);
  analogWrite(LED_B_PIN, 0);

  delay(RGB_FLASH_DELAY);
  rgb[1] = analogRead(PIN_IN);


  // 青
  analogWrite(LED_R_PIN, 0);
  analogWrite(LED_G_PIN, 0);
  analogWrite(LED_B_PIN, 255);

  delay(RGB_FLASH_DELAY);
  rgb[2] = analogRead(PIN_IN);


  // LEDを消灯
  analogWrite(LED_R_PIN, 0);
  analogWrite(LED_G_PIN, 0);
  analogWrite(LED_B_PIN, 0);
}


// ==============================
// ReLU
// ==============================

float relu(float x) {
  return (x > 0) ? x : 0;
}


// ==============================
// ニューラルネットワーク推論
// CSR形式
// ==============================

void predict(
  float input[INPUT_SIZE],
  float output[OUTPUT_SIZE]
) {

  float layer1[HIDDEN_SIZE1] = {0};
  float layer2[HIDDEN_SIZE2] = {0};


  // Layer 1
  for (int i = 0; i < HIDDEN_SIZE1; i++) {

    float sum = bias_1[i];

    for (
      int k = weight_1_indptr[i];
      k < weight_1_indptr[i + 1];
      k++
    ) {
      sum +=
        weight_1_data[k] *
        input[weight_1_indices[k]];
    }

    layer1[i] = relu(sum);
  }


  // Layer 2
  for (int i = 0; i < HIDDEN_SIZE2; i++) {

    float sum = bias_2[i];

    for (
      int k = weight_2_indptr[i];
      k < weight_2_indptr[i + 1];
      k++
    ) {
      sum +=
        weight_2_data[k] *
        layer1[weight_2_indices[k]];
    }

    layer2[i] = relu(sum);
  }


  // Layer 3
  for (int i = 0; i < OUTPUT_SIZE; i++) {

    float sum = bias_3[i];

    for (
      int k = weight_3_indptr[i];
      k < weight_3_indptr[i + 1];
      k++
    ) {
      sum +=
        weight_3_data[k] *
        layer2[weight_3_indices[k]];
    }

    output[i] = sum;
  }
}


// ==============================
// 測定値の補正
// ==============================

bool readAndProcess() {

  readColorSensor();

  // 黒・白の校正値を使って正規化
  if (
    r_max <= 0 ||
    g_max <= 0 ||
    b_max <= 0
  ) {
    return false;
  }

  RGBInput[0] =
    (rgb[0] - r_min) / r_max;

  RGBInput[1] =
    (rgb[1] - g_min) / g_max;

  RGBInput[2] =
    (rgb[2] - b_min) / b_max;


  // ニューラルネットワークで補正
  predict(RGBInput, RGBOutput);


  // 0～255に変換・クリッピング
  for (int i = 0; i < OUTPUT_SIZE; i++) {

    RGBOutput[i] =
      constrain(RGBOutput[i] * 255.0f, 0.0f, 255.0f);
  }

  return true;
}


// ==============================
// WebSocketメッセージ送信
// ==============================

bool sendWebSocketMessage(const String& message) {

  if (
    !websocketConnected ||
    WiFi.status() != WL_CONNECTED ||
    !webSocket.connected()
  ) {
    return false;
  }

  webSocket.beginMessage(TYPE_TEXT);
  webSocket.print(message);
  webSocket.endMessage();

  return true;
}


// ==============================
// 校正完了通知
// ==============================

void sendCalibrationMessage(const char* phase) {

  String message =
    "{\"type\":\"calib\",\"phase\":\"";

  message += phase;
  message += "\"}";

  sendWebSocketMessage(message);
}


// ==============================
// 測定結果送信
// ==============================

void sendMeasurementResult() {

  String message = "{\"type\":\"measure\"";

  message += ",\"r\":";
  message += String((int)RGBOutput[0]);

  message += ",\"g\":";
  message += String((int)RGBOutput[1]);

  message += ",\"b\":";
  message += String((int)RGBOutput[2]);

  message += "}";

  if (sendWebSocketMessage(message)) {
    measurementSent = true;
  }
}


// ==============================
// 校正状態の初期化
// ==============================

void resetCalibration() {

  blackCalibrated = false;
  whiteCalibrated = false;

  calibrationPhase = 0;

  r_min = 0;
  g_min = 0;
  b_min = 0;

  r_max = 512;
  g_max = 512;
  b_max = 512;

  measurementSent = false;
}


// ==============================
// サーバーからの指示
// ==============================

void handleServerMessage(const String& message) {

  // 測定開始
  if (message.indexOf("\"type\":\"start\"") >= 0) {

    measurementActive = true;

    resetCalibration();

    return;
  }


  // 測定停止
  if (message.indexOf("\"type\":\"stop\"") >= 0) {

    measurementActive = false;

    resetCalibration();

    return;
  }
}


// ==============================
// WebSocket受信処理
// ==============================

void receiveWebSocketMessage() {

  int messageSize = webSocket.parseMessage();

  if (messageSize > 0) {

    if (webSocket.messageType() == TYPE_TEXT) {

      String message = webSocket.readString();

      handleServerMessage(message);
    }
  }
}


// ==============================
// Wi-Fi接続
// ==============================

bool connectWiFi() {

  if (WiFi.status() == WL_CONNECTED) {
    return true;
  }

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  return false;
}


// ==============================
// WebSocket接続
// ==============================

void connectWebSocket() {

  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  if (webSocket.connected()) {
    websocketConnected = true;
    return;
  }

  websocketConnected = false;

  int result = webSocket.begin("/ws/arduino");

  if (result == 0 && webSocket.connected()) {

    websocketConnected = true;

    // 接続直後は校正を初期化
    resetCalibration();

  } else {

    webSocket.stop();
  }
}


// ==============================
// 接続維持・再接続
// ==============================

void maintainConnection() {

  if (WiFi.status() != WL_CONNECTED) {

    websocketConnected = false;

    if (
      millis() - lastReconnectAttempt >=
      RECONNECT_INTERVAL
    ) {

      lastReconnectAttempt = millis();

      connectWiFi();
    }

    return;
  }


  if (!webSocket.connected()) {

    websocketConnected = false;

    if (
      millis() - lastReconnectAttempt >=
      RECONNECT_INTERVAL
    ) {

      lastReconnectAttempt = millis();

      connectWebSocket();
    }
  } else {

    websocketConnected = true;
  }
}


// ==============================
// 校正ボタン処理
// ==============================

void handleCalibrationButton() {

  if (
    !measurementActive ||
    !websocketConnected
  ) {
    return;
  }

  // センサー値を読み取る
  readColorSensor();


  // 黒の校正
  if (calibrationPhase == 0) {

    r_min = rgb[0];
    g_min = rgb[1];
    b_min = rgb[2];

    blackCalibrated = true;
    whiteCalibrated = false;

    calibrationPhase = 1;

    sendCalibrationMessage("black");
  }


  // 白の校正
  else if (calibrationPhase == 1) {

    float newR = rgb[0] - r_min;
    float newG = rgb[1] - g_min;
    float newB = rgb[2] - b_min;

    // 0除算を防止
    if (newR <= 0 || newG <= 0 || newB <= 0) {
      return;
    }

    r_max = newR;
    g_max = newG;
    b_max = newB;

    whiteCalibrated = true;

    calibrationPhase = 2;

    sendCalibrationMessage("white");
  }


  // 3回目以降は黒からやり直す
  else {

    r_min = rgb[0];
    g_min = rgb[1];
    b_min = rgb[2];

    blackCalibrated = true;
    whiteCalibrated = false;

    calibrationPhase = 1;

    sendCalibrationMessage("black");
  }
}


// ==============================
// 測定ボタン処理
// ==============================

void handleMeasureButton() {

  if (
    !measurementActive ||
    !websocketConnected ||
    !blackCalibrated ||
    !whiteCalibrated ||
    measurementSent
  ) {
    return;
  }

  // 測定・補正
  if (readAndProcess()) {

    // サーバーへRGB値を送信
    sendMeasurementResult();
  }
}


// ==============================
// ボタン押下の取得
// ==============================

void handleButtonEvents() {

  bool measurePressed;
  bool calibPressed;

  noInterrupts();

  measurePressed = measureButtonPressed;
  calibPressed = calibButtonPressed;

  measureButtonPressed = false;
  calibButtonPressed = false;

  interrupts();


  if (!measurePressed && !calibPressed) {
    return;
  }

  // 接続がない場合は記録・送信しない
  if (
    !measurementActive ||
    !websocketConnected
  ) {
    return;
  }

  // 0.2秒以内の連続押下を無視
  if (
    millis() - lastButtonPress <
    DEBOUNCE_INTERVAL
  ) {
    return;
  }

  lastButtonPress = millis();


  if (calibPressed) {
    handleCalibrationButton();
  }

  else if (measurePressed) {
    handleMeasureButton();
  }
}


// ==============================
// setup
// ==============================

void setup() {

  Serial.begin(9600);


  // LED設定
  pinMode(LED_R_PIN, OUTPUT);
  pinMode(LED_G_PIN, OUTPUT);
  pinMode(LED_B_PIN, OUTPUT);

  analogWrite(LED_R_PIN, 0);
  analogWrite(LED_G_PIN, 0);
  analogWrite(LED_B_PIN, 0);


  // ボタン設定
  pinMode(BUTTON_MEASURE_PIN, INPUT_PULLUP);
  pinMode(BUTTON_CALIB_PIN, INPUT_PULLUP);

  attachInterrupt(
    digitalPinToInterrupt(BUTTON_MEASURE_PIN),
    measureButtonISR,
    FALLING
  );

  attachInterrupt(
    digitalPinToInterrupt(BUTTON_CALIB_PIN),
    calibButtonISR,
    FALLING
  );


  // 初期状態
  measurementActive = false;

  resetCalibration();


  // Wi-Fi接続開始
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  lastReconnectAttempt = millis();

  Serial.println("Prism Chaser Arduino started.");
}


// ==============================
// loop
// ==============================

void loop() {

  // Wi-Fi / WebSocket接続の維持
  maintainConnection();


  // WebSocket受信
  if (
    websocketConnected &&
    webSocket.connected()
  ) {
    receiveWebSocketMessage();
  }


  // ボタン処理
  handleButtonEvents();
}
