// One local writer. Group nearby changes into a single atomic JSON replacement
// and acknowledge each request only after its batch has been persisted.
import { loadStore, saveStore, type Store } from "./scores.ts";

interface Write {
  key: string;
  apply: (store: Store) => boolean;
  resolve: (changed: boolean) => void;
  reject: (error: unknown) => void;
}

export function openScores(path: string, invalidate: () => void) {
  let store = loadStore(path);
  const pending: Write[] = [];

  function flush() {
    const batch = pending.splice(0);
    const undo = new Map<string, () => void>();
    try {
      const changed = batch.map(({ key, apply }) => {
        if (!undo.has(key)) {
          // Posts are replaced; vote dictionaries are mutated in place.
          const post = store.posts[key];
          const votes = store.votes[key] && { ...store.votes[key] };
          const reasons = store.reasons?.[key] && { ...store.reasons[key] };
          undo.set(key, () => {
            if (post) store.posts[key] = post;
            else delete store.posts[key];
            if (votes) store.votes[key] = votes;
            else delete store.votes[key];
            if (store.reasons) {
              if (reasons) store.reasons[key] = reasons;
              else delete store.reasons[key];
            }
          });
        }
        return apply(store);
      });
      if (changed.some(Boolean)) {
        saveStore(path, store);
        invalidate();
      }
      batch.forEach((w, i) => w.resolve(changed[i]));
    } catch (error) {
      for (const restore of undo.values()) restore();
      store = { ...store }; // Discard the derived account index for the failed batch.
      invalidate();
      batch.forEach((w) => w.reject(error));
    }
  }

  return {
    get store() { return store; },
    write(key: string, apply: Write["apply"]) {
      return new Promise<boolean>((resolve, reject) => {
        pending.push({ key, apply, resolve, reject });
        if (pending.length === 1) setTimeout(flush, 20);
      });
    },
  };
}
