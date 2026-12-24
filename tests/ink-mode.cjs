// Tests for hold-to-mark ink-mode.js:
// Hold Alt -> vignette + ring cursor appear, keys & mouse fully captured; Release Alt -> normal mouse answers questions.
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('playwright');

function mockExerciseHtml() {
  const cards = Array.from({ length: 14 }, (_, i) => {
    const n = i + 1;
    return `<div class="ti-container showBg" style="margin:14px 0;padding:16px;border:1px solid #ddd">
      <div class="title-left"><span class="title-index">${n}.</span><div class="title-type-name">单选题</div></div>
      <div class="question-choice-container"><app-format-html>第${n}题：中国特色社会主义道路是当代中国发展进步的根本方向，必须坚定不移走下去。</app-format-html>
      <ul style="list-style:none;padding:0">${['甲说这句话是对的', '乙认为这个选项是错误的表述', '丙的说法包含关键核心要点', '丁的说法属于干扰项内容'].map((t, k) =>
        `<li class="choice-radio" data-opt="${'ABCD'[k]}" style="margin:10px 0"><label><span class="input-radio">${'ABCD'[k]}</span><p class="input-text">${t}（第${n}题选项${'ABCD'[k]}）</p></label></li>`).join('')}</ul></div>
      <div style="margin-top:6px"><img class="pic" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" style="width:30px;height:20px" onclick="window.__imgClicked=(window.__imgClicked||0)+1"></div>
    </div>`;
  }).join('');
  const material = `<div class="material-content" style="padding:16px;border:1px solid #ccc;margin-bottom:20px">` +
    Array.from({length: 40}, (_, i) => `<p>材料第${i + 1}段：实际使用房屋建筑面积同比增长7.8%，全国平均水平稳步提升。</p>`).join('') + `</div>`;
  return `<!doctype html><html><body style="margin:30px auto;width:82%;font:16px/1.8 sans-serif" onclick="window.__pageClicked=(window.__pageClicked||0)+1">
    <button id="nativeBtn" onclick="window.__btnClicked=(window.__btnClicked||0)+1">下一题</button>
    <script>window.addEventListener('keydown', e => { if(e.key===' '||e.key==='1'||e.key==='2'){ window.__nativeKey=(window.__nativeKey||0)+1; } }, true);</script>
    ${material}<div class="tis-container">${cards}</div></body></html>`;
}

async function strokeCount(page) {
  return page.evaluate(() => {
    let n = 0;
    for (const svg of document.querySelectorAll('svg.ink-strokes-svg')) n += svg.querySelectorAll('g[data-ink-stroke]').length;
    return n;
  });
}
async function hlCount(page, prefix) {
  return page.evaluate(p => {
    let n = 0;
    for (const [k, hl] of CSS.highlights) if (k.startsWith(p) && !k.includes('preview')) n += hl.size;
    return n;
  }, prefix);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fenbi-ink-test-'));
  fs.cpSync(path.join(__dirname, '..', 'extension'), dir, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  mf.content_scripts = [
    { matches: ['https://spa.fenbi.com/ti/exam/exercise/*'], all_frames: false, world: 'MAIN', js: ['ink-mode.js'], run_at: 'document_start' }
  ];
  delete mf.key;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(mf));

  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir]
  });
  try {
    const page = context.pages()[0] || await context.newPage();
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.log('PAGEERROR:', e.message); });
    await context.route('**/*', route => {
      const u = route.request().url();
      if (u.startsWith('https://spa.fenbi.com/ti/exam/exercise/'))
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: mockExerciseHtml() });
      return route.abort();
    });

    await page.goto('https://spa.fenbi.com/ti/exam/exercise/inktest');
    await page.locator('fenbi-ink-bar').waitFor({ state: 'attached', timeout: 5000 });
    console.log('PASS 0: ink bar mounted');

    // --- Test 1: Hold Alt -> breathing vignette ON, ring cursor ON; page keyboard shortcuts & selection suppressed ---
    await page.keyboard.down('Alt');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('fenbi-ink-active')), true, 'ink mode active class applied');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('fenbi-ink-ring')).display), 'block', 'ring cursor visible');
    // Press Space and 1 while holding Alt -> native listeners must NOT fire
    await page.keyboard.press('Space');
    await page.keyboard.press('1');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__nativeKey || 0), 0, 'native page key handlers did not fire while Alt held');
    console.log('PASS 1: holding Alt enters breathing ink mode and blocks page hotkeys');

    // --- Test 2: Underline drag over text -> underline drawn, NO text selection, NO click fired ---
    const tPos = await page.evaluate(() => {
      const el = document.querySelector('.question-choice-container > app-format-html');
      const t = el.firstChild;
      const r = document.createRange(); r.setStart(t, 3); r.setEnd(t, 12);
      const b = r.getBoundingClientRect();
      return { x1: b.left, x2: b.right, y: b.top + b.height / 2 };
    });
    await page.mouse.move(tPos.x1, tPos.y);
    await page.mouse.down();
    await page.mouse.move(tPos.x2, tPos.y, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const uCount = await hlCount(page, 'fenbi-ink-underline');
    assert.ok(uCount >= 1, `underline highlight drawn (count=${uCount})`);
    assert.equal(await page.evaluate(() => window.getSelection().toString()), '', 'NO blue text selection after dragging underline');
    console.log('PASS 2: underline draws on text with ZERO text selection');

    // --- Test 3: Switch to highlighter via Digit2 (even though macOS Option+2 produces ™, code is Digit2) ---
    await page.keyboard.press('Digit2');
    await page.mouse.move(tPos.x1, tPos.y + 46); // next option line? Let's target stem 2
    const t2 = await page.evaluate(() => {
      const el = document.querySelectorAll('.question-choice-container > app-format-html')[1];
      const r = document.createRange(); r.selectNodeContents(el);
      const b = r.getBoundingClientRect();
      return { x1: b.left, x2: b.left + 110, y: b.top + b.height / 2 };
    });
    await page.mouse.move(t2.x1, t2.y); await page.mouse.down();
    await page.mouse.move(t2.x2, t2.y, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(120);
    const hCount = await hlCount(page, 'fenbi-ink-highlight');
    assert.ok(hCount >= 1, `highlighter drawn via Digit2 (count=${hCount})`);
    console.log('PASS 3: highlighter pen works via physical Digit2');

    // --- Test 4: Freehand / arrow / ellipse via Digit3 / Digit5 / Digit6 -> SVG shapes drawn on scroll container ---
    await page.keyboard.press('Digit3'); // draw
    await page.mouse.move(200, 500); await page.mouse.down();
    await page.mouse.move(360, 540, { steps: 10 }); await page.mouse.up();
    await page.keyboard.press('Digit5'); // arrow
    await page.mouse.move(200, 560); await page.mouse.down();
    await page.mouse.move(400, 620, { steps: 6 }); await page.mouse.up();
    await page.keyboard.press('Digit6'); // ellipse
    await page.mouse.move(100, 650); await page.mouse.down();
    await page.mouse.move(320, 740, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(150);
    const sc1 = await strokeCount(page);
    assert.equal(sc1, 3, `3 SVG shapes drawn (draw + arrow + ellipse), got ${sc1}`);
    console.log('PASS 4: draw / arrow / ellipse all draw SVG shapes');

    // --- Test 5: Scroll page -> both underline highlights and SVG lines move with content (no screen drift) ---
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    const b5 = await page.evaluate(() => ({
      sy: window.scrollY,
      hlTops: (() => { const a = []; for (const [k, h] of CSS.highlights) if (k.startsWith('fenbi-ink-underline')) for (const r of h) a.push(Math.round(r.getBoundingClientRect().top * 10) / 10); return a; })(),
      svTops: [...document.querySelectorAll('svg.ink-strokes-svg g[data-ink-stroke]')].map(g => Math.round(g.getBoundingClientRect().top * 10) / 10)
    }));
    await page.evaluate(() => window.scrollBy(0, 420));
    await page.waitForTimeout(200);
    const a5 = await page.evaluate(() => ({
      sy: window.scrollY,
      hlTops: (() => { const a = []; for (const [k, h] of CSS.highlights) if (k.startsWith('fenbi-ink-underline')) for (const r of h) a.push(Math.round(r.getBoundingClientRect().top * 10) / 10); return a; })(),
      svTops: [...document.querySelectorAll('svg.ink-strokes-svg g[data-ink-stroke]')].map(g => Math.round(g.getBoundingClientRect().top * 10) / 10)
    }));
    const dy = a5.sy - b5.sy;
    assert.ok(dy >= 400, 'page scrolled');
    assert.equal(b5.hlTops.length, a5.hlTops.length);
    for (let i = 0; i < b5.hlTops.length; i++) assert.ok(Math.abs((a5.hlTops[i] - b5.hlTops[i]) + dy) < 3, `underline #${i} follows text`);
    for (let i = 0; i < b5.svTops.length; i++) assert.ok(Math.abs((a5.svTops[i] - b5.svTops[i]) + dy) < 3, `svg stroke #${i} follows content`);
    console.log('PASS 5: underlines and freehand shapes both stick to original question position when scrolling');

    // --- Test 6: Shift temporary eraser erases underline without selecting text ---
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100);
    const tPos2 = await page.evaluate(() => {
      const el = document.querySelector('.question-choice-container > app-format-html');
      const t = el.firstChild;
      const r = document.createRange(); r.setStart(t, 3); r.setEnd(t, 12);
      const b = r.getBoundingClientRect();
      return { x1: b.left, x2: b.right, y: b.top + b.height / 2 };
    });
    tPos.x1 = tPos2.x1; tPos.x2 = tPos2.x2; tPos.y = tPos2.y;
    const beforeErase = await hlCount(page, 'fenbi-ink-underline');
    await page.keyboard.down('Shift');
    await page.mouse.move(tPos.x1 + 10, tPos.y);
    await page.mouse.down();
    await page.mouse.move(tPos.x2, tPos.y, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.waitForTimeout(120);
    const afterErase = await hlCount(page, 'fenbi-ink-underline');
    assert.ok(afterErase < beforeErase, `Shift+drag erases underline (${beforeErase} -> ${afterErase})`);
    console.log('PASS 6: Shift hold acts as temporary eraser');

    // --- Test 7: Z undo removes last stroke ---
    const beforeZ = await strokeCount(page);
    await page.keyboard.press('KeyZ');
    await page.waitForTimeout(100);
    assert.equal(await strokeCount(page), beforeZ - 1, 'Z key while holding Alt undoes last stroke');
    console.log('PASS 7: Z undo works');

    // --- Test 8: Release Alt -> mode off, vignette gone, clicking options and images works normally again ---
    await page.keyboard.up('Alt');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('fenbi-ink-active')), false, 'Alt release exits ink mode immediately');
    await page.locator('.choice-radio').first().click();
    await page.locator('.pic').first().click();
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__imgClicked || 0), 1, 'image click works immediately after releasing Alt');
    assert.equal(await strokeCount(page), beforeZ - 1, 'no extra strokes drawn after release');
    console.log('PASS 8: releasing Alt restores normal option/image clicking immediately');

    // Test 9: Holding Space also activates ink mode by default (and does not scroll page)
    const syBeforeSpace = await page.evaluate(() => window.scrollY);
    await page.keyboard.down('Space');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('fenbi-ink-active')), true, 'holding Space also activates ink mode');
    assert.equal(await page.evaluate(() => window.scrollY), syBeforeSpace, 'holding Space does not scroll page');
    await page.keyboard.up('Space');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('fenbi-ink-active')), false, 'releasing Space exits ink mode');
    console.log('PASS 9: Space key hold-to-mark works without scrolling page');

    assert.deepEqual(errors, []);
    console.log('ALL INK-MODE TESTS PASSED');
  } finally {
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
