// Unified local backend entry point (replaces native messaging to Study.exe).
// All modules in this file's importScripts scope run inside the service worker.
const localBackend = (() => {
 let initialized = null;
 function ready() {
  initialized ??= localModel.ensureSeeded().catch(() => {});
  return initialized;
 }

 // Port of worker.js's post-native storage notifications, so every open
 // solution tab refreshes its cache list and invalidates removed items.
 async function notifyCache(action, request, result) {
  if (!result || result.error || !result.ok) return;
  if (action === 'cacheRename') {
   await chrome.storage.local.set({ cacheRenamed: crypto.randomUUID() });
  } else if (action === 'cacheRemoveAnswer') {
   await chrome.storage.local.set({ cacheRemoved: { id: result.id, number: request.number, rev: crypto.randomUUID() } });
  } else if (action === 'cacheDelete' || action === 'cacheClear') {
   await chrome.storage.local.set({ cacheRemoved: { id: request.id || '', rev: crypto.randomUUID() } });
  }
 }

 async function handleCache(request) {
  await ready();
  const result = await localCache.handle(request);
  await notifyCache(request.action, request, result);
  return result;
 }

 async function handleNotes(request) {
  await ready();
  return localNotes.handle(request);
 }

 async function handleModel(request) {
  await ready();
  return localModel.handle(request);
 }

 async function handleStudyTask(request, signal) {
  await ready();
  return localModel.handle(request, { signal });
 }

 return { ready, handleCache, handleNotes, handleModel, handleStudyTask };
})();
