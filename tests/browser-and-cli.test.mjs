import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createStaticServer, buildPortableHtml } from '../bin/whiteboard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('Syntax check all JS/MJS files and verify zero external CDN requests in HTML/JS', () => {
  const files = [
    'js/themes.js',
    'js/i18n.js',
    'js/whiteboard-core.js',
    'js/app.js',
    'bin/whiteboard.mjs',
  ];
  for (const rel of files) {
    execFileSync(process.execPath, ['--check', path.join(ROOT, rel)], { stdio: 'pipe' });
  }

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /https?:\/\//i, 'index.html must contain zero external URLs');
  assert.doesNotMatch(html, /cdn\.|fonts\.googleapis|unpkg\.com|jsdelivr/i);

  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com/i);
  }
});

test('Sandboxed VM browser smoke test loads index.html scripts cleanly', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]);
  const elementsById = new Map();

  function makeStubEl(id, tag = 'div') {
    const listeners = new Map();
    const classSet = new Set();
    const attrs = new Map();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      style: { setProperty() {} },
      dataset: {},
      classList: {
        add(c) { classSet.add(c); },
        remove(c) { classSet.delete(c); },
        toggle(c, f) { if (f === undefined) { if (classSet.has(c)) classSet.delete(c); else classSet.add(c); } else if (f) classSet.add(c); else classSet.delete(c); },
        contains(c) { return classSet.has(c); },
      },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      removeEventListener() {},
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) || null; },
      appendChild() {},
      remove() {},
      contains() { return false; },
      focus() {},
      select() {},
      setSelectionRange() {},
      closest() { return null; },
      querySelectorAll() { return []; },
      getContext() {
        return {
          setTransform() {}, clearRect() {}, fillRect() {}, strokeRect() {},
          beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {},
          arcTo() {}, rect() {}, ellipse() {}, closePath() {}, fill() {}, stroke() {},
          clip() {}, save() {}, restore() {}, setLineDash() {}, fillText() {},
          drawImage() {}, measureText(s) { return { width: String(s || '').length * 8 }; },
        };
      },
      toBlob(cb) { cb(new Blob(['png'])); },
      getBoundingClientRect() { return { left: 0, top: 0, width: 176, height: 114 }; },
      offsetWidth: 240,
      children: [],
      hidden: false,
      value: '',
      textContent: '',
      innerHTML: '',
      width: 1280,
      height: 720,
    };
    return el;
  }

  for (const id of ids) elementsById.set(id, makeStubEl(id));

  const storage = new Map();
  const doc = {
    documentElement: makeStubEl('html', 'html'),
    body: makeStubEl('body', 'body'),
    activeElement: makeStubEl('body', 'body'),
    fonts: null,
    getElementById(id) {
      if (!elementsById.has(id)) elementsById.set(id, makeStubEl(id));
      return elementsById.get(id);
    },
    querySelector() { return makeStubEl('meta', 'meta'); },
    querySelectorAll() { return []; },
    createElement(tag) { return makeStubEl('dyn_' + tag, tag); },
    addEventListener() {},
  };

  const sandbox = {
    console,
    Math, JSON, Date, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
    Uint8Array, TextEncoder, TextDecoder, Blob,
    setTimeout, clearTimeout,
    navigator: { language: 'zh-CN', platform: 'Win32' },
    location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} },
    localStorage: {
      getItem(k) { return storage.has(k) ? storage.get(k) : null; },
      setItem(k, v) { storage.set(k, String(v)); },
    },
    document: doc,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener() {},
    prompt: () => null,
    confirm: () => true,
    alert: () => {},
    Image: class { set src(v) {} },
    URL: { createObjectURL: () => 'blob:1', revokeObjectURL() {} },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const rel of ['js/themes.js', 'js/i18n.js', 'js/whiteboard-core.js', 'js/app.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }

  assert.ok(sandbox.WhiteboardCore);
  assert.ok(sandbox.WhiteboardThemes);
  assert.ok(sandbox.WhiteboardI18n);
  assert.equal(doc.documentElement.lang, 'zh-CN');
});

test('Live HTTP server serves UTF-8 HTML/JS and blocks raw + encoded path traversal with 403', async () => {
  const server = createStaticServer(ROOT);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  function httpGet(reqPath) {
    return new Promise((resolve, reject) => {
      const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'GET' }, res => {
        const chunks = [];
        res.on('data', d => chunks.push(d));
        res.on('end', () => resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  try {
    const home = await httpGet('/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /text\/html; charset=utf-8/i);
    assert.ok(home.body.includes('js/whiteboard-core.js'));

    const jsRes = await httpGet('/js/whiteboard-core.js');
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers['content-type'], /application\/javascript; charset=utf-8/i);

    const rawTrav = await httpGet('/../package.json');
    assert.equal(rawTrav.status, 403);

    const encTrav = await httpGet('/%2e%2e/package.json');
    assert.equal(encTrav.status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('CLI commands (mermaid, svg, markdown, check, templates, bundle) work end-to-end', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cli-'));
  const cli = path.join(ROOT, 'bin', 'whiteboard.mjs');
  try {
    const mmdPath = path.join(tmpDir, 'flow.mmd');
    const jsonPath = path.join(tmpDir, 'flow.json');
    const svgPath = path.join(tmpDir, 'flow.svg');
    const mdPath = path.join(tmpDir, 'flow.md');
    const tplPath = path.join(tmpDir, 'storyboard.json');
    const bundlePath = path.join(tmpDir, 'portable.html');

    fs.writeFileSync(mmdPath, 'flowchart LR\n  A[读取字幕] --> B{是否双语?}\n  B -->|是| C((导出海报))\n', 'utf8');

    execFileSync(process.execPath, [cli, 'mermaid', mmdPath, '-o', jsonPath, '--name', '测试流程'], { stdio: 'pipe' });
    const board = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(board.elements.length, 3);
    assert.equal(board.connections.length, 2);

    execFileSync(process.execPath, [cli, 'svg', jsonPath, '-o', svgPath, '--theme', 'blueprint', '--grid'], { stdio: 'pipe' });
    const svg = fs.readFileSync(svgPath, 'utf8');
    assert.ok(svg.includes('#0B1E33'));
    assert.ok(svg.includes('读取字幕'));

    execFileSync(process.execPath, [cli, 'markdown', jsonPath, '-o', mdPath], { stdio: 'pipe' });
    const md = fs.readFileSync(mdPath, 'utf8');
    assert.ok(md.includes('读取字幕'));

    const checkOut = execFileSync(process.execPath, [cli, 'check', jsonPath, '--json'], { encoding: 'utf8' });
    const report = JSON.parse(checkOut);
    assert.equal(report.valid, true);
    assert.equal(report.brokenConnections, 0);
    assert.ok(report.cjkChars > 0);

    execFileSync(process.execPath, [cli, 'templates', 'storyboard', '-o', tplPath, '--locale', 'zh-CN'], { stdio: 'pipe' });
    const tpl = JSON.parse(fs.readFileSync(tplPath, 'utf8'));
    assert.ok(tpl.elements.some(e => e.type === 'frame'));

    const portable = buildPortableHtml(ROOT);
    fs.writeFileSync(bundlePath, portable, 'utf8');
    assert.ok(!portable.includes('<script src="js/'));
    assert.ok(portable.includes('WhiteboardCore'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
