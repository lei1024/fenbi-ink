// Runs in the page's MAIN world on Fenbi's error/collect/note view pages.
// Reads solution data that the page itself already fetched (plus a small,
// throttled catch-up fetch when needed), matches items to .ti-container cards
// by normalized stem text, and mounts a hidden <app-solution-overall> with
// official answer/explanation/keypoint so the extension's existing extraction,
// comparison and cache pipeline works unchanged. Also renders a collapsible
// original Fenbi explanation block users can read without calling AI.
(() => {
 if (window.__fenbiLiteErrorBridge) return;
 window.__fenbiLiteErrorBridge = true;

 const POOL = new Map();        // question id -> enriched question record
 const textIndex = new Map();   // normalized stem prefix -> question id
 let pullTimer = 0, pulling = false, scheduledNotify = 0;

 const htmlNorm = html => {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html || '');
  tpl.content.querySelectorAll('script,style,app-solution-overall,[data-fenbi-lite-details]').forEach(e => e.remove());
  return String(tpl.content.textContent || '').replace(/[\s\u00a0\u200b]+/g, '').trim();
 };
 const norm = s => String(s || '').replace(/[\s\u00a0\u200b]+/g, '').trim();

 function pageType() {
  const p = location.pathname;
  if (p.startsWith('/ti/view/collect/')) return 2;
  if (p.startsWith('/ti/view/note/')) return 3;
  return 1;
 }

 function queryParams() {
  const u = new URL(location.href);
  const q = new URLSearchParams(u.search);
  q.set('format', 'html');
  q.set('type', String(pageType()));
  q.set('routecs', q.get('routecs') || 'xingce');
  const segs = u.pathname.split('/').filter(Boolean);
  q.set('keypointId', segs[segs.length - 1] || '');
  if (!q.has('startDate')) q.set('startDate', '0');
  if (!q.has('endDate')) q.set('endDate', '0');
  if (!q.has('isAsc')) q.set('isAsc', 'false');
  q.set('pageSize', '10');
  q.set('curQId', '0');
  q.set('curQKey', '');
  q.set('app', 'web');
  q.set('kav', '131');
  q.set('av', '143');
  q.set('hav', '128');
  q.set('gav', '2');
  return { keypointId: q.get('keypointId'), qs: q.toString() };
 }

 function answerLetters(q) {
  try {
   const raw = typeof q.correctAnswer === 'string' ? JSON.parse(q.correctAnswer) : (q.correctAnswer || {});
   let ch = raw.choice;
   let list = Array.isArray(ch) ? ch : String(ch ?? '').split(/[,，\s]+/).filter(Boolean);
   list = list.map(x => Number(x)).filter(n => Number.isInteger(n) && n >= 0 && n < 26);
   list.sort((a, b) => a - b);
   return [...new Set(list.map(n => String.fromCharCode(65 + n)))].join('');
  } catch (_) { return ''; }
 }

 function explanationHTML(q) {
  const raw = String(q.solution || '').trim();
  if (!raw) return '';
  const tpl = document.createElement('template');
  tpl.innerHTML = raw;
  tpl.content.querySelectorAll('script,style,iframe,object').forEach(e => e.remove());
  // Convert relative image urls to absolute so they display properly.
  tpl.content.querySelectorAll('img[src]').forEach(img => {
   try { img.src = new URL(img.getAttribute('src'), 'https://tiku.fenbi.com').href; } catch (_) {}
  });
  const text = (tpl.content.textContent || '').replace(/\s+/g, ' ').trim();
  return text.length > 2 ? tpl.innerHTML : '';
 }

 function ingestSolutionList(list) {
  if (!Array.isArray(list)) return 0;
  let added = 0;
  for (const q of list) {
   if (!q || !q.id) continue;
   const stemText = htmlNorm(q.content);
   const letters = answerLetters(q);
   const exHtml = explanationHTML(q);
   let keys = [];
   try {
    const kp = typeof q.keypoints === 'string' ? JSON.parse(q.keypoints) : q.keypoints;
    if (Array.isArray(kp)) keys = kp.map(k => k?.name).filter(Boolean).slice(0, 3);
   } catch (_) {}
   const topic = keys.join(' · ');
   const rec = { id: q.id, stemText, letters, exHtml, topic, type: q.type };
   const prev = POOL.get(q.id);
   if (prev && prev.exHtml === exHtml && prev.letters === letters) continue;
   POOL.set(q.id, rec);
   // Index by stem prefix for matching.
   const key = stemText.slice(0, 60);
   if (key) textIndex.set(key, q.id);
   // Also store a shorter prefix (handles truncated stems).
   const shortKey = stemText.slice(0, 28);
   if (shortKey && !textIndex.has(shortKey)) textIndex.set(shortKey, q.id);
   added++;
  }
  return added;
 }

 // Passive capture of responses the page itself made.
 const origFetch = window.fetch;
 if (typeof origFetch === 'function') {
  window.fetch = function(...args) {
   const url = typeof args[0] === 'string' ? args[0] : (args[0]?.url || '');
   const p = origFetch.apply(this, args);
   if (url.includes('combine/static/solution')) {
    p.then(r => r.clone().json().then(j => {
     if (j && Array.isArray(j.solutions) && ingestSolutionList(j.solutions)) scheduleRender();
    }).catch(() => {})).catch(() => {});
   } else if (url.includes('getPageSolution')) {
    p.then(r => r.clone().json().then(j => {
     if (j?.data) schedulePull(false);
    }).catch(() => {})).catch(() => {});
   }
   return p;
  };
 }
 const origOpen = XMLHttpRequest.prototype.open;
 const origSend = XMLHttpRequest.prototype.send;
 XMLHttpRequest.prototype.open = function(method, url, ...rest) {
  this.__fenbiLiteUrl = String(url || '');
  return origOpen.call(this, method, url, ...rest);
 };
 XMLHttpRequest.prototype.send = function(...args) {
  const url = this.__fenbiLiteUrl || '';
  if (url.includes('combine/static/solution') || url.includes('getPageSolution')) {
   this.addEventListener('load', () => {
    try {
     const j = JSON.parse(this.responseText || 'null');
     if (!j) return;
     if (url.includes('combine/static/solution') && Array.isArray(j.solutions)) {
      if (ingestSolutionList(j.solutions)) scheduleRender();
     } else if (url.includes('getPageSolution') && j?.data) {
      schedulePull(false);
     }
    } catch (_) {}
   });
  }
  return origSend.apply(this, args);
 };

 // Active catch-up: fetch getPageSolution, then sample requestKeys until every
 // currently mounted card's stem is covered (sliding window = 10 per request).
 async function pullCurrentPage(fullScan) {
  const { keypointId, qs } = queryParams();
  if (!keypointId) return;
  const u = `https://tiku.fenbi.com/combine/keypoint/getPageSolution?${qs}`;
  const r = await origFetch.call(window, u, { credentials: 'include', headers: { accept: 'application/json, text/plain, */*' } });
  if (!r.ok) return;
  const j = await r.json();
  const vos = j?.data?.solutionVOS;
  if (!Array.isArray(vos) || !vos.length) { scheduleRender(); return; }

  // Find which keys can cover currently unmatched stems. Each solution call
  // returns a 10-question window starting at that requestKey.
  const seenKeys = new Set();
  let fetched = 0, misses = 0;
  for (let i = 0; i < vos.length && fetched < 12; i++) {
   if (allCardsMatched()) break;
   // Slide along key list; consecutive requestKeys overlap by 9 questions.
   const step = misses >= 2 ? 2 : 1;
   if (i > 0 && i % step !== 0) continue;
   const k = vos[i].requestKey;
   if (!k || seenKeys.has(k)) continue;
   seenKeys.add(k);
   const matchedBefore = matchedCount();
   try {
    const su = `https://tiku.fenbi.com/combine/static/solution?key=${encodeURIComponent(k)}&routecs=${encodeURIComponent(new URLSearchParams(location.search).get('routecs') || 'xingce')}&format=html&app=web&kav=131&av=143&hav=128&gav=2`;
    const sr = await origFetch.call(window, su, { credentials: 'include', headers: { accept: 'application/json, text/plain, */*' } });
    if (sr.ok) {
     const sj = await sr.json();
     if (Array.isArray(sj.solutions)) ingestSolutionList(sj.solutions);
    }
   } catch (_) {}
   fetched++;
   scheduleRender();
   if (matchedCount() > matchedBefore) misses = 0; else misses++;
  }
 }

 function cardStem(card) {
  const stemEl = card.querySelector('.question-choice-container > app-format-html') ||
   card.querySelector('.question-choice-container app-format-html');
  if (!stemEl) return '';
  return norm(stemEl.textContent);
 }

 function matchCard(card) {
  const s = cardStem(card);
  if (s && s.length >= 6) {
   // Exact stem match against pool.
   for (const rec of POOL.values()) {
    if (!rec.stemText) continue;
    if (rec.stemText === s || rec.stemText.startsWith(s) || s.startsWith(rec.stemText)) return rec;
   }
   // Prefix fallback (material prefix may wrap stem text).
   const p28 = s.slice(0, 28), p60 = s.slice(0, 60);
   let id = textIndex.get(p60) || textIndex.get(p28);
   if (id) {
    const rec = POOL.get(id);
    if (rec && (rec.stemText.includes(p28) || p28.includes(rec.stemText.slice(0, 20)))) return rec;
   }
   for (const rec of POOL.values()) {
    if (rec.stemText && rec.stemText.includes(p28) && p28.length >= 12) return rec;
   }
   return null;
  }
  // Image-only stems: fallback by position in the current window (first page items).
  if (POOL.size) {
   const cards = [...document.querySelectorAll('.ti-container')];
   const idx = cards.indexOf(card);
   const first = [...POOL.values()][idx];
   if (first) return first;
  }
  return null;
 }

 function matchedCount() {
  const cards = [...document.querySelectorAll('.ti-container')];
  return cards.filter(c => matchCard(c)).length;
 }

 function allCardsMatched() {
  const cards = [...document.querySelectorAll('.ti-container')];
  if (!cards.length) return false;
  return cards.every(c => c.querySelector('app-solution-overall[data-fenbi-lite-ref]') || matchCard(c));
 }

 function renderAll() {
  let touched = false;
  const cards = document.querySelectorAll('.ti-container');
  for (const card of cards) {
   const numMatch = (card.querySelector('.title-index')?.textContent || '').match(/\d+/);
   const number = numMatch ? numMatch[0] : '';
   if (!number) continue;
   let box = card.querySelector('app-solution-overall[data-fenbi-lite-ref]');
   const rec = matchCard(card);
   if (!rec) continue;
   if (box && box.dataset.qid === String(rec.id)) {
    // Already mounted for this question; also ensure visible original explanation toggle exists.
    ensureOriginalDetails(card, box, rec);
    continue;
   }
   if (!box) {
    box = document.createElement('app-solution-overall');
    box.setAttribute('data-fenbi-lite-ref', '1');
    box.style.cssText = 'display:none!important;height:0!important;overflow:hidden!important';
    card.appendChild(box);
   }
   box.dataset.qid = String(rec.id);
   box.replaceChildren();
   if (rec.letters) {
    const a = document.createElement('span');
    a.className = 'correct-answer';
    a.textContent = rec.letters;
    box.appendChild(a);
   }
   // A lightweight wrapper matching section-keypoint-* / section-solution-* ids.
   if (rec.topic) {
    const k = document.createElement('div');
    k.id = 'section-keypoint-lite-' + number;
    k.textContent = rec.topic;
    box.appendChild(k);
   }
   if (rec.exHtml) {
    const sec = document.createElement('div');
    sec.id = 'section-solution-lite-' + number;
    sec.className = 'lite-ref-solution';
    sec.innerHTML = rec.exHtml;
    box.appendChild(sec);
   }
   ensureOriginalDetails(card, box, rec);
   touched = true;
  }
  if (touched) {
   window.dispatchEvent(new CustomEvent('fenbi-study-error-hydrated'));
  }
 }

 function ensureOriginalDetails(card, hiddenBox, rec) {
  if (!rec.exHtml) return;
  const markerId = 'liteOrigExplanation';
  let det = card.querySelector(`[data-fenbi-lite-details="${rec.id}"]`);
  if (det) return;
  // Remove stale details blocks from previously matched questions.
  card.querySelectorAll('[data-fenbi-lite-details]').forEach(e => e.remove());
  det = document.createElement('details');
  det.setAttribute('data-fenbi-lite-details', String(rec.id));
  det.style.cssText = 'margin:6px 0 4px;padding:8px 12px;border:1px solid #dce8e5;border-radius:8px;background:#f8fbfa;font-size:14px;line-height:1.7;color:#34504d;';
  const sum = document.createElement('summary');
  sum.style.cssText = 'cursor:pointer;color:#0d7a6e;font-weight:600;user-select:none;';
  sum.textContent = (rec.letters ? `粉笔参考答案：${rec.letters} · ` : '') + '粉笔原解析（点击展开）' + (rec.topic ? ` · 考点：${rec.topic}` : '');
  det.appendChild(sum);
  const body = document.createElement('div');
  body.style.cssText = 'margin-top:8px;';
  body.innerHTML = rec.exHtml;
  body.querySelectorAll('p').forEach(p => { p.style.margin = '4px 0'; });
  det.appendChild(body);
  // Insert after the question choice container, before native tools if present.
  const anchor = card.querySelector('.question-choice-container') || card.querySelector('.ti-content') || card.firstElementChild;
  if (anchor && anchor.nextSibling) anchor.after(det);
  else card.appendChild(det);
  void markerId;
  void hiddenBox;
}

 let renderPending = false;
 function scheduleRender() {
  if (renderPending) return;
  renderPending = true;
  setTimeout(() => { renderPending = false; renderAll(); }, 120);
 }

 let lastPullSig = '', lastPullAt = 0;
 async function runPull(force) {
  if (pulling) return;
  const sig = location.pathname + location.search + '|' + pageType();
  const now = Date.now();
  if (!force && sig === lastPullSig && now - lastPullAt < 15000) { scheduleRender(); return; }
  if (now - lastPullAt < 1500 && !force) { scheduleRender(); return; }
  pulling = true;
  lastPullSig = sig; lastPullAt = now;
  try { await pullCurrentPage(true); } catch (_) {}
  finally { pulling = false; scheduleRender(); }
 }

 function schedulePull(force) {
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => runPull(force), 350);
 }

 // Re-evaluate when the SPA re-renders cards or changes page.
 const obs = new MutationObserver(records => {
  for (const r of records) {
   const t = r.target && (r.target.nodeType === 1 ? r.target : r.target.parentElement);
   if (!t || t.closest?.('[data-fenbi-lite-details]')) continue;
   if (t.closest?.('app-solution-overall[data-fenbi-lite-ref]')) continue;
   if (t.closest?.('.ti-container,.profile-pager')) {
    // Debounce render; if DOM has cards lacking hidden ref, pull.
    scheduleRender();
    if (!allCardsMatched()) schedulePull(false);
    break;
   }
  }
});
 function startObs() {
  if (document.body) obs.observe(document.body, { childList: true, subtree: true });
  else setTimeout(startObs, 200);
  schedulePull(true);
 }
 startObs();
 window.addEventListener('popstate', () => schedulePull(true));
 setInterval(() => { if (pageType() !== null && !allCardsMatched() && !pulling) schedulePull(false); }, 5000);
})();
