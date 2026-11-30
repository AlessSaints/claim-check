import { createHash, timingSafeEqual } from 'node:crypto';

export const MIN_CODE = 12;
const digest = (value) => createHash('sha256').update(String(value)).digest();

/**
 * Without the right code the model is never called. Wrong guesses are counted for the whole app: after too many in
 * a minute, everything is refused until the minute passes.
 */
export function makeAccess(code, { maxWrong = 20, now = () => Date.now() } = {}) {
  const expected = typeof code === 'string' && code.length >= MIN_CODE ? digest(code) : null;
  let wrong = [];
  return (given) => {
    if (!expected) return 'locked';
    wrong = wrong.filter((at) => now() - at < 60_000);
    if (wrong.length >= maxWrong) return 'too_many';
    if (typeof given === 'string' && given && timingSafeEqual(digest(given), expected)) return 'ok';
    wrong.push(now());
    return 'denied';
  };
}

/** A hosted app fails closed: with no valid code configured, nobody gets in. Local runs without a code stay open. */
export function accessFromEnv(env) {
  if (env.ACCESS_CODE || env.RENDER) return makeAccess(env.ACCESS_CODE);
  return () => 'ok';
}
