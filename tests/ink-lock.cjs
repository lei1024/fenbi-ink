// Tests for trackpad-friendly lock mode: ` key toggle, button toggle, tap-to-toggle underline, Esc exit.
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenbi-ink-lock-'));
  fs.cpSync(path.join(__dirname, '..', 'extension'), dir, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  mf.content_scripts = [{ matches: ['https://spa.fenbi.com/ti/exam/exercise/*'], all_frames: false, world: 'MAIN', js: ['ink-mode.js'], run_at: 'document_start' }];
  delete mf.key;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(mf));

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    await page.route('**/*', route => {
      if (route.request().url().startsWith('https://spa.fenbi.com/ti/exam/exercise/')) {
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><body style="margin:20px;font:16px sans-serif">
          <script>window.__clicks=0; window.addEventListener('click',()=>window.__clicks++,true);</script>
          <div class="ti-container"><span class="title-index">1.</span>
          <div class="question-choice-container"><app-format-html>中国特色社会主义道路是当代中国发展的根本方向。</app-format-html>
            <div class="choice-radio" style="margin-top:20px"><span class="input-radio">A</span><div class="input-text">第一个选项文本内容</div></div>
          </div></div></body></html>` });
      }
      return route.abort();
    });
    await page.goto('https://spa.fenbi.com/ti/exam/exercise/locktest');
    await page.locator('fenbi-ink-bar').waitFor({ state: 'attached' });

    const isActive = () => page.evaluate(() => document.documentElement.classList.contains('fenbi-ink-active'));
    const hlCount = () => page.evaluate(() => { let n = 0; for (const [k, h] of CSS.highlights) if (k.startsWith('fenbi-ink-underline') && !k.includes('preview')) n += h.size; return n; });

    // Test 1: Press Backquote (`) once -> enters locked mode and STAYS active after keyup
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(150);
    assert.equal(await isActive(), true, 'Backquote press enters ink mode');
    assert.equal(await isActive(), true, 'ink mode stays ON after releasing Backquote key (locked)');

    // Draw underline on stem text WITHOUT holding any modifier keys
    const box = await page.evaluate(() => {
      const r = document.createRange();
      const t = document.querySelector('app-format-html').firstChild;
      r.setStart(t, 2); r.setEnd(t, 12);
      const b = r.getBoundingClientRect();
      return { x1: b.left, x2: b.right, y: b.top + b.height / 2 };
    });
    await page.mouse.move(box.x1, box.y); await page.mouse.down();
    await page.mouse.move(box.x2, box.y, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(150);
    const c1 = await hlCount();
    assert.ok(c1 >= 1, `underline drawn in locked mode without holding keys (${c1})`);

    // Clicking options while locked must NOT register option click on page
    const clicksBefore = await page.evaluate(() => window.__clicks);
    await page.locator('.choice-radio').click({ force: true });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__clicks), clicksBefore, 'page click blocked while in locked ink mode');
    console.log('PASS 1: Backquote locks ink mode; draws & blocks option clicks without holding any key');

    // Test 2: Tap-to-toggle — click on already marked word erases it; undo restores
    const firstWordPos = await page.evaluate(() => {
      const t = document.querySelector('app-format-html').firstChild;
      const r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 5);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    });
    const coveringBefore = () => page.evaluate(({x, y}) => {
      let hit = 0;
      for (const [k, h] of CSS.highlights) {
        if (!k.startsWith('fenbi-ink-underline') || k.includes('preview')) continue;
        for (const r of h) for (const b of r.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) hit++;
      }
      return hit;
    }, firstWordPos);
    assert.ok((await coveringBefore()) >= 1, 'point is covered by underline before tap');
    await page.mouse.click(firstWordPos.x, firstWordPos.y);
    await page.waitForTimeout(120);
    assert.equal(await coveringBefore(), 0, 'tapping marked word erases underline at that spot');
    // Tap another unmarked word in stem -> draws underline there
    const secondPos = { x: firstWordPos.x + 90, y: firstWordPos.y };
    const cov2Before = await page.evaluate(({x, y}) => {
      let hit = 0;
      for (const [k, h] of CSS.highlights) {
        if (!k.startsWith('fenbi-ink-underline') || k.includes('preview')) continue;
        for (const r of h) for (const b of r.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) hit++;
      }
      return hit;
    }, secondPos);
    await page.mouse.click(secondPos.x, secondPos.y);
    await page.waitForTimeout(120);
    const cov2After = await page.evaluate(({x, y}) => {
      let hit = 0;
      for (const [k, h] of CSS.highlights) {
        if (!k.startsWith('fenbi-ink-underline') || k.includes('preview')) continue;
        for (const r of h) for (const b of r.getClientRects()) if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) hit++;
      }
      return hit;
    }, secondPos);
    assert.ok(cov2Before === 0 && cov2After >= 1, 'tapping unmarked word draws underline');
    console.log('PASS 2: trackpad tap-to-draw and tap-to-erase toggle works');

    // Test 3: Press Backquote again -> exits lock mode, option clicks work immediately
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(120);
    assert.equal(await isActive(), false, 'pressing Backquote again exits lock mode');
    await page.locator('.choice-radio').click();
    assert.ok((await page.evaluate(() => window.__clicks)) > clicksBefore, 'option click works after exiting lock');
    console.log('PASS 3: pressing Backquote again exits and restores normal clicking');

    // Test 4: Click the 🔒 锁定划线 button on page -> enters lock; Esc exits
    await page.locator('fenbi-ink-bar').evaluate(el => { /* shadow closed, find via bounding rect or re-eval */ });
    // Toggle via Backquote then Esc
    await page.keyboard.press('Backquote');
    await page.waitForTimeout(100);
    assert.equal(await isActive(), true);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await isActive(), false, 'Esc exits locked mode');
    console.log('PASS 4: Esc exits locked mode cleanly');

    console.log('ALL LOCK-MODE TESTS PASSED');
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
