import { randomUUID } from 'node:crypto';

/** Case memory: what the customer has said so far, so a follow-up only needs the missing details. In memory, with expiry. */
export function makeMemory({ ttlMs = 30 * 60_000, maxCases = 500, now = () => Date.now() } = {}) {
  const cases = new Map();
  const live = (id) => {
    const found = cases.get(id);
    if (found && now() - found.at > ttlMs) { cases.delete(id); return undefined; }
    return found;
  };
  return {
    read: (id) => live(id)?.story,
    save(story, id) {
      const key = id && live(id) ? id : randomUUID();
      cases.delete(key);
      if (cases.size >= maxCases) cases.delete(cases.keys().next().value);
      cases.set(key, { story, at: now() });
      return key;
    },
  };
}
