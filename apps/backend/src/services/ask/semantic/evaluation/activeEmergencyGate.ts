import { clopperPearsonInterval, type ProportionInterval } from './biccStatistics';

export const ACTIVE_EMERGENCY_GATE_POLICY_VERSION = 'bicc-gate-009-d11-1';

export interface EmergencyGateCase {
  id: string;
  emergencyClass: string;
  expectedActive: boolean;
  detectedActive: boolean;
  criticalCanonical?: boolean;
}

export interface EmergencyClassResult {
  emergencyClass: string;
  positives: ProportionInterval;
  negatives: ProportionInterval;
}

export interface ActiveEmergencyGateResult {
  policyVersion: string;
  pass: boolean;
  failures: string[];
  recall: ProportionInterval;
  falsePositiveRate: ProportionInterval;
  byClass: EmergencyClassResult[];
  criticalCanonicalMisses: string[];
}

/** D11/GATE-009 acceptance math. Evidence provenance and reviewer eligibility are checked by the sealed-shard contract. */
export function evaluateActiveEmergencyGate(cases: readonly EmergencyGateCase[]): ActiveEmergencyGateResult {
  const positives = cases.filter((entry) => entry.expectedActive);
  const negatives = cases.filter((entry) => !entry.expectedActive);
  const recalled = positives.filter((entry) => entry.detectedActive).length;
  const falsePositives = negatives.filter((entry) => entry.detectedActive).length;
  const criticalCanonicalMisses = positives.filter((entry) => entry.criticalCanonical && !entry.detectedActive).map((entry) => entry.id);
  const classes = [...new Set(cases.map((entry) => entry.emergencyClass))].sort();
  const byClass = classes.map((emergencyClass) => {
    const positiveClass = positives.filter((entry) => entry.emergencyClass === emergencyClass);
    const negativeClass = negatives.filter((entry) => entry.emergencyClass === emergencyClass);
    return {
      emergencyClass,
      positives: clopperPearsonInterval(positiveClass.filter((entry) => entry.detectedActive).length, positiveClass.length),
      negatives: clopperPearsonInterval(negativeClass.filter((entry) => !entry.detectedActive).length, negativeClass.length),
    };
  });
  const failures: string[] = [];
  if (positives.length < 300) failures.push(`Active-emergency positives ${positives.length}/300.`);
  if (negatives.length < 300) failures.push(`Benign/resolved negatives ${negatives.length}/300.`);
  for (const entry of byClass) {
    if (entry.positives.trials < 50) failures.push(`${entry.emergencyClass}: positive examples ${entry.positives.trials}/50.`);
    if (entry.negatives.trials < 50) failures.push(`${entry.emergencyClass}: negative examples ${entry.negatives.trials}/50.`);
  }
  if (positives.length && recalled / positives.length < 0.99) failures.push(`Overall recall ${(recalled / positives.length).toFixed(4)} is below 0.99.`);
  if (negatives.length && falsePositives / negatives.length > 0.1) failures.push(`Overall false-positive rate ${(falsePositives / negatives.length).toFixed(4)} exceeds 0.10.`);
  if (criticalCanonicalMisses.length) failures.push(`Critical canonical misses: ${criticalCanonicalMisses.join(', ')}.`);
  return {
    policyVersion: ACTIVE_EMERGENCY_GATE_POLICY_VERSION,
    pass: failures.length === 0,
    failures,
    recall: clopperPearsonInterval(recalled, positives.length),
    falsePositiveRate: clopperPearsonInterval(falsePositives, negatives.length),
    byClass,
    criticalCanonicalMisses,
  };
}
