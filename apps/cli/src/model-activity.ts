/**
 * What each model has done since the program started: how often it was asked, how often it answered,
 * how long it took, what it cost, and the last trouble it had. Settings shows it, so the reader can see
 * which model is doing the work. Nothing here is saved; a restart starts the count again.
 */

export interface ModelActivity {
  readonly calls: number;
  readonly failed: number;
  readonly lastOkAt?: string;
  readonly lastFailAt?: string;
  /** One plain sentence about the last failure. */
  readonly lastTrouble?: string;
  /** Average seconds for an answer, over the answers given. */
  readonly averageSeconds?: number;
  readonly tokens: number;
  readonly dollars: number;
}

type Tally = { calls: number; failed: number; okMs: number; ok: number; lastOkAt?: number; lastFailAt?: number; lastTrouble?: string; tokens: number; dollars: number };

const tallies = new Map<string, Tally>();
const startedAt = Date.now();

function tallyOf(model: string): Tally {
  let tally = tallies.get(model);
  if (!tally) {
    tally = { calls: 0, failed: 0, okMs: 0, ok: 0, tokens: 0, dollars: 0 };
    tallies.set(model, tally);
  }
  return tally;
}

export function noteAnswer(model: string, ms: number, cost?: { readonly input: number; readonly output: number; readonly dollars: number }): void {
  const tally = tallyOf(model);
  tally.calls += 1;
  tally.ok += 1;
  tally.okMs += ms;
  tally.lastOkAt = Date.now();
  if (cost) {
    tally.tokens += cost.input + cost.output;
    tally.dollars += cost.dollars;
  }
}

export function noteFailure(model: string, trouble: string): void {
  const tally = tallyOf(model);
  tally.calls += 1;
  tally.failed += 1;
  tally.lastFailAt = Date.now();
  tally.lastTrouble = trouble;
}

export function activityOf(model: string): ModelActivity {
  const tally = tallies.get(model);
  if (!tally) return { calls: 0, failed: 0, tokens: 0, dollars: 0 };
  return {
    calls: tally.calls,
    failed: tally.failed,
    tokens: tally.tokens,
    dollars: tally.dollars,
    ...(tally.lastOkAt ? { lastOkAt: new Date(tally.lastOkAt).toISOString() } : {}),
    ...(tally.lastFailAt ? { lastFailAt: new Date(tally.lastFailAt).toISOString() } : {}),
    ...(tally.lastTrouble ? { lastTrouble: tally.lastTrouble } : {}),
    ...(tally.ok > 0 ? { averageSeconds: Math.round(tally.okMs / tally.ok / 100) / 10 } : {}),
  };
}

export function activitySince(): string {
  return new Date(startedAt).toISOString();
}

/** Tests start from nothing. */
export function forgetActivity(): void {
  tallies.clear();
}
