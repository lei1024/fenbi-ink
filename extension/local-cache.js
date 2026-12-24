// Paper cache on IndexedDB, porting Study.cs PaperCache rules:
// - cacheMeta: {id, title, url, updated, bytes}
// - cacheData: {paperId, key: "<number>-<digest32>" | "review", data, version, bytes, updated}
const localCache = (() => {
 const ID32 = /^[a-f0-9]{32}$/;
 const ANSWER_KEY = /^[1-9][0-9]{0,5}-[a-f0-9]{32}$/;
 const URL_RE = /^https:\/\/spa\.fenbi\.com\/ti\/(?:exam\/solution\/[a-zA-Z0-9_~-]+(?:\/[a-zA-Z0-9_~-]+)*|view\/questions\/solution\?questionIds=[a-zA-Z0-9_~,%\-]+|view\/(?:error|collect|note)\/[a-zA-Z0-9_~-]+)(?:\?(?:routecs|examcatid|startDate|endDate|isAsc)=[a-zA-Z0-9_-]+(?:&(?:routecs|examcatid|startDate|endDate|isAsc)=[a-zA-Z0-9_-]+)*)?$/;
 const get = (m, k) => (m && m[k] !== undefined && m[k] !== null ? String(m[k]) : '');
 const fail = error => ({ error });
 const encoder = new TextEncoder();

 async function computeVersion(data) {
  return localDB.digestHex(JSON.stringify(data));
 }

 function isPrivate(value, depth = 0) {
  if (depth > 40) return true;
  if (Array.isArray(value)) return value.some(v => isPrivate(v, depth + 1));
  if (value && typeof value === 'object') {
   return Object.entries(value).some(([k, v]) =>
    /(secret|password|authorization|credential|api[-_]?key|cookie|headers|(^|[-_])(key|token|auth)$)/i.test(k) || isPrivate(v, depth + 1));
  }
  if (typeof value === 'string') return /(\bsk-[a-z0-9_-]{10,}|bearer\s+\S+|-----BEGIN .*PRIVATE KEY|[?&](api[-_]?key|access_token|token|key)=)/i.test(value);
  return false;
 }

 // Deterministic unique title without async crypto inside transactions.
 function uniqueTitleSync(metaList, title, exceptId, nowMs) {
  const used = new Set(metaList.filter(m => m.id !== exceptId).map(m => m.title || ''));
  if (!used.has(title)) return title;
  const d = new Date(nowMs);
  const pad = n => String(n).padStart(2, '0');
  const stamp = title + ' · ' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  let candidate = stamp;
  for (let i = 2; used.has(candidate); i++) candidate = stamp + ' (' + i + ')';
  return candidate;
 }

 async function writePaper(url, m, isReview) {
  // Pre-compute hashes outside IndexedDB transactions.
  const id = await localDB.paperId(url);
  const number = get(m, 'number'), digest = get(m, 'digest');
  const key = isReview ? 'review' : number + '-' + digest;
  if (isReview) {
   const review = m.record;
   if (!review || typeof review !== 'object' || !review.result || typeof review.result !== 'object' || get(review, 'score') === '' || isPrivate(review))
    return fail('复盘缓存格式无效。');
  } else if (!m.record || typeof m.record !== 'object' || Array.isArray(m.record)) {
   return fail('缓存内容无效。');
  }
  const data = m.record;
  const bytes = encoder.encode(JSON.stringify(data)).length;
  const limit = isReview ? 128000 : 900000;
  if (bytes > limit) return fail(isReview ? '复盘记录过大，未保存。' : '单题记录过大，本次更新未缓存。');
  const newVersion = await computeVersion(data);
  const now = new Date();
  const nowIso = now.toISOString(), nowMs = now.getTime();
  const requestedIfVersion = get(m, 'ifVersion');
  let computedMetaId = id;

  return localDB.serial(() => localDB.tx(['cacheMeta', 'cacheData'], 'readwrite', async h => {
   const allData = await h.all('cacheData');
   const paperRows = allData.filter(r => r.paperId === computedMetaId);
   const answers = paperRows.filter(r => ANSWER_KEY.test(r.key));
   const meta = (await h.get('cacheMeta', computedMetaId)) || null;

   // Compute version tokens for comparison from stored version field.
   const reviewRow = paperRows.find(r => r.key === 'review');
   const curReviewVersion = reviewRow ? (reviewRow.version || '') : '';

   if (isReview) {
    if (!('ifVersion' in m) || get(m, 'ifVersion') !== curReviewVersion)
     return fail('本卷复盘已在其他页面更新或删除，请刷新试卷。');
   } else {
    if ('ifVersion' in m) {
     const existing = answers.find(r => r.key.startsWith(number + '-'));
     const curVersion = existing ? (existing.version || '') : '';
     if (get(m, 'ifVersion') !== curVersion)
      return fail('本题缓存已更改或删除。请先复制需要保留的内容，再刷新页面。');
    }
   }

   let nextMeta = meta;
   if (!meta) {
    const allMeta = await h.all('cacheMeta');
    let title = get(m, 'title').trim();
    if (!title || title.length > 160) title = '粉笔练习';
    title = await uniqueTitleSync(allMeta, title, null, nowMs);
    nextMeta = { id: computedMetaId, title, url, updated: nowIso, updatedMs: nowMs };
   } else if (!get(meta, 'url')) {
    return fail('无法读取这套试卷的缓存，请在右侧「试卷缓存」中删除后重试。');
   }
   nextMeta = { ...nextMeta, updated: nowIso, updatedMs: nowMs };
   await h.put('cacheMeta', nextMeta);
   await h.put('cacheData', { paperId: computedMetaId, key, data, version: newVersion, bytes, updated: nowIso, updatedMs: nowMs });
   if (!isReview) {
    for (const old of answers) {
     if (old.key !== key && old.key.startsWith(number + '-')) await h.del('cacheData', [computedMetaId, old.key]);
    }
   }
   return { ok: true, id: computedMetaId, version: newVersion };
  }));
 }

 async function listOrInfo(settings, m) {
  const offsetRaw = Number.parseInt(get(m, 'offset'), 10);
  const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;
  const pageUrl = get(m, 'url');
  const wantCurrent = !settings && offset === 0 && pageUrl !== '';
  const currentId = wantCurrent ? await localDB.paperId(pageUrl) : '';
  return localDB.serial(() => localDB.tx(['cacheMeta', 'cacheData'], 'readonly', async h => {
   const metaList = await h.all('cacheMeta');
   const dataList = await h.all('cacheData');
   const byPaper = new Map();
   for (const row of dataList) {
    if (!byPaper.has(row.paperId)) byPaper.set(row.paperId, []);
    byPaper.get(row.paperId).push(row);
   }
   const all = [];
   let totalBytes = 0, paperCount = 0;
   const entries = {};
   for (const meta of metaList) {
    const rows = byPaper.get(meta.id) || [];
    let size = meta.title || meta.url ? new TextEncoder().encode(JSON.stringify({ title: meta.title, url: meta.url })).length + 32 : 0;
    const hasHeader = size !== 0;
    let count = 0, lastMs = Number(meta.updatedMs || 0);
    const reviewRow = rows.find(r => r.key === 'review');
    const hasReview = !!reviewRow;
    if (reviewRow) { size += reviewRow.bytes || 0; lastMs = Math.max(lastMs, reviewRow.updatedMs || 0); }
    for (const row of rows) {
     if (!ANSWER_KEY.test(row.key)) continue;
     size += row.bytes || 0; count++;
     lastMs = Math.max(lastMs, row.updatedMs || 0);
     if (meta.id === currentId) {
      const idx = row.key.indexOf('-');
      entries[row.key.slice(0, idx)] = row.key.slice(idx + 1);
     }
    }
    if (size === 0) continue;
    totalBytes += size; paperCount++;
    if (settings) continue;
    all.push({
     id: meta.id, hasHeader, title: meta.title || '', url: meta.url || '',
     count, hasReview, bytes: size, updated: new Date(lastMs || Date.now()).toISOString(), _ms: lastMs
    });
   }
   if (settings) {
    return {
     total: paperCount, bytes: totalBytes,
     folder: 'Chrome 扩展本地存储（IndexedDB）',
     cache: 'IndexedDB · fenbi-study-lite-local',
     installed: 0
    };
   }
   all.sort((a, b) => (b._ms - a._ms) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
   const start = Math.min(offset, all.length);
   // Match Study.cs: GetRange(offset, Min(64, all.Count - offset)).
   const slice = all.slice(start, start + Math.min(64, all.length - start)).map(({ _ms, ...rest }) => rest);
   return { papers: slice, total: all.length, bytes: totalBytes, currentId, entries };
  }));
 }

 async function changePaper(m, rename) {
  const id = get(m, 'id');
  if (!ID32.test(id)) return fail('无效的试卷编号。');
  return localDB.serial(() => localDB.tx(['cacheMeta', 'cacheData'], 'readwrite', async h => {
   const meta = await h.get('cacheMeta', id);
   if (!meta) return fail('缓存已不存在，请刷新列表。');
   if ('ifTitle' in m && String(m.ifTitle) !== (meta.title || '')) return fail('名称已变更，请刷新列表后重试。');
   if (!rename) {
    const rows = await h.all('cacheData');
    for (const r of rows) if (r.paperId === id) await h.del('cacheData', [r.paperId, r.key]);
    await h.del('cacheMeta', id);
    return { ok: true };
   }
   if (!get(meta, 'url')) return fail('无法读取这套试卷的名称。');
   const name = get(m, 'title').trim();
   if (!name || name.length > 160 || /[\u0000-\u001f\u007f]/.test(name)) return fail('请填写 1 至 160 个字符的名称。');
   let nextTitle = meta.title || '';
   if (name !== nextTitle) {
    const allMeta = await h.all('cacheMeta');
    nextTitle = uniqueTitleSync(allMeta, name, id, Date.now());
    await h.put('cacheMeta', { ...meta, title: nextTitle, updatedMs: Date.now(), updated: new Date().toISOString() });
   }
   return { ok: true, title: nextTitle };
  }));
 }

 async function removeAnswer(url, m) {
  const id = await localDB.paperId(url);
  const number = get(m, 'number'), digest = get(m, 'digest');
  const key = number + '-' + digest;
  return localDB.serial(() => localDB.tx(['cacheMeta', 'cacheData'], 'readwrite', async h => {
   const rows = (await h.all('cacheData')).filter(r => r.paperId === id);
   const answers = rows.filter(r => ANSWER_KEY.test(r.key));
   if ('ifVersion' in m) {
    const existing = answers.find(r => r.key.startsWith(number + '-'));
    const curVersion = existing ? (existing.version || '') : '';
    if (get(m, 'ifVersion') !== curVersion)
     return fail('本题缓存已更改或删除。请先复制需要保留的内容，再刷新页面。');
   }
   if (answers.some(r => r.key !== key && r.key.startsWith(number + '-')))
    return fail('本题缓存已更新，请刷新后再清除。');
   await h.del('cacheData', [id, key]);
   const left = answers.filter(r => r.key !== key);
   const hasReview = rows.some(r => r.key === 'review');
   if (!left.length && !hasReview) await h.del('cacheMeta', id);
   return { ok: true, id };
  }));
 }

 async function handle(m) {
  const action = get(m, 'action');
  if (action === 'cacheList' || action === 'cacheInfo') return listOrInfo(action === 'cacheInfo', m);
  if (action === 'cacheRename' || action === 'cacheDelete') return changePaper(m, action === 'cacheRename');
  if (action === 'cacheClear') {
   return localDB.serial(() => localDB.tx(['cacheMeta', 'cacheData'], 'readwrite', async h => {
    await h.clear('cacheMeta');
    await h.clear('cacheData');
    return { ok: true };
   }));
  }
  const url = get(m, 'url');
  if (url.length > 6000 || !URL_RE.test(url)) return fail('无法识别试卷地址。');

  if (action === 'cacheIndex') {
   const id = await localDB.paperId(url);
   return localDB.serial(() => localDB.tx(['cacheData'], 'readonly', async h => {
    const rows = (await h.all('cacheData')).filter(r => r.paperId === id);
    const entries = {};
    for (const r of rows) {
     if (!ANSWER_KEY.test(r.key)) continue;
     const idx = r.key.indexOf('-');
     entries[r.key.slice(0, idx)] = r.key.slice(idx + 1);
    }
    const reviewRow = rows.find(r => r.key === 'review');
    const review = reviewRow ? { record: reviewRow.data, version: reviewRow.version || '' } : null;
    return { id, entries, review };
   }));
  }

  const number = get(m, 'number'), digest = get(m, 'digest');
  const isReview = action === 'cacheWriteReview';
  if (!isReview && (!/^[1-9][0-9]{0,5}$/.test(number) || !ID32.test(digest))) return fail('题目标识无效。');
  if (action === 'cacheRead') {
   const id = await localDB.paperId(url), key = number + '-' + digest;
   return localDB.serial(() => localDB.tx('cacheData', 'readonly', async h => {
    const row = await h.get('cacheData', [id, key]);
    return { record: row ? row.data : null, version: row ? (row.version || '') : '' };
   }));
  }
  if (action === 'cacheRemoveAnswer') return removeAnswer(url, m);
  if (action === 'cacheWrite' || isReview) return writePaper(url, m, isReview);
  return fail('未知的缓存操作。');
 }

 return { handle };
})();
