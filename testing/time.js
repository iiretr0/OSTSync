// Time that only moves when a test says so, so that a two-minute wait takes milliseconds.
import { mock } from 'node:test';

const STEP_MS = 50;
const settle = () => new Promise((resolve) => setImmediate(resolve)); // lets promises and observers finish

export function stopClock() {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 0, 1) });
}

export async function advance(ms) {
  await settle();
  for (let passed = 0; passed < ms; passed += STEP_MS) {
    mock.timers.tick(Math.min(STEP_MS, ms - passed));
    await settle();
  }
}

/** Moves time until `test` is true. Fails when that takes longer than `limit`. */
export async function until(test, what, limit = 30_000) {
  await settle();
  for (let passed = 0; !test(); passed += STEP_MS) {
    if (passed >= limit) throw new Error(`Waited ${limit / 1000}s for this: ${what}`);
    await advance(STEP_MS);
  }
}
