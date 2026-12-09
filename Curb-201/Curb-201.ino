#include <SPI.h>
#include <RadioLib.h>
#include <Adafruit_GFX.h>
#include <Adafruit_NeoMatrix.h>
#include <FastLED.h>
#include <Fonts/TomThumb.h>
#include <WiFi.h>

#define DEVICE_ID    "C-201" // Change to "C-095" for your other curb

// --- LED MATRIX PINS & CONFIG ---
#define LED_PIN       23
#define MATRIX_WIDTH  64
#define MATRIX_HEIGHT 8
#define NUM_LEDS      (MATRIX_WIDTH * MATRIX_HEIGHT)

// --- ULTRASONIC SENSOR PINS ---
// Note: Avoid holding GPIO 12 (ECHO) HIGH during boot/reset on ESP32
#define ULTRASONIC_TRIG 13
#define ULTRASONIC_ECHO 12
const float OCCUPANCY_THRESHOLD_CM = 106.0;

// --- LORA HARDWARE PINS (Heltec WiFi LoRa 32 V2) ---
#define LORA_CS       18
#define LORA_DIO0     26
#define LORA_RST      14
#define LORA_DIO1     35

// --- LORA RF PARAMETERS (Must match gateway) ---
const float    LORA_FREQ_MHZ  = 915.0;
const float    LORA_BW_KHZ    = 125.0;
const uint8_t  LORA_SF        = 9;
const uint8_t  LORA_CR        = 7;     // 4/7 in RadioLib
const uint8_t  LORA_SYNC_WORD = 0x12;
const int8_t   LORA_TX_POWER  = 17;    // dBm (ensure 915 MHz antenna is connected)
const uint16_t LORA_PREAMBLE  = 8;

// --- TRANSITION & DEBOUNCE TIMING ---
const unsigned long postTxSettleMs      = 35;    // Settle time after TX before starting RX
const unsigned long postUplinkMatrixPauseMs = 120; // Brief pause on LED updates after TX

CRGB leds[NUM_LEDS];

Adafruit_NeoMatrix matrix = Adafruit_NeoMatrix(
  MATRIX_WIDTH, MATRIX_HEIGHT, LED_PIN,
  NEO_MATRIX_BOTTOM + NEO_MATRIX_RIGHT + NEO_MATRIX_COLUMNS + NEO_MATRIX_ZIGZAG,
  NEO_GRB + NEO_KHZ800
);

SX1276 radio = new Module(LORA_CS, LORA_DIO0, LORA_RST, LORA_DIO1);

String currentText       = "open";
String currentLedColor   = "red";
int    currentBrightness = 3;

volatile bool receivedFlag = false;

// Timing
unsigned long lastSensorTime       = 0;
const unsigned long sensorInterval       = 250;  // 250 milliseconds
const unsigned long occupiedConfirmMs = 3000;
unsigned long lastHeartbeatTime    = 0;
const unsigned long heartbeatInterval    = 30000; // 30 seconds (set to 0 to disable)
unsigned long pauseMatrixUntilMs   = 0;

float lastDistance      = -1.0;
bool  isOccupied        = false;
bool occupancyTimerActive = false;
unsigned long occupiedSince = 0;
bool  isFirstRun        = true;

void IRAM_ATTR setFlag() {
  receivedFlag = true;
}

uint32_t parseColor(String colorName);
float readUltrasonicDistanceCm();
void sendUplink(const char* reason);
void handleIncomingPacket(String incoming);
void renderMatrix();

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_OFF);
  btStop();

  Serial.println("[SYSTEM] WiFi Disabled");
  Serial.println("[SYSTEM] Bluetooth Disabled");
  Serial.println("[SYSTEM] LoRa Standalone Mode");
  
  delay(200);
  Serial.println("\n--- Booting Curb Node ---");
  Serial.print("Device ID: ");
  Serial.println(DEVICE_ID);

  pinMode(ULTRASONIC_TRIG, OUTPUT);
  pinMode(ULTRASONIC_ECHO, INPUT);
  digitalWrite(ULTRASONIC_TRIG, LOW);

  FastLED.addLeds<WS2812B, LED_PIN, GRB>(leds, NUM_LEDS);
  matrix.begin();
  matrix.setTextWrap(false);
  matrix.setBrightness(currentBrightness);
  matrix.setFont(&TomThumb);
  renderMatrix();  // Default to vacant at startup.

  int state = radio.begin(
    LORA_FREQ_MHZ,
    LORA_BW_KHZ,
    LORA_SF,
    LORA_CR,
    LORA_SYNC_WORD,
    LORA_TX_POWER,
    LORA_PREAMBLE
  );

  if (state != RADIOLIB_ERR_NONE) {
    Serial.print("LoRa initialization failed! Error code: ");
    Serial.println(state);
    while (true) {
      delay(1000);
    }
  }

  radio.setDio0Action(setFlag, RISING);

  state = radio.startReceive();
  if (state != RADIOLIB_ERR_NONE) {
    Serial.print("startReceive failed! Error code: ");
    Serial.println(state);
  }

  Serial.println("Curb Node Ready! Listening on 915.0 MHz...");
}

void loop() {
  unsigned long currentMillis = millis();

  // 1. Occupancy: 3 seconds in range; immediate vacancy otherwise.
  if (isFirstRun || currentMillis - lastSensorTime >= sensorInterval) {
    lastSensorTime = currentMillis;
    lastDistance = readUltrasonicDistanceCm();
    unsigned long sampleTime = millis();
    bool previousOccupied = isOccupied;
    bool inRange = lastDistance > 0 &&
                   lastDistance <= OCCUPANCY_THRESHOLD_CM;

    if (!inRange) {
      occupancyTimerActive = false;
      isOccupied = false;
    } else if (!isOccupied) {
      if (!occupancyTimerActive) {
        occupiedSince = sampleTime;
        occupancyTimerActive = true;
      } else if (sampleTime - occupiedSince >= occupiedConfirmMs) {
        isOccupied = true;
        occupancyTimerActive = false;
      }
    }

    Serial.print("[SENSOR] Distance: ");
    Serial.print(lastDistance, 1);
    Serial.print(" cm | Status: ");
    Serial.print(isOccupied ? "OCCUPIED" : "VACANT");
    if (lastDistance <= 0) Serial.print(" | NO ECHO");
    if (occupancyTimerActive) {
      Serial.print(" | Confirming: ");
      Serial.print(sampleTime - occupiedSince);
      Serial.print(" / 3000 ms");
    }
    Serial.println();

    if (isFirstRun || previousOccupied != isOccupied) {
      bool boot = isFirstRun;
      isFirstRun = false;
      // Update local LEDs before transmitting to the gateway.
      renderMatrix();
      lastHeartbeatTime = millis();
      sendUplink(boot ? "INITIAL_BOOT" : "STATE_CHANGE");
    }
  }

  currentMillis = millis();
  // 2. Periodic Heartbeat Uplink
  if (heartbeatInterval > 0 && (currentMillis - lastHeartbeatTime >= heartbeatInterval)) {
    lastHeartbeatTime = currentMillis;
    sendUplink("HEARTBEAT");
  }

  // 3. Incoming LoRa Packet Handler
  if (receivedFlag) {
    receivedFlag = false;

    String incoming = "";
    int state = radio.readData(incoming);

    if (state == RADIOLIB_ERR_NONE) {
      Serial.print("[RX] Raw: \"");
      Serial.print(incoming);
      Serial.print("\" | RSSI: ");
      Serial.print(radio.getRSSI());
      Serial.print(" dBm | SNR: ");
      Serial.print(radio.getSNR());
      Serial.println(" dB");

      handleIncomingPacket(incoming);
    } else {
      Serial.print("[RX] readData failed! Error code: ");
      Serial.println(state);
    }

    int rxState = radio.startReceive();
    if (rxState != RADIOLIB_ERR_NONE) {
      Serial.print("[RX] startReceive failed! Error code: ");
      Serial.println(rxState);
    }
  }

  // 4. Render Matrix Graphics (briefly paused right after TX to avoid transition noise)
  if ((long)(millis() - pauseMatrixUntilMs) >= 0) {
    renderMatrix();
  }

  delay(50);
}

void sendUplink(const char* reason) {
  String uplinkPacket = "ID:" + String(DEVICE_ID) +
                        "|DIST:" + String(lastDistance, 1) +
                        "|OCC:" + (isOccupied ? "1" : "0");

  radio.standby();
  int txState = radio.transmit(uplinkPacket);

  if (txState == RADIOLIB_ERR_NONE) {
    Serial.print("[TX ");
    Serial.print(reason);
    Serial.print("] Sent: ");
    Serial.println(uplinkPacket);
  } else {
    Serial.print("[TX ");
    Serial.print(reason);
    Serial.print("] Failed! Error code: ");
    Serial.println(txState);
  }

  // Allow RF front-end and power rail to settle before re-entering RX and updating LEDs
  delay(postTxSettleMs);
  pauseMatrixUntilMs = millis() + postUplinkMatrixPauseMs;

  int rxState = radio.startReceive();
  if (rxState != RADIOLIB_ERR_NONE) {
    Serial.print("[TX] Failed returning to RX! Error code: ");
    Serial.println(rxState);
  }
}

void handleIncomingPacket(String incoming) {
  incoming.trim();

  int firstPipe  = incoming.indexOf('|');
  int secondPipe = (firstPipe != -1) ? incoming.indexOf('|', firstPipe + 1) : -1;

  if (firstPipe == -1 || secondPipe == -1) {
    Serial.println("[RX] Ignored: Expected format SENDER|TARGET|KEY:VAL...");
    return;
  }

  String senderID = incoming.substring(0, firstPipe);
  String targetID = incoming.substring(firstPipe + 1, secondPipe);
  String payload  = incoming.substring(secondPipe + 1);
  senderID.trim();
  targetID.trim();

  if (targetID != DEVICE_ID && targetID != "ALL") {
    Serial.print("[RX] Ignored: Target \"");
    Serial.print(targetID);
    Serial.println("\" does not match this device.");
    return;
  }

  int colorIdx  = payload.indexOf("COLOR:");
  int textIdx   = payload.indexOf("TEXT:");
  int brightIdx = payload.indexOf("BRIGHT:");

  bool updated = false;

  if (colorIdx != -1) {
    int endIdx = payload.indexOf('|', colorIdx);
    String parsedColor = (endIdx != -1) ? payload.substring(colorIdx + 6, endIdx) : payload.substring(colorIdx + 6);
    parsedColor.trim();
    if (parsedColor.length() > 0) {
      currentLedColor = parsedColor;
      updated = true;
    }
  }

  if (textIdx != -1) {
    int endIdx = payload.indexOf('|', textIdx);
    String parsedText = (endIdx != -1) ? payload.substring(textIdx + 5, endIdx) : payload.substring(textIdx + 5);
    parsedText.trim();
    parsedText.toUpperCase();
    currentText = parsedText;
    updated = true;
  }

  if (brightIdx != -1) {
    int endIdx = payload.indexOf('|', brightIdx);
    String brightStr = (endIdx != -1) ? payload.substring(brightIdx + 7, endIdx) : payload.substring(brightIdx + 7);
    brightStr.trim();
    int parsedBright = brightStr.toInt();
    if (parsedBright > 0) {
      currentBrightness = constrain(parsedBright, 1, 255);
      matrix.setBrightness(currentBrightness);
      updated = true;
    }
  }

  if (updated) {
    Serial.println("[RX] Applied -> Sender: " + senderID +
                   " | Color: " + currentLedColor +
                   " | Text: \"" + currentText + "\"" +
                   " | Brightness: " + String(currentBrightness));
  } else {
    Serial.println("[RX] No recognized COLOR:/TEXT:/BRIGHT: keys in payload: " + payload);
  }
}

void renderMatrix() {
  matrix.fillScreen(0);

  if (!isOccupied) {
    uint32_t activeColor = parseColor(currentLedColor);

    // Side bars
    matrix.fillRect(0, 0, 6, MATRIX_HEIGHT, activeColor);
    matrix.fillRect(MATRIX_WIDTH - 6, 0, 6, MATRIX_HEIGHT, activeColor);

    // Center text
    if (currentText.length() > 0) {
      int16_t x1, y1;
      uint16_t w, h;
      matrix.getTextBounds(currentText, 0, 0, &x1, &y1, &w, &h);

      int centerStartX = 6;
      int centerWidth  = MATRIX_WIDTH - 12;
      int textX        = centerStartX + (centerWidth - (int)w) / 2;
      if (textX < centerStartX) textX = centerStartX;

      matrix.setCursor(textX, 6);
      matrix.setTextColor(activeColor);
      matrix.print(currentText);
    }
  }

  matrix.show();
}

float readUltrasonicDistanceCm() {
  digitalWrite(ULTRASONIC_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(ULTRASONIC_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(ULTRASONIC_TRIG, LOW);

  unsigned long duration = pulseIn(ULTRASONIC_ECHO, HIGH, 30000);
  if (duration == 0) return -1.0;
  return (duration * 0.0343f) / 2.0f;
}

uint32_t parseColor(String colorName) {
  colorName.toLowerCase();
  colorName.trim();

  if (colorName == "red")                          return matrix.Color(255, 0, 0);
  if (colorName == "blue")                         return matrix.Color(0, 0, 255);
  if (colorName == "green")                        return matrix.Color(0, 255, 0);
  if (colorName == "gold" || colorName == "amber") return matrix.Color(255, 180, 0);
  if (colorName == "white")                        return matrix.Color(255, 255, 255);
  return matrix.Color(255, 255, 255);
}