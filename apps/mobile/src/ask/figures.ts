/** A plain dollar figure ("$1,240", "-$12,300", "-$1.2K", "$2.1M"). Ranges and "$80 a month" are not compared as one number. */
export function dollars(value: string | null | undefined): number | null {
  const [, minus, digits, unit] = /^([-−–]?)\$(\d[\d,]*(?:\.\d+)?)\s?([KM]?)$/i.exec(value?.trim() ?? '') ?? [];
  if (!digits) return null;
  const n = Number(digits.replace(/,/g, '')) * ({ K: 1e3, M: 1e6 }[unit.toUpperCase()] ?? 1);
  return minus ? -n : n;
}

export interface Bar { /** Where it starts and how long it is, in percent of the track. */ left: number; width: number; below: boolean }

/** Figures of one kind on one scale that always includes zero. Null unless every one of them can be read and they differ from nothing. */
export function barsFor(values: Array<string | null | undefined>): { bars: Bar[]; /** Where zero is, when something is below it. */ zero: number | null } | null {
  const figures = values.map(dollars);
  if (figures.length < 2 || figures.some(n => n === null)) return null;
  const known = figures as number[];
  const low = Math.min(0, ...known);
  const high = Math.max(0, ...known);
  if (high === low) return null;
  const at = (n: number) => ((n - low) / (high - low)) * 100;
  return {
    zero: low < 0 ? at(0) : null,
    bars: known.map(n => ({ left: Math.min(at(n), at(0)), width: Math.abs(at(n) - at(0)), below: n < 0 })),
  };
}
