// 沉浸划线模式（按住快捷键进入「标记时刻」，松开立即恢复普通答题鼠标）
// - 按住激活键（默认 Alt，可切换 Space / Shift）：进入划线状态
//   1) 页面呼吸光晕 + 彩色光标光环，视觉反馈生动
//   2) 全面拦截键盘/鼠标事件，不触发浏览器/粉笔快捷键、不选中文字、不点图片、不点选项
// - 松开激活键：立刻恢复普通鼠标（点答案、选文字照常）
// - 笔型：1 下划线、2 荧光笔、3 自由画线、4 直线、5 箭头、6 圈框；按住 Shift 临时当橡皮；Z / ⌘Z 撤销上一笔
// - 所有标记都锚定在原题位置：文字线用 CSS Custom Highlight 贴在文字上；自由画线挂在所属滚动容器内部，随该栏一起滚动。
(() => {
 if (window.__fenbiInkLoaded) return;
 window.__fenbiInkLoaded = true;

 const frameOk = window === window.top ||
  (window.parent === window.top && ['https://pc.fenbi.com', 'https://www.fenbi.com'].includes(location.ancestorOrigins?.[0]));
 if (!frameOk) return;

 const SVG_NS = 'http://www.w3.org/2000/svg';

 const PENS = {
  underline: { key: '1', name: '下划线', icon: 'U̲', hlName: 'fenbi-ink-underline', color: { yellow: '#d99b00', blue: '#2563eb', red: '#dc2626' } },
  highlighter: { key: '2', name: '荧光笔', icon: '▬', hlName: 'fenbi-ink-highlight', color: { yellow: '#ffe14d', blue: '#7dd3fc', red: '#fda4af' } },
  draw: { key: '3', name: '画线', icon: '✎', stroke: true },
  line: { key: '4', name: '直线', icon: '╱', stroke: true },
  arrow: { key: '5', name: '箭头', icon: '➔', stroke: true },
  ellipse: { key: '6', name: '圈框', icon: '◯', stroke: true }
 };
 const PEN_ORDER = ['underline', 'highlighter', 'draw', 'line', 'arrow', 'ellipse'];
 const COLOR_HEX = { yellow: '#e6a800', blue: '#2563eb', red: '#dc2626' };

 const COLOR_CSS = {
  yellow: { underline: 'color:#7a5400;text-decoration:underline;text-decoration-color:#f0b400;text-decoration-thickness:2.5px;text-underline-offset:5px;background-color:rgba(255,214,64,0.22)',
            highlight: 'background-color:rgba(255, 214, 64, 0.52)' },
  blue:   { underline: 'color:#1d4ed8;text-decoration:underline;text-decoration-color:#2563eb;text-decoration-thickness:2.5px;text-underline-offset:5px;background-color:rgba(96,165,250,0.14)',
            highlight: 'background-color:rgba(125, 211, 252, 0.45)' },
  red:    { underline: 'color:#b91c1c;text-decoration:underline;text-decoration-color:#dc2626;text-decoration-thickness:2.5px;text-underline-offset:5px;background-color:rgba(248,113,113,0.16)',
            highlight: 'background-color:rgba(252, 165, 165, 0.48)' }
 };

 // 状态
 let triggerKey = 'AltSpace';   // AltSpace（默认：Alt 或空格均可）| Alt | Space
 let pen = 'underline';         // underline | highlighter | draw | line | arrow | ellipse
 let color = 'yellow';          // yellow | blue | red
 let active = false;            // 是否处于「标记时刻」（按键按住中）
 let locked = false;            // 锁定模式：按一次 ` 键或点锁定按钮进入，再按一次/Esc/点按钮退出
 let shiftHeld = false;         // Shift 临时橡皮
 let helpOpen = false;          // 小面板是否展开
 const heldTriggers = new Set();

 // 标记数据
 const textMarks = [];          // { id, type: 'underline'|'highlighter', color, quote, prefix, suffix, ranges: [Range], cardKey }
 const shapeMarks = [];         // { id, kind: 'draw'|'line'|'arrow'|'ellipse', color, points: [[lx,ly]...], owner, side }
 let nextId = 1;
 const undoStack = [];          // { kind: 'text'|'shape', id }

 // Highlight 实例
 const hlMap = new Map();       // `${type}:${color}` -> Highlight
 function getHL(type, col) {
  const k = type + ':' + col;
  let hl = hlMap.get(k);
  if (!hl) {
   hl = new Highlight();
   const hlName = PENS[type].hlName + '-' + col;
   CSS.highlights.set(hlName, hl);
   hlMap.set(k, hl);
  }
  return hl;
 }

 // 初始化三个临时预览 Highlight（拖动中实时预览下划线/荧光笔）
 const previewHL = { yellow: new Highlight(), blue: new Highlight(), red: new Highlight() };
 for (const col of ['yellow', 'blue', 'red']) {
  CSS.highlights.set('fenbi-ink-preview-' + col, previewHL[col]);
 }

 // ================= 样式与 UI =================
 const pageStyle = document.createElement('style');
 pageStyle.id = 'fenbi-ink-styles';
 pageStyle.textContent = `
  /* 呼吸微光：贴着窗口四周的柔和光晕，随呼吸缓慢明暗 */
  @keyframes fenbiInkBreathe {
    0%, 100% { opacity: 0.45; }
    50% { opacity: 0.95; }
  }
  html.fenbi-ink-active, html.fenbi-ink-active * {
    cursor: crosshair !important;
    user-select: none !important;
    -webkit-user-select: none !important;
  }
  html.fenbi-ink-active ::selection {
    background: transparent !important;
  }
 `;
 for (const col of ['yellow', 'blue', 'red']) {
  pageStyle.textContent += `
   ::highlight(fenbi-ink-underline-${col}) { ${COLOR_CSS[col].underline} }
   ::highlight(fenbi-ink-highlight-${col}) { ${COLOR_CSS[col].highlight} }
   ::highlight(fenbi-ink-preview-${col}) { ${COLOR_CSS[col].underline} }
  `;
 }

 // 呼吸光晕容器（放在页面顶层，fixed + pointer-events:none，永不挡鼠标）
 const vignette = document.createElement('div');
 vignette.style.cssText = `
  position:fixed;inset:0;pointer-events:none;z-index:2147483600;display:none;
  box-shadow: inset 0 0 0 2px rgba(255, 199, 44, 0.85), inset 0 0 36px rgba(255, 200, 64, 0.32), inset 0 0 90px rgba(255, 200, 64, 0.16);
  animation: fenbiInkBreathe 2.2s ease-in-out infinite;
  transition: box-shadow 0.25s ease;
 `;

 // 跟随鼠标的画笔圆点光环
 const ringHost = document.createElement('fenbi-ink-ring');
 ringHost.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483640;display:none;';
 const ringEl = document.createElement('div');
 ringEl.style.cssText = `
  position:absolute;left:-15px;top:-15px;width:30px;height:30px;border-radius:50%;
  border:2px solid #e6a800;background:rgba(255,214,64,0.16);
  box-shadow:0 0 0 3px rgba(255,255,255,0.7), 0 2px 10px rgba(0,0,0,0.14);
  display:flex;align-items:center;justify-content:center;
  font:600 11px/1 -apple-system,"PingFang SC",sans-serif;color:#8a5c00;
  transition:transform 0.12s ease, border-color 0.12s ease, background-color 0.12s ease;
 `;
 ringHost.appendChild(ringEl);

 // 小工具胶囊（平时低调显示当前笔和快捷键，激活时高亮显示笔盘，点击可展开帮助/设置）
 const barHost = document.createElement('fenbi-ink-bar');
 const broot = barHost.attachShadow({ mode: 'closed' });
 broot.innerHTML = `
 <style>
  :host { all: initial; position: fixed; right: 68px; bottom: 14px; top: auto; z-index: 2147483400; font: 12px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; color: #233b3a; user-select: none; }
  #lockBtn.locked { background:#fff7db !important; border-color:#f0b429 !important; color:#9a6700 !important; }
  .pill { background: rgba(255,255,255,0.93); border: 1px solid #d2e5e1; border-radius: 999px; padding: 4px 11px; box-shadow: 0 2px 10px rgba(22,63,58,0.09); backdrop-filter: blur(8px); display: flex; align-items: center; gap: 8px; cursor: pointer; transition: all 0.18s ease; }
  :host(.active) .pill { background: rgba(255,252,240,0.97); border-color: #f2b84b; box-shadow: 0 0 0 3px rgba(255,214,64,0.22), 0 4px 16px rgba(230,168,0,0.18); transform: translateY(1px); }
  .swatch { width: 11px; height: 11px; border-radius: 50%; display: inline-block; }
  .txt { font-weight: 600; white-space: nowrap; }
  .hint { color: #6d8782; font-weight: 400; font-size: 11px; }
  .live { display: none; align-items: center; gap: 4px; }
  :host(.active) .live { display: flex; }
  :host(.active) .idle { display: none; }
  .chip { padding: 2px 6px; border-radius: 6px; font-size: 11px; color: #57736e; }
  .chip.cur { background: #ffe9a8; color: #7a5200; font-weight: 700; }
  .panel { display: none; position: absolute; right: 0; bottom: calc(100% + 8px); margin-top: 0; background: rgba(255,255,255,0.98); border: 1px solid #d2e5e1; border-radius: 12px; padding: 10px 12px; width: 286px; box-shadow: 0 6px 24px rgba(0,0,0,0.12); font-size: 12px; }
  .panel.open { display: block; }
  .row { display: flex; align-items: center; gap: 5px; margin-top: 6px; flex-wrap: wrap; }
  .row:first-child { margin-top: 0; }
  .lbl { color: #5f7a76; width: 44px; font-size: 11px; flex: none; }
  button { border: 1px solid #d7e6e3; background: #f6fbfa; color: #254a45; font: inherit; font-size: 11px; padding: 3px 8px; border-radius: 6px; cursor: pointer; }
  button:hover { background: #eaf6f2; }
  button.on { background: #dff2ec; border-color: #86c9ba; color: #0b6b5e; font-weight: 700; }
  .tip { font-size: 11px; color: #6b8581; line-height: 1.6; margin-top: 8px; border-top: 1px dashed #ddeae7; padding-top: 6px; }
  .danger { color: #b42318; border-color: #f5c2be; background: #fff6f5; }
 </style>
 <div style="display:flex;align-items:center;gap:6px">
  <button id="lockBtn" title="触控板推荐：点一下锁定划线模式（双手自由划，不用一直按键），再点或按 Esc 退出；键盘快捷键为 Esc 下方的反引号键" style="border:1px solid #cfe5df;background:rgba(255,255,255,0.95);border-radius:999px;padding:5px 11px;font-weight:600;color:#0d7568;box-shadow:0 2px 8px rgba(22,63,58,0.08);cursor:pointer">🔒 锁定划线</button>
  <div class="pill" id="pill">
   <div class="idle" style="display:flex;align-items:center;gap:7px">
    <span class="swatch" id="swatchIdle" style="background:#e6a800"></span>
    <span class="txt" id="idleTxt">下划线 · 黄</span>
    <span class="hint" id="idleHint">按住 Alt/空格 划线</span>
   </div>
   <div class="live" id="liveBox"></div>
  </div>
 </div>
 <div class="panel" id="panel">
  <div class="row"><span class="lbl">按住键</span><button data-tk="AltSpace" class="tkBtn">Alt 或 空格（推荐）</button><button data-tk="Alt" class="tkBtn">只 Alt</button><button data-tk="Space" class="tkBtn">只空格</button></div>
  <div class="row"><span class="lbl">默认笔</span><button data-pen="underline" class="pBtn">下划线</button><button data-pen="highlighter" class="pBtn">荧光笔</button><button data-pen="draw" class="pBtn">自由画</button></div>
  <div class="row"><span class="lbl">笔色</span><button data-col="yellow" class="cBtn">黄</button><button data-col="blue" class="cBtn">蓝</button><button data-col="red" class="cBtn">红</button></div>
  <div class="row"><span class="lbl">操作</span><button id="clearBtn" class="danger">清空本页全部笔迹</button></div>
  <div class="tip">
   按住 Alt 或空格 = 划线模式（页面呼吸发光），松开 = 立即恢复点选项。<br>
   按住期间：<b>1</b>下划线 <b>2</b>荧光笔 <b>3</b>画线 <b>4</b>直线 <b>5</b>箭头 <b>6</b>圈框（或 <b>Tab</b> 循环、<b>Q</b> 换笔色）<br>
   按住 <b>Shift</b> 临时橡皮，<b>Z</b> 撤销上一笔。也可切换为只用 Alt 或只用空格。点击胶囊展开/收起面板。
  </div>
 </div>`;

 function colorName(c) { return c === 'yellow' ? '黄' : c === 'blue' ? '蓝' : '红'; }
 function triggerLabel() { return triggerKey === 'AltSpace' ? 'Alt 或 空格' : (triggerKey === 'Space' ? '空格' : 'Alt'); }
 function currentColorHex() { return COLOR_HEX[color]; }

 function syncUI() {
  const activePen = shiftHeld ? 'erase' : pen;
  const sw = broot.getElementById('swatchIdle');
  broot.getElementById('idleTxt').textContent = (activePen === 'erase' ? '橡皮' : PENS[activePen].name) + ' · ' + colorName(color);
  broot.getElementById('idleHint').textContent = locked ? '' : ('按住 ' + triggerLabel());
  const lockBtn = broot.getElementById('lockBtn');
  lockBtn.classList.toggle('locked', locked);
  lockBtn.textContent = locked ? '✓ 退出划线（Esc）' : '🔒 锁定划线';
  sw.style.background = activePen === 'erase' ? '#e5e7eb' : COLOR_HEX[color];

  // Live pen strip
  const liveBox = broot.getElementById('liveBox');
  liveBox.replaceChildren();
  const names = { erase: '⌫ 橡皮', underline: '下划线', highlighter: '荧光笔', draw: '画线', line: '直线', arrow: '箭头', ellipse: '圈框' };
  const curChip = document.createElement('span');
  curChip.className = 'chip cur';
  curChip.textContent = (activePen === 'erase' ? '⌫ 橡皮' : PENS[activePen].name) + ' · ' + colorName(color);
  liveBox.appendChild(curChip);
  if (activePen !== 'erase') {
   for (const k of PEN_ORDER) {
    const c = document.createElement('span');
    c.className = 'chip' + (k === activePen ? ' cur' : '');
    c.textContent = PENS[k].key + PENS[k].name.slice(0, 2).replace('自由', '画');
    c.style.display = k === activePen ? '' : 'none'; // 精简：只显示当前笔，不拥挤
   }
   // 简短提示下一批可切项
   const tip = document.createElement('span');
   tip.style.cssText = 'font-size:11px;color:#8b6a18;margin-left:4px';
   tip.textContent = 'Tab换笔 Q换色 Shift擦';
   liveBox.appendChild(tip);
  }

  // Ring cursor style
  if (activePen === 'erase') {
   ringEl.style.borderColor = '#ef4444';
   ringEl.style.background = 'rgba(255,255,255,0.75)';
   ringEl.style.borderStyle = 'dashed';
   ringEl.style.width = '30px'; ringEl.style.height = '30px'; ringEl.style.left = '-15px'; ringEl.style.top = '-15px';
   ringEl.textContent = '擦';
   ringEl.style.color = '#dc2626';
  } else {
   ringEl.style.borderStyle = 'solid';
   ringEl.style.borderColor = COLOR_HEX[color];
   ringEl.style.background = color === 'yellow' ? 'rgba(255,214,64,0.18)' : color === 'blue' ? 'rgba(96,165,250,0.18)' : 'rgba(248,113,113,0.18)';
   const size = activePen === 'underline' || activePen === 'highlighter' ? 22 : 26;
   ringEl.style.width = size + 'px'; ringEl.style.height = size + 'px';
   ringEl.style.left = (-size / 2) + 'px'; ringEl.style.top = (-size / 2) + 'px';
   ringEl.textContent = PENS[activePen].icon;
   ringEl.style.color = COLOR_HEX[color];
  }

  // Panel selected buttons
  broot.querySelectorAll('.tkBtn').forEach(b => b.classList.toggle('on', b.dataset.tk === triggerKey));
  broot.querySelectorAll('.pBtn').forEach(b => b.classList.toggle('on', b.dataset.pen === pen));
  broot.querySelectorAll('.cBtn').forEach(b => b.classList.toggle('on', b.dataset.col === color));
  broot.getElementById('panel').classList.toggle('open', helpOpen && !active);
  barHost.classList.toggle('active', active);
 }

 // UI 事件
 broot.getElementById('lockBtn').addEventListener('click', e => {
  e.stopPropagation();
  if (locked) exitInk();
  else { locked = true; helpOpen = false; heldTriggers.clear(); setActive(true); }
  syncUI();
 });
 broot.getElementById('pill').addEventListener('click', e => {
  e.stopPropagation();
  helpOpen = !helpOpen;
  syncUI();
 });
 broot.getElementById('clearBtn').addEventListener('click', e => {
  e.stopPropagation();
  textMarks.length = 0; shapeMarks.length = 0; undoStack.length = 0;
  repaintText(); renderShapes();
  vignette.textContent = '';
 });
 broot.querySelectorAll('.tkBtn').forEach(b => b.addEventListener('click', e => {
  e.stopPropagation(); triggerKey = b.dataset.tk; savePrefs(); syncUI();
 }));
 broot.querySelectorAll('.pBtn').forEach(b => b.addEventListener('click', e => {
  e.stopPropagation(); pen = b.dataset.pen; helpOpen = false; savePrefs(); syncUI();
 }));
 broot.querySelectorAll('.cBtn').forEach(b => b.addEventListener('click', e => {
  e.stopPropagation(); color = b.dataset.col; savePrefs(); syncUI();
 }));

 try {
  const raw = localStorage.getItem('fenbiInkPrefs');
  const p = raw ? JSON.parse(raw) : null;
  if (p) {
   if (['AltSpace', 'Alt', 'Space'].includes(p.triggerKey)) triggerKey = p.triggerKey;
   if (PENS[p.pen]) pen = p.pen;
   if (['yellow', 'blue', 'red'].includes(p.color)) color = p.color;
  }
 } catch (_) {}
 function savePrefs() {
  try { localStorage.setItem('fenbiInkPrefs', JSON.stringify({ triggerKey, pen, color })); } catch (_) {}
 }
 syncUI();

 // ================= 激活/退出状态机 =================
 function exitInk() {
  locked = false;
  heldTriggers.clear();
  manualEraser = false; shiftKeyTracked = false; shiftHeld = false;
  setActive(false);
  syncUI();
 }

 function setActive(on) {
  if (active === on) return;
  active = on;
  document.documentElement.classList.toggle('fenbi-ink-active', active);
  vignette.style.display = active ? 'block' : 'none';
  ringHost.style.display = active ? 'block' : 'none';
  // 激活时清空系统选区，避免带蓝底进入划线
  if (active) { try { window.getSelection()?.removeAllRanges(); } catch (_) {} }
  else { clearPreview(); pointerDown = false; drawingShape = null; }
  // 光晕颜色跟当前笔色呼应（黄暖光、蓝清凉、红绯红）
  const glowColor = color === 'yellow' ? '255,199,44' : color === 'blue' ? '59,130,246' : '239,68,68';
  vignette.style.boxShadow = `inset 0 0 0 2px rgba(${glowColor},0.85), inset 0 0 36px rgba(${glowColor},0.28), inset 0 0 90px rgba(${glowColor},0.15)`;
  syncUI();
}

 function isAltCode(e) { return e.code === 'AltLeft' || e.code === 'AltRight' || e.key === 'Alt'; }
 function isSpaceCode(e) { return e.code === 'Space' || e.key === ' '; }
 function isTrigger(e) {
  if (triggerKey === 'AltSpace') return isAltCode(e) || isSpaceCode(e);
  if (triggerKey === 'Alt') return isAltCode(e);
  if (triggerKey === 'Space') return isSpaceCode(e);
  return false;
 }

 // 键盘捕获处理：激活时吞掉一切不相关按键，绝不透传给浏览器或粉笔。
 // 注意：macOS 按住 Option(Alt) 时 e.key 会变成 ¡/™/… 等符号，所以必须用 e.code 判断物理键位！
 let manualEraser = false;
 function updateEraserState(e) {
  const shiftDown = (e && typeof e.getModifierState === 'function') ? e.getModifierState('Shift') : shiftKeyTracked;
  shiftHeld = manualEraser || (triggerKey !== 'Shift' && !!shiftDown);
 }
 let shiftKeyTracked = false;

 window.addEventListener('keydown', e => {
  const t = e.target;
  const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

  // ` 反引号键（Esc 下面，~ 键）：按一下进入锁定划线模式，再按一下退出（触控板单手划神器）
  if ((e.code === 'Backquote' || e.key === '`' || e.key === '~') && !typing && !e.metaKey && !e.ctrlKey) {
   e.preventDefault(); e.stopPropagation();
   if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
   if (e.repeat) return;
   if (locked || active) exitInk();
   else { locked = true; helpOpen = false; heldTriggers.clear(); setActive(true); updateEraserState(e); }
   return;
  }

  if (isTrigger(e)) {
   if (typing && !isAltCode(e)) return;
   heldTriggers.add(e.code || e.key);
   e.preventDefault(); e.stopPropagation();
   if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
   setActive(true);
   updateEraserState(e);
   syncUI();
   return;
  }

  if (!active) return;

  // 已进入标记时刻（按住或锁定中）：拦截全部按键默认行为与冒泡
  e.preventDefault(); e.stopPropagation();
  if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shiftKeyTracked = true;
  updateEraserState(e);

  if (e.repeat) { syncUI(); return; }

  const c = e.code;
  if (c === 'Digit1' || c === 'Numpad1') { pen = 'underline'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Digit2' || c === 'Numpad2') { pen = 'highlighter'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Digit3' || c === 'Numpad3') { pen = 'draw'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Digit4' || c === 'Numpad4') { pen = 'line'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Digit5' || c === 'Numpad5') { pen = 'arrow'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Digit6' || c === 'Numpad6') { pen = 'ellipse'; manualEraser = false; updateEraserState(e); }
  else if (c === 'Tab') {
   pen = PEN_ORDER[(PEN_ORDER.indexOf(pen) + 1) % PEN_ORDER.length];
   manualEraser = false; updateEraserState(e);
  } else if (c === 'KeyQ') {
   color = color === 'yellow' ? 'blue' : color === 'blue' ? 'red' : 'yellow';
   const glowColor = color === 'yellow' ? '255,199,44' : color === 'blue' ? '59,130,246' : '239,68,68';
   vignette.style.boxShadow = `inset 0 0 0 2px rgba(${glowColor},0.85), inset 0 0 36px rgba(${glowColor},0.28), inset 0 0 90px rgba(${glowColor},0.15)`;
  } else if (c === 'KeyE') {
   manualEraser = !manualEraser;
   updateEraserState(e);
  } else if (c === 'KeyZ') {
   undoLast();
  } else if (c === 'Escape') {
   exitInk();
   return;
  }
  syncUI();
 }, true);

 window.addEventListener('keyup', e => {
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shiftKeyTracked = false;
  if (locked) {
   // 锁定模式下松开修饰键不退出；只维护 Shift 临时橡皮状态并吞掉松键事件
   if (isAltCode(e) || isSpaceCode(e)) {
    e.preventDefault(); e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    heldTriggers.delete(e.code);
    return;
   }
   if (active) {
    e.preventDefault(); e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    updateEraserState(e); syncUI();
   }
   return;
  }
  if (heldTriggers.has(e.code) || isTrigger(e)) {
   heldTriggers.delete(e.code);
   if (heldTriggers.size === 0) {
    e.preventDefault(); e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    shiftHeld = false; manualEraser = false;
    setActive(false);
    return;
   }
  }
  if (active) {
   e.preventDefault(); e.stopPropagation();
   if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
   updateEraserState(e);
   syncUI();
  }
 }, true);

 // 失焦/切标签页兜底：强制退出标记状态，绝不卡死鼠标
 window.addEventListener('blur', () => {
  locked = false; heldTriggers.clear(); manualEraser = false; shiftKeyTracked = false; shiftHeld = false; setActive(false);
 });
 document.addEventListener('visibilitychange', () => {
  if (document.hidden) { locked = false; heldTriggers.clear(); manualEraser = false; shiftKeyTracked = false; shiftHeld = false; setActive(false); }
 });

 // ================= 文字划线（下划线 / 荧光笔） =================
 const SELECTABLE = [
  '.question-choice-container app-format-html',
  '.question-choice-container .input-text',
  '.material-content', '.material-content app-format-html',
  'app-material', '.draft-sheet-body'
 ].join(',');

 function isExcluded(node) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  if (!el) return true;
  return !!el.closest('button,input,select,textarea,.title-right,fenbi-ink-bar,fenbi-study-lite,fenbi-study-panel,fenbi-study-action,fenbi-ink-ring,[id^="section-solution-"],[id^="section-comment-"],app-discussion-preview,.result-common-container');
 }

 function findContainer(node) {
  if (!node) return null;
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el || isExcluded(el)) return null;
  const c = el.closest(SELECTABLE);
  if (!c || isExcluded(c)) return null;
  return c;
 }

 function getCardKey(card) {
  if (!card) return '';
  const num = (card.querySelector('.title-index')?.textContent || '').replace(/\D/g, '');
  const stem = (card.querySelector('.question-choice-container')?.textContent || '').replace(/\s+/g, '').slice(0, 36);
  return num + '|' + stem;
 }

 function rangeIntersect(r1, r2) {
  try {
   return r1.compareBoundaryPoints(Range.START_TO_END, r2) > 0 &&
          r2.compareBoundaryPoints(Range.START_TO_END, r1) > 0;
  } catch (_) { return false; }
 }

 // 把选区范围拆成不跨选项/跨容器的连续文本 Range
 function splitToRanges(range) {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
   acceptNode(n) {
    if (!range.intersectsNode(n)) return NodeFilter.FILTER_REJECT;
    if (isExcluded(n)) return NodeFilter.FILTER_REJECT;
    if (!findContainer(n)) return NodeFilter.FILTER_REJECT;
    if (!n.data.trim()) return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_ACCEPT;
   }
  });
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const t of nodes) {
   let s = 0, e = t.length;
   if (range.startContainer === t) s = range.startOffset;
   if (range.endContainer === t) e = range.endOffset;
   if (e <= s) continue;
   // 去掉首尾纯空白字符，让下划线紧贴文字
   while (s < e && /\s/.test(t.data[s])) s++;
   while (e > s && /\s/.test(t.data[e - 1])) e--;
   if (e <= s) continue;
   const cont = findContainer(t);
   const prev = out[out.length - 1];
   if (prev && prev._cont === cont && prev.endContainer === t && prev.endOffset === s) {
    prev.setEnd(t, e);
   } else {
    const r = document.createRange();
    r.setStart(t, s); r.setEnd(t, e);
    r._cont = cont;
    out.push(r);
   }
  }
  return out;
 }

 function buildAnchor(range, container) {
  const full = container.textContent || '';
  const pre = document.createRange();
  pre.selectNodeContents(container);
  pre.setEnd(range.startContainer, range.startOffset);
  const before = pre.toString() || '';
  const text = range.toString() || '';
  const start = before.length;
  return { quote: text, prefix: full.slice(Math.max(0, start - 20), start), suffix: full.slice(start + text.length, start + text.length + 20) };
 }

 function resolveAnchor(anchor, container) {
  if (!container?.isConnected) return null;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const pos = [];
  let text = '', node;
  while ((node = walker.nextNode())) {
   if (isExcluded(node)) continue;
   for (let i = 0; i < node.length; i++) { text += node.data[i]; pos.push([node, i]); }
  }
  const cq = anchor.quote.replace(/\s+/g, '');
  if (!cq) return null;
  const normIdx = [], chars = [];
  for (let i = 0; i < text.length; i++) {
   if (/\s/.test(text[i])) continue;
   chars.push(text[i]); normIdx.push(i);
  }
  const nt = chars.join('');
  const starts = [];
  let from = 0;
  while (true) {
   const at = nt.indexOf(cq, from);
   if (at < 0) break;
   starts.push(normIdx[at]); from = at + 1;
  }
  if (!starts.length) return null;

  const rawLenOf = rawStart => {
   let raw = 0, clean = 0;
   for (let i = rawStart; i < text.length; i++) {
    if (!/\s/.test(text[i])) clean++;
    raw++;
    if (clean >= cq.length) break;
   }
   return raw;
  };

  const make = st => {
   const r = document.createRange();
   r.setStart(...pos[st]);
   const last = pos[st + rawLenOf(st) - 1];
   r.setEnd(last[0], last[1] + 1);
   return r;
  };
  if (starts.length === 1) return make(starts[0]);

  const pc = (anchor.prefix || '').replace(/\s+/g, '').slice(-10);
  const sc = (anchor.suffix || '').replace(/\s+/g, '').slice(0, 10);
  let best = starts[0], bestScore = -1;
  for (const st of starts) {
   const end = st + rawLenOf(st);
   const b = text.slice(Math.max(0, st - 24), st).replace(/\s+/g, '');
   const a = text.slice(end, end + 24).replace(/\s+/g, '');
   let score = 0;
   if (pc && b.endsWith(pc)) score += 4;
   if (sc && a.startsWith(sc)) score += 4;
   if (score > bestScore) { bestScore = score; best = st; }
  }
  return make(best);
 }

 function repaintText() {
  for (const hl of hlMap.values()) hl.clear();
  for (const m of textMarks) {
   const valid = m.ranges.filter(r => r.startContainer?.isConnected && r.endContainer?.isConnected);
   for (const r of valid) getHL(m.type, m.color).add(r);
  }
 }

 let rebuildTimer = 0;
 function scheduleRebuildText() {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => {
   for (const m of textMarks) {
    const ok = m.ranges.some(r => r.startContainer?.isConnected && r.toString().replace(/\s+/g, '') === m.quote.replace(/\s+/g, ''));
    if (ok) continue;
    // 按 cardKey 找当前 DOM 对应卡片
    const cards = [...document.querySelectorAll('.ti-container')];
    const card = m.cardKey ? cards.find(c => getCardKey(c) === m.cardKey) : null;
    const scopes = card ? [...card.querySelectorAll(SELECTABLE)] : [...document.querySelectorAll(SELECTABLE)];
    const found = [];
    for (const sc of scopes) {
     if (isExcluded(sc)) continue;
     const r = resolveAnchor(m, sc);
     if (r) found.push(r);
    }
    if (found.length) m.ranges = found;
   }
   repaintText();
  }, 250);
 }

 // 橡皮擦：移除与目标范围相交的文字划线（或部分重叠时移除整条 mark，保持干净）
 function eraseTextInRange(range) {
  let hit = false;
  for (let i = textMarks.length - 1; i >= 0; i--) {
   if (textMarks[i].ranges.some(r => rangeIntersect(r, range))) {
    textMarks.splice(i, 1); hit = true;
   }
  }
  return hit;
 }

 // ================= 自由线条（SVG 挂在滚动容器里） =================
 function isScrollable(el) {
  if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) return false;
  if (el.closest('fenbi-ink-bar, fenbi-study-lite, fenbi-study-panel, fenbi-study-action')) return false;
  const st = getComputedStyle(el);
  const oy = st.overflowY, ox = st.overflowX;
  return ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 16) ||
         ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 16);
 }

 function resolveOwner(el) {
  let cur = el instanceof Element ? el : null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
   if (isScrollable(cur)) return { el: cur, page: false };
   cur = cur.parentElement;
  }
  return { el: document.body, page: true };
 }

 function getOverlaySVG(owner) {
  const target = owner.page ? (document.body || document.documentElement) : owner.el;
  if (!target) return null;
  let wrap = Array.from(target.children).find(ch => ch.getAttribute?.('data-fenbi-ink-wrap') === '1');
  if (!wrap) {
   wrap = document.createElement('div');
   wrap.setAttribute('data-fenbi-ink-wrap', '1');
   wrap.style.cssText = 'display:block;height:0;width:0;margin:0;padding:0;border:0;overflow:visible;position:relative;pointer-events:none;z-index:2147481000;flex:none;';
   if (owner.page) target.appendChild(wrap);
   else target.insertBefore(wrap, target.firstChild);
  }
  let svg = wrap.querySelector('svg.ink-strokes-svg');
  if (!svg) {
   svg = document.createElementNS(SVG_NS, 'svg');
   svg.setAttribute('class', 'ink-strokes-svg');
   svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:visible;';
   svg.setAttribute('width', '8000'); svg.setAttribute('height', '60000');
   wrap.appendChild(svg);
  }
  return svg;
 }

 function clientToSvg(svg, cx, cy) {
  const r = svg.getBoundingClientRect();
  return [cx - r.left, cy - r.top];
 }

 function snapLine(points) {
  const [x1, y1] = points[0];
  let [x2, y2] = points[points.length - 1];
  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
  if (len < 4) return points;
  const ang = Math.atan2(dy, dx), snapped = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
  if (Math.abs(ang - snapped) < 0.09) return [points[0], [x1 + len * Math.cos(snapped), y1 + len * Math.sin(snapped)]];
  return points;
 }

 function buildShapeG(st) {
  const g = document.createElementNS(SVG_NS, 'g');
  g.setAttribute('data-ink-stroke', String(st.id));
  g.setAttribute('pointer-events', 'none');
  const hex = COLOR_HEX[st.color] || COLOR_HEX.yellow;

  if (st.kind === 'ellipse') {
   const [x1, y1] = st.points[0], [x2, y2] = st.points[st.points.length - 1];
   const e = document.createElementNS(SVG_NS, 'ellipse');
   e.setAttribute('cx', ((x1 + x2) / 2).toFixed(1)); e.setAttribute('cy', ((y1 + y2) / 2).toFixed(1));
   e.setAttribute('rx', Math.max(4, Math.abs(x2 - x1) / 2).toFixed(1)); e.setAttribute('ry', Math.max(4, Math.abs(y2 - y1) / 2).toFixed(1));
   e.setAttribute('fill', hex); e.setAttribute('fill-opacity', '0.06');
   e.setAttribute('stroke', hex); e.setAttribute('stroke-width', '2.6'); e.setAttribute('stroke-linecap', 'round'); e.setAttribute('opacity', '0.9');
   g.appendChild(e);
   return g;
  }
  let d = '';
  if (st.kind === 'draw') {
   const pts = st.points;
   if (!pts.length) return g;
   d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
   if (pts.length === 1) d += ` L ${pts[0][0] + 0.01} ${pts[0][1] + 0.01}`;
   else {
    for (let i = 1; i < pts.length - 1; i++) {
     const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
     d += ` Q ${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    }
    const last = pts[pts.length - 1];
    d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
   }
  } else {
   const [x1, y1] = st.points[0], [x2, y2] = st.points[st.points.length - 1];
   d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  const mk = (stroke, w, extra) => {
   const p = document.createElementNS(SVG_NS, 'path');
   p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', stroke);
   p.setAttribute('stroke-width', String(w)); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
   for (const [k, v] of Object.entries(extra || {})) p.setAttribute(k, v);
   return p;
  };
  g.appendChild(mk(hex, st.kind === 'arrow' ? 2.8 : 2.7, { opacity: '0.9' }));
  if (st.kind === 'arrow' && st.points.length >= 2) {
   const [x1, y1] = st.points[0], [x2, y2] = st.points[st.points.length - 1];
   const ang = Math.atan2(y2 - y1, x2 - x1), hl = 12;
   const ax1 = x2 - hl * Math.cos(ang - Math.PI / 6), ay1 = y2 - hl * Math.sin(ang - Math.PI / 6);
   const ax2 = x2 - hl * Math.cos(ang + Math.PI / 6), ay2 = y2 - hl * Math.sin(ang + Math.PI / 6);
   const hp = document.createElementNS(SVG_NS, 'path');
   hp.setAttribute('d', `M ${ax1.toFixed(1)} ${ay1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${ax2.toFixed(1)} ${ay2.toFixed(1)}`);
   hp.setAttribute('fill', 'none'); hp.setAttribute('stroke', hex); hp.setAttribute('stroke-width', '2.8');
   hp.setAttribute('stroke-linecap', 'round'); hp.setAttribute('stroke-linejoin', 'round'); hp.setAttribute('opacity', '0.9');
   g.appendChild(hp);
  }
  return g;
 }

 function renderShapes() {
  for (const svg of document.querySelectorAll('svg.ink-strokes-svg')) while (svg.firstChild) svg.removeChild(svg.firstChild);
  for (const st of shapeMarks) {
   const svg = getOverlaySVG(st.owner);
   if (svg) svg.appendChild(buildShapeG(st));
  }
 }

 function distToSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
 }

 function eraseShapesNear(cx, cy, tol = 14) {
  let hit = false;
  for (let i = shapeMarks.length - 1; i >= 0; i--) {
   const st = shapeMarks[i];
   if (!st.owner?.el) continue;
   const svg = getOverlaySVG(st.owner);
   if (!svg) continue;
   const r = svg.getBoundingClientRect();
   const spts = st.points.map(([lx, ly]) => [lx + r.left, ly + r.top]);
   let near = false;
   if (st.kind === 'ellipse' && spts.length >= 2) {
    const [x1, y1] = spts[0], [x2, y2] = spts[spts.length - 1];
    const mX = Math.min(x1, x2), mX2 = Math.max(x1, x2), mY = Math.min(y1, y2), mY2 = Math.max(y1, y2);
    if (Math.hypot(Math.max(mX - cx, 0, cx - mX2), Math.max(mY - cy, 0, cy - mY2)) <= tol) near = true;
   } else {
    for (let j = 0; j < spts.length - 1; j++) {
     if (distToSeg(cx, cy, spts[j], spts[j + 1]) <= tol) { near = true; break; }
    }
   }
   if (near) { shapeMarks.splice(i, 1); hit = true; }
  }
  if (hit) renderShapes();
  return hit;
 }

 // 撤销上一笔（一次划一笔或画一条线作为一笔）
 function undoLast() {
  const last = undoStack.pop();
  if (!last) {
   // 兜底：没有栈记录时按 id 最大者删除最新一笔
   const mt = textMarks.length ? textMarks[textMarks.length - 1].id : -1;
   const ms = shapeMarks.length ? shapeMarks[shapeMarks.length - 1].id : -1;
   if (mt < 0 && ms < 0) return;
   if (ms >= mt) shapeMarks.pop(); else textMarks.pop();
  } else if (last.kind === 'batch-text') {
   const set = new Set(last.ids);
   for (let i = textMarks.length - 1; i >= 0; i--) if (set.has(textMarks[i].id)) textMarks.splice(i, 1);
  } else if (last.kind === 'remove') {
   if (last.record) textMarks.push(last.record);
  } else if (last.kind === 'shape') {
   const idx = shapeMarks.findIndex(m => m.id === last.id);
   if (idx >= 0) shapeMarks.splice(idx, 1);
  }
  repaintText(); renderShapes();
 }

 // ================= 鼠标交互：按住激活键时才接管鼠标 =================
 let pointerDown = false;
 let downX = 0, downY = 0;
 let dragRange = null;         // 下划线/荧光笔的拖动 range
 let drawingShape = null;      // 正在画的 SVG 标记 { st, svg }

 function isActiveNow() { return active; }

 // 鼠标移动：更新光环位置 + 若按住鼠标则推进绘制或橡皮
 window.addEventListener('pointermove', e => {
  if (!isActiveNow()) return;
  // 光环跟随（更新 transform 性能最高）
  ringHost.style.left = e.clientX + 'px';
  ringHost.style.top = e.clientY + 'px';
  if (e.getModifierState) { const ms = !!(e.getModifierState('Shift') || manualEraser) && triggerKey !== 'Shift'; if (ms !== shiftHeld) { shiftHeld = ms; syncUI(); } }

  const eraseNow = shiftHeld || manualEraser || (triggerKey !== 'Shift' && !!(e.getModifierState && e.getModifierState('Shift')));
  if (!pointerDown) {
   // 未按鼠标但按住 Shift 橡皮划过时也顺便擦除？只有按住鼠标才擦，更精准
   return;
  }

  if (eraseNow) {
   const r0 = caretRange(e.clientX, e.clientY);
   if (r0) {
    const p = document.createRange();
    try { p.setStart(r0.startContainer, r0.startOffset); p.setEnd(r0.startContainer, Math.min((r0.startContainer.length || 1), r0.startOffset + 2)); } catch (_) {}
    if (!p.collapsed && eraseTextInRange(p)) repaintText();
   }
   eraseShapesNear(e.clientX, e.clientY);
   return;
  }

  if (pen === 'underline' || pen === 'highlighter') {
   updateTextDrag(e.clientX, e.clientY, true);
  } else if (drawingShape) {
   const [lx, ly] = clientToSvg(drawingShape.svg, e.clientX, e.clientY);
   const st = drawingShape.st;
   if (st.kind === 'draw') {
    const last = st.points[st.points.length - 1];
    if (Math.hypot(lx - last[0], ly - last[1]) >= 2) st.points.push([lx, ly]);
   } else {
    st.points = st.kind === 'line' || st.kind === 'arrow' ? snapLine([st.points[0], [lx, ly]]) : [st.points[0], [lx, ly]];
   }
   const oldG = drawingShape.svg.querySelector(`g[data-ink-stroke="${st.id}"]`);
   const newG = buildShapeG(st);
   if (oldG) oldG.replaceWith(newG); else drawingShape.svg.appendChild(newG);
  }
 }, true);

 // 用几何包围盒定位文字字符位置（不依赖 caretRangeFromPoint，在 user-select:none 下依然精准）
 // 返回 { node, offset, lineBox, charBoxes } 或 null
 function locateTextPoint(x, y) {
  // 先找鼠标所在的划线容器（若鼠标在文字行高附近轻微偏出，用 x 坐标匹配容器横向范围）
  let containers = [...document.querySelectorAll(SELECTABLE)].filter(c => !isExcluded(c) && c.isConnected);
  if (!containers.length) return null;
  let cont = null;
  for (const c of containers) {
   const r = c.getBoundingClientRect();
   if (y >= r.top - 8 && y <= r.bottom + 8 && x >= r.left - 10 && x <= r.right + 10) { cont = c; break; }
  }
  if (!cont) {
   // 在容器纵向之间空隙时，找垂直距离最近的容器（限制 20px 内）
   let bestD = 20;
   for (const c of containers) {
    const r = c.getBoundingClientRect();
    if (x < r.left - 30 || x > r.right + 30) continue;
    const d = y < r.top ? r.top - y : y - r.bottom;
    if (d < bestD) { bestD = d; cont = c; }
   }
  }
  if (!cont) return null;

  // 遍历容器内文本节点，逐字符二分/线性找包含 (x,y) 的行内位置
  const walker = document.createTreeWalker(cont, NodeFilter.SHOW_TEXT);
  const items = [];
  let node;
  while ((node = walker.nextNode())) {
   if (isExcluded(node) || !node.data.trim()) continue;
   const r = document.createRange();
   r.setStart(node, 0); r.setEnd(node, node.length);
   const rects = [...r.getClientRects()].filter(b => b.width > 0 && b.height > 0);
   if (rects.length) items.push({ node, rects });
  }
  if (!items.length) return null;

  // 找鼠标 y 所在的文本行（最小垂直距离）
  let bestLineRect = null, bestLineItem = null, bestLineDist = 1e9;
  for (const it of items) {
   for (const b of it.rects) {
    const cy = b.top + b.height / 2;
    const d = y < b.top ? b.top - y : (y > b.bottom ? y - b.bottom : 0);
    if (d < bestLineDist) { bestLineDist = d; bestLineRect = b; bestLineItem = it; }
    void cy;
   }
  }
  if (!bestLineRect || bestLineDist > 40) return null;

  // 在这一行里按字符精确找到光标落点 offset，以及该行的起止（用于单击选词）
  const targetNode = bestLineItem.node;
  const data = targetNode.data;
  // 二分查找边界
  const rTmp = document.createRange();
  function posAt(i) {
   rTmp.setStart(targetNode, i); rTmp.setEnd(targetNode, i);
   return rTmp.getBoundingClientRect().left;
  }
  let lo = 0, hi = data.length;
  while (lo < hi) {
   const mid = (lo + hi) >> 1;
   const left = posAt(mid);
   // getBoundingClientRect 在折行处可能返回 0 宽矩形，直接用 setEnd 测字符右边界
   rTmp.setStart(targetNode, mid); rTmp.setEnd(targetNode, Math.min(data.length, mid + 1));
   const chR = rTmp.getBoundingClientRect();
   if (chR.width === 0) { hi = mid; continue; }
   if (x < chR.left + chR.width / 2) hi = mid; else lo = mid + 1;
  }
  const offset = Math.max(0, Math.min(data.length, lo));

  return { node: targetNode, offset, container: cont, itemRects: bestLineItem.rects };
 }

 function caretRange(x, y) {
  const hit = locateTextPoint(x, y);
  if (!hit) return null;
  const r = document.createRange();
  const maxOff = hit.node.length;
  r.setStart(hit.node, Math.min(hit.offset, maxOff));
  r.setEnd(hit.node, Math.min(hit.offset, maxOff));
  r._container = hit.container;
  return r;
 }

 function wordRangeAt(x, y) {
  const hit = locateTextPoint(x, y);
  if (!hit) return null;
  const node = hit.node, s = node.data;
  const off = Math.min(hit.offset, Math.max(0, s.length - 1));
  const isLatin = ch => /[A-Za-z0-9'’-]/.test(ch);
  if (isLatin(s[off] || s[Math.max(0, off - 1)])) {
   let a = off, b = off;
   if (!isLatin(s[a] || '')) { a = Math.max(0, off - 1); b = a + 1; }
   while (a > 0 && isLatin(s[a - 1])) a--;
   while (b < s.length && isLatin(s[b])) b++;
   const nr = document.createRange(); nr.setStart(node, a); nr.setEnd(node, b); return nr;
  }
  // 中文：向左找到词首、向右扩展 2~4 字（遇虚词/标点停）
  const stops = new Set(Array.from('，。、；：？！“”‘’（）()【】《》〈〉—…·～~的了是在和与及或也就都很但而不'));
  let a = off, b = off + 1;
  while (a > 0 && off - a < 2 && !stops.has(s[a - 1]) && /[\u4e00-\u9fa5]/.test(s[a - 1])) a--;
  while (b < s.length && b - a < 4 && !stops.has(s[b]) && /[\u4e00-\u9fa5]/.test(s[b])) b++;
  const nr = document.createRange(); nr.setStart(node, a); nr.setEnd(node, b); return nr;
 }

 function buildDragRanges(x, y) {
  const h0 = locateTextPoint(downX, downY);
  const h1 = locateTextPoint(x, y);
  if (!h0 || !h1) return [];
  if (Math.hypot(x - downX, y - downY) < 5) {
   const wr = wordRangeAt(x, y);
   return wr ? splitToRanges(wr) : [];
  }
  const big = document.createRange();
  const a = document.createRange();
  a.setStart(h0.node, Math.min(h0.offset, h0.node.length)); a.setEnd(h0.node, Math.min(h0.offset, h0.node.length));
  const b = document.createRange();
  b.setStart(h1.node, Math.min(h1.offset, h1.node.length)); b.setEnd(h1.node, Math.min(h1.offset, h1.node.length));
  try {
   const cmp = h0.node.compareDocumentPosition(h1.node);
   if (h0.node === h1.node) {
    const s = Math.min(h0.offset, h1.offset), e = Math.max(h0.offset, h1.offset);
    big.setStart(h0.node, s); big.setEnd(h0.node, e);
   } else if (cmp & Node.DOCUMENT_POSITION_FOLLOWING) {
    big.setStart(h0.node, h0.offset); big.setEnd(h1.node, h1.offset);
   } else {
    big.setStart(h1.node, h1.offset); big.setEnd(h0.node, h0.offset);
   }
  } catch (_) { return []; }
  if (big.toString().trim().length < 1) return [];
  return splitToRanges(big);
 }

 function clearPreview() {
  for (const hl of Object.values(previewHL)) hl.clear();
 }

 function updateTextDrag(x, y, preview) {
  const ranges = buildDragRanges(x, y);
  dragRange = ranges.length ? ranges : null;
  clearPreview();
  if (preview && ranges.length) {
   const hl = previewHL[color];
   for (const r of ranges) hl.add(r);
  }
 }

 window.addEventListener('pointerdown', e => {
  if (!isActiveNow()) return;
  // 点在工具胶囊上允许正常交互（不开画）
  if (e.target?.closest?.('fenbi-ink-bar')) return;

  // 拦截一切鼠标按下默认行为：不选字、不点选项、不触发放大图片
  e.preventDefault(); e.stopPropagation();

  // 鼠标中键/右键在标记时刻也不弹菜单
  if (e.button !== 0) return;

  pointerDown = true;
  downX = e.clientX; downY = e.clientY;
  const eraseNow = shiftHeld || manualEraser || (triggerKey !== 'Shift' && !!(e.getModifierState && e.getModifierState('Shift')));

  if (eraseNow) {
   const r0 = caretRange(e.clientX, e.clientY);
   if (r0) {
    const p = document.createRange();
    try { p.setStart(r0.startContainer, r0.startOffset); p.setEnd(r0.startContainer, Math.min((r0.startContainer.length || 1), r0.startOffset + 2)); } catch (_) {}
    if (!p.collapsed && eraseTextInRange(p)) repaintText();
   }
   eraseShapesNear(e.clientX, e.clientY);
   return;
  }

  if (pen === 'underline' || pen === 'highlighter') {
   updateTextDrag(e.clientX, e.clientY, true);
  } else {
   const owner = resolveOwner(e.target);
   const svg = getOverlaySVG(owner);
   if (!svg) return;
   const [lx, ly] = clientToSvg(svg, e.clientX, e.clientY);
   const st = {
    id: nextId++, kind: pen, color, points: [[lx, ly]], owner,
    side: owner.page ? null : (() => { const b = owner.el.getBoundingClientRect(); return (b.left + b.width / 2) < window.innerWidth / 2 ? 'left' : 'right'; })()
   };
   drawingShape = { st, svg };
   svg.appendChild(buildShapeG(st));
  }
 }, true);

 window.addEventListener('pointerup', e => {
  if (!isActiveNow() && !pointerDown) return;
  if (e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  const wasDown = pointerDown;
  pointerDown = false;

  if (shiftHeld || manualEraser || (triggerKey !== 'Shift' && !!(e.getModifierState && e.getModifierState('Shift')))) return;

  if (wasDown && (pen === 'underline' || pen === 'highlighter')) {
   updateTextDrag(e.clientX, e.clientY, false);
   clearPreview();
   if (dragRange && dragRange.length) {
    const type = pen === 'underline' ? 'underline' : 'highlighter';
    const col = color;
    // 触控板轻点开关：单击距离极小时，若点在同色已划线内则直接擦除该段，不重复叠加
    const isTap = Math.hypot(e.clientX - downX, e.clientY - downY) < 6;
    if (isTap) {
     const probe = dragRange[0];
     const hitIdx = textMarks.findIndex(m => m.type === type && m.color === col && m.ranges.some(or => rangeIntersect(or, probe)));
     if (hitIdx >= 0) {
      const rm = textMarks.splice(hitIdx, 1)[0];
      undoStack.push({ kind: 'remove', record: rm });
      repaintText();
      dragRange = null;
      return;
     }
    }
    // 过滤重叠旧笔迹：只去掉完全重叠？允许叠加同色无妨，但换色覆盖旧的更干净
    const cleanRanges = dragRange;
    // 若新线完全覆盖旧线同一范围，把旧的重叠部分简单删掉（同色重划不会留双份）
    for (let i = textMarks.length - 1; i >= 0; i--) {
     if (textMarks[i].ranges.some(or => cleanRanges.some(nr => sameRange(nr, or)))) textMarks.splice(i, 1);
    }
    // 打包本次划的所有片段一起撤销
    // 存复合记录 { type:'group', items:[...] } 更直观——这里简化：每片段存一条，undo 时撤销本次保存的全部 id
    const savedIds = [];
    for (const r of cleanRanges) {
     const cont = r._cont || findContainer(r.commonAncestorContainer);
     if (!cont) continue;
     const a = buildAnchor(r, cont);
     if (!a.quote.trim()) continue;
     const m = { id: nextId++, type, color: col, quote: a.quote, prefix: a.prefix, suffix: a.suffix, ranges: [r], cardKey: getCardKey(getCardOf(cont)) };
     textMarks.push(m);
     savedIds.push(m.id);
    }
    if (savedIds.length) undoStack.push({ kind: 'batch-text', ids: savedIds });
    repaintText();
   }
  } else if (drawingShape) {
   const { st, svg } = drawingShape;
   drawingShape = null;
   let valid = st.kind === 'draw' ? st.points.length >= 3 : Math.hypot(st.points.at(-1)[0] - st.points[0][0], st.points.at(-1)[1] - st.points[0][1]) >= 8;
   if (valid) {
    shapeMarks.push(st);
    undoStack.push({ kind: 'shape', id: st.id });
    renderShapes();
   } else renderShapes();
  }
 }, true);

 function sameRange(a, b) {
  try { return a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0; }
  catch (_) { return false; }
 }
 function getCardOf(el) { return el?.closest?.('.ti-container') || null; }

 function undoBatchAware() {
  const last = undoStack.pop();
  if (!last) return;
  if (last.kind === 'batch-text') {
   const set = new Set(last.ids);
   for (let i = textMarks.length - 1; i >= 0; i--) if (set.has(textMarks[i].id)) textMarks.splice(i, 1);
  } else if (last.kind === 'text') {
   const idx = textMarks.findIndex(m => m.id === last.id);
   if (idx >= 0) textMarks.splice(idx, 1);
  } else {
   const idx = shapeMarks.findIndex(m => m.id === last.id);
   if (idx >= 0) shapeMarks.splice(idx, 1);
  }
  repaintText(); renderShapes();
 }
 // 覆盖 undoLast 调用（keydown 里调 undoLast -> 转发到 batch 版本）
 undoLast = undoBatchAware;

 // 事件层封锁：标记激活期间，屏蔽一切非工具条区域的 mousedown/mouseup/click/contextmenu/dblclick/selectstart/dragstart
 // 关键：确保不会触发粉笔的图片预览弹窗、选项点击、文字选中。
 for (const type of ['mousedown', 'mouseup', 'click', 'auxclick', 'contextmenu', 'dblclick', 'selectstart', 'dragstart', 'copy', 'cut']) {
  window.addEventListener(type, e => {
   if (!isActiveNow()) return;
   if (e.target?.closest?.('fenbi-ink-bar')) return;
   e.preventDefault();
   e.stopPropagation();
   if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }, true);
 }
 // 鼠标滚轮在激活时仍然允许滚动页面（用户按住键也能翻看下面题目划线），因此不拦截 wheel / scroll。
 // 拦截浏览器右键菜单默认弹出（已通过 contextmenu preventDefault 处理）。

 // 容器重渲染时恢复文字下划线 / 迁移画线
 function rebindShapes() {
  let changed = false;
  for (const st of shapeMarks) {
   if (st.owner.page) {
    if (!document.body.querySelector('svg.ink-strokes-svg') && st !== null) { st.owner = { el: document.body, page: true }; changed = true; }
    continue;
   }
   if (st.owner.el && st.owner.el.isConnected) continue;
   // 容器被重建：找当前同侧滚动容器
   const all = [...document.querySelectorAll('.material-body, .questions-container, .tis-container, .exercise-main')].filter(isScrollable);
   let next = null;
   if (st.side === 'left') next = all.find(el => el.getBoundingClientRect().left < window.innerWidth / 2);
   else if (st.side === 'right') next = all.find(el => el.getBoundingClientRect().left >= window.innerWidth / 2);
   next = next || all[0];
   if (next) { st.owner = { el: next, page: false }; changed = true; }
  }
  if (changed) renderShapes();
 }

 const isMarkablePage = () =>
  location.pathname.startsWith('/ti/exam/exercise/') ||
  location.pathname.startsWith('/ti/view/questions/') ||
  location.pathname.startsWith('/ti/exam/solution/') ||
  location.pathname.startsWith('/ti/view/error/') ||
  location.pathname.startsWith('/ti/view/collect/') ||
  location.pathname.startsWith('/ti/view/note/');

 function updateBarVisible() {
  if (!document.body) return;
  if (!isMarkablePage()) {
   if (barHost.isConnected) barHost.remove();
   setActive(false);
   return;
  }
  if (!barHost.isConnected) document.body.appendChild(barHost);
 }

 const mo = new MutationObserver(muts => {
  updateBarVisible();
  let hasNonOwn = false;
  for (const m of muts) {
   const t = m.target?.nodeType === 1 ? m.target : m.target?.parentElement;
   if (!t || t.closest?.('fenbi-ink-bar, [data-fenbi-ink-wrap]')) continue;
   hasNonOwn = true; break;
  }
  if (hasNonOwn) { scheduleRebuildText(); rebindShapes(); }
 });

 function init() {
  document.head.appendChild(pageStyle);
  document.documentElement.appendChild(vignette);
  document.documentElement.appendChild(ringHost);
  updateBarVisible();
  mo.observe(document.body, { childList: true, subtree: true });
  syncUI();
 }
 if (document.body) init();
 else document.addEventListener('DOMContentLoaded', init, { once: true });
})();
