// The load of a lazy page's part (web/lazypage.tsx): one at a time, kept once it worked, and tried again after it failed
// (while the app shows its saved copy without a connection, a part that was never kept cannot load; it loads once the
// connection is back). Pure; tested in web/lazyload.test.ts.

/** `load` once; a failed load is forgotten, so the next call loads again. */
export function onceUntilFail<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () =>
    (pending ??= load().catch((e: unknown) => {
      pending = null;
      throw e;
    }));
}

/** What a part that failed to load shows: a note while the app shows its saved copy, else the app's error screen. */
export const failedPart = (copyShown: boolean): 'offline-note' | 'error-screen' => (copyShown ? 'offline-note' : 'error-screen');
