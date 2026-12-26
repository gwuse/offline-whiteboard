(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./themes.js'));
  } else {
    root.WhiteboardCore = factory(root.WhiteboardThemes);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (Themes) {
  'use strict';

  const DEFAULT_THEMES = Themes || {
    getTheme: () => ({
      id: 'light',
      canvasBg: '#FAFAFA',
      exportBg: '#FFFFFF',
      gridDot: '#D4D4D8',
      gridLine: '#E4E4E7',
      textPrimary: '#27272A',
      textOnFill: '#18181B',
      textMuted: '#71717A',
      arrowColor: '#52525B',
      arrowBadgeBg: '#FFFFFF',
      arrowBadgeBorder: '#E4E4E7',
      frameBg: 'rgba(244, 244, 245, 0.55)',
      frameBorder: '#A1A1AA',
      frameTitleBg: '#E4E4E7',
      selection: '#7C3AED',
    }),
    textColorForElement: () => '#27272A',
  };

  const MIN_W = 40;
  const MIN_H = 30;
  const PAD = 14;
  const GRID_STEP = 28;
  const FONT_STACK = "'Inter', 'Microsoft YaHei UI', 'PingFang SC', 'Hiragino Sans GB', 'Yu Gothic UI', 'Malgun Gothic', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

  const COLORS = [
    { name: 'yellow', key: 'colorYellow', fill: '#FEF08A', stroke: '#EAB308' },
    { name: 'pink', key: 'colorPink', fill: '#FBCFE8', stroke: '#EC4899' },
    { name: 'blue', key: 'colorBlue', fill: '#BFDBFE', stroke: '#3B82F6' },
    { name: 'green', key: 'colorGreen', fill: '#BBF7D0', stroke: '#22C55E' },
    { name: 'purple', key: 'colorPurple', fill: '#DDD6FE', stroke: '#8B5CF6' },
    { name: 'orange', key: 'colorOrange', fill: '#FED7AA', stroke: '#F97316' },
    { name: 'gray', key: 'colorGray', fill: '#E5E7EB', stroke: '#9CA3AF' },
    { name: 'white', key: 'colorWhite', fill: '#FFFFFF', stroke: '#D4D4D8' },
  ];

  const DEFAULT_FILL = {
    note: '#FEF08A',
    rect: '#BFDBFE',
    diamond: '#FED7AA',
    ellipse: '#DDD6FE',
    frame: '#F4F4F5',
    pen: '#7C3AED',
    text: '#FFFFFF',
    image: '#FFFFFF',
  };

  const ALLOWED_TYPES = new Set(['note', 'rect', 'diamond', 'ellipse', 'text', 'frame', 'pen', 'image']);

  const COLOR_STROKE_MAP = new Map(COLORS.map(c => [c.fill.toLowerCase(), c.stroke]));

  function uid(prefix) {
    const r = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
    return (prefix || 'id') + '_' + r;
  }

  function clampZoom(z) {
    return Math.max(0.1, Math.min(4, Number.isFinite(z) ? z : 1));
  }

  function toWorld(sx, sy, camera) {
    return {
      x: (sx - camera.x) / camera.zoom,
      y: (sy - camera.y) / camera.zoom,
    };
  }

  function buildElementIndex(elements) {
    const map = new Map();
    for (let i = 0; i < elements.length; i++) {
      const e = elements[i];
      if (e && e.id) map.set(e.id, e);
    }
    return map;
  }

  function center(e) {
    return { x: e.x + e.w / 2, y: e.y + e.h / 2 };
  }

  function rectOf(e) {
    return { x: e.x, y: e.y, w: e.w, h: e.h };
  }

  function rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function viewportWorldRect(camera, viewW, viewH, marginWorld) {
    const m = marginWorld || 0;
    const z = camera.zoom || 1;
    return {
      x: (-camera.x) / z - m,
      y: (-camera.y) / z - m,
      w: viewW / z + m * 2,
      h: viewH / z + m * 2,
    };
  }

  function elementInViewport(e, viewRect) {
    return rectsIntersect(e, viewRect);
  }

  function connectionInViewport(cn, elMap, viewRect) {
    const a = elMap.get(cn.from);
    const b = elMap.get(cn.to);
    if (!a || !b) return false;
    const minX = Math.min(a.x, b.x) - 40;
    const minY = Math.min(a.y, b.y) - 40;
    const maxX = Math.max(a.x + a.w, b.x + b.w) + 40;
    const maxY = Math.max(a.y + a.h, b.y + b.h) + 40;
    return rectsIntersect({ x: minX, y: minY, w: maxX - minX, h: maxY - minY }, viewRect);
  }

  function pointInRect(px, py, r) {
    return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
  }

  function pointInEllipse(px, py, e) {
    const rx = e.w / 2;
    const ry = e.h / 2;
    if (rx <= 0 || ry <= 0) return false;
    const dx = (px - (e.x + rx)) / rx;
    const dy = (py - (e.y + ry)) / ry;
    return dx * dx + dy * dy <= 1;
  }

  function pointInDiamond(px, py, e) {
    const hw = e.w / 2;
    const hh = e.h / 2;
    if (hw <= 0 || hh <= 0) return false;
    const dx = Math.abs(px - (e.x + hw)) / hw;
    const dy = Math.abs(py - (e.y + hh)) / hh;
    return dx + dy <= 1;
  }

  function distToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function pointNearPolyline(px, py, points, tol) {
    if (!Array.isArray(points) || points.length === 0) return false;
    if (points.length === 1) return Math.hypot(px - points[0][0], py - points[0][1]) <= tol;
    for (let i = 1; i < points.length; i++) {
      if (distToSeg(px, py, points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]) <= tol) {
        return true;
      }
    }
    return false;
  }

  function hitElement(e, px, py, zoom) {
    if (!e) return false;
    if (e.type === 'ellipse') return pointInEllipse(px, py, e);
    if (e.type === 'diamond') return pointInDiamond(px, py, e);
    if (e.type === 'pen') {
      const tol = Math.max(6, (e.strokeWidth || 3) * 1.5) + 4 / (zoom || 1);
      if (!pointInRect(px, py, { x: e.x - tol, y: e.y - tol, w: e.w + tol * 2, h: e.h + tol * 2 })) {
        return false;
      }
      const absPts = (e.points || []).map(p => [e.x + p[0], e.y + p[1]]);
      return pointNearPolyline(px, py, absPts, tol);
    }
    if (e.type === 'frame') {
      // Frame header strip or border is easier to grab, whole frame also selectable if nothing inside hit
      return pointInRect(px, py, e);
    }
    return pointInRect(px, py, e);
  }

  function topElementAt(elements, px, py, zoom) {
    // Non-frames sit visually above frames when nested; iterate top-to-bottom skipping frames first, then frames
    for (let i = elements.length - 1; i >= 0; i--) {
      if (elements[i].type !== 'frame' && hitElement(elements[i], px, py, zoom)) return elements[i];
    }
    for (let i = elements.length - 1; i >= 0; i--) {
      if (elements[i].type === 'frame' && hitElement(elements[i], px, py, zoom)) return elements[i];
    }
    return null;
  }

  function edgePoint(e, towardX, towardY) {
    const c = center(e);
    const dx = towardX - c.x;
    const dy = towardY - c.y;
    if (dx === 0 && dy === 0) return c;
    const hw = Math.max(1, e.w / 2);
    const hh = Math.max(1, e.h / 2);

    if (e.type === 'ellipse') {
      const t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
      return { x: c.x + dx * t, y: c.y + dy * t };
    }
    if (e.type === 'diamond') {
      // L1 diamond boundary: |t*dx|/hw + |t*dy|/hh = 1
      const denom = Math.abs(dx) / hw + Math.abs(dy) / hh;
      const t = denom === 0 ? 0 : 1 / denom;
      return { x: c.x + dx * t, y: c.y + dy * t };
    }
    const sx = dx === 0 ? Infinity : hw / Math.abs(dx);
    const sy = dy === 0 ? Infinity : hh / Math.abs(dy);
    const t = Math.min(sx, sy);
    return { x: c.x + dx * t, y: c.y + dy * t };
  }

  function connectionPoints(cn, elMap) {
    const a = elMap.get(cn.from);
    const b = elMap.get(cn.to);
    if (!a || !b) return null;
    const ca = center(a);
    const cb = center(b);
    const p1 = edgePoint(a, cb.x, cb.y);
    const p2 = edgePoint(b, ca.x, ca.y);
    let mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    let ctrl = null;
    if (cn.curved) {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const offset = Math.min(60, Math.max(20, len * 0.18));
      ctrl = { x: mid.x - (dy / len) * offset, y: mid.y + (dx / len) * offset };
      // Midpoint of quadratic Bezier at t=0.5
      mid = {
        x: 0.25 * p1.x + 0.5 * ctrl.x + 0.25 * p2.x,
        y: 0.25 * p1.y + 0.5 * ctrl.y + 0.25 * p2.y,
      };
    }
    return { p1, p2, mid, ctrl };
  }

  function connectionAt(connections, elMap, px, py, zoom) {
    const tol = 7 / (zoom || 1);
    for (let i = connections.length - 1; i >= 0; i--) {
      const cn = connections[i];
      const pts = connectionPoints(cn, elMap);
      if (!pts) continue;
      if (pts.ctrl) {
        // Sample 8 segments along quadratic curve
        let prev = pts.p1;
        for (let s = 1; s <= 8; s++) {
          const t = s / 8;
          const mt = 1 - t;
          const cur = {
            x: mt * mt * pts.p1.x + 2 * mt * t * pts.ctrl.x + t * t * pts.p2.x,
            y: mt * mt * pts.p1.y + 2 * mt * t * pts.ctrl.y + t * t * pts.p2.y,
          };
          if (distToSeg(px, py, prev.x, prev.y, cur.x, cur.y) <= tol) return cn;
          prev = cur;
        }
      } else if (distToSeg(px, py, pts.p1.x, pts.p1.y, pts.p2.x, pts.p2.y) <= tol) {
        return cn;
      }
    }
    return null;
  }

  // ---------- Typography & CJK-aware text wrapping ----------
  function fontSizeFor(e) {
    if (Number.isFinite(e.fontSize)) return e.fontSize;
    if (e.type === 'text') return 24;
    if (e.type === 'frame') return 14;
    return 16;
  }

  function fontFor(e) {
    const size = fontSizeFor(e);
    const weight = (e.type === 'note' || e.type === 'frame') ? 600 : 400;
    return `${weight} ${size}px ${FONT_STACK}`;
  }

  function lineHeightFor(e) {
    return Math.round(fontSizeFor(e) * 1.32);
  }

  function isWideCharCode(cp) {
    return (
      (cp >= 0x2E80 && cp <= 0x9FFF) ||
      (cp >= 0xAC00 && cp <= 0xD7AF) ||
      (cp >= 0xF900 && cp <= 0xFAFF) ||
      (cp >= 0xFF00 && cp <= 0xFFEF) ||
      cp >= 0x1F300
    );
  }

  function defaultMeasureWidth(str, font) {
    let size = 16;
    if (typeof font === 'string') {
      const m = font.match(/\b(\d+(?:\.\d+)?)px\b/);
      if (m) size = parseFloat(m[1]);
    }
    let w = 0;
    for (const ch of String(str || '')) {
      const cp = ch.codePointAt(0);
      if (ch === ' ' || ch === '\t') w += size * 0.28;
      else if (isWideCharCode(cp)) w += size * 1.0;
      else w += size * 0.56;
    }
    return w;
  }

  function tokenizeForWrap(para) {
    // Keep ASCII alphanumeric/punctuation runs as whole words, break CJK/spaces/emoji individually
    const tokens = [];
    let asciiRun = '';
    for (const ch of para) {
      const cp = ch.codePointAt(0);
      if (ch === ' ') {
        if (asciiRun) { tokens.push(asciiRun); asciiRun = ''; }
        tokens.push(' ');
      } else if (cp >= 0x21 && cp <= 0x7E) {
        asciiRun += ch;
      } else {
        if (asciiRun) { tokens.push(asciiRun); asciiRun = ''; }
        tokens.push(ch);
      }
    }
    if (asciiRun) tokens.push(asciiRun);
    return tokens;
  }

  function wrapText(text, font, maxWidth, measureFn) {
    const measure = measureFn || ((s) => defaultMeasureWidth(s, font));
    const out = [];
    const paragraphs = String(text || '').split('\n');
    const limit = Number.isFinite(maxWidth) ? Math.max(12, maxWidth) : Infinity;

    for (const para of paragraphs) {
      if (para === '') { out.push(''); continue; }
      if (limit === Infinity) { out.push(para); continue; }

      const tokens = tokenizeForWrap(para);
      let line = '';
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok === ' ' && line === '') continue; // trim leading space on wrapped line
        const test = line + tok;
        if (measure(test) <= limit) {
          line = test;
          continue;
        }
        if (line !== '') {
          out.push(line.replace(/ +$/, ''));
          line = '';
          if (tok === ' ') continue;
        }
        // Single token itself wider than limit (e.g. long URL or huge single glyph)
        if (measure(tok) > limit) {
          const chars = Array.from(tok);
          if (chars.length <= 1) {
            out.push(tok);
          } else {
            let chunk = '';
            for (const ch of chars) {
              const next = chunk + ch;
              if (chunk && measure(next) > limit) {
                out.push(chunk);
                chunk = ch;
              } else {
                chunk = next;
              }
            }
            line = chunk;
          }
        } else {
          line = tok;
        }
      }
      if (line !== '' || para === '') out.push(line.replace(/ +$/, ''));
    }
    return out.length ? out : [''];
  }

  function createWrapCache(maxEntries) {
    const limit = maxEntries || 1000;
    const map = new Map();
    return {
      get(text, font, maxWidth, measureFn) {
        const mw = Number.isFinite(maxWidth) ? Math.round(maxWidth * 10) / 10 : -1;
        const key = font + '\0' + mw + '\0' + text;
        const hit = map.get(key);
        if (hit) return hit;
        const lines = wrapText(text, font, maxWidth, measureFn);
        if (map.size >= limit) {
          const firstKey = map.keys().next().value;
          map.delete(firstKey);
        }
        map.set(key, lines);
        return lines;
      },
      clear() { map.clear(); },
      get size() { return map.size; },
    };
  }

  function remeasureText(e, measureFn) {
    const font = fontFor(e);
    const measure = measureFn || ((s) => defaultMeasureWidth(s, font));
    const lines = String(e.text || ' ').split('\n');
    let max = 0;
    for (const ln of lines) max = Math.max(max, measure(ln || ' '));
    e.w = Math.max(24, Math.ceil(max) + 6);
    e.h = Math.max(lineHeightFor(e), lines.length * lineHeightFor(e));
    return e;
  }

  // ---------- Freehand Pen (RDP simplification & smooth SVG path) ----------
  function simplifyPoints(points, epsilon) {
    if (!Array.isArray(points) || points.length <= 2) return points ? points.slice() : [];
    const eps = epsilon == null ? 1.5 : epsilon;
    const len = points.length;
    let maxDist = 0;
    let index = 0;
    const ax = points[0][0], ay = points[0][1];
    const bx = points[len - 1][0], by = points[len - 1][1];
    for (let i = 1; i < len - 1; i++) {
      const d = distToSeg(points[i][0], points[i][1], ax, ay, bx, by);
      if (d > maxDist) { maxDist = d; index = i; }
    }
    if (maxDist > eps) {
      const left = simplifyPoints(points.slice(0, index + 1), eps);
      const right = simplifyPoints(points.slice(index), eps);
      return left.slice(0, -1).concat(right);
    }
    return [points[0], points[len - 1]];
  }

  function normalizePenPoints(absPoints, epsilon) {
    const simplified = simplifyPoints(absPoints, epsilon == null ? 1.2 : epsilon);
    if (!simplified.length) return { x: 0, y: 0, w: MIN_W, h: MIN_H, points: [[0, 0]] };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of simplified) {
      if (p[0] < minX) minX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] > maxY) maxY = p[1];
    }
    const rel = simplified.map(p => [Math.round((p[0] - minX) * 10) / 10, Math.round((p[1] - minY) * 10) / 10]);
    return {
      x: Math.round(minX * 10) / 10,
      y: Math.round(minY * 10) / 10,
      w: Math.max(8, Math.round((maxX - minX) * 10) / 10),
      h: Math.max(8, Math.round((maxY - minY) * 10) / 10),
      points: rel,
    };
  }

  function smoothSvgPath(points, ox, oy) {
    const dx = ox || 0, dy = oy || 0;
    if (!points || points.length === 0) return '';
    if (points.length === 1) {
      const x = points[0][0] + dx, y = points[0][1] + dy;
      return `M ${x} ${y} L ${x + 0.1} ${y + 0.1}`;
    }
    if (points.length === 2) {
      return `M ${points[0][0] + dx} ${points[0][1] + dy} L ${points[1][0] + dx} ${points[1][1] + dy}`;
    }
    let d = `M ${points[0][0] + dx} ${points[0][1] + dy}`;
    for (let i = 1; i < points.length - 1; i++) {
      const mx = (points[i][0] + points[i + 1][0]) / 2 + dx;
      const my = (points[i][1] + points[i + 1][1]) / 2 + dy;
      d += ` Q ${points[i][0] + dx} ${points[i][1] + dy} ${mx} ${my}`;
    }
    const last = points[points.length - 1];
    d += ` L ${last[0] + dx} ${last[1] + dy}`;
    return d;
  }

  // ---------- Snap, Smart Guides, Align, Distribute, Z-order ----------
  function snapValue(val, step) {
    const s = step || GRID_STEP;
    return Math.round(val / s) * s;
  }

  function computeAlignGuides(movingRect, otherRects, threshold) {
    const th = threshold == null ? 6 : threshold;
    const mCx = movingRect.x + movingRect.w / 2;
    const mCy = movingRect.y + movingRect.h / 2;
    const mR = movingRect.x + movingRect.w;
    const mB = movingRect.y + movingRect.h;

    let bestDx = null, bestAx = Infinity, guideX = null;
    let bestDy = null, bestAy = Infinity, guideY = null;

    for (const r of otherRects) {
      const rCx = r.x + r.w / 2;
      const rCy = r.y + r.h / 2;
      const rR = r.x + r.w;
      const rB = r.y + r.h;

      const xPairs = [
        [movingRect.x, r.x],
        [mCx, rCx],
        [mR, rR],
        [movingRect.x, rR],
        [mR, r.x],
      ];
      for (const [mVal, target] of xPairs) {
        const diff = target - mVal;
        const abs = Math.abs(diff);
        if (abs <= th && abs < bestAx) {
          bestAx = abs; bestDx = diff; guideX = target;
        }
      }

      const yPairs = [
        [movingRect.y, r.y],
        [mCy, rCy],
        [mB, rB],
        [movingRect.y, rB],
        [mB, r.y],
      ];
      for (const [mVal, target] of yPairs) {
        const diff = target - mVal;
        const abs = Math.abs(diff);
        if (abs <= th && abs < bestAy) {
          bestAy = abs; bestDy = diff; guideY = target;
        }
      }
    }
    return {
      dx: bestDx || 0,
      dy: bestDy || 0,
      guides: {
        x: guideX,
        y: guideY,
      },
    };
  }

  function alignElements(elements, selectedIds, mode) {
    const sel = elements.filter(e => selectedIds.has(e.id) && !e.locked);
    if (sel.length < 2) return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const e of sel) {
      minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
      maxX = Math.max(maxX, e.x + e.w); maxY = Math.max(maxY, e.y + e.h);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    for (const e of sel) {
      if (mode === 'left') e.x = minX;
      else if (mode === 'center') e.x = cx - e.w / 2;
      else if (mode === 'right') e.x = maxX - e.w;
      else if (mode === 'top') e.y = minY;
      else if (mode === 'middle') e.y = cy - e.h / 2;
      else if (mode === 'bottom') e.y = maxY - e.h;
    }
    return true;
  }

  function distributeElements(elements, selectedIds, axis) {
    const sel = elements.filter(e => selectedIds.has(e.id) && !e.locked);
    if (sel.length < 3) return false;
    if (axis === 'horizontal') {
      sel.sort((a, b) => a.x - b.x);
      const first = sel[0];
      const last = sel[sel.length - 1];
      const totalSpan = (last.x + last.w) - first.x;
      let sumW = 0;
      for (const e of sel) sumW += e.w;
      const gap = (totalSpan - sumW) / (sel.length - 1);
      let cursor = first.x + first.w + gap;
      for (let i = 1; i < sel.length - 1; i++) {
        sel[i].x = cursor;
        cursor += sel[i].w + gap;
      }
      return true;
    }
    if (axis === 'vertical') {
      sel.sort((a, b) => a.y - b.y);
      const first = sel[0];
      const last = sel[sel.length - 1];
      const totalSpan = (last.y + last.h) - first.y;
      let sumH = 0;
      for (const e of sel) sumH += e.h;
      const gap = (totalSpan - sumH) / (sel.length - 1);
      let cursor = first.y + first.h + gap;
      for (let i = 1; i < sel.length - 1; i++) {
        sel[i].y = cursor;
        cursor += sel[i].h + gap;
      }
      return true;
    }
    return false;
  }

  function reorderElements(elements, selectedIds, op) {
    if (!selectedIds || selectedIds.size === 0) return elements;
    const isSel = e => selectedIds.has(e.id);
    if (op === 'front') {
      return elements.filter(e => !isSel(e)).concat(elements.filter(isSel));
    }
    if (op === 'back') {
      return elements.filter(isSel).concat(elements.filter(e => !isSel(e)));
    }
    const arr = elements.slice();
    if (op === 'forward') {
      for (let i = arr.length - 2; i >= 0; i--) {
        if (isSel(arr[i]) && !isSel(arr[i + 1])) {
          const tmp = arr[i]; arr[i] = arr[i + 1]; arr[i + 1] = tmp;
        }
      }
    } else if (op === 'backward') {
      for (let i = 1; i < arr.length; i++) {
        if (isSel(arr[i]) && !isSel(arr[i - 1])) {
          const tmp = arr[i]; arr[i] = arr[i - 1]; arr[i - 1] = tmp;
        }
      }
    }
    return arr;
  }

  // ---------- Sanitization & Security ----------
  function isSafeImageDataUrl(src) {
    if (typeof src !== 'string') return false;
    const trimmed = src.trim();
    if (trimmed.length > 8 * 1024 * 1024) return false;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) return true;
    if (/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      // Decode and reject SVG containing <script> or on* event handlers or foreignObject
      try {
        const b64 = trimmed.split(',')[1];
        const decoded = decodeBase64Utf8(b64);
        if (/<script\b|on[a-z]+\s*=|javascript:/i.test(decoded)) return false;
        return true;
      } catch (e) { return false; }
    }
    return false;
  }

  function sanitizeColorHex(color, fallback) {
    if (typeof color === 'string' && /^#[0-9a-f]{3,8}$/i.test(color.trim())) {
      return color.trim();
    }
    return fallback || '#FFFFFF';
  }

  function sanitizeElement(e, seen) {
    if (!e || !ALLOWED_TYPES.has(e.type)) return null;
    let id = (typeof e.id === 'string' && e.id) ? e.id : uid(e.type);
    if (seen) {
      while (seen.has(id)) id = uid(e.type);
      seen.add(id);
    }
    const o = {
      id,
      type: e.type,
      x: Number.isFinite(+e.x) ? +e.x : 0,
      y: Number.isFinite(+e.y) ? +e.y : 0,
      w: Number.isFinite(+e.w) ? Math.max(8, Math.min(20000, +e.w)) : 40,
      h: Number.isFinite(+e.h) ? Math.max(8, Math.min(20000, +e.h)) : 30,
      text: typeof e.text === 'string' ? e.text : '',
      color: sanitizeColorHex(e.color, DEFAULT_FILL[e.type] || '#FFFFFF'),
    };
    if (Number.isFinite(+e.fontSize)) {
      o.fontSize = Math.max(8, Math.min(96, +e.fontSize));
    } else if (e.type === 'text') {
      o.fontSize = 24;
    } else if (e.type === 'frame') {
      o.fontSize = 14;
    }
    if (e.dashed) o.dashed = true;
    if (e.locked) o.locked = true;
    if (Number.isFinite(+e.opacity)) o.opacity = Math.max(0.1, Math.min(1, +e.opacity));
    if (e.type === 'pen') {
      const pts = Array.isArray(e.points)
        ? e.points
            .filter(p => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1]))
            .slice(0, 5000)
            .map(p => [+p[0], +p[1]])
        : [[0, 0], [o.w, o.h]];
      o.points = pts.length ? pts : [[0, 0]];
      o.strokeWidth = Number.isFinite(+e.strokeWidth) ? Math.max(1, Math.min(36, +e.strokeWidth)) : 3;
    }
    if (e.type === 'image') {
      if (!isSafeImageDataUrl(e.src)) return null;
      o.src = e.src.trim();
    }
    return o;
  }

  function sanitizeElements(arr) {
    const seen = new Set();
    const out = [];
    if (!Array.isArray(arr)) return out;
    for (let i = 0; i < arr.length; i++) {
      const clean = sanitizeElement(arr[i], seen);
      if (clean) out.push(clean);
    }
    return out;
  }

  function sanitizeConnections(arr, els) {
    const ids = new Set(els.map(e => e.id));
    const seen = new Set();
    const out = [];
    if (!Array.isArray(arr)) return out;
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      if (!c || !ids.has(c.from) || !ids.has(c.to) || c.from === c.to) continue;
      let id = (typeof c.id === 'string' && c.id) ? c.id : uid('c');
      while (seen.has(id)) id = uid('c');
      seen.add(id);
      const item = { id, from: c.from, to: c.to };
      if (typeof c.label === 'string' && c.label.trim()) item.label = c.label.trim().slice(0, 200);
      if (c.dashed) item.dashed = true;
      if (c.bidirectional) item.bidirectional = true;
      if (c.curved) item.curved = true;
      if (typeof c.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(c.color)) item.color = c.color;
      out.push(item);
    }
    return out;
  }

  function sanitizeCamera(c) {
    const obj = c || {};
    return {
      x: Number.isFinite(+obj.x) ? +obj.x : 0,
      y: Number.isFinite(+obj.y) ? +obj.y : 0,
      zoom: clampZoom(Number.isFinite(+obj.zoom) && +obj.zoom > 0 ? +obj.zoom : 1),
    };
  }

  function normalizeBoardData(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const elements = sanitizeElements(d.elements);
    const connections = sanitizeConnections(d.connections, elements);
    const camera = sanitizeCamera(d.camera);
    return {
      app: 'offline-whiteboard',
      version: 2,
      name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 80) : 'Main Board',
      elements,
      connections,
      camera,
    };
  }

  // ---------- UTF-8 Base64 Hash Codec ----------
  function encodeBase64Utf8(str) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(str, 'utf8').toString('base64');
    }
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function decodeBase64Utf8(b64) {
    const clean = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    const padLen = (4 - (clean.length % 4)) % 4;
    const padded = clean + '='.repeat(padLen);
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function decodeBoardHash(hash) {
    const m = String(hash || '').match(/^#board(64)?=([\s\S]+)$/);
    if (!m) return null;
    try {
      const json = m[1] ? decodeBase64Utf8(m[2]) : decodeURIComponent(m[2]);
      const d = JSON.parse(json);
      const norm = normalizeBoardData(d);
      if (!norm.elements.length) return null;
      return norm;
    } catch (e) {
      return null;
    }
  }

  function encodeBoardHash(board) {
    const payload = JSON.stringify({
      app: 'offline-whiteboard',
      version: 1,
      elements: board.elements || [],
      connections: board.connections || [],
    });
    return '#board64=' + encodeBase64Utf8(payload);
  }

  // ---------- Starter Templates & Multi-Board Workspace ----------
  function getTemplateData(templateId, locale) {
    const zh = locale === 'zh-CN';
    if (templateId === 'flowchart') {
      return {
        elements: [
          { id: 'f_title', type: 'text', x: 160, y: -40, w: 320, h: 36, text: zh ? '核心业务审批流程' : 'Core Approval Flow', color: '#FFFFFF', fontSize: 26 },
          { id: 'f_1', type: 'ellipse', x: 220, y: 30, w: 160, h: 72, text: zh ? '提交申请' : 'Submit Request', color: '#BBF7D0' },
          { id: 'f_2', type: 'rect', x: 210, y: 150, w: 180, h: 80, text: zh ? '自动校验字段' : 'Validate Input', color: '#BFDBFE' },
          { id: 'f_3', type: 'diamond', x: 210, y: 280, w: 180, h: 110, text: zh ? '金额 > 5000?' : 'Amount > 5000?', color: '#FED7AA' },
          { id: 'f_4', type: 'rect', x: 470, y: 295, w: 170, h: 80, text: zh ? '主管复核' : 'Manager Review', color: '#DDD6FE' },
          { id: 'f_5', type: 'ellipse', x: 220, y: 450, w: 160, h: 72, text: zh ? '完成归档' : 'Done & Archive', color: '#BBF7D0' },
          { id: 'f_n', type: 'note', x: -30, y: 280, w: 190, h: 115, text: zh ? '提示：双击任意箭头可添加/修改分支标签！' : 'Tip: Double-click any arrow to add a label!', color: '#FEF08A' },
        ],
        connections: [
          { id: 'fc_1', from: 'f_1', to: 'f_2' },
          { id: 'fc_2', from: 'f_2', to: 'f_3' },
          { id: 'fc_3', from: 'f_3', to: 'f_4', label: zh ? '是' : 'Yes' },
          { id: 'fc_4', from: 'f_3', to: 'f_5', label: zh ? '否' : 'No' },
          { id: 'fc_5', from: 'f_4', to: 'f_5', label: zh ? '通过' : 'Approved' },
        ],
      };
    }
    if (templateId === 'storyboard') {
      return {
        elements: [
          { id: 'sb_t', type: 'text', x: 40, y: -45, w: 420, h: 36, text: zh ? 'MV / 短视频分镜脚本板' : 'MV / Video Storyboard', color: '#FFFFFF', fontSize: 26 },
          { id: 'sb_f1', type: 'frame', x: 40, y: 20, w: 260, h: 250, text: zh ? '01 · 开场 Hook (0:00-0:15)' : '01 · Intro Hook (0:00-0:15)', color: '#E4E4E7' },
          { id: 'sb_n1', type: 'note', x: 65, y: 75, w: 210, h: 165, text: zh ? '画面：空镜推进 + 歌词主标题\nBGM：前奏钢琴渐入\n可直接拖入参考封面图！' : 'Visual: Slow zoom + title card\nAudio: Soft piano fade-in\nDrop reference images here!', color: '#FEF08A' },
          { id: 'sb_f2', type: 'frame', x: 350, y: 20, w: 260, h: 250, text: zh ? '02 · 主歌叙事 (0:15-0:45)' : '02 · Verse Story (0:15-0:45)', color: '#E4E4E7' },
          { id: 'sb_n2', type: 'note', x: 375, y: 75, w: 210, h: 165, text: zh ? '画面：人物特写 + 字幕双语对齐\n节奏：每 2 小节切一次景别' : 'Visual: Close-up + bilingual subs\nCut every 2 bars', color: '#BFDBFE' },
          { id: 'sb_f3', type: 'frame', x: 660, y: 20, w: 260, h: 250, text: zh ? '03 · 副歌卡点高潮 (0:45-1:15)' : '03 · Chorus Drop (0:45-1:15)', color: '#E4E4E7' },
          { id: 'sb_n3', type: 'note', x: 685, y: 75, w: 210, h: 165, text: zh ? '画面：踩鼓点快切 + 霓虹描边\n转场：缩放闪烁 + 尾帧 CTA' : 'Visual: Beat-synced fast cuts\nTransition: Flash zoom + CTA', color: '#FBCFE8' },
        ],
        connections: [
          { id: 'sbc_1', from: 'sb_f1', to: 'sb_f2', label: zh ? '叠化' : 'Dissolve' },
          { id: 'sbc_2', from: 'sb_f2', to: 'sb_f3', label: zh ? '鼓点强切' : 'Beat Cut' },
        ],
      };
    }
    if (templateId === 'kanban') {
      return {
        elements: [
          { id: 'kb_f1', type: 'frame', x: 40, y: 20, w: 240, h: 330, text: zh ? '待办 Todo' : 'Todo', color: '#E4E4E7' },
          { id: 'kb_n1', type: 'note', x: 60, y: 75, w: 200, h: 105, text: zh ? '整理视频素材与双语字幕轴' : 'Organize clips & bilingual subtitles', color: '#FEF08A' },
          { id: 'kb_n2', type: 'note', x: 60, y: 200, w: 200, h: 105, text: zh ? '准备下周阅读分享大纲' : 'Draft next week reading notes', color: '#FED7AA' },
          { id: 'kb_f2', type: 'frame', x: 320, y: 20, w: 240, h: 330, text: zh ? '进行中 Doing' : 'In Progress', color: '#E4E4E7' },
          { id: 'kb_n3', type: 'note', x: 340, y: 75, w: 200, h: 120, text: zh ? '设计封面主色调与字体排版' : 'Design cover palette & typography', color: '#BFDBFE' },
          { id: 'kb_f3', type: 'frame', x: 600, y: 20, w: 240, h: 330, text: zh ? '已完成 Done' : 'Done', color: '#E4E4E7' },
          { id: 'kb_n4', type: 'note', x: 620, y: 75, w: 200, h: 105, text: zh ? '本地离线工作环境就绪 ✓' : 'Local offline workspace ready ✓', color: '#BBF7D0' },
        ],
        connections: [],
      };
    }
    if (templateId === 'mindmap') {
      return {
        elements: [
          { id: 'mm_c', type: 'ellipse', x: 240, y: 180, w: 190, h: 90, text: zh ? '核心主题\n知识拆解' : 'Central Topic', color: '#DDD6FE', fontSize: 18 },
          { id: 'mm_1', type: 'rect', x: 0, y: 40, w: 170, h: 75, text: zh ? '核心概念与定义' : 'Key Concepts', color: '#BFDBFE' },
          { id: 'mm_2', type: 'rect', x: 490, y: 40, w: 170, h: 75, text: zh ? '高频易错点' : 'Common Pitfalls', color: '#FBCFE8' },
          { id: 'mm_3', type: 'rect', x: 0, y: 330, w: 170, h: 75, text: zh ? '实战案例拆解' : 'Case Studies', color: '#BBF7D0' },
          { id: 'mm_4', type: 'rect', x: 490, y: 330, w: 170, h: 75, text: zh ? '下一步行动清单' : 'Next Actions', color: '#FEF08A' },
        ],
        connections: [
          { id: 'mmc_1', from: 'mm_c', to: 'mm_1' },
          { id: 'mmc_2', from: 'mm_c', to: 'mm_2' },
          { id: 'mmc_3', from: 'mm_c', to: 'mm_3' },
          { id: 'mmc_4', from: 'mm_c', to: 'mm_4' },
        ],
      };
    }
    if (templateId === 'welcome') {
      return {
        elements: [
          {
            id: uid('note'),
            type: 'note',
            x: -145,
            y: -150,
            w: 290,
            h: 210,
            color: '#DDD6FE',
            text: zh
              ? '欢迎使用离线白板！👋\n\n• 双击空白处 = 快速新建便利贴\n• 左侧工具栏 = 图形 / 菱形 / 画笔 / 分区框\n• Ctrl+V / 拖放 = 直接粘贴截图或本地图片\n• 顶部支持多白板、主题、Mermaid 与 SVG 导出'
              : 'Welcome! 👋\n\n• Double-click empty space = new note\n• Left toolbar = shapes, diamond, pen, frame\n• Ctrl+V / Drop = paste screenshots & images\n• Top bar = multi-board, themes, Mermaid & SVG',
          },
        ],
        connections: [],
      };
    }
    return { elements: [], connections: [] };
  }

  function createWorkspace(legacyRaw, locale) {
    const defaultName = locale === 'zh-CN' ? '主白板' : 'Main Board';
    const baseId = 'board_main';
    let firstBoard;
    if (legacyRaw && Array.isArray(legacyRaw.elements)) {
      const norm = normalizeBoardData(legacyRaw);
      firstBoard = {
        id: baseId,
        name: norm.name || defaultName,
        updatedAt: Date.now(),
        elements: norm.elements,
        connections: norm.connections,
        camera: norm.camera,
      };
    } else {
      const tpl = getTemplateData('welcome', locale);
      firstBoard = {
        id: baseId,
        name: defaultName,
        updatedAt: Date.now(),
        elements: tpl.elements,
        connections: tpl.connections,
        camera: { x: 0, y: 0, zoom: 1 },
      };
    }
    return {
      version: 2,
      activeId: firstBoard.id,
      theme: 'light',
      gridMode: 'dots',
      snapToGrid: false,
      showMinimap: false,
      locale: locale || 'en',
      boards: [firstBoard],
    };
  }

  function sanitizeWorkspace(raw, locale) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.boards) || raw.boards.length === 0) {
      return createWorkspace(raw, locale);
    }
    const boards = [];
    const seen = new Set();
    for (const b of raw.boards) {
      if (!b || typeof b !== 'object') continue;
      let id = typeof b.id === 'string' && b.id ? b.id : uid('board');
      while (seen.has(id)) id = uid('board');
      seen.add(id);
      const norm = normalizeBoardData(b);
      boards.push({
        id,
        name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : 'Board',
        updatedAt: Number.isFinite(+b.updatedAt) ? +b.updatedAt : Date.now(),
        elements: norm.elements,
        connections: norm.connections,
        camera: norm.camera,
      });
    }
    if (boards.length === 0) return createWorkspace(null, locale);
    const activeId = boards.some(b => b.id === raw.activeId) ? raw.activeId : boards[0].id;
    return {
      version: 2,
      activeId,
      theme: typeof raw.theme === 'string' ? raw.theme : 'light',
      gridMode: (raw.gridMode === 'lines' || raw.gridMode === 'none') ? raw.gridMode : 'dots',
      snapToGrid: !!raw.snapToGrid,
      showMinimap: !!raw.showMinimap,
      locale: raw.locale === 'zh-CN' || raw.locale === 'en' ? raw.locale : (locale || 'en'),
      boards,
    };
  }

  // ---------- Mermaid Flowchart Parser & Exporter ----------
  function parseMermaidNodeToken(tok) {
    const t = tok.trim();
    if (!t) return null;
    // Match patterns like id((text)), id([text]), id{text}, id(text), id[text], or bare id
    let m;
    if ((m = t.match(/^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]*?)\)\)$/))) {
      return { key: m[1], type: 'ellipse', text: m[2].trim(), color: '#DDD6FE' };
    }
    if ((m = t.match(/^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]*?)\]\)$/))) {
      return { key: m[1], type: 'ellipse', text: m[2].trim(), color: '#BBF7D0' };
    }
    if ((m = t.match(/^([A-Za-z0-9_.-]+)\s*\{([\s\S]*?)\}$/))) {
      return { key: m[1], type: 'diamond', text: m[2].trim(), color: '#FED7AA' };
    }
    if ((m = t.match(/^([A-Za-z0-9_.-]+)\s*\(([\s\S]*?)\)$/))) {
      return { key: m[1], type: 'rect', text: m[2].trim(), color: '#BFDBFE' };
    }
    if ((m = t.match(/^([A-Za-z0-9_.-]+)\s*\[([\s\S]*?)\]$/))) {
      return { key: m[1], type: 'rect', text: m[2].trim(), color: '#BFDBFE' };
    }
    if ((m = t.match(/^([A-Za-z0-9_.-]+)$/))) {
      return { key: m[1], type: 'rect', text: m[1], color: '#BFDBFE' };
    }
    return null;
  }

  function stripQuotes(s) {
    const t = String(s || '').trim();
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1);
    }
    return t;
  }

  function parseMermaidFlowchart(source) {
    const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
    let direction = 'TD';
    const nodes = new Map();
    const edges = [];

    function upsertNode(parsed) {
      if (!parsed) return null;
      const existing = nodes.get(parsed.key);
      const cleanText = stripQuotes(parsed.text).replace(/<br\s*\/?>/gi, '\n');
      if (!existing) {
        const entry = {
          key: parsed.key,
          type: parsed.type,
          text: cleanText || parsed.key,
          color: parsed.color,
        };
        nodes.set(parsed.key, entry);
        return entry;
      }
      // Upgrade bare placeholder with explicit shape/label
      if (parsed.text && parsed.text !== parsed.key) {
        existing.text = cleanText;
        existing.type = parsed.type;
        existing.color = parsed.color;
      }
      return existing;
    }

    const edgeRegex = /^(.+?)\s*(<-->|-->|-\.->|==>|--\s+([^->]+?)\s+-->|---)\s*(?:\|([^|]+)\|)?\s*(.+)$/;

    for (const rawLine of lines) {
      const stripped = rawLine.replace(/%%.*$/, '').trim();
      if (!stripped) continue;
      const subLines = stripped.split(';').map(s => s.trim()).filter(Boolean);
      for (const line of subLines) {
        const hdr = line.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i);
        if (hdr) {
          direction = hdr[1].toUpperCase();
          continue;
        }
        if (/^(?:subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(line)) continue;

        const em = line.match(edgeRegex);
        if (em) {
          const leftRaw = em[1].trim();
          const op = em[2].trim();
          const midLabel = em[3] ? em[3].trim() : '';
          const pipeLabel = em[4] ? em[4].trim() : '';
          const rightRaw = em[5].trim();
          const n1 = upsertNode(parseMermaidNodeToken(leftRaw));
          const n2 = upsertNode(parseMermaidNodeToken(rightRaw));
          if (n1 && n2) {
            edges.push({
              fromKey: n1.key,
              toKey: n2.key,
              label: stripQuotes(pipeLabel || midLabel),
              dashed: op.includes('.'),
              bidirectional: op.startsWith('<'),
            });
          }
          continue;
        }
        const solo = parseMermaidNodeToken(line);
        if (solo) upsertNode(solo);
      }
    }

    if (nodes.size === 0) return { elements: [], connections: [] };

    // Topological layer assignment (BFS from zero-indegree roots)
    const indeg = new Map();
    const adj = new Map();
    for (const k of nodes.keys()) { indeg.set(k, 0); adj.set(k, []); }
    for (const e of edges) {
      if (e.fromKey === e.toKey) continue;
      adj.get(e.fromKey).push(e.toKey);
      indeg.set(e.toKey, (indeg.get(e.toKey) || 0) + 1);
    }

    const level = new Map();
    const queue = [];
    for (const [k, d] of indeg.entries()) {
      if (d === 0) { level.set(k, 0); queue.push(k); }
    }
    if (queue.length === 0) {
      const firstKey = nodes.keys().next().value;
      level.set(firstKey, 0);
      queue.push(firstKey);
    }

    let qi = 0;
    while (qi < queue.length) {
      const u = queue[qi++];
      const lu = level.get(u) || 0;
      for (const v of adj.get(u)) {
        if (!level.has(v)) {
          level.set(v, lu + 1);
          queue.push(v);
        }
      }
    }
    for (const k of nodes.keys()) {
      if (!level.has(k)) level.set(k, 0);
    }

    const layers = new Map();
    for (const [k, lv] of level.entries()) {
      if (!layers.has(lv)) layers.set(lv, []);
      layers.get(lv).push(nodes.get(k));
    }

    const horizontal = direction === 'LR' || direction === 'RL';
    const reverse = direction === 'BT' || direction === 'RL';
    const maxLv = Math.max(...layers.keys());
    const elements = [];
    const keyToId = new Map();

    for (const [lv, group] of layers.entries()) {
      const effLv = reverse ? (maxLv - lv) : lv;
      const count = group.length;
      for (let idx = 0; idx < count; idx++) {
        const node = group[idx];
        const w = node.type === 'diamond' ? 180 : 176;
        const h = node.type === 'diamond' ? 104 : 84;
        const spreadOffset = (idx - (count - 1) / 2) * 230;
        const depthOffset = effLv * (horizontal ? 250 : 155);
        const x = horizontal ? depthOffset : spreadOffset;
        const y = horizontal ? spreadOffset : depthOffset;
        const id = uid(node.type);
        keyToId.set(node.key, id);
        elements.push({
          id,
          type: node.type,
          x: Math.round(x),
          y: Math.round(y),
          w,
          h,
          text: node.text,
          color: node.color,
        });
      }
    }

    const connections = [];
    for (const e of edges) {
      const from = keyToId.get(e.fromKey);
      const to = keyToId.get(e.toKey);
      if (from && to && from !== to) {
        const cn = { id: uid('c'), from, to };
        if (e.label) cn.label = e.label;
        if (e.dashed) cn.dashed = true;
        if (e.bidirectional) cn.bidirectional = true;
        connections.push(cn);
      }
    }

    return { elements, connections };
  }

  function exportBoardToMermaid(board) {
    const els = (board && board.elements) || [];
    const conns = (board && board.connections) || [];
    const idAlias = new Map();
    let seq = 1;
    for (const e of els) {
      if (e.type === 'pen' || e.type === 'image') continue;
      idAlias.set(e.id, 'N' + (seq++));
    }
    const lines = ['flowchart TD'];
    for (const e of els) {
      const alias = idAlias.get(e.id);
      if (!alias) continue;
      const safeText = String(e.text || e.type).replace(/"/g, "'").replace(/\r?\n/g, '<br/>');
      if (e.type === 'diamond') lines.push(`  ${alias}{"${safeText}"}`);
      else if (e.type === 'ellipse') lines.push(`  ${alias}(("${safeText}"))`);
      else lines.push(`  ${alias}["${safeText}"]`);
    }
    for (const c of conns) {
      const a = idAlias.get(c.from);
      const b = idAlias.get(c.to);
      if (!a || !b) continue;
      const arrow = c.bidirectional ? '<-->' : (c.dashed ? '-.->' : '-->');
      const lbl = c.label ? `|${String(c.label).replace(/\|/g, '/')}|` : '';
      lines.push(`  ${a} ${arrow}${lbl} ${b}`);
    }
    return lines.join('\n') + '\n';
  }

  function exportBoardToMarkdown(board) {
    const els = (board && board.elements) || [];
    const conns = (board && board.connections) || [];
    const elMap = buildElementIndex(els);
    const title = (board && board.name) || 'Whiteboard';
    const out = [`# ${title}`, ''];
    const frames = els.filter(e => e.type === 'frame');
    const usedIds = new Set();

    if (frames.length) {
      for (const f of frames) {
        usedIds.add(f.id);
        out.push(`## ${f.text || 'Frame'}`);
        out.push('');
        const inside = els.filter(e => e.id !== f.id && e.type !== 'frame' && rectsIntersect(e, f));
        for (const item of inside) {
          usedIds.add(item.id);
          const txt = (item.text || `[${item.type}]`).replace(/\r?\n/g, ' ');
          out.push(`- **[${item.type}]** ${txt}`);
        }
        if (inside.length === 0) out.push('- *(empty frame)*');
        out.push('');
      }
    }

    const rest = els.filter(e => !usedIds.has(e.id));
    if (rest.length) {
      if (frames.length) out.push('## Items', '');
      for (const e of rest) {
        const txt = e.type === 'image'
          ? `[Image ${Math.round(e.w)}×${Math.round(e.h)}]`
          : e.type === 'pen'
            ? `[Freehand stroke]`
            : (e.text || `[${e.type}]`).replace(/\r?\n/g, ' ');
        out.push(`- **[${e.type}]** ${txt}`);
      }
      out.push('');
    }

    if (conns.length) {
      out.push('## Connections', '');
      for (const c of conns) {
        const a = elMap.get(c.from);
        const b = elMap.get(c.to);
        if (!a || !b) continue;
        const la = (a.text || a.id).split('\n')[0];
        const lb = (b.text || b.id).split('\n')[0];
        const link = c.bidirectional ? '↔' : '→';
        const lbl = c.label ? ` *(${c.label})*` : '';
        out.push(`- ${la} ${link} ${lb}${lbl}`);
      }
      out.push('');
    }
    return out.join('\n');
  }

  // ---------- Vector SVG Exporter ----------
  function escapeXml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function computeBoardBounds(elements) {
    if (!elements || elements.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const e of elements) {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
      minX = Math.min(minX, e.x);
      minY = Math.min(minY, e.y);
      maxX = Math.max(maxX, e.x + (e.w || 0));
      maxY = Math.max(maxY, e.y + (e.h || 0));
    }
    if (!Number.isFinite(minX)) return null;
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  function exportBoardToSvg(board, options) {
    const opts = options || {};
    const theme = DEFAULT_THEMES.getTheme(opts.theme || 'light');
    const pad = opts.padding == null ? 48 : opts.padding;
    const elements = sanitizeElements((board && board.elements) || []);
    const connections = sanitizeConnections((board && board.connections) || [], elements);
    const elMap = buildElementIndex(elements);
    const bounds = computeBoardBounds(elements) || { minX: 0, minY: 0, maxX: 640, maxY: 400, width: 640, height: 400 };

    const vx = Math.floor(bounds.minX - pad);
    const vy = Math.floor(bounds.minY - pad);
    const vw = Math.ceil(bounds.width + pad * 2);
    const vh = Math.ceil(bounds.height + pad * 2);

    const out = [];
    out.push(`<?xml version="1.0" encoding="UTF-8"?>`);
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}" viewBox="${vx} ${vy} ${vw} ${vh}">`);
    out.push(`<defs>`);
    out.push(`  <filter id="noteShadow" x="-10%" y="-10%" width="125%" height="130%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#000000" flood-opacity="0.14"/></filter>`);
    if (opts.grid) {
      out.push(`  <pattern id="wbGrid" width="${GRID_STEP}" height="${GRID_STEP}" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.2" fill="${escapeXml(theme.gridDot)}"/></pattern>`);
    }
    out.push(`</defs>`);
    out.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="${escapeXml(theme.exportBg)}"/>`);
    if (opts.grid) {
      out.push(`<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="url(#wbGrid)"/>`);
    }

    // Draw frames first
    const frames = elements.filter(e => e.type === 'frame');
    const nonFrames = elements.filter(e => e.type !== 'frame');
    for (const f of frames) {
      out.push(renderSvgElement(f, theme));
    }

    // Draw connections
    for (const cn of connections) {
      const pts = connectionPoints(cn, elMap);
      if (!pts) continue;
      const stroke = escapeXml(cn.color || theme.arrowColor);
      const dash = cn.dashed ? ' stroke-dasharray="7 5"' : '';
      const d = pts.ctrl
        ? `M ${pts.p1.x} ${pts.p1.y} Q ${pts.ctrl.x} ${pts.ctrl.y} ${pts.p2.x} ${pts.p2.y}`
        : `M ${pts.p1.x} ${pts.p1.y} L ${pts.p2.x} ${pts.p2.y}`;
      out.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="2"${dash} stroke-linecap="round"/>`);
      const endFrom = pts.ctrl || pts.p1;
      out.push(renderSvgArrowhead(endFrom.x, endFrom.y, pts.p2.x, pts.p2.y, stroke));
      if (cn.bidirectional) {
        const startTo = pts.ctrl || pts.p2;
        out.push(renderSvgArrowhead(startTo.x, startTo.y, pts.p1.x, pts.p1.y, stroke));
      }
      if (cn.label) {
        const bw = Math.max(36, Math.ceil(defaultMeasureWidth(cn.label, '12px sans-serif')) + 16);
        const bh = 22;
        out.push(`<rect x="${pts.mid.x - bw / 2}" y="${pts.mid.y - bh / 2}" width="${bw}" height="${bh}" rx="6" fill="${escapeXml(theme.arrowBadgeBg)}" stroke="${escapeXml(theme.arrowBadgeBorder)}"/>`);
        out.push(`<text x="${pts.mid.x}" y="${pts.mid.y + 4}" text-anchor="middle" font-family="${escapeXml(FONT_STACK)}" font-size="12" font-weight="500" fill="${escapeXml(theme.textPrimary)}">${escapeXml(cn.label)}</text>`);
      }
    }

    for (const e of nonFrames) {
      out.push(renderSvgElement(e, theme));
    }

    out.push(`</svg>`);
    return out.join('\n');
  }

  function renderSvgArrowhead(fromX, fromY, x, y, fill) {
    const ang = Math.atan2(y - fromY, x - fromX);
    const s = 11;
    const x1 = (x - s * Math.cos(ang - 0.4)).toFixed(2);
    const y1 = (y - s * Math.sin(ang - 0.4)).toFixed(2);
    const x2 = (x - s * Math.cos(ang + 0.4)).toFixed(2);
    const y2 = (y - s * Math.sin(ang + 0.4)).toFixed(2);
    return `<polygon points="${x.toFixed(2)},${y.toFixed(2)} ${x1},${y1} ${x2},${y2}" fill="${fill}"/>`;
  }

  function renderSvgElement(e, theme) {
    const stroke = escapeXml(COLOR_STROKE_MAP.get((e.color || '').toLowerCase()) || '#D4D4D8');
    const fill = escapeXml(e.color || DEFAULT_FILL[e.type] || '#FFFFFF');
    const dash = e.dashed ? ' stroke-dasharray="7 5"' : '';
    const op = e.opacity != null && e.opacity < 1 ? ` opacity="${e.opacity}"` : '';
    const parts = [];

    if (e.type === 'frame') {
      parts.push(`<g${op}>`);
      parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="12" fill="${escapeXml(theme.frameBg)}" stroke="${escapeXml(theme.frameBorder)}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
      if (e.text) {
        parts.push(`<text x="${e.x + 12}" y="${e.y + 22}" font-family="${escapeXml(FONT_STACK)}" font-size="${fontSizeFor(e)}" font-weight="600" fill="${escapeXml(theme.textPrimary)}">${escapeXml(e.text)}</text>`);
      }
      parts.push(`</g>`);
      return parts.join('');
    }
    if (e.type === 'pen') {
      const d = smoothSvgPath(e.points, e.x, e.y);
      return `<path d="${escapeXml(d)}" fill="none" stroke="${fill}" stroke-width="${e.strokeWidth || 3}" stroke-linecap="round" stroke-linejoin="round"${op}/>`;
    }
    if (e.type === 'image') {
      return `<image href="${escapeXml(e.src)}" x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" preserveAspectRatio="none"${op}/>`;
    }
    if (e.type === 'note') {
      parts.push(`<g${op}>`);
      parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="8" fill="${fill}" stroke="rgba(0,0,0,0.08)" filter="url(#noteShadow)"/>`);
      parts.push(renderSvgText(e, theme));
      parts.push(`</g>`);
      return parts.join('');
    }
    if (e.type === 'rect') {
      parts.push(`<g${op}>`);
      parts.push(`<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash}/>`);
      parts.push(renderSvgText(e, theme));
      parts.push(`</g>`);
      return parts.join('');
    }
    if (e.type === 'ellipse') {
      parts.push(`<g${op}>`);
      parts.push(`<ellipse cx="${e.x + e.w / 2}" cy="${e.y + e.h / 2}" rx="${e.w / 2}" ry="${e.h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash}/>`);
      parts.push(renderSvgText(e, theme));
      parts.push(`</g>`);
      return parts.join('');
    }
    if (e.type === 'diamond') {
      const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
      const pts = `${cx},${e.y} ${e.x + e.w},${cy} ${cx},${e.y + e.h} ${e.x},${cy}`;
      parts.push(`<g${op}>`);
      parts.push(`<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"${dash}/>`);
      parts.push(renderSvgText(e, theme));
      parts.push(`</g>`);
      return parts.join('');
    }
    if (e.type === 'text') {
      return renderSvgText(e, theme);
    }
    return '';
  }

  function renderSvgText(e, theme) {
    const txt = e.text || '';
    if (!txt) return '';
    const size = fontSizeFor(e);
    const weight = e.type === 'note' ? 600 : 400;
    const font = `${weight} ${size}px ${FONT_STACK}`;
    const lh = lineHeightFor(e);
    const maxW = e.type === 'text' ? Infinity : (e.type === 'diamond' ? e.w * 0.68 : e.w - PAD * 2);
    const lines = wrapText(txt, font, maxW);
    const fill = escapeXml(DEFAULT_THEMES.textColorForElement(e, theme));

    if (e.type === 'text') {
      let y = e.y + size * 0.88;
      return lines.map(ln => {
        const lineSvg = `<text x="${e.x}" y="${y}" font-family="${escapeXml(FONT_STACK)}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(ln)}</text>`;
        y += lh;
        return lineSvg;
      }).join('');
    }

    const cx = e.x + e.w / 2;
    let y = e.type === 'diamond'
      ? (e.y + Math.max(PAD, (e.h - lines.length * lh) / 2)) + size * 0.88
      : (e.y + PAD) + size * 0.88;
    return lines.map(ln => {
      const lineSvg = `<text x="${cx}" y="${y}" text-anchor="middle" font-family="${escapeXml(FONT_STACK)}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(ln)}</text>`;
      y += lh;
      return lineSvg;
    }).join('');
  }

  // ---------- Validation / Inspection ----------
  function inspectBoard(raw) {
    const rawEls = Array.isArray(raw && raw.elements) ? raw.elements : [];
    const rawConns = Array.isArray(raw && raw.connections) ? raw.connections : [];
    const elements = sanitizeElements(rawEls);
    const elMap = buildElementIndex(elements);
    const connections = sanitizeConnections(rawConns, elements);
    const brokenConnections = rawConns.filter(c => !c || !elMap.has(c.from) || !elMap.has(c.to) || c.from === c.to).length;
    const byType = {};
    let cjkChars = 0;
    for (const e of elements) {
      byType[e.type] = (byType[e.type] || 0) + 1;
      for (const ch of (e.text || '')) {
        if (isWideCharCode(ch.codePointAt(0))) cjkChars++;
      }
    }
    return {
      valid: Array.isArray(raw && raw.elements),
      name: (raw && raw.name) || 'Main Board',
      elementCount: elements.length,
      droppedElements: rawEls.length - elements.length,
      connectionCount: connections.length,
      brokenConnections,
      cjkChars,
      byType,
      bounds: computeBoardBounds(elements),
    };
  }

  return {
    MIN_W,
    MIN_H,
    PAD,
    GRID_STEP,
    FONT_STACK,
    COLORS,
    DEFAULT_FILL,
    ALLOWED_TYPES,
    COLOR_STROKE_MAP,
    uid,
    clampZoom,
    toWorld,
    buildElementIndex,
    center,
    rectOf,
    rectsIntersect,
    viewportWorldRect,
    elementInViewport,
    connectionInViewport,
    pointInRect,
    pointInEllipse,
    pointInDiamond,
    distToSeg,
    pointNearPolyline,
    hitElement,
    topElementAt,
    edgePoint,
    connectionPoints,
    connectionAt,
    fontSizeFor,
    fontFor,
    lineHeightFor,
    defaultMeasureWidth,
    wrapText,
    createWrapCache,
    remeasureText,
    simplifyPoints,
    normalizePenPoints,
    smoothSvgPath,
    snapValue,
    computeAlignGuides,
    alignElements,
    distributeElements,
    reorderElements,
    isSafeImageDataUrl,
    sanitizeElement,
    sanitizeElements,
    sanitizeConnections,
    sanitizeCamera,
    normalizeBoardData,
    encodeBase64Utf8,
    decodeBase64Utf8,
    decodeBoardHash,
    encodeBoardHash,
    getTemplateData,
    createWorkspace,
    sanitizeWorkspace,
    parseMermaidFlowchart,
    exportBoardToMermaid,
    exportBoardToMarkdown,
    escapeXml,
    computeBoardBounds,
    exportBoardToSvg,
    inspectBoard,
  };
}));
