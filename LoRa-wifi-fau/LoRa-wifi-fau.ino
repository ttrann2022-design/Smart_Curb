#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <FirebaseESP32.h>
#include <RadioLib.h>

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

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, OLED_RST);
SX1276 radio = new Module(LORA_CS, LORA_DIO0, LORA_RST, LORA_DIO1);

#define WIFI_SSID     "Hartmesh"
#define WIFI_PASSWORD "Shadow13"

#define FIREBASE_HOST "smartcurb-d174e-default-rtdb.firebaseio.com"
#define FIREBASE_AUTH "wzHB5n49WimRusks2T0GUCDzVqBLuE15aMi7qZLa"

FirebaseData fbdo;
FirebaseAuth auth;
FirebaseConfig config;

unsigned long lastCommandCheck = 0;
String fullImageBuffer = "";
volatile bool receivedFlag = false;

void IRAM_ATTR setFlag(void) {
  receivedFlag = true;
}

void initDisplay();
void renderReceiverDisplay(String infoLine);
void updateUnitTelemetry(String unitId, long distance, bool isOccupied, int rssi, unsigned long startTime);
void processImageChunk(String payload);
void checkAndSendLedCommands();
int getUnitIndex(String unitId);

void setup() {
  Serial.begin(115200);
  initDisplay();

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  config.host = FIREBASE_HOST;
  config.signer.tokens.legacy_token = FIREBASE_AUTH;
  Firebase.begin(&config, &auth);
  Firebase.reconnectWiFi(true);

  int state = radio.begin(915.0, 125.0, 9, 7, 0x12, 17);
  if (state != RADIOLIB_ERR_NONE) {
    display.clearDisplay();
    display.setCursor(0, 0);
    display.println("LoRa Init Failed!");
    display.display();
    while (true);
  }

  radio.setDio0Action(setFlag, RISING);
  radio.startReceive();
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
      
      int firstPipe  = incoming.indexOf('|');
      int secondSep = incoming.indexOf('|', firstPipe + 1);

      if (firstPipe != -1 && secondSep != -1) {
        String idField     = incoming.substring(0, firstPipe);           
        String distField   = incoming.substring(firstPipe + 1, secondSep); 
        String occField    = incoming.substring(secondSep + 1);         

        String senderID = idField.substring(idField.indexOf(':') + 1);
        senderID.trim();

        int idx = getUnitIndex(senderID);
        if (idx != -1) {
          long distance = distField.substring(distField.indexOf(':') + 1).toInt();
          bool isOccupied = (occField.substring(occField.indexOf(':') + 1).toInt() == 1);

          unitOccupancy[idx] = isOccupied ? "OCCUPIED" : "VACANT";
          unitRSSI[idx] = lastRSSIVal;
          
          // Update Firebase RTDB and measure rxToWriteMs latency
          updateUnitTelemetry(senderID, distance, isOccupied, lastRSSIVal, packetStartTime);
          renderReceiverDisplay("Telemetry: " + senderID);
        } 
        else if (incoming.startsWith("IMG_CHUNK:")) {
          processImageChunk(incoming);
        }
      }
    }
    radio.startReceive();
  }

  if (millis() - lastCommandCheck > 2000) {
    lastCommandCheck = millis();
    if (Firebase.ready()) {
      checkAndSendLedCommands();
    }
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
  if (!Firebase.ready()) return;
  String basePath = "/units/" + unitId;

  // Execute existing writes
  Firebase.setBool(fbdo, basePath + "/occupied", isOccupied);
  Firebase.setInt(fbdo, basePath + "/distance", distance);
  Firebase.setInt(fbdo, basePath + "/rssi", rssi);
  Firebase.setBool(fbdo, basePath + "/online", true);
  Firebase.setTimestamp(fbdo, basePath + "/lastUpdated");

  // Calculate elapsed time from packet reception to write completion
  unsigned long rxToWriteMs = millis() - startTime;

  // Save rxToWriteMs as a new field in Firebase
  Firebase.setInt(fbdo, basePath + "/rxToWriteMs", (int)rxToWriteMs);
}

void processImageChunk(String payload) {
  int c1 = payload.indexOf(':', 10);
  int c2 = payload.indexOf(':', c1 + 1);

  int chunkIdx = payload.substring(10, c1).toInt();
  int totalChunks = payload.substring(c1 + 1, c2).toInt();
  String chunkData = payload.substring(c2 + 1);

  if (chunkIdx == 0) fullImageBuffer = "";
  fullImageBuffer += chunkData;

  String progressStr = "RX Img: " + String(chunkIdx + 1) + "/" + String(totalChunks);
  renderReceiverDisplay(progressStr);

  if (chunkIdx == totalChunks - 1) {
    String basePath = "/units/C-095"; 
    Firebase.setString(fbdo, basePath + "/lastSnapshot", fullImageBuffer);
    Firebase.setTimestamp(fbdo, basePath + "/snapshotTimestamp");
    renderReceiverDisplay("Snapshot Uploaded!");
  }
}

void checkAndSendLedCommands() {
  for (int i = 0; i < numUnits; i++) {
    String unitId = targetUnits[i];
    String basePath = "/units/" + unitId;
    
    String currentColor = "";
    String currentText = "";
    int currentBrightness = 5;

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
        lastLedColor[i]  = currentColor;
        lastPanelText[i] = currentText;
        lastBrightness[i] = currentBrightness;

        String loraPacket = String(DEVICE_ID) + "|" + unitId + "|COLOR:" + currentColor + "|TEXT:" + currentText + "|BRIGHT:" + String(currentBrightness);
        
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