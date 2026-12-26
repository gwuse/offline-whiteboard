#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const Themes = require('../js/themes.js');
const Core = require('../js/whiteboard-core.js');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

function readTextAuto(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  return buf.toString('utf8');
}

function parseFlags(args) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) {
        opts[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = args[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          opts[key] = next;
          i++;
        } else {
          opts[key] = true;
        }
      }
    } else if (a === '-o' || a === '-p') {
      const key = a === '-o' ? 'out' : 'port';
      if (args[i + 1] !== undefined) opts[key] = args[++i];
    } else {
      pos.push(a);
    }
  }
  return { pos, opts };
}

function loadBoardInput(inputPath) {
  const rawText = readTextAuto(inputPath);
  if (/\.mmd$/i.test(inputPath) || /^\s*(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im.test(rawText)) {
    const parsed = Core.parseMermaidFlowchart(rawText);
    return {
      app: 'offline-whiteboard',
      version: 2,
      name: path.basename(inputPath, path.extname(inputPath)),
      elements: parsed.elements,
      connections: parsed.connections,
    };
  }
  return JSON.parse(rawText);
}

export function createStaticServer(rootDir = ROOT_DIR) {
  const resolvedRoot = path.resolve(rootDir);
  return http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    if (rawUrl.includes('..') || rawUrl.includes('\0')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Forbidden');
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(rawUrl);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('400 Bad Request');
      return;
    }
    if (decoded.includes('..') || decoded.includes('\0') || decoded.includes('\\')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Forbidden');
      return;
    }

    const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const target = path.resolve(resolvedRoot, rel);
    const relativeToRoot = path.relative(resolvedRoot, target);
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Forbidden');
      return;
    }

    fs.stat(target, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(target).pipe(res);
    });
  });
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

export function buildPortableHtml(rootDir = ROOT_DIR) {
  let html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const scripts = ['js/themes.js', 'js/i18n.js', 'js/whiteboard-core.js', 'js/app.js'];
  for (const rel of scripts) {
    const content = fs.readFileSync(path.join(rootDir, rel), 'utf8').replace(/<\/script>/gi, '<\\/script>');
    const tag = `<script src="${rel}"></script>`;
    if (!html.includes(tag)) {
      throw new Error(`Missing expected script tag: ${tag}`);
    }
    html = html.replace(tag, () => `<script>\n${content}\n</script>`);
  }
  return html;
}

function printHelp() {
  console.log(`offline-whiteboard CLI (zero-dependency)

Usage:
  whiteboard serve [--port 8080] [--open]
  whiteboard svg <board.json|flow.mmd> [-o out.svg] [--theme light|warm|dark|blueprint] [--grid]
  whiteboard mermaid <flow.mmd> [-o out.json|out.svg] [--theme light] [--name "Title"]
  whiteboard markdown <board.json> [-o out.md]
  whiteboard check <board.json> [--json]
  whiteboard templates <flowchart|storyboard|kanban|mindmap|welcome> [-o out.json] [--locale zh-CN|en]
  whiteboard bundle [-o offline-whiteboard-portable.html]
`);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  const { pos, opts } = parseFlags(args.slice(1));

  if (cmd === 'serve') {
    const port = opts.port ? Number(opts.port) : 8080;
    const server = createStaticServer(ROOT_DIR);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}/`;
      console.log(`offline-whiteboard studio listening at ${url}`);
      if (opts.open) openBrowser(url);
    });
    return;
  }

  if (cmd === 'svg') {
    const input = pos[0];
    if (!input) { console.error('Error: missing input file'); process.exit(1); }
    const board = loadBoardInput(input);
    const theme = opts.theme && Themes.THEMES[opts.theme] ? opts.theme : 'light';
    const svg = Core.exportBoardToSvg(board, { theme, grid: !!opts.grid });
    if (opts.out) {
      fs.writeFileSync(opts.out, svg, 'utf8');
      console.log(`Wrote SVG (${svg.length} bytes) -> ${opts.out}`);
    } else {
      process.stdout.write(svg + '\n');
    }
    return;
  }

  if (cmd === 'mermaid') {
    const input = pos[0];
    if (!input) { console.error('Error: missing .mmd input file'); process.exit(1); }
    const raw = readTextAuto(input);
    const parsed = Core.parseMermaidFlowchart(raw);
    if (!parsed.elements.length) {
      console.error('Error: no Mermaid nodes parsed');
      process.exit(1);
    }
    const board = {
      app: 'offline-whiteboard',
      version: 2,
      name: opts.name || path.basename(input, path.extname(input)),
      elements: parsed.elements,
      connections: parsed.connections,
    };
    if (opts.out && /\.svg$/i.test(opts.out)) {
      const svg = Core.exportBoardToSvg(board, { theme: opts.theme || 'light', grid: !!opts.grid });
      fs.writeFileSync(opts.out, svg, 'utf8');
      console.log(`Converted Mermaid (${board.elements.length} nodes) -> SVG ${opts.out}`);
    } else if (opts.out) {
      fs.writeFileSync(opts.out, JSON.stringify(board, null, 2), 'utf8');
      console.log(`Converted Mermaid (${board.elements.length} nodes) -> ${opts.out}`);
    } else {
      process.stdout.write(JSON.stringify(board, null, 2) + '\n');
    }
    return;
  }

  if (cmd === 'markdown') {
    const input = pos[0];
    if (!input) { console.error('Error: missing board.json'); process.exit(1); }
    const board = loadBoardInput(input);
    const md = Core.exportBoardToMarkdown(board);
    if (opts.out) {
      fs.writeFileSync(opts.out, md, 'utf8');
      console.log(`Wrote Markdown -> ${opts.out}`);
    } else {
      process.stdout.write(md);
    }
    return;
  }

  if (cmd === 'check') {
    const input = pos[0];
    if (!input) { console.error('Error: missing board.json'); process.exit(1); }
    const raw = JSON.parse(readTextAuto(input));
    const report = Core.inspectBoard(raw);
    if (opts.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    } else {
      console.log(`Board: ${report.name}`);
      console.log(`Elements: ${report.elementCount} (dropped: ${report.droppedElements})`);
      console.log(`Connections: ${report.connectionCount} (broken: ${report.brokenConnections})`);
      console.log(`CJK chars: ${report.cjkChars}`);
      console.log(`Types: ${JSON.stringify(report.byType)}`);
    }
    if (!report.valid || report.brokenConnections > 0 || report.droppedElements > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'templates') {
    const tplId = pos[0] || 'flowchart';
    const loc = opts.locale === 'en' ? 'en' : 'zh-CN';
    const tpl = Core.getTemplateData(tplId, loc);
    const board = {
      app: 'offline-whiteboard',
      version: 2,
      name: tplId,
      elements: tpl.elements,
      connections: tpl.connections,
    };
    const json = JSON.stringify(board, null, 2);
    if (opts.out) {
      fs.writeFileSync(opts.out, json, 'utf8');
      console.log(`Wrote template "${tplId}" -> ${opts.out}`);
    } else {
      process.stdout.write(json + '\n');
    }
    return;
  }

  if (cmd === 'bundle') {
    const outPath = opts.out || path.join(ROOT_DIR, 'offline-whiteboard-portable.html');
    const html = buildPortableHtml(ROOT_DIR);
    fs.writeFileSync(outPath, html, 'utf8');
    console.log(`Bundled single-file HTML (${Buffer.byteLength(html, 'utf8')} bytes) -> ${outPath}`);
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) main();
