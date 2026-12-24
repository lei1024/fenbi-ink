// Notes backend on IndexedDB. Ports Study.cs's Notes()/BatchNotes() rules:
// decks and cards carry immutable id + optimistic-lock rev; writes are atomic.
const localNotes = (() => {
 const ID32 = /^[a-f0-9]{32}$/;
 const noteId = id => typeof id === 'string' && ID32.test(id);
 const get = (m, k) => (m && m[k] !== undefined && m[k] !== null ? String(m[k]) : '');
 const fail = error => ({ error });
 const validId = noteId;
 const newRev = () => localDB.hex32();

 function isNoteShape(x) {
  return x && noteId(x.id) && noteId(x.rev) && typeof x.title === 'string' && x.title !== '' &&
   (x.kind === 'deck' || x.kind === 'card');
 }
 function makeItem({ id, kind, deck, title, body, rank = null, tag = '', starred = false, rev, updated }) {
  return { id, kind, deck, title, body, rank, tag, starred, rev, updated };
 }

 async function readAll(h) {
  const list = await h.all('notes');
  return new Map(list.map(x => [x.id, x]));
 }

 async function readTags(h) {
  const row = await h.get('kv', 'noteTags');
  const t = row?.value;
  if (t && typeof t === 'object' && Array.isArray(t.layout)) return t;
  return {};
 }

 async function batchNotes(m) {
  return localDB.serial(() => localDB.tx(['notes', 'kv'], 'readwrite', async h => {
   const store = await readAll(h);
   const remove = get(m, 'remove'), target = get(m, 'target');
   const deleting = remove !== '';
   const tagging = get(m, 'scope') === 'tags';
   const tag = get(m, 'tag').trim();
   if (tagging && (deleting || target !== 'default' || ('order' in m) || tag.length > 40)) return fail('标签无效。');
   const sortingDecks = get(m, 'scope') === 'decks';
   const movedDeck = get(m, 'movedDeck');
   if (movedDeck !== '' && (!sortingDecks || !noteId(movedDeck) || tag.length > 40)) return fail('标签无效。');
   if (sortingDecks && (deleting || target !== 'default' || !('order' in m))) return fail('集合排序无效。');
   if (deleting && !noteId(remove)) return fail('默认集合不能删除。');
   if (target !== 'default' && !(deleting && target === '')) {
    const t = store.get(target);
    if (!noteId(target) || target === remove || !t || t.kind !== 'deck') return fail('目标集合不存在。');
   }
   const versions = m && typeof m.versions === 'object' && m.versions && !Array.isArray(m.versions) ? m.versions : null;
   if (!versions || (!deleting && Object.keys(versions).length === 0 && !((tagging || sortingDecks) && 'tagLayout' in m))) {
    return fail('请先选择卡片。');
   }
   const stale = '集合或卡片已变化，请刷新后重新确认。';
   const ranks = new Map();
   const revisions = {};
   if ('order' in m) {
    if (deleting) return fail(stale);
    const ids = get(m, 'order').split(',');
    const pivot = sortingDecks ? ids.indexOf('default') : 0;
    if (pivot < 0) return fail(stale);
    for (let index = 0; index < ids.length; index++) {
     const key = ids[index];
     if (sortingDecks && index === pivot) continue;
     if (!(key in versions) || ranks.has(key)) return fail(stale);
     ranks.set(key, index - pivot);
    }
    if (ranks.size !== Object.keys(versions).length) return fail(stale);
   }
   const dirty = new Set(), removed = new Set();
   for (const [key, rev] of Object.entries(versions)) {
    if (!noteId(key)) return fail(stale);
    const x = store.get(key);
    if (!x) return fail(stale);
    const expectedKind = (sortingDecks || tagging) ? 'deck' : 'card';
    if (x.kind !== expectedKind || x.rev !== get({ v: rev }, 'v') || (deleting && x.deck !== remove)) return fail(stale);
    if (tagging) {
     if ((x.tag || '') === tag) continue;
     const next = { ...x, tag, rev: newRev() };
     store.set(key, next); dirty.add(key);
    } else if (ranks.size > 0) {
     if (!sortingDecks && x.deck !== target) return fail(stale);
     const retag = key === movedDeck && (x.tag || '') !== tag;
     const nextRank = ranks.get(key);
     if (!retag && 'rank' in x && x.rank === nextRank) continue;
     const next = { ...x, rank: nextRank };
     if (retag) next.tag = tag;
     next.rev = newRev();
     revisions[key] = next.rev;
     store.set(key, next); dirty.add(key);
    } else if (target === '') {
     removed.add(key); store.delete(key);
    } else if (x.deck !== target) {
     const next = { ...x, deck: target, rev: newRev(), updated: localDB.isoNow() };
     delete next.category;
     delete next.rank;
     next.rank = null;
     store.set(key, next); dirty.add(key);
    }
   }
   if (deleting) {
    const deck = store.get(remove);
    if (!deck || deck.kind !== 'deck' || deck.rev !== get(m, 'rev')) return fail(stale);
    for (const x of store.values()) if (x.deck === remove) return fail(stale);
    removed.add(remove); store.delete(remove);
   }
   let layoutRev = null;
   if ('tagLayout' in m) {
    if (!(sortingDecks || tagging || deleting)) return fail(stale);
    const curTags = await readTags(h);
    if ((curTags.rev || '') !== get(m, 'layoutRev')) return fail(stale);
    const layout = m.tagLayout;
    if (!Array.isArray(layout)) return fail('标签无效。');
    const seen = new Set();
    for (const row of layout) {
     if (!row || typeof row !== 'object') return fail('标签无效。');
     const name = String(row.name ?? '');
     if (!name.trim() || name.length > 40 || seen.has(name) || !('index' in row) || !Number.isInteger(row.index) || row.index < 0) return fail('标签无效。');
     seen.add(name);
    }
    layoutRev = newRev();
    await h.put('kv', { key: 'noteTags', value: { rev: layoutRev, layout } });
   }
   for (const id of removed) await h.del('notes', id);
   for (const id of dirty) if (!removed.has(id)) await h.put('notes', store.get(id));
   return { ok: true, revisions, layoutRev };
  }));
 }

 async function handle(m) {
  const action = get(m, 'action'), id = get(m, 'id');
  if (action === 'notesBatch') return batchNotes(m);
  if (action === 'notesList') {
   return localDB.serial(() => localDB.tx(['notes', 'kv'], 'readonly', async h => {
    const store = await readAll(h);
    const tags = await readTags(h);
    const keys = [...store.keys()].sort();
    const after = get(m, 'after');
    const items = [];
    let size = 0, next = '';
    for (const key of keys) {
     if (key <= after) continue;
     const item = store.get(key);
     const len = new TextEncoder().encode(JSON.stringify(item)).length;
     if (size + len > 780000) { next = items[items.length - 1].id; break; }
     items.push(item);
     size += len;
    }
    return { items, next, tags };
   }));
  }
  if (!noteId(id)) return fail('无效的笔记编号。');
  return localDB.serial(() => localDB.tx('notes', 'readwrite', async h => {
    const old = (await h.get('notes', id)) || null;
    if ((old ? old.rev : '') !== get(m, 'rev')) return fail('笔记已在别处更改，请复制当前内容后刷新。');
    const kind = get(m, 'kind'), title = get(m, 'title').trim(), body = get(m, 'body'), deck = get(m, 'deck');
    if (old && kind !== old.kind) return fail('笔记类型不符。');
    if (action === 'notesDelete') {
     if (!old) return fail('笔记已不存在。');
     if (kind === 'deck') {
      const all = await h.all('notes');
      if (all.some(x => x.deck === id)) return fail('请先移走集合中的卡片。');
     }
     await h.del('notes', id);
     return { ok: true };
    }
    if (action !== 'notesWrite' || title.length < 1 || title.length > 120 || body.length > 30000) return fail('请检查标题和内容长度。');
    if (kind === 'card') {
     if (!body.trim()) return fail('请填写卡片内容。');
     if (deck !== 'default') {
      if (!noteId(deck)) return fail('请选择集合。');
      const parent = await h.get('notes', deck);
      if (!parent || parent.kind !== 'deck') return fail('集合不存在。');
     }
    } else if (kind === 'deck') {
     if (title === '默认集合') return fail('集合名称已存在。');
     const all = await h.all('notes');
     for (const other of all) {
      if (other.id !== id && other.kind === 'deck' && other.title.toLowerCase() === title.toLowerCase()) return fail('集合名称已存在。');
     }
    } else return fail('笔记类型无效。');
    const finalDeck = kind === 'deck' ? '' : deck;
    const finalBody = kind === 'deck' ? '' : body;
    const rank = old && old.deck === finalDeck && 'rank' in old ? (old.rank ?? null) : null;
    const tag = kind === 'deck' && old ? (old.tag || '') : '';
    const starred = kind === 'card' ? ('starred' in m ? m.starred === true : !!(old && old.starred)) : false;
    const sameContent = old && old.title === title && old.body === finalBody && old.deck === finalDeck;
    const updated = sameContent ? old.updated : localDB.isoNow();
    const item = makeItem({ id, kind, deck: finalDeck, title, body: finalBody, rank, tag, starred, rev: newRev(), updated });
    await h.put('notes', item);
    return { item };
   }));
 }
 return { handle };
})();
