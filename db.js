// IndexedDB, the iPhone's on-device database. Every record has an "id".
const STORES = ['tasks', 'notes', 'board', 'meta', 'photos', 'work']; // photos: the photo library (version 2); work: the Work room (version 3)
let connection, queue = Promise.resolve();

const open = () => connection ??= new Promise((resolve, reject) => {
  const request = indexedDB.open('my-daily-room', 3);
  request.onupgradeneeded = () => STORES.forEach(s => { if (!request.result.objectStoreNames.contains(s)) request.result.createObjectStore(s, { keyPath: 'id' }); }); // adds what is missing, keeps the rest
  request.onerror = () => { connection = null; reject(request.error); };
  request.onsuccess = () => {
    const db = request.result;
    db.onclose = () => { connection = null; };
    db.onversionchange = () => { db.close(); connection = null; };
    resolve(db);
  };
});

async function attempt(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORES, mode), result = work(s => t.objectStore(s));
    t.oncomplete = () => resolve(result);
    t.onabort = () => reject(t.error || new Error('Storage stopped'));
  });
}

// iOS can drop the database connection while the app is in the background, so reopen and retry once.
const run = (mode, work) => attempt(mode, work).catch(error => {
  if (error?.name === 'QuotaExceededError') throw error;
  connection = null;
  return attempt(mode, work);
});

// Writes wait their turn, so a retried old save can never land on top of a newer one.
const write = work => {
  const job = queue.then(() => run('readwrite', work));
  queue = job.catch(() => {});
  return job;
};

export async function loadAll() {
  const requests = await run('readonly', store => STORES.map(s => store(s).getAll()));
  return Object.fromEntries(STORES.map((s, i) => [s, requests[i].result]));
}
export const put = (name, ...items) => write(store => items.forEach(i => store(name).put(i)));
export const del = (name, ...ids) => write(store => ids.forEach(id => store(name).delete(id)));
// One transaction: the import either fully succeeds or changes nothing.
export const replaceAll = data => write(store => ['tasks', 'notes', 'board', ...(data.work ? ['work'] : [])].forEach(s => {
  store(s).clear();
  data[s].forEach(i => store(s).put(i));
}));
