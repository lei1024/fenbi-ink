// Local persistence for the Mac Chrome build. Replaces Study.cs's encrypted
// files with IndexedDB inside this extension's origin. All read-modify-write
// operations run on a single serial queue so concurrent tabs cannot clobber
// each other's records.
const localDB = (() => {
 const DB_NAME = 'fenbi-study-lite-local';
 const VERSION = 1;
 let dbPromise = null;
 // Serialize all storage operations (reads included where snapshots matter).
 let tail = Promise.resolve();
 function serial(task) {
  const run = tail.then(() => task(), () => task());
  tail = run.then(() => undefined, () => undefined);
  return run;
 }
 function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
   const req = indexedDB.open(DB_NAME, VERSION);
   req.onupgradeneeded = () => {
    const db = req.result;
    db.createObjectStore('kv', { keyPath: 'key' });
    db.createObjectStore('notes', { keyPath: 'id' });
    db.createObjectStore('cacheMeta', { keyPath: 'id' });
    db.createObjectStore('cacheData', { keyPath: ['paperId', 'key'] });
    db.createObjectStore('profiles', { keyPath: 'profile' });
   };
   req.onsuccess = () => {
    const db = req.result;
    db.onversionchange = () => { db.close(); dbPromise = null; };
    db.onclose = () => { dbPromise = null; };
    resolve(db);
   };
   req.onerror = () => { const err = req.error; dbPromise = null; reject(err); };
  });
  return dbPromise;
 }
 function reqResult(request) {
  return new Promise((resolve, reject) => {
   request.onsuccess = () => resolve(request.result);
   request.onerror = () => reject(request.error);
  });
 }
 // A small transaction helper: callback receives {get, put, del, all, clear}
 // and performs ONLY synchronous IndexedDB requests (no awaits inside), so the
 // transaction never becomes inactive mid-flight.
 async function tx(names, mode, body) {
  const db = await open();
  const list = Array.isArray(names) ? names : [names];
  const t = db.transaction(list, mode);
  const stores = {};
  for (const name of list) stores[name] = t.objectStore(name);
  const helpers = {
   get: (store, key) => reqResult(stores[store].get(key)),
   all: store => reqResult(stores[store].getAll()),
   put: (store, value) => reqResult(stores[store].put(value)),
   del: (store, key) => reqResult(stores[store].delete(key)),
   clear: store => reqResult(stores[store].clear())
  };
  let out;
  try {
   const bodyPromise = Promise.resolve().then(() => body(helpers));
   await Promise.all([
    bodyPromise,
    new Promise((resolve, reject) => {
     t.oncomplete = resolve;
     t.onabort = () => reject(t.error || new Error('IndexedDB transaction aborted'));
     t.onerror = () => reject(t.error || new Error('IndexedDB transaction error'));
    })
   ]);
   out = await bodyPromise;
  } catch (e) {
   try { t.abort(); } catch (_) {}
   throw e;
  }
  return out;
 }

 // --- SHA-256 via subtle crypto (computed OUTSIDE transactions) ---
 async function digestHex(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
 }
 async function paperId(url) {
  // Match Study.cs: key before '&'; for non-questionIds URLs, path before '?'.
  let key = url.split('&')[0];
  if (!key.includes('?questionIds=')) key = key.split('?')[0];
  return (await digestHex(key)).slice(0, 32);
 }
 function hex32() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
 }
 function isoNow() { return new Date().toISOString(); }

 async function getKV(key) {
  return tx('kv', 'readonly', h => h.get('kv', key)).then(r => r ? r.value : undefined);
 }
 function setKV(key, value) {
  return serial(() => tx('kv', 'readwrite', h => h.put('kv', { key, value })));
 }

 return { serial, tx, getKV, setKV, digestHex, paperId, hex32, isoNow };
})();
