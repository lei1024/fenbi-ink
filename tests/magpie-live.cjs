// 可选的手动联调测试：需要本机 magpie 正在运行（http://127.0.0.1:3425/v1）。
// 运行方式（需先安装 Playwright 和 Chromium）：node tests/magpie-live.cjs
// 会真实发送模型请求（产生少量 token），并验证配置预设、模型列表、测试请求、笔记 CRUD 和真实分析缓存。
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenbi-magpie-live-'));
  fs.cpSync(path.join(process.cwd(), 'extension'), dir, { recursive: true });
  // Test copy only: open shadow roots so Playwright locators can inspect the UI.
  const rp = path.join(dir, 'read.js');
  fs.writeFileSync(rp, fs.readFileSync(rp, 'utf8').replaceAll("attachShadow({mode:'closed'})", "attachShadow({mode:'open'})"));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    const w = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const base = w.url().replace(/worker\.js$/, '');
    const page = await context.newPage();
    await page.goto(base + 'settings.html');

    // 1. Default profile should be seeded with magpie preset
    const status = await page.evaluate(() => chrome.runtime.sendMessage({ action: 'status', profile: 'default' }));
    console.log('default status:', status);
    assert.equal(status.url, 'http://127.0.0.1:3425/v1');
    assert.equal(status.hasKey, true);

    // 2. listModels from settings
    const models = await page.evaluate(() => chrome.runtime.sendMessage({ action: 'listModels', url: 'http://127.0.0.1:3425/v1' }));
    console.log('listModels count:', models.models?.length, 'error:', models.error);
    assert.ok(Array.isArray(models.models) && models.models.length >= 10);

    // 3. test request on auto/deepseek-flash and auto/glm-5.3-flash via settings UI
    for (const model of ['auto/deepseek-flash', 'auto/glm-5.3-flash']) {
      const r = await page.evaluate(async (model) => {
        return chrome.runtime.sendMessage({ action: 'test', profile: 'default', url: 'http://127.0.0.1:3425/v1', model, format: 'chat', key: 'magpie-local', parameters: {} });
      }, model);
      console.log('test', model, '->', r.tested, r.error || '', 'model=', r.model || '', 'usage=', JSON.stringify(r.usage));
      assert.equal(r.tested, true, r.error);
    }

    // 4. Open settings UI visually & test buttons via DOM
    await page.click('details#models > summary').catch(() => {});
    await page.evaluate(() => { document.querySelector('#models').closest('details').open = true; });
    await page.click('#modelForm #testProfile').catch(() => {});
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(os.tmpdir(), 'fenbi-settings-preview.png'), fullPage: false });

    // 5. Notes CRUD through notes.html page (UI level)
    const notesPage = await context.newPage();
    notesPage.on('pageerror', e => console.log('NOTES PAGEERROR:', e.message));
    await notesPage.goto(base + 'notes.html');
    await notesPage.waitForSelector('#library');
    console.log('notes page loaded OK');
    await notesPage.screenshot({ path: path.join(os.tmpdir(), 'fenbi-notes-page.png') });

    // Test notes via worker messaging path (notes.html -> chrome.runtime.sendMessage)
    const noteTest = await notesPage.evaluate(async () => {
      const rev = '11111111111111111111111111111111';
      const id = '22222222222222222222222222222222';
      const w = await chrome.runtime.sendMessage({ action: 'notesWrite', id, rev: '', kind: 'deck', title: '行测错题集', body: '', deck: '' });
      const cardId = '33333333333333333333333333333333';
      const wc = await chrome.runtime.sendMessage({ action: 'notesWrite', id: cardId, rev: '', kind: 'card', title: '数量关系', body: '速度差×时间=距离差', deck: w.item.id });
      const l1 = await chrome.runtime.sendMessage({ action: 'notesList', after: '' });
      const stale = await chrome.runtime.sendMessage({ action: 'notesWrite', id, rev, kind: 'deck', title: '冲突标题', body: '', deck: '' });
      // batch move card to default
      const mb = await chrome.runtime.sendMessage({ action: 'notesBatch', target: 'default', versions: { [cardId]: wc.item.rev } });
      // tag deck
      const mt = await chrome.runtime.sendMessage({ action: 'notesBatch', scope: 'tags', target: 'default', tag: '重点', versions: { [w.item.id]: w.item.rev } });
      // sort decks
      const ms = await chrome.runtime.sendMessage({ action: 'notesBatch', scope: 'decks', target: 'default', order: w.item.id + ',default', tag: '', versions: { [w.item.id]: w.item.rev } });
      return { w, wc, count: l1.items.length, staleErr: stale.error, mbOk: mb.ok, mtOk: mt.ok, tagRev: mt.layoutRev, msOk: ms.ok, tag: mt };
    });
    console.log('notes CRUD:', JSON.stringify(noteTest, null, 2).slice(0, 1200));
    assert.ok(noteTest.w.item.id, JSON.stringify(noteTest.w));
    assert.ok(noteTest.wc.item.id, JSON.stringify(noteTest.wc));
    assert.equal(noteTest.count, 2);
    assert.equal(noteTest.staleErr, '笔记已在别处更改，请复制当前内容后刷新。');
    assert.equal(noteTest.mbOk, true);
    assert.equal(noteTest.mtOk, true);

    // Clean up test notes
    await notesPage.evaluate(async () => {
      const l = await chrome.runtime.sendMessage({ action: 'notesList', after: '' });
      for (const c of l.items.filter(x => x.kind === 'card')) await chrome.runtime.sendMessage({ action: 'notesDelete', id: c.id, rev: c.rev, kind: c.kind });
      for (const d of l.items.filter(x => x.kind === 'deck')) await chrome.runtime.sendMessage({ action: 'notesDelete', id: d.id, rev: d.rev, kind: d.kind });
    });

    // 6. Direct analyze + review via localBackend.handleStudyTask through a solution page port
    // Seed default to deepseek-flash (fast) via settings
    await page.evaluate(async () => {
      await chrome.runtime.sendMessage({ action: 'save', profile: 'default', url: 'http://127.0.0.1:3425/v1', model: 'auto/deepseek-flash', format: 'chat', key: 'magpie-local', parameters: {} });
    });

    // Open synthetic fenbi solution page with routed HTML, and click real AI 分析 button
    const solUrl = 'https://spa.fenbi.com/ti/exam/solution/magpie-live-1';
    const cardHtml = `<section class="ti-container wrong">
      <div class="title-left"><span class="title-index">1.</span> 单选题</div>
      <div class="question-choice-container"><app-format-html>下列关于我国古代文学常识的表述，不正确的是（ ）。</app-format-html>
        <div class="choice-radio"><span class="input-radio">A</span><div class="input-text">《诗经》是我国第一部诗歌总集，收录了西周至春秋中叶的诗歌</div></div>
        <div class="choice-radio"><span class="input-radio">B</span><div class="input-text">李白被后人称为“诗仙”，与杜甫并称“李杜”</div></div>
        <div class="choice-radio wrong"><span class="input-radio wrong">C</span><div class="input-text">《春望》是唐代诗人白居易的代表作之一</div></div>
        <div class="choice-radio"><span class="input-radio">D</span><div class="input-text">苏轼是北宋著名的文学家，唐宋八大家之一</div></div>
      </div>
      <app-solution-overall><span class="correct-answer">C</span><span class="correct-rate">65%</span><span class="answer-time">12秒</span></app-solution-overall>
      <div id="section-keypoint-1"><span class="solution-keypoint-item-name">文学常识</span></div>
      <div id="section-solution-1">解析 《春望》是杜甫的作品。</div>
      <div id="section-note-1">我的笔记：记住杜甫</div>
    </section>`;
    const layout = '<style>body{width:80%;margin:50px auto}.ti-container{padding:25px 0}</style><app-report-overall>共计1题</app-report-overall>';
    await context.route('**/*', route => {
      const u = route.request().url();
      if (u === solUrl) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><body>' + layout + cardHtml });
      if (u.startsWith('https://spa.fenbi.com') || u.startsWith('https://www.fenbi.com')) return route.abort();
      return route.continue();
    });

    const solPage = await context.newPage();
    solPage.on('pageerror', e => console.log('SOL PAGEERROR:', e.message));
    solPage.on('console', m => { if(m.type()==='error') console.log('SOL CONSOLE ERR:', m.text().slice(0,300)); });
    await solPage.goto(solUrl);
    await solPage.waitForTimeout(2500);
    console.log('after goto:', JSON.stringify(await solPage.evaluate(() => ({ ti: document.querySelectorAll('.ti-container').length, action: document.querySelectorAll('fenbi-study-action').length, lite: document.querySelectorAll('fenbi-study-lite').length }))));

    await solPage.locator('fenbi-study-action .go').waitFor({ timeout: 10000 });
    console.log('Clicking real AI 分析 button -> magpie auto/deepseek-flash ...');
    const t0 = Date.now();
    solPage.on('console', m => { if(m.type()==='error') console.log('SOL CONSOLE ERR:', m.text().slice(0,300)); });
    w.on('console', m => { if(m.type()==='error') console.log('SW CONSOLE ERR:', m.text().slice(0,300)); });
    await solPage.locator('fenbi-study-action .go').click();
    await solPage.getByText('本题已缓存').first().waitFor({ state: 'attached', timeout: 90000 });
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    // Read shadow DOM content via testRanges? Shadow is closed. Take screenshot + check via text in bounding boxes
    await solPage.waitForTimeout(1200);
    await solPage.screenshot({ path: path.join(os.tmpdir(), 'fenbi-magpie-live-analysis.png'), fullPage: false });
    // Verify IndexedDB actually stored the analysis record
    const cachedCount = await w.evaluate(async () => {
      return await new Promise(resolve => {
        const r = indexedDB.open('fenbi-study-lite-local');
        r.onsuccess = () => {
          const db = r.result, tx = db.transaction('cacheData', 'readonly'), g = tx.objectStore('cacheData').getAll();
          g.onsuccess = () => { resolve(g.result.length); db.close(); };
        };
      });
    });
    console.log('Analysis completed in', elapsed, 's; IndexedDB cacheData records =', cachedCount);
    assert.ok(cachedCount >= 1, 'analysis must be cached in IndexedDB');

    console.log('ALL LIVE MAGPIE + LOCAL BACKEND TESTS PASSED');
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
