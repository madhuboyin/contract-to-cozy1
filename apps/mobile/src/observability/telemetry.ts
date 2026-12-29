import { Platform } from 'react-native';
import { APP_VERSION } from '../config';
import { redact, type TelemetryValue } from './redact';

export type TelemetryEvent =
  | 'app_start' | 'auth_failure' | 'ask_latency' | 'ask_unsupported' | 'upload_failure'
  | 'refresh_failure' | 'sign_out' | 'crash';

export type TelemetrySink = (record: Record<string, TelemetryValue>) => void;

// No crash/analytics vendor is chosen yet. Development builds log redacted records; a vendor sink is
// set with setTelemetrySink once one is configured. Nothing unredacted is ever handed to a sink.
let sink: TelemetrySink = __DEV__ ? record => console.info('[telemetry]', record) : () => undefined;

export function setTelemetrySink(next: TelemetrySink) {
  sink = next;
}

export function record(event: TelemetryEvent, fields: Record<string, unknown> = {}) {
  try {
    sink(redact({ ...fields, event, platform: Platform.OS, appVersion: APP_VERSION }));
  } catch {
    // Telemetry must never break the app.
  }
}
