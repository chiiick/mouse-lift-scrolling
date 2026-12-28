// XIAO ESP32S3 + VL6180X. Arduino-ESP32 3.3.6; Pololu VL6180X 1.4.0.
// Tools: Board = XIAO_ESP32S3, USB CDC On Boot = Enabled.
// D4/GPIO5 -> SDA, D5/GPIO6 -> SCL. Use a 3.3V-compatible sensor module.
#include <Arduino.h>
#include <Wire.h>
#include <VL6180X.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#include <atomic>

// Use false for a USB-only build: no radio or antenna is needed in that mode.
constexpr bool ENABLE_BLE = true;
constexpr uint32_t PERIOD_MS = 50;  // Target at most 20 Hz; actual rate depends on ranging.
constexpr char SERVICE_UUID[] = "7a7e1000-8b1d-4ce8-9a67-9d2c80f57b30";
constexpr char DISTANCE_UUID[] = "7a7e1001-8b1d-4ce8-9a67-9d2c80f57b30";
VL6180X sensor;
BLECharacteristic *distanceCharacteristic = nullptr;
std::atomic<bool> connected(false), restartAdvertising(false);
bool sensorReady = false;
uint32_t lastMeasure = 0, lastInit = 0;
unsigned busErrors = 0;

class Callbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { connected = true; }
  void onDisconnect(BLEServer *) override {
    connected = false;
    restartAdvertising = true;
  }
};

void emitLine(const char *line) {
  // Never wait for a USB serial monitor: a battery-powered board must still run.
  if (Serial && Serial.availableForWrite() >= int(strlen(line))) Serial.print(line);
  if (ENABLE_BLE && connected && distanceCharacteristic) {
    distanceCharacteristic->setValue((uint8_t *)line, strlen(line));
    distanceCharacteristic->notify();
  }
}

bool initSensor() {
  Wire.beginTransmission(0x29);
  if (Wire.endTransmission() != 0) return false;
  // Model ID guards against a different ToF chip at the same I2C address.
  if (sensor.readReg(VL6180X::IDENTIFICATION__MODEL_ID) != 0xB4) return false;
  sensor.setTimeout(100);
  sensor.init();
  if (sensor.last_status != 0) return false;
  sensor.configureDefault();
  sensor.setScaling(1);  // Keep the native 1mm output units, not 2x/3x scaling.
  sensor.writeReg(VL6180X::SYSRANGE__MAX_CONVERGENCE_TIME, 30);
  busErrors = 0;
  return sensor.last_status == 0;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(5, 6);  // XIAO S3, not C3: GPIO5=SDA, GPIO6=SCL.
  Wire.setClock(100000);
  Wire.setTimeOut(50);
  if (ENABLE_BLE) {
    BLEDevice::init("MouseLift-S3");
    BLEServer *server = BLEDevice::createServer();
    server->setCallbacks(new Callbacks());
    BLEService *service = server->createService(SERVICE_UUID);
    distanceCharacteristic = service->createCharacteristic(
      DISTANCE_UUID, BLECharacteristic::PROPERTY_NOTIFY);
    distanceCharacteristic->addDescriptor(new BLE2902());
    service->start();
    BLEAdvertising *advertising = BLEDevice::getAdvertising();
    advertising->addServiceUUID(SERVICE_UUID);
    advertising->setScanResponse(true);
    advertising->start();
  }
  sensorReady = initSensor();
  lastInit = millis();
}

void loop() {
  if (ENABLE_BLE && restartAdvertising.exchange(false)) BLEDevice::startAdvertising();
  const uint32_t now = millis();
  if (now - lastMeasure < PERIOD_MS) { delay(1); return; }
  lastMeasure = now;
  if (!sensorReady) {
    emitLine("INVALID,NO_SENSOR\n");
    if (now - lastInit >= 1000) {
      lastInit = now;
      sensorReady = initSensor();
    }
    return;
  }
  const uint16_t mm = sensor.readRangeSingleMillimeters();
  const bool timeout = sensor.timeoutOccurred();
  const uint8_t busStatus = sensor.last_status;
  const uint8_t status = sensor.readRangeStatus();
  const bool busError = busStatus != 0 || sensor.last_status != 0;
  if (timeout || busError) {
    emitLine("INVALID,TIMEOUT\n");
    if (++busErrors >= 3) { sensorReady = false; lastInit = now; }
  } else if (status != 0 || mm == 0 || mm >= 255) {
    char line[20];
    snprintf(line, sizeof(line), "INVALID,RANGE_%u\n", status);
    emitLine(line);
    busErrors = 0;
  } else {
    char line[20];
    snprintf(line, sizeof(line), "DIST_MM,%u\n", mm);
    emitLine(line);
    busErrors = 0;
  }
}
