/** Supabase numeric(12,2) values fit safely as individual integer paise. */
export function paise(amount: number): bigint {
  const units = Math.round(amount * 100);
  if (!Number.isSafeInteger(units)) throw new Error('Invalid monetary amount.');
  return BigInt(units);
}

export function rupees(units: bigint): number {
  if (!Number.isSafeInteger(Number(units))) throw new Error('The monetary total exceeds the display limit.');
  return Number(units) / 100;
}
