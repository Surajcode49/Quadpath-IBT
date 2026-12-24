// After 5 wrong passwords for the same account from the same address, wait one minute.
const LIMIT = 5;
const LOCK_MS = 60 * 1000;
const fails = new Map<string, { count: number; until: number }>();

export function isLocked(key: string): boolean {
  const f = fails.get(key);
  if (!f || f.count < LIMIT) return false;
  if (Date.now() < f.until) return true;
  fails.delete(key);
  return false;
}

export function recordFail(key: string) {
  if (fails.size > 20000) fails.clear();
  const count = (fails.get(key)?.count ?? 0) + 1;
  fails.set(key, { count, until: Date.now() + LOCK_MS });
}

export function recordSuccess(key: string) {
  fails.delete(key);
}
