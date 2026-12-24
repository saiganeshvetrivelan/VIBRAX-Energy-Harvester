/*
  ESP32 / Arduino Example Sketch — Smart Vehicle Mechanical Energy Harvesting Node
  --------------------------------------------------------------------------------
  Emits newline-delimited JSON (NDJSON) matching the dashboard's documented schema:
  docs/DATA_SCHEMA.md and shared/telemetry.schema.json.

  IMPORTANT SAFETY / HONESTY NOTES:
  1. Hardware performs ALL electrical protection (TVS/clamping/divider/isolation).
     NEVER connect raw high-voltage TENG outputs directly to an MCU ADC pin!
  2. Replace placeholder ADC scaling factors with calibrated divider constants.
  3. Any unmeasured sensor channel should be OMITTED or sent as JSON `null`
     so the dashboard displays "N/A" rather than inventing zeros.
  4. Battery SOC is omitted (null -> "N/A") because no BMS is attached here.
*/

#include <Arduino.h>

// Adjust pins for your ESP32 board and calibrated analog front-end.
constexpr int PIN_TENG_RAW_SCALED   = 34; // Scaled bipolar raw signal biased to Vref/2
constexpr int PIN_SUSP_RAW_SCALED   = 35;
constexpr int PIN_ENG_RAW_SCALED    = 32;
constexpr int PIN_TENG_COND_V       = 33;
constexpr int PIN_SUSP_COND_V       = 25; // Note: use ADC1 pins if Wi-Fi is enabled
constexpr int PIN_ENG_COND_V        = 26;
constexpr int PIN_SUPERCAP_V        = 36;
constexpr int PIN_BATTERY_V         = 39;

// PLACEHOLDER scaling constants — calibrate with a reference multimeter/scope!
constexpr float ADC_REF_V           = 3.3f;
constexpr float ADC_MAX             = 4095.0f;
constexpr float TENG_DIVIDER_SCALE  = 80.0f; // Example only — NOT calibrated
constexpr float SUSP_DIVIDER_SCALE  = 12.0f;
constexpr float ENG_DIVIDER_SCALE   = 10.0f;
constexpr float SC_DIVIDER_SCALE    = 6.0f;
constexpr float BAT_DIVIDER_SCALE   = 6.0f;

// Burst waveform sampling parameters (preserves short TENG pulses)
constexpr int TENG_BLOCK_SAMPLES    = 40;
constexpr unsigned long TENG_DT_US  = 500;   // 2000 Hz
constexpr unsigned long FRAME_MS    = 100;   // 10 Hz NDJSON telemetry frame rate

float tengBlock[TENG_BLOCK_SAMPLES];
unsigned long lastFrameMs = 0;

float readAdcVolts(int pin) {
  return (analogRead(pin) / ADC_MAX) * ADC_REF_V;
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);
  delay(500);
}

void loop() {
  unsigned long nowMs = millis();
  if (nowMs - lastFrameMs < FRAME_MS) {
    return;
  }
  lastFrameMs = nowMs;

  // Capture high-rate TENG waveform block (biased at ADC_REF_V / 2)
  unsigned long nextSampleUs = micros();
  for (int i = 0; i < TENG_BLOCK_SAMPLES; ++i) {
    while ((long)(micros() - nextSampleUs) < 0) {
      // busy-wait for deterministic 2 kHz sample spacing
    }
    float vBias = readAdcVolts(PIN_TENG_RAW_SCALED) - (ADC_REF_V * 0.5f);
    tengBlock[i] = vBias * TENG_DIVIDER_SCALE;
    nextSampleUs += TENG_DT_US;
  }

  // Sample conditioned DC voltages (currents omitted as null if no shunt sensor fitted)
  float tengCondV = readAdcVolts(PIN_TENG_COND_V) * 2.0f;
  float suspCondV = readAdcVolts(PIN_SUSP_COND_V) * SUSP_DIVIDER_SCALE;
  float engCondV  = readAdcVolts(PIN_ENG_COND_V)  * ENG_DIVIDER_SCALE;
  float scV       = readAdcVolts(PIN_SUPERCAP_V)  * SC_DIVIDER_SCALE;
  float batV      = readAdcVolts(PIN_BATTERY_V)   * BAT_DIVIDER_SCALE;
  float monoS     = nowMs / 1000.0f;

  // Emit one newline-delimited JSON object
  Serial.print("{\"monotonic_s\":");
  Serial.print(monoS, 3);
  Serial.print(",\"harvesters\":{\"teng\":{\"raw\":{\"waveform\":{\"sample_rate_hz\":2000,\"unit\":\"V\",\"kind\":\"raw\",\"samples\":[");
  for (int i = 0; i < TENG_BLOCK_SAMPLES; ++i) {
    if (i > 0) Serial.print(',');
    Serial.print(tengBlock[i], 2);
  }
  Serial.print("]}},\"conditioned\":{\"voltage_v\":");
  Serial.print(tengCondV, 3);
  Serial.print(",\"current_a\":null}},");

  // Suspension & Engine (omit unmeasured current_a -> dashboard shows N/A)
  Serial.print("\"suspension\":{\"conditioned\":{\"voltage_v\":");
  Serial.print(suspCondV, 3);
  Serial.print(",\"current_a\":null}},");

  Serial.print("\"engine\":{\"conditioned\":{\"voltage_v\":");
  Serial.print(engCondV, 3);
  Serial.print(",\"current_a\":null}}},");

  // Storage (SOC strictly omitted / null because no BMS is attached)
  Serial.print("\"storage\":{\"supercapacitor\":{\"voltage_v\":");
  Serial.print(scV, 3);
  Serial.print(",\"current_a\":null},\"battery\":{\"voltage_v\":");
  Serial.print(batV, 3);
  Serial.print(",\"current_a\":null,\"temperature_c\":null,\"soc_pct\":null}}}");
  Serial.println();
}
