#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <FirebaseESP32.h>
#include <RadioLib.h>
// Wi-Fi and Firebase configuration
#define WIFI_SSID         "Hartmesh"
#define WIFI_PASSWORD     "Shadow13"
#define FIREBASE_HOST     "https://smartcurb-d174e-default-rtdb.firebaseio.com/"
#define FIREBASE_API_KEY  "AIzaSyCTL9eEsRsWrgEj6a6Tt7PVKyr8f9vrJd4"
#define RECEIVER_EMAIL    "receiver@smartcurb.test"
#define RECEIVER_PASSWORD "Y8vAOOXDhFI7XqLfdU0p94BmV39EdeGh"

#define DEVICE_ID "Receiver"

const char* targetUnits[] = {"C-095", "C-201"};
const int numUnits = 2;

String lastLedColor[2]  = {"", ""};
String lastPanelText[2] = {"", ""};
int lastBrightness[2]   = {-1, -1};
String unitOccupancy[2] = {"UNKNOWN", "UNKNOWN"};
int unitRSSI[2]         = {0, 0};

#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64
#define OLED_SDA 4
#define OLED_SCL 15
#define OLED_RST 16
#define VEXT_PIN 21

#define LORA_CS   18
#define LORA_DIO0 26
#define LORA_RST  14
#define LORA_DIO1 35

// Size this to your largest expected snapshot (base64 text). Chunks that
// would push past it are discarded so the heap can't be exhausted.
#define IMAGE_BUFFER_MAX 12288

// Poll interval for downlink commands (ms)
#define COMMAND_POLL_MS 3000
#define CURB_TIMEOUT_MS 30000  // Adjust to > 2x normal telemetry interval

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RST);
SX1276 radio = new Module(LORA_CS, LORA_DIO0, LORA_RST, LORA_DIO1);

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long lastCommandCheck = 0;
unsigned long lastHeapLog = 0;
String fullImageBuffer = "";
bool imageOverflow = false;
volatile bool receivedFlag = false;
unsigned long lastCurbPacket[2] = {0, 0};
bool curbSeen[2] = {false, false};
bool curbOnline[2] = {false, false};
bool lastWiFiConnected = false;
bool lastFirebaseReady = false;
unsigned long lastStatusCheck = 0;

void IRAM_ATTR setFlag(void) {
  receivedFlag = true;
}

void initDisplay();
void renderReceiverDisplay(String infoLine);
void updateUnitTelemetry(String unitId, long distance, bool isOccupied, int rssi, unsigned long startTime);
void processImageChunk(String payload);
void checkAndSendLedCommands();
int getUnitIndex(String unitId);
void logHeap(const char* tag);
void recoverFirebaseIfNeeded();
void printConnectionChanges();

void setup() {
  Serial.begin(115200);
  Serial.println("\n========== SMART CURB RECEIVER STARTING ==========");
  Serial.println("[1/4] Initializing OLED...");
  initDisplay();
  Serial.println("[OLED] READY");

  // Reserve the snapshot buffer once so repeated += doesn't fragment the heap
  fullImageBuffer.reserve(IMAGE_BUFFER_MAX);

  Serial.printf("[2/4] Connecting to Wi-Fi: %s\n", WIFI_SSID);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long wifiStart = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - wifiStart < 20000) {
    delay(500);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[Wi-Fi] CONNECTED | IP: %s | RSSI: %d dBm\n",
                  WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.println("[Wi-Fi] TIMEOUT - will retry in background");
  }
  lastWiFiConnected = WiFi.status() == WL_CONNECTED;
  logHeap("after WiFi");

  Serial.println("[3/4] Starting Firebase authentication...");
  Serial.println("[Firebase] Step 1: Setting credentials");
  config.api_key = FIREBASE_API_KEY;
  config.database_url = FIREBASE_HOST;
  auth.user.email = RECEIVER_EMAIL;
  auth.user.password = RECEIVER_PASSWORD;

  Serial.println("[Firebase] Step 2: Calling Firebase.begin()");
  Serial.flush();
  Firebase.begin(&config, &auth);
  Serial.println("[Firebase] Step 3: Firebase.begin() returned");
  Serial.flush();

  Firebase.reconnectWiFi(true);
  Serial.println("[Firebase] Step 4: Configuring buffers");
  fbdo.setBSSLBufferSize(4096, 1024);
  fbdo.setResponseSize(2048);
  Firebase.setReadTimeout(fbdo, 1000 * 60);

  Serial.println("[Firebase] Step 5: Waiting for authentication");
  unsigned long signInStart = millis();
  while (!Firebase.ready() && millis() - signInStart < 15000) {
    Serial.printf("[Firebase] Waiting... %lu ms\n", millis() - signInStart);
    delay(1000);
  }
  if (Firebase.ready()) {
    Serial.println("[Firebase] AUTHENTICATED");
    Serial.println("[Firebase] Step 6: Testing database read");
    // A successful read confirms database access, not just token readiness.
    if (Firebase.getBool(fbdo, "/units/C-095/occupied")) {
      Serial.println("[Firebase] DATABASE READ OK");
    } else {
      Serial.println("[Firebase] Database test could not read C-095/occupied: " + fbdo.errorReason());
      Serial.println("[Firebase] Check database rules/path if this persists");
    }
  } else {
    Serial.println("[Firebase] NOT READY after 15 seconds - check credentials, Wi-Fi and database settings");
  }
  Serial.println("[Firebase] Initialization section complete");
  lastFirebaseReady = Firebase.ready();
  logHeap("after Firebase");

  Serial.println("[4/4] Initializing LoRa radio (915 MHz)...");
  int state = radio.begin(915.0, 125.0, 9, 7, 0x12, 17);
  if (state != RADIOLIB_ERR_NONE) {
    Serial.printf("[LoRa] INIT FAILED | code: %d\n", state);
    display.clearDisplay();
    display.setCursor(0, 0);
    display.println("LoRa Init Failed!");
    display.display();
    while (true);
  }

  radio.setDio0Action(setFlag, RISING);
  int rxState = radio.startReceive();
  Serial.printf("[LoRa] %s | receive code: %d\n",
                rxState == RADIOLIB_ERR_NONE ? "LISTENING" : "RECEIVE FAILED", rxState);
  for (int i = 0; i < numUnits; i++) {
    Serial.printf("[Curb %s] WAITING for first telemetry packet\n", targetUnits[i]);
  }
  Serial.println("========== STARTUP COMPLETE ==========\n");
  renderReceiverDisplay("Listening to all curbs...");
}

void loop() {
  if (receivedFlag) {
    receivedFlag = false;
    String incoming = "";

    // Save start time the instant the radio packet is handled
    unsigned long packetStartTime = millis();

    int state = radio.readData(incoming);

    if (state == RADIOLIB_ERR_NONE) {
      int lastRSSIVal = radio.getRSSI();

      // Image chunks are checked first: they don't follow the telemetry format
      if (incoming.startsWith("IMG_CHUNK:")) {
        processImageChunk(incoming);
      } else {
        int firstPipe = incoming.indexOf('|');
        int secondSep = incoming.indexOf('|', firstPipe + 1);

        if (firstPipe != -1 && secondSep != -1) {
          String idField   = incoming.substring(0, firstPipe);
          String distField = incoming.substring(firstPipe + 1, secondSep);
          String occField  = incoming.substring(secondSep + 1);

          String senderID = idField.substring(idField.indexOf(':') + 1);
          senderID.trim();

          int idx = getUnitIndex(senderID);
          if (idx != -1 && idField.startsWith("ID:") &&
              distField.startsWith("DIST:") && occField.startsWith("OCC:")) {
            lastCurbPacket[idx] = millis();
            if (!curbOnline[idx]) {
              Serial.printf("[Curb %s] %s | LoRa RSSI: %d dBm\n",
                            targetUnits[idx], curbSeen[idx] ? "RECONNECTED" : "FIRST PACKET RECEIVED", lastRSSIVal);
            }
            curbSeen[idx] = true;
            curbOnline[idx] = true;
            long distance = distField.substring(distField.indexOf(':') + 1).toInt();
            bool isOccupied = (occField.substring(occField.indexOf(':') + 1).toInt() == 1);

            unitOccupancy[idx] = isOccupied ? "OCCUPIED" : "VACANT";
            unitRSSI[idx] = lastRSSIVal;
            Serial.printf("[Curb %s] TELEMETRY | distance: %ld cm | %s | RSSI: %d dBm\n",
                          targetUnits[idx], distance, unitOccupancy[idx].c_str(), lastRSSIVal);

            // One batched Firebase write, also records rxToWriteMs latency
            updateUnitTelemetry(senderID, distance, isOccupied, lastRSSIVal, packetStartTime);
            renderReceiverDisplay("Telemetry: " + senderID);
          } else {
            Serial.println("[LoRa] Unrecognized or malformed telemetry: " + incoming);
          }
        } else {
          Serial.println("[LoRa] Packet missing separators: " + incoming);
        }
      }
    } else {
      Serial.printf("[LoRa] Packet read failed | code: %d\n", state);
    }
    radio.startReceive();
  }

  if (millis() - lastCommandCheck > COMMAND_POLL_MS) {
    lastCommandCheck = millis();
    recoverFirebaseIfNeeded();
    if (Firebase.ready()) {
      checkAndSendLedCommands();
    }
  }

  if (millis() - lastStatusCheck >= 1000) {
    lastStatusCheck = millis();
    printConnectionChanges();
    for (int i = 0; i < numUnits; i++) {
      if (curbOnline[i] && millis() - lastCurbPacket[i] > CURB_TIMEOUT_MS) {
        curbOnline[i] = false;
        Serial.printf("[Curb %s] TIMEOUT - no telemetry for %lu seconds\n",
                      targetUnits[i], (unsigned long)(CURB_TIMEOUT_MS / 1000));
      }
    }
  }

  if (millis() - lastHeapLog > 10000) {
    lastHeapLog = millis();
    logHeap("loop");
  }
}

void printConnectionChanges() {
  bool wifiNow = WiFi.status() == WL_CONNECTED;
  if (wifiNow != lastWiFiConnected) {
    Serial.println(wifiNow ? "[Wi-Fi] RECONNECTED" : "[Wi-Fi] DISCONNECTED");
    if (wifiNow) Serial.println("[Wi-Fi] IP: " + WiFi.localIP().toString());
    lastWiFiConnected = wifiNow;
  }
  bool firebaseNow = Firebase.ready();
  if (firebaseNow != lastFirebaseReady) {
    Serial.println(firebaseNow ? "[Firebase] READY / AUTHENTICATED" : "[Firebase] NOT READY");
    lastFirebaseReady = firebaseNow;
  }
}

void logHeap(const char* tag) {
  Serial.printf("[%s] Free heap: %u, largest block: %u\n",
                tag, ESP.getFreeHeap(), ESP.getMaxAllocHeap());
}

void recoverFirebaseIfNeeded() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi lost, reconnecting...");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    return;
  }
  // httpCode -1 means the last request failed at the connection/TLS level
  if (fbdo.httpCode() == -1) {
    Serial.println("Firebase connection error, clearing session");
    logHeap("recover");
    fbdo.clear();
    Firebase.reconnectWiFi(true);
  }
}

int getUnitIndex(String unitId) {
  for (int i = 0; i < numUnits; i++) {
    if (String(targetUnits[i]) == unitId) return i;
  }
  return -1;
}

void initDisplay() {
  pinMode(VEXT_PIN, OUTPUT);
  digitalWrite(VEXT_PIN, LOW);
  delay(100);

  pinMode(OLED_RST, OUTPUT);
  digitalWrite(OLED_RST, LOW);
  delay(100);
  digitalWrite(OLED_RST, HIGH);
  delay(100);

  Wire.begin(OLED_SDA, OLED_SCL);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println(F("OLED Failed!"));
    while (true);
  }

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("MULTI-RECEIVER GATEWAY");
  display.display();
}

void renderReceiverDisplay(String infoLine) {
  display.clearDisplay();
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("MULTI-RECEIVER GATEWAY");
  display.drawFastHLine(0, 10, 128, SSD1306_WHITE);

  display.setCursor(0, 14);
  display.print("Wi-Fi: "); display.println(WiFi.status() == WL_CONNECTED ? "ONLINE" : "OFFLINE");

  display.setCursor(0, 26);
  display.print(targetUnits[0]); display.print(": ");
  display.print(unitOccupancy[0]); display.print(" ("); display.print(unitRSSI[0]); display.println("dBm)");

  display.setCursor(0, 38);
  display.print(targetUnits[1]); display.print(": ");
  display.print(unitOccupancy[1]); display.print(" ("); display.print(unitRSSI[1]); display.println("dBm)");

  display.drawFastHLine(0, 50, 128, SSD1306_WHITE);
  display.setCursor(0, 53);
  display.println(infoLine);
  display.display();
}

void updateUnitTelemetry(String unitId, long distance, bool isOccupied, int rssi, unsigned long startTime) {
  if (!Firebase.ready()) {
    Serial.println("[Firebase] SKIPPED telemetry upload - not ready");
    return;
  }
  String basePath = "/units/" + unitId;

  // One HTTPS request instead of six
  FirebaseJson json;
  json.set("occupied", isOccupied);
  json.set("distance", (int)distance);
  json.set("rssi", rssi);
  json.set("online", true);
  json.set("lastUpdated/.sv", "timestamp");  // server-side timestamp
  // Time from packet reception to now (the write itself is still in flight)
  json.set("rxToWriteMs", (int)(millis() - startTime));

  if (!Firebase.updateNode(fbdo, basePath, json)) {
    Serial.println("Telemetry write failed: " + fbdo.errorReason());
    logHeap("telemetry fail");
  } else {
    Serial.println("[Firebase] Telemetry uploaded for " + unitId);
    // Overwrite with the real latency now that the write has completed
    Firebase.setInt(fbdo, basePath + "/rxToWriteMs", (int)(millis() - startTime));
  }
}

void processImageChunk(String payload) {
  int c1 = payload.indexOf(':', 10);
  int c2 = payload.indexOf(':', c1 + 1);
  if (c1 == -1 || c2 == -1) return;

  int chunkIdx = payload.substring(10, c1).toInt();
  int totalChunks = payload.substring(c1 + 1, c2).toInt();
  String chunkData = payload.substring(c2 + 1);

  if (chunkIdx == 0) {
    fullImageBuffer = "";
    imageOverflow = false;
  }

  if (!imageOverflow) {
    if (fullImageBuffer.length() + chunkData.length() > IMAGE_BUFFER_MAX) {
      imageOverflow = true;
      fullImageBuffer = "";
      Serial.println("Snapshot too large, discarding");
    } else {
      fullImageBuffer += chunkData;
    }
  }

  String progressStr = "RX Img: " + String(chunkIdx + 1) + "/" + String(totalChunks);
  renderReceiverDisplay(progressStr);

  if (chunkIdx == totalChunks - 1) {
    if (imageOverflow) {
      renderReceiverDisplay("Snapshot too large");
      return;
    }
    if (Firebase.ready()) {
      String basePath = "/units/C-095";
      Firebase.setString(fbdo, basePath + "/lastSnapshot", fullImageBuffer);
      Firebase.setTimestamp(fbdo, basePath + "/snapshotTimestamp");
      renderReceiverDisplay("Snapshot Uploaded!");
    }
    fullImageBuffer = "";  // keeps capacity, frees the contents
  }
}

void checkAndSendLedCommands() {
  for (int i = 0; i < numUnits; i++) {
    String unitId = targetUnits[i];
    String basePath = "/units/" + unitId;

    String currentColor = "";
    String currentText = "";
    int currentBrightness = 5;

    // Read the three fields individually: the unit node also holds
    // lastSnapshot, so reading the whole node would pull a huge string.
    if (Firebase.getString(fbdo, basePath + "/ledColor")) {
      currentColor = fbdo.stringData();
      currentColor.trim();
    }

    if (Firebase.getString(fbdo, basePath + "/panelText")) {
      currentText = fbdo.stringData();
      currentText.trim();
    }

    if (Firebase.getInt(fbdo, basePath + "/ledBrightness")) {
      currentBrightness = fbdo.intData();
    }

    if (currentColor != lastLedColor[i] || currentText != lastPanelText[i] || currentBrightness != lastBrightness[i]) {
      if (currentColor.length() > 0 && currentText.length() > 0) {
        lastLedColor[i]   = currentColor;
        lastPanelText[i]  = currentText;
        lastBrightness[i] = currentBrightness;

        String loraPacket = String(DEVICE_ID) + "|" + unitId + "|COLOR:" + currentColor +
                            "|TEXT:" + currentText + "|BRIGHT:" + String(currentBrightness);

        radio.standby();
        int state = radio.transmit(loraPacket);
        radio.startReceive();

        if (state == RADIOLIB_ERR_NONE) {
          Serial.println("Downlink Sent to " + unitId + ": " + loraPacket);
          renderReceiverDisplay("TX Cmd -> " + unitId);
        } else {
          Serial.println("Downlink Failed for " + unitId + ", code: " + String(state));
        }

        delay(50);
      }
    }
  }
}
