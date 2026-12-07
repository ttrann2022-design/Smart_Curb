#include <SPI.h>
#include <RadioLib.h>
#include <Adafruit_GFX.h>
#include <Adafruit_NeoMatrix.h>
#include <FastLED.h>
#include <Fonts/TomThumb.h>

#define DEVICE_ID    "C-201" // Change to "C-095" for your other curb

// --- LED MATRIX PINS & CONFIG ---
#define LED_PIN      23
// Total width of both matrices combined (32 + 32 = 64)
#define MATRIX_WIDTH  64 
#define MATRIX_HEIGHT 8
#define NUM_LEDS     (MATRIX_WIDTH * MATRIX_HEIGHT)

// --- ULTRASONIC SENSOR PINS ---
#define ULTRASONIC_TRIG 13
#define ULTRASONIC_ECHO 12
const int OCCUPANCY_THRESHOLD_CM = 106.45; // Distance threshold to detect a car

// --- LORA HARDWARE PINS (Heltec V2) ---
#define LORA_CS      18
#define LORA_DIO0    26
#define LORA_RST     14
#define LORA_DIO1    35

CRGB leds[NUM_LEDS];

// Configure as a 64x8 virtual matrix panel spanning both matrices (flipped for right-side up text)
Adafruit_NeoMatrix matrix = Adafruit_NeoMatrix(MATRIX_WIDTH, MATRIX_HEIGHT, LED_PIN,
  NEO_MATRIX_BOTTOM  + NEO_MATRIX_RIGHT +
  NEO_MATRIX_COLUMNS + NEO_MATRIX_ZIGZAG,
  NEO_GRB            + NEO_KHZ800);

SX1276 radio = new Module(LORA_CS, LORA_DIO0, LORA_RST, LORA_DIO1);

String currentText = "RESERVED";
String currentLedColor = "white"; 
int currentBrightness = 5;        // Default brightness fallback

volatile bool receivedFlag = false;

// Timing for ultrasonic sensor checks (Every 1 second)
unsigned long lastSensorTime = 0;
const long sensorInterval = 1000; 
long lastDistance = 0;
bool isOccupied = false;         
bool lastOccupiedState = false;  
bool isFirstRun = true;          

void IRAM_ATTR setFlag() {
  receivedFlag = true;
}

uint32_t parseColor(String colorName);
long readUltrasonicDistance();

void setup() {
  Serial.begin(115200);

  pinMode(ULTRASONIC_TRIG, OUTPUT);
  pinMode(ULTRASONIC_ECHO, INPUT);

  FastLED.addLeds<WS2812B, LED_PIN, GRB>(leds, NUM_LEDS);
  matrix.begin();
  matrix.setTextWrap(false);
  matrix.setBrightness(currentBrightness); 
  matrix.setFont(&TomThumb);

  int state = radio.begin(915.0, 125.0, 9, 7, 0x12, 17);
  if (state != RADIOLIB_ERR_NONE) {
    Serial.println("LoRa initialization failed!");
    while (true);
  }

  radio.setDio0Action(setFlag, RISING);
  radio.startReceive();
  Serial.println("Curb Node Ready!");
}

void loop() {
  unsigned long currentMillis = millis();

  // 1. Ultrasonic Sensor Check & Conditional LoRa Uplink (Every 1 Second)
  if (currentMillis - lastSensorTime >= sensorInterval) {
    lastSensorTime = currentMillis;
    
    lastDistance = readUltrasonicDistance();
    if (lastDistance > 0) {
      isOccupied = (lastDistance <= OCCUPANCY_THRESHOLD_CM);

      // Only transmit if occupancy state changes or on initial boot
      if (isOccupied != lastOccupiedState || isFirstRun) {
        lastOccupiedState = isOccupied;
        isFirstRun = false;

        String uplinkPacket = "ID:" + String(DEVICE_ID) + "|DIST:" + String(lastDistance) + "|OCC:" + (isOccupied ? "1" : "0");
        radio.standby();
        radio.transmit(uplinkPacket);
        radio.startReceive();
        
        Serial.println("State Changed -> Uplink Sent! Distance: " + String(lastDistance) + "cm | Occupied: " + String(isOccupied ? "true" : "false"));
      }
    }
  }

  // 2. Check for incoming LoRa commands from the gateway (Color, Text, Brightness)
  if (receivedFlag) {
    receivedFlag = false;
    String incoming = "";
    int state = radio.readData(incoming);

    if (state == RADIOLIB_ERR_NONE) {
      incoming.trim();
      int firstPipe  = incoming.indexOf('|');
      int secondSep = incoming.indexOf('|', firstPipe + 1);

      if (firstPipe != -1 && secondSep != -1) {
        String senderID = incoming.substring(0, firstPipe);
        String targetID = incoming.substring(firstPipe + 1, secondSep);
        String payload  = incoming.substring(secondSep + 1);

        if (targetID == DEVICE_ID || targetID == "ALL") {
          int colorIdx = payload.indexOf("COLOR:");
          int textIdx  = payload.indexOf("TEXT:");
          int brightIdx = payload.indexOf("BRIGHT:");

          if (colorIdx != -1 && textIdx != -1) {
            // Extract Color
            int colorEndPipe = payload.indexOf('|', colorIdx);
            currentLedColor = (colorEndPipe != -1) ? payload.substring(colorIdx + 6, colorEndPipe) : payload.substring(colorIdx + 6);
            currentLedColor.trim();

            // Extract Text
            int textEndPipe = payload.indexOf('|', textIdx);
            currentText = (textEndPipe != -1) ? payload.substring(textIdx + 5, textEndPipe) : payload.substring(textIdx + 5);
            currentText.trim();
            currentText.toUpperCase();

            // Extract Brightness if present
            if (brightIdx != -1) {
              String brightStr = payload.substring(brightIdx + 7);
              brightStr.trim();
              currentBrightness = brightStr.toInt();
              matrix.setBrightness(currentBrightness); // Update Matrix Brightness dynamically
            }

            Serial.println("Parsed -> Color: " + currentLedColor + " | Text: " + currentText + " | Brightness: " + String(currentBrightness));
          }
        }
      }
    }
    radio.startReceive();
  }

  // 3. Render Matrix Graphics based on Occupancy State
  matrix.fillScreen(0); 

  // If occupied is true, LEDs turn off. If false, render database color, text, and brightness.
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
      int centerWidth = MATRIX_WIDTH - 12; 
      
      int textX = centerStartX + (centerWidth - w) / 2;
      if (textX < centerStartX) textX = centerStartX;

      matrix.setCursor(textX, 6); 
      matrix.setTextColor(activeColor);
      matrix.print(currentText);
    }
  }
  
  matrix.show();
  delay(100);
}

long readUltrasonicDistance() {
  digitalWrite(ULTRASONIC_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(ULTRASONIC_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(ULTRASONIC_TRIG, LOW);

  long duration = pulseIn(ULTRASONIC_ECHO, HIGH, 30000); 
  if (duration == 0) return -1; 
  return duration * 0.0343 / 2;
}

uint32_t parseColor(String colorName) {
  colorName.toLowerCase();
  colorName.trim();
  
  if (colorName == "red")          return matrix.Color(255, 0, 0);
  if (colorName == "blue")         return matrix.Color(0, 0, 255);
  if (colorName == "green")        return matrix.Color(0, 255, 0);
  if (colorName == "gold" || colorName == "amber") return matrix.Color(255, 180, 0);
  if (colorName == "white")        return matrix.Color(255, 255, 255);
  return matrix.Color(255, 255, 255); 
}