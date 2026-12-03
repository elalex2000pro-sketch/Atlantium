type FocusStorage = Pick<Storage, "getItem" | "setItem">;

// Reads and writes must use this transaction's snapshot. A different browser
// process can still see the previous localStorage value after a lock releases.
// The localStorage copy preserves the existing format and emits storage events.
async function withDatabaseLock<T>(key: string, operation: (storage: FocusStorage) => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("autopilot-focus-coordination", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("lock");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error("Focus coordination database is blocked"));
    };
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("lock", "readwrite");
      const store = transaction.objectStore("lock");
      const request = store.get(key);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error);
      request.onsuccess = () => {
        try {
          result = operation({
            getItem: () => request.result ?? localStorage.getItem(key),
            setItem: (_, value) => {
              const write = store.put(value, key);
              write.onsuccess = () => {
                try {
                  localStorage.setItem(key, value);
                } catch (error) {
                  transaction.abort();
                  reject(error);
                }
              };
            },
          });
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      };
    });
  } finally {
    db.close();
  }
}

export async function withFocusLock<T>(key: string, operation: (storage: FocusStorage) => T): Promise<T> {
  const transact = () => withDatabaseLock(key, operation);
  if (navigator.locks?.request) return await navigator.locks.request(key, transact);
  return transact();
}
