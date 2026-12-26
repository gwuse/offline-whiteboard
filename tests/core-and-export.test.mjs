import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Themes = require('../js/themes.js');
const I18n = require('../js/i18n.js');
const Core = require('../js/whiteboard-core.js');

test('CJK-aware wrapText breaks Chinese/Japanese/Korean without spaces and respects wrapCache', () => {
  const cjk = '这是一段完全没有空格的中文剪辑分镜备注，用来测试便利贴内文字是否会超出右边界导致被截断。';
  const font = '600 16px sans-serif';
  const lines = Core.wrapText(cjk, font, 152);
  assert.ok(lines.length >= 4, `Expected >= 4 wrapped CJK lines, got ${lines.length}`);
  for (const ln of lines) {
    assert.ok(Core.defaultMeasureWidth(ln, font) <= 152 + 16, `Line too wide: ${ln}`);
  }

  // Mixed CJK + ASCII + long unbroken URL + emoji surrogate pair
  const mixed = 'MV封面 https://example.com/very/long/path/without/spaces 🎨🎵';
  const mixedLines = Core.wrapText(mixed, font, 140);
  assert.ok(mixedLines.length >= 3);
  assert.equal(mixedLines.join('').includes('🎨'), true);

  // Cache hit returns identical reference
  const cache = Core.createWrapCache(50);
  const a = cache.get(cjk, font, 152);
  const b = cache.get(cjk, font, 152);
  assert.strictEqual(a, b);
  assert.equal(cache.size, 1);
});

test('Geometry: diamond edgePoint, hitElement, viewport culling & O(1) index', () => {
  const diamond = { id: 'd1', type: 'diamond', x: 100, y: 100, w: 200, h: 100, text: 'Check' };
  assert.equal(Core.hitElement(diamond, 200, 150), true); // center
  assert.equal(Core.hitElement(diamond, 102, 102), false); // outside diamond corner inside bounding rect

  const epRight = Core.edgePoint(diamond, 400, 150);
  assert.ok(Math.abs(epRight.x - 300) < 0.01);
  assert.ok(Math.abs(epRight.y - 150) < 0.01);

  const epDiag = Core.edgePoint(diamond, 300, 200);
  // L1 boundary: |x - 200|/100 + |y - 150|/50 = 1
  const l1 = Math.abs(epDiag.x - 200) / 100 + Math.abs(epDiag.y - 150) / 50;
  assert.ok(Math.abs(l1 - 1) < 0.001);

  const els = [
    diamond,
    { id: 'far', type: 'rect', x: 5000, y: 5000, w: 100, h: 80 },
  ];
  const map = Core.buildElementIndex(els);
  assert.strictEqual(map.get('d1'), diamond);
  const vr = Core.viewportWorldRect({ x: 0, y: 0, zoom: 1 }, 800, 600, 50);
  assert.equal(Core.elementInViewport(diamond, vr), true);
  assert.equal(Core.elementInViewport(els[1], vr), false);
});

test('RDP freehand pen simplification and SVG path smoothing', () => {
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    pts.push([i * 5, 10 + (i === 20 ? 15 : 0.1 * (i % 2))]);
  }
  const norm = Core.normalizePenPoints(pts, 1.5);
  assert.ok(norm.points.length < 10, `Expected simplified points < 10, got ${norm.points.length}`);
  const d = Core.smoothSvgPath(norm.points, norm.x, norm.y);
  assert.match(d, /^M /);
  assert.match(d, / Q /);
});

test('Sanitization blocks XSS SVG image payloads & preserves valid boards + UTF-8 hash codec', () => {
  const xssSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg><script>alert(1)</script></svg>', 'utf8').toString('base64');
  const safeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8"/></svg>', 'utf8').toString('base64');
  assert.equal(Core.isSafeImageDataUrl(xssSvg), false);
  assert.equal(Core.isSafeImageDataUrl(safeSvg), true);

  const sanitized = Core.sanitizeElements([
    { id: 'bad_img', type: 'image', x: 0, y: 0, w: 100, h: 100, src: xssSvg },
    { id: 'good_img', type: 'image', x: 0, y: 0, w: 100, h: 100, src: safeSvg },
    { id: 'nan_note', type: 'note', x: 'NaN', y: 10, w: -5, h: 50, text: '中文笔记' },
  ]);
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].id, 'good_img');
  assert.equal(sanitized[1].x, 0);
  assert.equal(sanitized[1].w, 8);

  // UTF-8 CJK hash roundtrip
  const hash = Core.encodeBoardHash({
    elements: [{ id: 'n1', type: 'note', x: 10, y: 20, w: 180, h: 120, text: '你好世界 🎬 日本語', color: '#FEF08A' }],
    connections: [],
  });
  const decoded = Core.decodeBoardHash(hash);
  assert.ok(decoded);
  assert.equal(decoded.elements[0].text, '你好世界 🎬 日本語');
});

test('Mermaid flowchart parser, auto-layout, and Markdown / Mermaid / SVG exports', () => {
  const mmd = `
    flowchart TD
      A([开始]) --> B[导入字幕]
      B --> C{检查格式?}
      C -->|通过| D((生成SVG))
      C -.->|失败| E[提示错误]
  `;
  const parsed = Core.parseMermaidFlowchart(mmd);
  assert.equal(parsed.elements.length, 5);
  assert.equal(parsed.connections.length, 4);
  const diamond = parsed.elements.find(e => e.type === 'diamond');
  assert.ok(diamond && diamond.text.includes('检查格式'));
  const dashedEdge = parsed.connections.find(c => c.dashed);
  assert.ok(dashedEdge && dashedEdge.label === '失败');

  // Non-overlapping vertical layers
  const start = parsed.elements.find(e => e.text === '开始');
  const end = parsed.elements.find(e => e.text === '生成SVG');
  assert.ok(end.y > start.y);

  // Export SVG (XML escaping + dark theme + grid + arrow label)
  const board = {
    name: 'Test <Board> & "Quotes"',
    elements: [
      ...parsed.elements,
      { id: 'xss', type: 'note', x: 10, y: 10, w: 180, h: 100, text: '<script>alert(1)</script> & 中文', color: '#FEF08A' },
    ],
    connections: parsed.connections,
  };
  const svg = Core.exportBoardToSvg(board, { theme: 'dark', grid: true });
  assert.match(svg, /^<\?xml version="1\.0"/);
  assert.ok(svg.includes('#111318')); // dark theme exportBg
  assert.ok(svg.includes('&lt;script&gt;alert(1)'));
  assert.ok(svg.includes('&amp; 中文'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('url(#wbGrid)'));

  const chained = Core.parseMermaidFlowchart('flowchart LR\n  A[One] --> B[Two]; B --> C[Three]');
  assert.equal(chained.elements.length, 3);
  assert.equal(chained.connections.length, 2);

  const outMmd = Core.exportBoardToMermaid(board);
  assert.match(outMmd, /^flowchart TD/);
  assert.ok(outMmd.includes('|通过|'));

  const outMd = Core.exportBoardToMarkdown(board);
  assert.ok(outMd.includes('# Test <Board> & "Quotes"'));
  assert.ok(outMd.includes('## Connections'));
});

test('Align, distribute, reorder, smart guides, workspace migration & i18n parity', () => {
  const els = [
    { id: 'a', type: 'rect', x: 10, y: 20, w: 100, h: 50 },
    { id: 'b', type: 'rect', x: 250, y: 80, w: 100, h: 50 },
    { id: 'c', type: 'rect', x: 500, y: 40, w: 100, h: 50 },
  ];
  const sel = new Set(['a', 'b', 'c']);
  assert.equal(Core.alignElements(els, sel, 'top'), true);
  assert.equal(els[1].y, 20);
  assert.equal(els[2].y, 20);

  assert.equal(Core.distributeElements(els, sel, 'horizontal'), true);
  // Gap between a (10..110) and c (500..600) is 290/2 = 145 -> b.x = 110 + 145 = 255
  assert.equal(els[1].x, 255);

  const reordered = Core.reorderElements(els, new Set(['a']), 'front');
  assert.equal(reordered[2].id, 'a');

  const g = Core.computeAlignGuides({ x: 13, y: 50, w: 100, h: 50 }, [{ x: 10, y: 200, w: 100, h: 50 }], 6);
  assert.equal(g.dx, -3);
  assert.equal(g.guides.x, 10);

  // Legacy migration
  const ws = Core.createWorkspace({ elements: [els[0]], connections: [] }, 'zh-CN');
  assert.equal(ws.version, 2);
  assert.equal(ws.boards.length, 1);
  assert.equal(ws.boards[0].elements[0].id, 'a');

  // i18n key parity
  const zhKeys = Object.keys(I18n.STRINGS['zh-CN']).sort();
  const enKeys = Object.keys(I18n.STRINGS.en).sort();
  assert.deepEqual(zhKeys, enKeys);
  assert.equal(Themes.listThemes().length, 4);
});
