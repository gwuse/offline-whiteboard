(function () {
  'use strict';

  const Core = window.WhiteboardCore;
  const Themes = window.WhiteboardThemes;
  const I18n = window.WhiteboardI18n;

  const canvas = document.getElementById('board');
  const ctx = canvas.getContext('2d');
  const minimapCanvas = document.getElementById('minimapCanvas');
  const minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
  const editor = document.getElementById('editor');

  const LEGACY_KEY = 'offline-whiteboard-v1';
  const WORKSPACE_KEY = 'offline-whiteboard-workspace-v2';
  const HANDLE = 9;

  // ---------- Workspace & Active Board State ----------
  let workspace = null;
  let elements = [];
  let connections = [];
  let elMap = new Map();
  let camera = { x: 0, y: 0, zoom: 1 };

  let tool = 'select';
  let selection = new Set();
  let selectedConn = null;
  let spaceHeld = false;
  let capturedPointerId = null;
  let capturedButton = null;

  let action = null; // 'panning'|'moving'|'resizing'|'rubberband'|'connecting'|'placing'|'drawing'
  let drag = null;
  let hoverConnectTarget = null;
  let activeGuides = { x: null, y: null };
  let penColor = '#7C3AED';
  let penWidth = 3;
  let penHighlighter = false;

  let history = [];
  let histIndex = -1;
  let saveTimer = null;
  let clipboard = null;
  let editing = null;
  let zenMode = false;

  const wrapCache = Core.createWrapCache(1200);
  const measureCtx = document.createElement('canvas').getContext('2d');
  const imageCache = new Map();

  // Search state
  let searchMatches = [];
  let searchCursor = 0;

  // ---------- I18n & Theme Helpers ----------
  function locale() {
    return (workspace && workspace.locale) || I18n.detectLocale(navigator);
  }
  function tr(key, vars) {
    return I18n.t(locale(), key, vars);
  }
  function modKeyLabel() {
    return I18n.isMac(navigator) ? '⌘' : 'Ctrl+';
  }
  function activeTheme() {
    return Themes.getTheme(workspace && workspace.theme);
  }
  function activeBoard() {
    if (!workspace) return null;
    return workspace.boards.find(b => b.id === workspace.activeId) || workspace.boards[0];
  }

  function rebuildIndex() {
    elMap = Core.buildElementIndex(elements);
  }
  function elById(id) {
    return elMap.get(id) || null;
  }

  // ---------- Toast & Modals ----------
  let toastTimer = null;
  function showToast(msg, isError) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  function openModal(id) {
    const m = document.getElementById(id);
    if (m) m.hidden = false;
  }
  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach(m => { m.hidden = true; });
    document.querySelectorAll('.dropdown-menu').forEach(d => { d.hidden = true; });
  }

  // ---------- Viewport & Resize ----------
  let dpr = Math.max(1, window.devicePixelRatio || 1);
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;

  function resize() {
    dpr = Math.max(1, window.devicePixelRatio || 1);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    canvas.style.width = viewW + 'px';
    canvas.style.height = viewH + 'px';
    draw();
  }

  // ---------- Rendering ----------
  function draw() {
    const theme = activeTheme();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, viewW, viewH);

    drawGrid(theme);

    ctx.setTransform(camera.zoom * dpr, 0, 0, camera.zoom * dpr, camera.x * dpr, camera.y * dpr);

    const viewRect = Core.viewportWorldRect(camera, viewW, viewH, 120);

    // 1. Frames at the bottom layer
    for (let i = 0; i < elements.length; i++) {
      const e = elements[i];
      if (e.type === 'frame' && Core.elementInViewport(e, viewRect)) {
        drawElement(ctx, e, theme);
      }
    }

    // 2. Connections (viewport-culled, O(1) elMap lookup)
    drawConnections(ctx, theme, viewRect);

    // 3. Non-frame elements (viewport-culled)
    for (let i = 0; i < elements.length; i++) {
      const e = elements[i];
      if (e.type !== 'frame' && Core.elementInViewport(e, viewRect)) {
        drawElement(ctx, e, theme);
      }
    }

    drawConnectingPreview(theme);
    drawPenPreview(theme);
    drawGuides(theme, viewRect);
    drawSelection(theme);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRubberband(theme);

    syncEditor();
    updateProps();
    if (workspace && workspace.showMinimap && !zenMode) drawMinimap(theme);
  }

  function drawGrid(theme) {
    const mode = (workspace && workspace.gridMode) || 'dots';
    if (mode === 'none') return;
    const step = Core.GRID_STEP * camera.zoom;
    if (step < 12) return;
    const ox = ((camera.x % step) + step) % step;
    const oy = ((camera.y % step) + step) % step;

    if (mode === 'lines') {
      ctx.strokeStyle = theme.gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = ox; x < viewW; x += step) {
        const px = Math.round(x) + 0.5;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, viewH);
      }
      for (let y = oy; y < viewH; y += step) {
        const py = Math.round(y) + 0.5;
        ctx.moveTo(0, py);
        ctx.lineTo(viewW, py);
      }
      ctx.stroke();
      return;
    }

    // Batched dot grid (1 fill call instead of 2000 arc() calls)
    ctx.fillStyle = theme.gridDot;
    const sz = camera.zoom < 0.6 ? 2 : 2.6;
    const half = sz / 2;
    ctx.beginPath();
    for (let x = ox; x < viewW; x += step) {
      for (let y = oy; y < viewH; y += step) {
        ctx.rect(x - half, y - half, sz, sz);
      }
    }
    ctx.fill();
  }

  function getCachedImage(src) {
    let entry = imageCache.get(src);
    if (!entry) {
      const img = new Image();
      entry = { img, loaded: false };
      img.onload = () => { entry.loaded = true; draw(); };
      img.onerror = () => { entry.error = true; };
      img.src = src;
      imageCache.set(src, entry);
    }
    return entry;
  }

  function drawElement(c, e, theme) {
    const stroke = Core.COLOR_STROKE_MAP.get((e.color || '').toLowerCase()) || '#D4D4D8';
    c.save();
    if (e.opacity != null && e.opacity < 1) c.globalAlpha = e.opacity;
    if (e.dashed) c.setLineDash([8, 6]);

    if (e.type === 'frame') {
      c.fillStyle = theme.frameBg;
      roundRect(c, e.x, e.y, e.w, e.h, 12);
      c.fill();
      c.strokeStyle = theme.frameBorder;
      c.lineWidth = 1.5;
      c.setLineDash([7, 5]);
      roundRect(c, e.x, e.y, e.w, e.h, 12);
      c.stroke();
      c.setLineDash([]);
      if (e.text && !e._editing) {
        c.fillStyle = theme.textPrimary;
        c.font = Core.fontFor(e);
        c.textBaseline = 'top';
        c.textAlign = 'left';
        c.fillText(e.text, e.x + 12, e.y + 10, Math.max(20, e.w - 24));
      }
      c.restore();
      return;
    }

    if (e.type === 'pen') {
      const pts = e.points || [];
      if (pts.length > 0) {
        c.strokeStyle = e.color || Core.DEFAULT_FILL.pen;
        c.lineWidth = e.strokeWidth || 3;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.beginPath();
        if (pts.length === 1) {
          c.moveTo(e.x + pts[0][0], e.y + pts[0][1]);
          c.lineTo(e.x + pts[0][0] + 0.1, e.y + pts[0][1] + 0.1);
        } else if (pts.length === 2) {
          c.moveTo(e.x + pts[0][0], e.y + pts[0][1]);
          c.lineTo(e.x + pts[1][0], e.y + pts[1][1]);
        } else {
          c.moveTo(e.x + pts[0][0], e.y + pts[0][1]);
          for (let i = 1; i < pts.length - 1; i++) {
            const mx = (pts[i][0] + pts[i + 1][0]) / 2;
            const my = (pts[i][1] + pts[i + 1][1]) / 2;
            c.quadraticCurveTo(e.x + pts[i][0], e.y + pts[i][1], e.x + mx, e.y + my);
          }
          const last = pts[pts.length - 1];
          c.lineTo(e.x + last[0], e.y + last[1]);
        }
        c.stroke();
      }
      c.restore();
      return;
    }

    if (e.type === 'image') {
      const entry = getCachedImage(e.src);
      c.save();
      roundRect(c, e.x, e.y, e.w, e.h, 8);
      c.clip();
      if (entry.loaded) {
        c.drawImage(entry.img, e.x, e.y, e.w, e.h);
      } else {
        c.fillStyle = theme.frameBg;
        c.fillRect(e.x, e.y, e.w, e.h);
      }
      c.restore();
      c.strokeStyle = theme.frameBorder;
      c.lineWidth = 1;
      roundRect(c, e.x, e.y, e.w, e.h, 8);
      c.stroke();
      c.restore();
      return;
    }

    if (e.type === 'note') {
      c.save();
      c.shadowColor = 'rgba(0,0,0,0.14)';
      c.shadowBlur = 8;
      c.shadowOffsetY = 3;
      c.fillStyle = e.color || Core.DEFAULT_FILL.note;
      roundRect(c, e.x, e.y, e.w, e.h, 8);
      c.fill();
      c.restore();
      c.strokeStyle = 'rgba(0,0,0,0.08)';
      c.lineWidth = 1;
      roundRect(c, e.x, e.y, e.w, e.h, 8);
      c.stroke();
      drawText(c, e, 'top', theme);
    } else if (e.type === 'rect') {
      c.fillStyle = e.color || Core.DEFAULT_FILL.rect;
      roundRect(c, e.x, e.y, e.w, e.h, 10);
      c.fill();
      c.strokeStyle = stroke;
      c.lineWidth = 2;
      roundRect(c, e.x, e.y, e.w, e.h, 10);
      c.stroke();
      drawText(c, e, 'middle', theme);
    } else if (e.type === 'diamond') {
      const cx = e.x + e.w / 2;
      const cy = e.y + e.h / 2;
      c.fillStyle = e.color || Core.DEFAULT_FILL.diamond;
      c.beginPath();
      c.moveTo(cx, e.y);
      c.lineTo(e.x + e.w, cy);
      c.lineTo(cx, e.y + e.h);
      c.lineTo(e.x, cy);
      c.closePath();
      c.fill();
      c.strokeStyle = stroke;
      c.lineWidth = 2;
      c.stroke();
      drawText(c, e, 'middle', theme);
    } else if (e.type === 'ellipse') {
      c.fillStyle = e.color || Core.DEFAULT_FILL.ellipse;
      c.beginPath();
      c.ellipse(e.x + e.w / 2, e.y + e.h / 2, Math.max(1, e.w / 2), Math.max(1, e.h / 2), 0, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = stroke;
      c.lineWidth = 2;
      c.stroke();
      drawText(c, e, 'middle', theme);
    } else if (e.type === 'text') {
      drawText(c, e, 'top', theme);
    }
    c.restore();
  }

  function drawText(c, e, valign, theme) {
    if (e._editing) return;
    const txt = e.text || '';
    if (!txt) return;
    const font = Core.fontFor(e);
    const lh = Core.lineHeightFor(e);
    const maxW = e.type === 'text' ? Infinity : (e.type === 'diamond' ? Math.max(20, e.w * 0.66) : Math.max(20, e.w - Core.PAD * 2));
    const lines = wrapCache.get(txt, font, maxW, (s) => {
      measureCtx.font = font;
      return measureCtx.measureText(s).width;
    });

    c.fillStyle = Themes.textColorForElement(e, theme);
    c.font = font;
    c.textBaseline = 'top';

    if (e.type === 'text') {
      let y = e.y;
      c.textAlign = 'left';
      for (const ln of lines) {
        c.fillText(ln, e.x, y);
        y += lh;
      }
      return;
    }

    c.textAlign = 'center';
    const cx = e.x + e.w / 2;
    const blockH = lines.length * lh;
    let y = valign === 'middle'
      ? e.y + Math.max(Core.PAD, (e.h - blockH) / 2)
      : e.y + Core.PAD;

    c.save();
    if (e.type === 'diamond') {
      c.beginPath();
      c.moveTo(cx, e.y);
      c.lineTo(e.x + e.w, e.y + e.h / 2);
      c.lineTo(cx, e.y + e.h);
      c.lineTo(e.x, e.y + e.h / 2);
      c.closePath();
      c.clip();
    } else {
      roundRect(c, e.x, e.y, e.w, e.h, 8);
      c.clip();
    }
    for (const ln of lines) {
      c.fillText(ln, cx, y);
      y += lh;
    }
    c.restore();
  }

  function drawConnections(c, theme, viewRect) {
    for (let i = 0; i < connections.length; i++) {
      const cn = connections[i];
      if (viewRect && !Core.connectionInViewport(cn, elMap, viewRect)) continue;
      const pts = Core.connectionPoints(cn, elMap);
      if (!pts) continue;

      const sel = selectedConn === cn.id;
      const stroke = sel ? theme.selection : (cn.color || theme.arrowColor);
      c.save();
      c.strokeStyle = stroke;
      c.fillStyle = stroke;
      c.lineWidth = sel ? 3 : 2;
      if (cn.dashed) c.setLineDash([7, 5]);
      c.beginPath();
      c.moveTo(pts.p1.x, pts.p1.y);
      if (pts.ctrl) c.quadraticCurveTo(pts.ctrl.x, pts.ctrl.y, pts.p2.x, pts.p2.y);
      else c.lineTo(pts.p2.x, pts.p2.y);
      c.stroke();
      c.setLineDash([]);

      const endFrom = pts.ctrl || pts.p1;
      drawArrowhead(c, endFrom.x, endFrom.y, pts.p2.x, pts.p2.y);
      if (cn.bidirectional) {
        const startTo = pts.ctrl || pts.p2;
        drawArrowhead(c, startTo.x, startTo.y, pts.p1.x, pts.p1.y);
      }

      if (cn.label) {
        c.font = `500 12px ${Core.FONT_STACK}`;
        const tw = c.measureText(cn.label).width;
        const bw = Math.max(32, tw + 16);
        const bh = 22;
        c.fillStyle = theme.arrowBadgeBg;
        c.strokeStyle = sel ? theme.selection : theme.arrowBadgeBorder;
        c.lineWidth = 1;
        roundRect(c, pts.mid.x - bw / 2, pts.mid.y - bh / 2, bw, bh, 6);
        c.fill();
        c.stroke();
        c.fillStyle = theme.textPrimary;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(cn.label, pts.mid.x, pts.mid.y + 0.5);
      }
      c.restore();
    }
  }

  function drawArrowhead(c, fromX, fromY, x, y) {
    const ang = Math.atan2(y - fromY, x - fromX);
    const s = 11;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x - s * Math.cos(ang - 0.4), y - s * Math.sin(ang - 0.4));
    c.lineTo(x - s * Math.cos(ang + 0.4), y - s * Math.sin(ang + 0.4));
    c.closePath();
    c.fill();
  }

  function drawConnectingPreview(theme) {
    if (action !== 'connecting' || !drag) return;
    const a = elById(drag.fromId);
    if (!a) return;
    const tx = drag.curX;
    const ty = drag.curY;
    const p1 = Core.edgePoint(a, tx, ty);
    let p2 = { x: tx, y: ty };
    if (hoverConnectTarget && hoverConnectTarget !== a.id) {
      const b = elById(hoverConnectTarget);
      if (b) p2 = Core.edgePoint(b, Core.center(a).x, Core.center(a).y);
    }
    ctx.save();
    ctx.strokeStyle = theme.selection;
    ctx.fillStyle = theme.selection;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
    ctx.setLineDash([]);
    drawArrowhead(ctx, p1.x, p1.y, p2.x, p2.y);
    ctx.restore();
  }

  function drawPenPreview() {
    if (action !== 'drawing' || !drag || !drag.points || drag.points.length < 1) return;
    const pts = drag.points;
    ctx.save();
    ctx.globalAlpha = penHighlighter ? 0.42 : 1;
    ctx.strokeStyle = penColor;
    ctx.lineWidth = penHighlighter ? Math.max(12, penWidth * 3) : penWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke();
    ctx.restore();
  }

  function drawGuides(theme, viewRect) {
    if (action !== 'moving') return;
    if (activeGuides.x == null && activeGuides.y == null) return;
    ctx.save();
    ctx.strokeStyle = theme.guideLine;
    ctx.lineWidth = 1 / camera.zoom;
    ctx.setLineDash([5 / camera.zoom, 4 / camera.zoom]);
    ctx.beginPath();
    if (activeGuides.x != null) {
      ctx.moveTo(activeGuides.x, viewRect.y);
      ctx.lineTo(activeGuides.x, viewRect.y + viewRect.h);
    }
    if (activeGuides.y != null) {
      ctx.moveTo(viewRect.x, activeGuides.y);
      ctx.lineTo(viewRect.x + viewRect.w, activeGuides.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawSelection(theme) {
    if (hoverConnectTarget && action === 'connecting') {
      const t = elById(hoverConnectTarget);
      if (t) outline(t, theme.selection, 2.5);
    }
    for (const id of selection) {
      const e = elById(id);
      if (e) outline(e, e.locked ? '#F59E0B' : theme.selection, 1.5);
    }
    if (selection.size === 1) {
      const e = elById([...selection][0]);
      if (e && e.type !== 'text' && !e.locked) {
        const hs = HANDLE / camera.zoom;
        const hx = e.x + e.w;
        const hy = e.y + e.h;
        ctx.fillStyle = theme.selection;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 / camera.zoom;
        ctx.beginPath();
        ctx.arc(hx, hy, hs / 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  function outline(e, color, w) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = w / camera.zoom;
    const m = 4 / camera.zoom;
    if (e.type === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(e.x + e.w / 2, e.y + e.h / 2, Math.max(1, e.w / 2 + m), Math.max(1, e.h / 2 + m), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      roundRect(ctx, e.x - m, e.y - m, e.w + 2 * m, e.h + 2 * m, 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRubberband(theme) {
    if (action !== 'rubberband' || !drag) return;
    const x = Math.min(drag.sx, drag.cx);
    const y = Math.min(drag.sy, drag.cy);
    const w = Math.abs(drag.cx - drag.sx);
    const h = Math.abs(drag.cy - drag.sy);
    ctx.fillStyle = theme.rubberFill;
    ctx.strokeStyle = theme.selection;
    ctx.lineWidth = 1;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  }

  function drawMinimap(theme) {
    if (!minimapCtx || !minimapCanvas) return;
    const mw = minimapCanvas.width;
    const mh = minimapCanvas.height;
    minimapCtx.clearRect(0, 0, mw, mh);
    minimapCtx.fillStyle = theme.canvasBg;
    minimapCtx.fillRect(0, 0, mw, mh);

    const viewRect = Core.viewportWorldRect(camera, viewW, viewH, 0);
    const b = Core.computeBoardBounds(elements);
    let minX = viewRect.x, minY = viewRect.y;
    let maxX = viewRect.x + viewRect.w, maxY = viewRect.y + viewRect.h;
    if (b) {
      minX = Math.min(minX, b.minX - 60);
      minY = Math.min(minY, b.minY - 60);
      maxX = Math.max(maxX, b.maxX + 60);
      maxY = Math.max(maxY, b.maxY + 60);
    }
    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    const scale = Math.min((mw - 12) / spanW, (mh - 12) / spanH);
    const ox = (mw - spanW * scale) / 2 - minX * scale;
    const oy = (mh - spanH * scale) / 2 - minY * scale;

    minimapCanvas._mapTransform = { scale, ox, oy };

    for (const e of elements) {
      minimapCtx.fillStyle = e.type === 'frame' ? theme.frameBorder : (e.color || theme.textMuted);
      minimapCtx.fillRect(e.x * scale + ox, e.y * scale + oy, Math.max(2, e.w * scale), Math.max(2, e.h * scale));
    }

    minimapCtx.strokeStyle = theme.selection;
    minimapCtx.lineWidth = 1.5;
    minimapCtx.strokeRect(
      viewRect.x * scale + ox,
      viewRect.y * scale + oy,
      viewRect.w * scale,
      viewRect.h * scale
    );
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ---------- Create / Modify Elements ----------
  function defaultSize(type) {
    if (type === 'note') return { w: 185, h: 135 };
    if (type === 'rect') return { w: 175, h: 96 };
    if (type === 'diamond') return { w: 170, h: 106 };
    if (type === 'ellipse') return { w: 155, h: 105 };
    if (type === 'frame') return { w: 360, h: 260 };
    return { w: 120, h: 32 };
  }

  function makeElement(type, x, y) {
    const s = defaultSize(type);
    const e = {
      id: Core.uid(type),
      type,
      x,
      y,
      w: s.w,
      h: s.h,
      text: type === 'frame' ? 'Frame' : '',
      color: Core.DEFAULT_FILL[type] || '#FFFFFF',
    };
    if (type === 'text') e.fontSize = 24;
    if (type === 'frame') e.fontSize = 14;
    return e;
  }

  function deleteSelected() {
    if (selectedConn) {
      connections = connections.filter(c => c.id !== selectedConn);
      selectedConn = null;
      commit();
      return;
    }
    if (selection.size === 0) return;
    const ids = new Set();
    for (const id of selection) {
      const e = elById(id);
      if (e && !e.locked) ids.add(id);
    }
    if (ids.size === 0) return;
    elements = elements.filter(e => !ids.has(e.id));
    connections = connections.filter(c => !ids.has(c.from) && !ids.has(c.to));
    for (const id of ids) selection.delete(id);
    rebuildIndex();
    commit();
  }

  function cloneElementClean(e) {
    const copy = Object.assign({}, e);
    delete copy._editing;
    if (Array.isArray(e.points)) copy.points = e.points.map(p => [p[0], p[1]]);
    return copy;
  }

  function duplicateSelected() {
    if (selection.size === 0) return;
    const map = {};
    const clones = [];
    for (const e of elements) {
      if (!selection.has(e.id)) continue;
      const n = cloneElementClean(e);
      n.id = Core.uid(e.type);
      n.x += 24;
      n.y += 24;
      n.locked = false;
      map[e.id] = n.id;
      clones.push(n);
    }
    elements.push(...clones);
    for (const c of connections.slice()) {
      if (map[c.from] && map[c.to]) {
        connections.push(Object.assign({}, c, { id: Core.uid('c'), from: map[c.from], to: map[c.to] }));
      }
    }
    rebuildIndex();
    selection = new Set(clones.map(c => c.id));
    selectedConn = null;
    commit();
  }

  function copySelection() {
    if (selection.size === 0) return;
    const els = elements.filter(e => selection.has(e.id)).map(cloneElementClean);
    const idset = new Set(els.map(e => e.id));
    const cons = connections.filter(c => idset.has(c.from) && idset.has(c.to)).map(c => Object.assign({}, c));
    clipboard = { elements: els, connections: cons };
  }

  function pasteClipboard() {
    if (!clipboard || !clipboard.elements.length) return;
    const map = {};
    const clones = [];
    for (const e of clipboard.elements) {
      const n = cloneElementClean(e);
      n.id = Core.uid(e.type);
      n.x += 28;
      n.y += 28;
      n.locked = false;
      map[e.id] = n.id;
      clones.push(n);
    }
    elements.push(...clones);
    for (const c of clipboard.connections) {
      if (map[c.from] && map[c.to]) {
        connections.push(Object.assign({}, c, { id: Core.uid('c'), from: map[c.from], to: map[c.to] }));
      }
    }
    clipboard.elements.forEach(e => { e.x += 28; e.y += 28; });
    rebuildIndex();
    selection = new Set(clones.map(c => c.id));
    selectedConn = null;
    commit();
  }

  function setFontSize(delta) {
    let changed = false;
    for (const id of selection) {
      const e = elById(id);
      if (!e || e.type === 'pen' || e.type === 'image') continue;
      const cur = Core.fontSizeFor(e);
      const nv = Math.max(8, Math.min(96, cur + delta));
      if (nv !== cur) {
        e.fontSize = nv;
        if (e.type === 'text') {
          Core.remeasureText(e, (s) => {
            measureCtx.font = Core.fontFor(e);
            return measureCtx.measureText(s).width;
          });
        }
        changed = true;
      }
    }
    if (changed) commit();
  }

  function setColor(fill) {
    if (selectedConn) {
      const cn = connections.find(c => c.id === selectedConn);
      if (cn) {
        cn.color = fill === '#FFFFFF' ? undefined : fill;
        commit();
      }
      return;
    }
    let changed = false;
    for (const id of selection) {
      const e = elById(id);
      if (e && e.type !== 'text' && e.type !== 'image') {
        e.color = fill;
        changed = true;
      }
    }
    if (changed) commit();
  }

  function toggleDashed() {
    if (selectedConn) {
      const cn = connections.find(c => c.id === selectedConn);
      if (cn) { cn.dashed = !cn.dashed; commit(); }
      return;
    }
    let changed = false;
    for (const id of selection) {
      const e = elById(id);
      if (e && (e.type === 'rect' || e.type === 'diamond' || e.type === 'ellipse' || e.type === 'pen')) {
        e.dashed = !e.dashed;
        changed = true;
      }
    }
    if (changed) commit();
  }

  function toggleLock() {
    if (selection.size === 0) return;
    const allLocked = [...selection].every(id => { const e = elById(id); return e && e.locked; });
    for (const id of selection) {
      const e = elById(id);
      if (e) e.locked = !allLocked;
    }
    commit();
  }

  function reorderSelection(op) {
    if (selection.size === 0) return;
    elements = Core.reorderElements(elements, selection, op);
    rebuildIndex();
    commit();
  }

  function alignSelection(mode) {
    if (Core.alignElements(elements, selection, mode)) commit();
  }

  function distributeSelection(axis) {
    if (Core.distributeElements(elements, selection, axis)) commit();
  }

  // ---------- Image Insert / Drop / Paste ----------
  function insertImageDataUrl(dataUrl, worldX, worldY) {
    if (!Core.isSafeImageDataUrl(dataUrl)) {
      showToast(tr('invalidFileNotice', { msg: 'Unsupported or unsafe image' }), true);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxDim = 420;
      let w = img.naturalWidth || 320;
      let h = img.naturalHeight || 240;
      if (w > maxDim || h > maxDim) {
        const s = maxDim / Math.max(w, h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      const centerW = worldX != null ? { x: worldX, y: worldY } : Core.toWorld(viewW / 2, viewH / 2, camera);
      const el = {
        id: Core.uid('image'),
        type: 'image',
        x: Math.round(centerW.x - w / 2),
        y: Math.round(centerW.y - h / 2),
        w: Math.max(40, w),
        h: Math.max(40, h),
        text: '',
        color: '#FFFFFF',
        src: dataUrl,
      };
      imageCache.set(dataUrl, { img, loaded: true });
      elements.push(el);
      rebuildIndex();
      selection = new Set([el.id]);
      selectedConn = null;
      setTool('select');
      commit();
    };
    img.src = dataUrl;
  }

  function insertImageFile(file, worldX, worldY) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => insertImageDataUrl(reader.result, worldX, worldY);
    reader.readAsDataURL(file);
  }

  // ---------- Text Editor Overlay ----------
  function openEditor(e) {
    if (!e || e.type === 'pen' || e.type === 'image') return;
    closeEditor();
    editing = e;
    e._editing = true;
    editor.value = e.text || '';
    editor.style.display = 'block';
    syncEditor();
    draw();
    editor.focus();
    editor.setSelectionRange(editor.value.length, editor.value.length);
    if (e.type === 'text') autoGrowEditor();
  }

  function syncEditor() {
    if (!editing) return;
    const e = editing;
    const theme = activeTheme();
    const z = camera.zoom;
    const sx = e.x * z + camera.x;
    const sy = e.y * z + camera.y;
    const size = Core.fontSizeFor(e) * z;
    editor.style.left = sx + 'px';
    editor.style.top = sy + 'px';
    const weight = (e.type === 'note' || e.type === 'frame') ? '600 ' : '400 ';
    editor.style.font = weight + size + 'px ' + Core.FONT_STACK;
    editor.style.lineHeight = 1.32;
    editor.style.color = Themes.textColorForElement(e, theme);

    if (e.type === 'text') {
      editor.style.width = Math.max(48, e.w * z + 10) + 'px';
      editor.style.padding = '0';
      editor.style.height = Math.max(size * 1.35, e.h * z) + 'px';
      editor.style.textAlign = 'left';
    } else if (e.type === 'frame') {
      editor.style.width = Math.max(120, e.w * z - 16) + 'px';
      editor.style.height = Math.max(28, 34 * z) + 'px';
      editor.style.padding = (6 * z) + 'px ' + (12 * z) + 'px';
      editor.style.textAlign = 'left';
    } else {
      editor.style.width = (e.w * z) + 'px';
      editor.style.height = (e.h * z) + 'px';
      editor.style.padding = (Core.PAD * z) + 'px';
      editor.style.textAlign = 'center';
    }
  }

  function autoGrowEditor() {
    if (!editing || editing.type !== 'text') return;
    editor.style.height = 'auto';
    editor.style.height = editor.scrollHeight + 'px';
  }

  function closeEditor() {
    if (!editing) return;
    const e = editing;
    const newText = editor.value;
    const changed = (e.text || '') !== newText;
    e.text = newText;
    delete e._editing;
    editing = null;
    editor.style.display = 'none';
    editor.value = '';
    if (e.type === 'text' && e.text.trim() === '') {
      elements = elements.filter(x => x.id !== e.id);
      selection.delete(e.id);
      rebuildIndex();
    } else if (e.type === 'text') {
      Core.remeasureText(e, (s) => {
        measureCtx.font = Core.fontFor(e);
        return measureCtx.measureText(s).width;
      });
    }
    if (changed) commit();
    else { scheduleSave(); draw(); }
  }

  editor.addEventListener('input', () => {
    if (!editing) return;
    editing.text = editor.value;
    if (editing.type === 'text') {
      Core.remeasureText(editing, (s) => {
        measureCtx.font = Core.fontFor(editing);
        return measureCtx.measureText(s).width;
      });
      autoGrowEditor();
    }
    draw();
  });
  editor.addEventListener('blur', closeEditor);
  editor.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeEditor();
      canvas.focus();
    }
    if (ev.key === 'Enter' && !ev.shiftKey && editing && (editing.type === 'text' || editing.type === 'frame')) {
      ev.preventDefault();
      closeEditor();
    }
  });

  // ---------- Pointer Events ----------
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('dblclick', onDblClick);

  function cancelAction() {
    if (drag) {
      if (action === 'placing') {
        elements = elements.filter(x => x.id !== drag.id);
        selection.delete(drag.id);
        rebuildIndex();
      } else if (action === 'moving' && drag.orig) {
        for (const id in drag.orig) {
          const e = elById(id);
          if (e) { e.x = drag.orig[id].x; e.y = drag.orig[id].y; }
        }
      } else if (action === 'resizing') {
        const e = elById(drag.id);
        if (e) {
          e.x = drag.ox; e.y = drag.oy; e.w = drag.ow; e.h = drag.oh;
          if (drag.origPoints) e.points = drag.origPoints.map(p => [p[0], p[1]]);
        }
      }
    }
    action = null;
    drag = null;
    hoverConnectTarget = null;
    activeGuides = { x: null, y: null };
    try { if (capturedPointerId != null) canvas.releasePointerCapture(capturedPointerId); } catch (e) {}
    capturedPointerId = null;
    capturedButton = null;
    canvas.classList.remove('is-panning');
  }

  function onCancel(ev) {
    if (capturedPointerId != null && ev.pointerId !== capturedPointerId) return;
    cancelAction();
    draw();
  }

  function capturePointer(id, btn) {
    try { canvas.setPointerCapture(id); } catch (e) {}
    capturedPointerId = id;
    capturedButton = btn;
  }

  function onDown(ev) {
    closeAllModals();
    if (editing) closeEditor();
    if (action) return;

    const sx = ev.clientX;
    const sy = ev.clientY;
    const w = Core.toWorld(sx, sy, camera);

    if (spaceHeld || tool === 'hand' || ev.button === 1) {
      action = 'panning';
      drag = { sx, sy, camX: camera.x, camY: camera.y };
      capturePointer(ev.pointerId, ev.button);
      canvas.classList.add('is-panning');
      return;
    }
    if (ev.button !== 0) return;
    capturePointer(ev.pointerId, 0);

    if (tool === 'pen') {
      action = 'drawing';
      drag = { points: [[w.x, w.y]] };
      selection = new Set();
      selectedConn = null;
      draw();
      return;
    }

    if (tool === 'select') {
      if (selection.size === 1) {
        const se = elById([...selection][0]);
        if (se && se.type !== 'text' && !se.locked && onResizeHandle(se, w.x, w.y)) {
          action = 'resizing';
          drag = {
            id: se.id,
            sx: w.x,
            sy: w.y,
            ox: se.x,
            oy: se.y,
            ow: se.w,
            oh: se.h,
            origPoints: se.points ? se.points.map(p => [p[0], p[1]]) : null,
          };
          return;
        }
      }

      const hit = Core.topElementAt(elements, w.x, w.y, camera.zoom);
      if (hit) {
        selectedConn = null;
        if (ev.shiftKey) {
          if (selection.has(hit.id)) selection.delete(hit.id);
          else selection.add(hit.id);
        } else if (!selection.has(hit.id)) {
          selection = new Set([hit.id]);
        }
        action = 'moving';
        drag = { sx: w.x, sy: w.y, moved: false, orig: {} };
        for (const id of selection) {
          const e = elById(id);
          if (e && !e.locked) drag.orig[id] = { x: e.x, y: e.y };
        }
        // Moving a frame also moves elements completely inside it if only the frame was clicked
        if (hit.type === 'frame' && selection.size === 1 && !hit.locked) {
          for (const child of elements) {
            if (child.id !== hit.id && child.type !== 'frame' && !child.locked && Core.rectsIntersect(child, hit)) {
              const cx = child.x + child.w / 2;
              const cy = child.y + child.h / 2;
              if (cx >= hit.x && cx <= hit.x + hit.w && cy >= hit.y && cy <= hit.y + hit.h) {
                drag.orig[child.id] = { x: child.x, y: child.y };
              }
            }
          }
        }
        updateProps();
        draw();
        return;
      }

      const cn = Core.connectionAt(connections, elMap, w.x, w.y, camera.zoom);
      if (cn) {
        selectedConn = cn.id;
        selection = new Set();
        action = null;
        drag = null;
        updateProps();
        draw();
        return;
      }

      if (!ev.shiftKey) {
        selection = new Set();
        selectedConn = null;
      }
      action = 'rubberband';
      drag = { sx, sy, cx: sx, cy: sy, base: new Set(selection) };
      updateProps();
      draw();
      return;
    }

    if (tool === 'arrow') {
      const hit = Core.topElementAt(elements, w.x, w.y, camera.zoom);
      if (hit && hit.type !== 'pen') {
        action = 'connecting';
        drag = { fromId: hit.id, curX: w.x, curY: w.y };
        draw();
      }
      return;
    }

    if (tool === 'note' || tool === 'rect' || tool === 'diamond' || tool === 'ellipse' || tool === 'text' || tool === 'frame') {
      const px = workspace && workspace.snapToGrid ? Core.snapValue(w.x) : w.x;
      const py = workspace && workspace.snapToGrid ? Core.snapValue(w.y) : w.y;
      const e = makeElement(tool, px, py);
      if (tool === 'text') {
        elements.push(e);
        rebuildIndex();
        selection = new Set([e.id]);
        selectedConn = null;
        setTool('select');
        commit();
        openEditor(e);
        return;
      }
      e.w = 1;
      e.h = 1;
      elements.push(e);
      rebuildIndex();
      selection = new Set([e.id]);
      selectedConn = null;
      action = 'placing';
      drag = { id: e.id, sx: px, sy: py, type: tool };
      draw();
    }
  }

  function onMove(ev) {
    if (capturedPointerId != null && ev.pointerId !== capturedPointerId) return;
    const sx = ev.clientX;
    const sy = ev.clientY;
    const w = Core.toWorld(sx, sy, camera);

    if (action === 'panning') {
      camera.x = drag.camX + (sx - drag.sx);
      camera.y = drag.camY + (sy - drag.sy);
      scheduleSave();
      draw();
      return;
    }
    if (action === 'drawing') {
      const last = drag.points[drag.points.length - 1];
      if (!last || Math.hypot(w.x - last[0], w.y - last[1]) >= 2) {
        drag.points.push([w.x, w.y]);
        draw();
      }
      return;
    }
    if (action === 'moving') {
      let dx = w.x - drag.sx;
      let dy = w.y - drag.sy;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) drag.moved = true;

      const movingIds = Object.keys(drag.orig);
      if (movingIds.length > 0 && drag.moved) {
        const primary = elById(movingIds[0]);
        if (primary) {
          let candX = drag.orig[primary.id].x + dx;
          let candY = drag.orig[primary.id].y + dy;
          if (workspace && workspace.snapToGrid) {
            candX = Core.snapValue(candX);
            candY = Core.snapValue(candY);
            dx = candX - drag.orig[primary.id].x;
            dy = candY - drag.orig[primary.id].y;
            activeGuides = { x: null, y: null };
          } else if (!ev.altKey && movingIds.length === 1) {
            const others = elements.filter(o => !drag.orig[o.id] && o.type !== 'frame' && o.type !== 'pen');
            const res = Core.computeAlignGuides(
              { x: candX, y: candY, w: primary.w, h: primary.h },
              others,
              6 / camera.zoom
            );
            dx += res.dx;
            dy += res.dy;
            activeGuides = res.guides;
          } else {
            activeGuides = { x: null, y: null };
          }
        }
      }

      for (const id of movingIds) {
        const e = elById(id);
        const o = drag.orig[id];
        if (e && o) { e.x = o.x + dx; e.y = o.y + dy; }
      }
      draw();
      return;
    }
    if (action === 'resizing') {
      const e = elById(drag.id);
      if (e) {
        let nw = Math.max(Core.MIN_W, drag.ow + (w.x - drag.sx));
        let nh = Math.max(Core.MIN_H, drag.oh + (w.y - drag.sy));
        if (e.type === 'image' && !ev.shiftKey && drag.ow > 0 && drag.oh > 0) {
          nh = Math.max(Core.MIN_H, nw * (drag.oh / drag.ow));
        }
        if (workspace && workspace.snapToGrid) {
          nw = Math.max(Core.MIN_W, Core.snapValue(nw));
          nh = Math.max(Core.MIN_H, Core.snapValue(nh));
        }
        if (e.type === 'pen' && drag.origPoints) {
          const sxScale = nw / Math.max(1, drag.ow);
          const syScale = nh / Math.max(1, drag.oh);
          e.points = drag.origPoints.map(p => [p[0] * sxScale, p[1] * syScale]);
        }
        e.w = nw;
        e.h = nh;
        syncEditor();
      }
      draw();
      return;
    }
    if (action === 'placing') {
      const e = elById(drag.id);
      if (e) {
        const tx = workspace && workspace.snapToGrid ? Core.snapValue(w.x) : w.x;
        const ty = workspace && workspace.snapToGrid ? Core.snapValue(w.y) : w.y;
        e.x = Math.min(drag.sx, tx);
        e.y = Math.min(drag.sy, ty);
        e.w = Math.abs(tx - drag.sx);
        e.h = Math.abs(ty - drag.sy);
      }
      draw();
      return;
    }
    if (action === 'rubberband') {
      drag.cx = sx;
      drag.cy = sy;
      const a = Core.toWorld(Math.min(drag.sx, sx), Math.min(drag.sy, sy), camera);
      const b = Core.toWorld(Math.max(drag.sx, sx), Math.max(drag.sy, sy), camera);
      const r = { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
      const sel = new Set(drag.base);
      for (const e of elements) {
        if (Core.rectsIntersect(r, e)) sel.add(e.id);
      }
      selection = sel;
      updateProps();
      draw();
      return;
    }
    if (action === 'connecting') {
      drag.curX = w.x;
      drag.curY = w.y;
      const t = Core.topElementAt(elements, w.x, w.y, camera.zoom);
      hoverConnectTarget = (t && t.id !== drag.fromId && t.type !== 'pen') ? t.id : null;
      draw();
      return;
    }

    if (tool === 'select' && selection.size === 1) {
      const e = elById([...selection][0]);
      canvas.style.cursor = (e && e.type !== 'text' && !e.locked && onResizeHandle(e, w.x, w.y)) ? 'nwse-resize' : '';
    } else if (canvas.style.cursor) {
      canvas.style.cursor = '';
    }
  }

  function onUp(ev) {
    if (capturedPointerId != null && ev.pointerId !== capturedPointerId) return;
    if (action && capturedButton != null && ev.pointerType === 'mouse' && ev.button !== capturedButton) return;
    try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
    capturedPointerId = null;
    capturedButton = null;
    canvas.classList.remove('is-panning');
    activeGuides = { x: null, y: null };

    if (action === 'panning') { action = null; drag = null; scheduleSave(); return; }
    if (action === 'drawing') {
      const norm = Core.normalizePenPoints(drag.points, 1.2 / camera.zoom);
      const el = {
        id: Core.uid('pen'),
        type: 'pen',
        x: norm.x,
        y: norm.y,
        w: norm.w,
        h: norm.h,
        text: '',
        color: penColor,
        strokeWidth: penHighlighter ? Math.max(12, penWidth * 3) : penWidth,
        opacity: penHighlighter ? 0.42 : 1,
        points: norm.points,
      };
      elements.push(el);
      rebuildIndex();
      action = null;
      drag = null;
      commit();
      return;
    }
    if (action === 'moving') {
      if (drag.moved) commit();
      else { updateProps(); draw(); }
      action = null;
      drag = null;
      return;
    }
    if (action === 'resizing') { commit(); action = null; drag = null; return; }
    if (action === 'placing') {
      const e = elById(drag.id);
      if (e) {
        if (e.w < Core.MIN_W || e.h < Core.MIN_H) {
          const s = defaultSize(e.type);
          e.w = s.w;
          e.h = s.h;
          e.x = drag.sx - s.w / 2;
          e.y = drag.sy - s.h / 2;
          if (workspace && workspace.snapToGrid) {
            e.x = Core.snapValue(e.x);
            e.y = Core.snapValue(e.y);
          }
        }
        setTool('select');
        selection = new Set([e.id]);
        commit();
        if (e.type === 'note' || e.type === 'frame') openEditor(e);
      }
      action = null;
      drag = null;
      return;
    }
    if (action === 'rubberband') { action = null; drag = null; updateProps(); draw(); return; }
    if (action === 'connecting') {
      if (hoverConnectTarget && hoverConnectTarget !== drag.fromId) {
        const exists = connections.some(c => c.from === drag.fromId && c.to === hoverConnectTarget);
        if (!exists) {
          connections.push({ id: Core.uid('c'), from: drag.fromId, to: hoverConnectTarget });
          commit();
        }
      }
      hoverConnectTarget = null;
      action = null;
      drag = null;
      draw();
    }
  }

  function onDblClick(ev) {
    const w = Core.toWorld(ev.clientX, ev.clientY, camera);
    const hit = Core.topElementAt(elements, w.x, w.y, camera.zoom);
    if (hit) {
      if (hit.type === 'pen' || hit.type === 'image') return;
      selection = new Set([hit.id]);
      selectedConn = null;
      updateProps();
      openEditor(hit);
      return;
    }
    const cn = Core.connectionAt(connections, elMap, w.x, w.y, camera.zoom);
    if (cn) {
      selectedConn = cn.id;
      selection = new Set();
      editArrowLabel(cn);
      return;
    }
    if (tool === 'select') {
      const e = makeElement('note', w.x - 92, w.y - 67);
      elements.push(e);
      rebuildIndex();
      selection = new Set([e.id]);
      commit();
      openEditor(e);
    }
  }

  function editArrowLabel(cn) {
    const next = window.prompt(tr('promptArrowLabel'), cn.label || '');
    if (next === null) return;
    cn.label = next.trim() || undefined;
    if (!cn.label) delete cn.label;
    commit();
  }

  function onResizeHandle(e, px, py) {
    const hs = (HANDLE + 4) / camera.zoom;
    return Math.abs(px - (e.x + e.w)) <= hs && Math.abs(py - (e.y + e.h)) <= hs;
  }

  // ---------- Zoom / Wheel / Fit ----------
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      zoomAt(ev.clientX, ev.clientY, Math.exp(-ev.deltaY * 0.0015));
    } else {
      camera.x -= ev.deltaX;
      camera.y -= ev.deltaY;
      scheduleSave();
      draw();
    }
  }, { passive: false });

  function zoomAt(sx, sy, factor) {
    const before = Core.toWorld(sx, sy, camera);
    camera.zoom = Core.clampZoom(camera.zoom * factor);
    camera.x = sx - before.x * camera.zoom;
    camera.y = sy - before.y * camera.zoom;
    updateZoomLabel();
    scheduleSave();
    draw();
  }

  function zoomButton(factor) {
    zoomAt(viewW / 2, viewH / 2, factor);
  }

  function fitToContent() {
    const b = Core.computeBoardBounds(elements);
    if (!b) {
      camera = { x: viewW / 2, y: viewH / 2, zoom: 1 };
      updateZoomLabel();
      scheduleSave();
      draw();
      return;
    }
    const pad = 84;
    const z = Core.clampZoom(Math.min((viewW - pad * 2) / (b.width || 1), (viewH - pad * 2) / (b.height || 1)));
    camera.zoom = Math.min(z, 1.4);
    camera.x = (viewW - b.width * camera.zoom) / 2 - b.minX * camera.zoom;
    camera.y = (viewH - b.height * camera.zoom) / 2 - b.minY * camera.zoom;
    updateZoomLabel();
    scheduleSave();
    draw();
  }

  function panToElement(e) {
    if (!e) return;
    const c = Core.center(e);
    camera.x = viewW / 2 - c.x * camera.zoom;
    camera.y = viewH / 2 - c.y * camera.zoom;
    selection = new Set([e.id]);
    selectedConn = null;
    updateProps();
    scheduleSave();
    draw();
  }

  // ---------- Drag-Drop & Clipboard Paste ----------
  canvas.addEventListener('dragover', (ev) => { ev.preventDefault(); });
  canvas.addEventListener('drop', (ev) => {
    ev.preventDefault();
    const files = ev.dataTransfer && ev.dataTransfer.files;
    if (!files || !files.length) return;
    const w = Core.toWorld(ev.clientX, ev.clientY, camera);
    for (const f of files) {
      if (f.type && f.type.startsWith('image/')) {
        insertImageFile(f, w.x, w.y);
      } else if (/\.json$/i.test(f.name)) {
        importJSONFile(f);
        break;
      }
    }
  });

  window.addEventListener('paste', (ev) => {
    if (editing || document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;
    const cd = ev.clipboardData;
    if (!cd) return;
    if (cd.items) {
      for (const item of cd.items) {
        if (item.type && item.type.startsWith('image/')) {
          ev.preventDefault();
          insertImageFile(item.getAsFile());
          return;
        }
      }
    }
    const text = cd.getData('text/plain');
    if (text && /^\s*(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im.test(text)) {
      ev.preventDefault();
      importMermaidText(text);
      return;
    }
    if (clipboard && clipboard.elements.length) {
      ev.preventDefault();
      pasteClipboard();
      return;
    }
    if (text && text.trim()) {
      ev.preventDefault();
      const centerW = Core.toWorld(viewW / 2, viewH / 2, camera);
      const n = makeElement('note', centerW.x - 95, centerW.y - 70);
      n.text = text.trim();
      elements.push(n);
      rebuildIndex();
      selection = new Set([n.id]);
      commit();
    }
  });

  // ---------- Keyboard ----------
  window.addEventListener('keydown', (ev) => {
    const helpPanel = document.getElementById('helpPanel');
    const searchBar = document.getElementById('searchBar');
    if (ev.key === 'Escape') {
      closeAllModals();
      if (helpPanel && !helpPanel.hidden) {
        helpPanel.hidden = true;
        document.getElementById('helpBtn').setAttribute('aria-expanded', 'false');
        return;
      }
      if (searchBar && !searchBar.hidden) {
        searchBar.hidden = true;
        canvas.focus();
        return;
      }
      if (zenMode) {
        toggleZenMode(false);
        return;
      }
    }

    if (editing) return;
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;

    const meta = ev.metaKey || ev.ctrlKey;
    const k = ev.key.toLowerCase();

    if (meta && k === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); return; }
    if (meta && k === 'y') { ev.preventDefault(); redo(); return; }
    if (meta && k === 'a') {
      ev.preventDefault();
      selection = new Set(elements.map(e => e.id));
      selectedConn = null;
      updateProps();
      draw();
      return;
    }
    if (meta && k === 'd') { ev.preventDefault(); duplicateSelected(); return; }
    if (meta && k === 'c') { if (selection.size) { ev.preventDefault(); copySelection(); } return; }
    if (meta && k === 'x') { if (selection.size) { ev.preventDefault(); copySelection(); deleteSelected(); } return; }
    if (meta && k === 'l') { ev.preventDefault(); toggleLock(); return; }
    if (meta && k === 'f') { ev.preventDefault(); openSearch(); return; }

    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); deleteSelected(); return; }
    if (ev.key === 'Escape') {
      if (action) cancelAction();
      else { selection = new Set(); selectedConn = null; }
      updateProps();
      draw();
      return;
    }
    if (ev.code === 'Space' && !spaceHeld) {
      if (ae && ae.tagName === 'BUTTON') return;
      spaceHeld = true;
      canvas.classList.add('is-pan');
      ev.preventDefault();
      return;
    }
    if (meta || ev.altKey) return;

    if (ev.shiftKey && k === 'f') { ev.preventDefault(); toggleZenMode(); return; }
    if (ev.shiftKey && (ev.key === '!' || ev.key === '1')) { ev.preventDefault(); fitToContent(); return; }
    if (ev.key === ']') { ev.preventDefault(); reorderSelection('front'); return; }
    if (ev.key === '[') { ev.preventDefault(); reorderSelection('back'); return; }

    const map = { v: 'select', h: 'hand', n: 'note', r: 'rect', d: 'diamond', o: 'ellipse', t: 'text', p: 'pen', f: 'frame', a: 'arrow' };
    if (map[k]) { setTool(map[k]); return; }
    if (k === 'i') { document.getElementById('imageFile').click(); return; }
    if (k === 'g') { toggleSnapGrid(); return; }
    if (k === 'm') { toggleMinimap(); return; }
  });

  window.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') {
      spaceHeld = false;
      canvas.classList.remove('is-pan');
    }
  });

  // ---------- History / Persistence / Multi-Board ----------
  function stripEditing(k, v) { return k === '_editing' ? undefined : v; }

  function snapshot() {
    return JSON.stringify({ elements, connections }, stripEditing);
  }

  function restore(snap) {
    const d = JSON.parse(snap);
    elements = d.elements || [];
    connections = d.connections || [];
    for (const e of elements) delete e._editing;
    rebuildIndex();
    selection = new Set();
    selectedConn = null;
  }

  function pushHistory() {
    const s = snapshot();
    if (history[histIndex] === s) { updateUndoButtons(); return; }
    history = history.slice(0, histIndex + 1);
    history.push(s);
    if (history.length > 80) history.shift();
    histIndex = history.length - 1;
    updateUndoButtons();
  }

  function commit() {
    pushHistory();
    scheduleSave();
    updateProps();
    draw();
  }

  function undo() {
    if (histIndex <= 0) return;
    histIndex--;
    restore(history[histIndex]);
    scheduleSave();
    updateProps();
    updateUndoButtons();
    draw();
  }

  function redo() {
    if (histIndex >= history.length - 1) return;
    histIndex++;
    restore(history[histIndex]);
    scheduleSave();
    updateProps();
    updateUndoButtons();
    draw();
  }

  function updateUndoButtons() {
    document.getElementById('btnUndo').disabled = histIndex <= 0;
    document.getElementById('btnRedo').disabled = histIndex >= history.length - 1;
  }

  function syncActiveBoardToWorkspace() {
    const b = activeBoard();
    if (!b) return;
    b.elements = elements;
    b.connections = connections;
    b.camera = camera;
    b.updatedAt = Date.now();
  }

  function scheduleSave() {
    setSaved(false);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  }

  function saveNow() {
    try {
      syncActiveBoardToWorkspace();
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace, stripEditing));
      setSaved(true);
    } catch (e) {
      setSaved('error');
    }
  }

  function setSaved(state) {
    const dot = document.getElementById('savedDot');
    const txt = document.getElementById('savedText');
    if (txt) {
      txt.textContent = state === true ? tr('saved') : state === 'error' ? tr('saveFailed') : tr('saving');
    }
    if (dot) dot.classList.toggle('dirty', state !== true);
  }

  function loadWorkspace() {
    const defaultLoc = I18n.detectLocale(navigator);
    try {
      const rawWs = localStorage.getItem(WORKSPACE_KEY);
      if (rawWs) {
        workspace = Core.sanitizeWorkspace(JSON.parse(rawWs), defaultLoc);
      } else {
        const legacyRaw = localStorage.getItem(LEGACY_KEY);
        workspace = Core.createWorkspace(legacyRaw ? JSON.parse(legacyRaw) : null, defaultLoc);
      }
    } catch (e) {
      workspace = Core.createWorkspace(null, defaultLoc);
    }
    activateBoard(workspace.activeId, true);
  }

  function activateBoard(boardId, skipSavePrev) {
    if (!skipSavePrev) syncActiveBoardToWorkspace();
    const target = workspace.boards.find(b => b.id === boardId) || workspace.boards[0];
    workspace.activeId = target.id;
    elements = Core.sanitizeElements(target.elements);
    connections = Core.sanitizeConnections(target.connections, elements);
    camera = Core.sanitizeCamera(target.camera);
    rebuildIndex();
    selection = new Set();
    selectedConn = null;
    history = [snapshot()];
    histIndex = 0;
    updateUndoButtons();
    updateZoomLabel();
    renderBoardSelector();
    draw();
  }

  function createNewBoard(name, templateId) {
    syncActiveBoardToWorkspace();
    const tpl = Core.getTemplateData(templateId || 'blank', locale());
    const id = Core.uid('board');
    const board = {
      id,
      name: (name && name.trim()) || (tr('newBoardPrefix') + (workspace.boards.length + 1)),
      updatedAt: Date.now(),
      elements: tpl.elements,
      connections: tpl.connections,
      camera: { x: 0, y: 0, zoom: 1 },
    };
    workspace.boards.push(board);
    activateBoard(id, true);
    fitToContent();
    saveNow();
  }

  function renameCurrentBoard() {
    const b = activeBoard();
    if (!b) return;
    const next = window.prompt(tr('promptRenameBoard'), b.name);
    if (!next || !next.trim()) return;
    b.name = next.trim().slice(0, 80);
    renderBoardSelector();
    saveNow();
  }

  function duplicateCurrentBoard() {
    const b = activeBoard();
    if (!b) return;
    syncActiveBoardToWorkspace();
    const id = Core.uid('board');
    const cloned = {
      id,
      name: (b.name + tr('copySuffix')).slice(0, 80),
      updatedAt: Date.now(),
      elements: elements.map(cloneElementClean),
      connections: connections.map(c => Object.assign({}, c)),
      camera: Object.assign({}, camera),
    };
    workspace.boards.push(cloned);
    activateBoard(id, true);
    saveNow();
  }

  function deleteCurrentBoard() {
    if (workspace.boards.length <= 1) {
      showToast(tr('minBoardsNotice'), true);
      return;
    }
    const b = activeBoard();
    if (!b || !confirm(tr('confirmDeleteBoard', { name: b.name }))) return;
    workspace.boards = workspace.boards.filter(x => x.id !== b.id);
    activateBoard(workspace.boards[0].id, true);
    saveNow();
  }

  // ---------- Import / Export ----------
  function exportJSON() {
    const b = activeBoard();
    const data = JSON.stringify({
      app: 'offline-whiteboard',
      version: 2,
      name: b ? b.name : 'Whiteboard',
      elements,
      connections,
    }, stripEditing, 2);
    const fname = ((b && b.name) || 'whiteboard').replace(/[<>:"/\\|?*]+/g, '_') + '.json';
    download(new Blob([data], { type: 'application/json' }), fname);
  }

  function exportSVG() {
    if (elements.length === 0) { showToast(tr('emptyBoardNotice'), true); return; }
    const b = activeBoard();
    const svg = Core.exportBoardToSvg({ elements, connections }, {
      theme: activeTheme().id,
      grid: workspace.gridMode !== 'none',
    });
    const fname = ((b && b.name) || 'whiteboard').replace(/[<>:"/\\|?*]+/g, '_') + '.svg';
    download(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), fname);
  }

  function exportMermaidFile() {
    if (elements.length === 0) { showToast(tr('emptyBoardNotice'), true); return; }
    const b = activeBoard();
    const mmd = Core.exportBoardToMermaid({ elements, connections });
    const fname = ((b && b.name) || 'whiteboard').replace(/[<>:"/\\|?*]+/g, '_') + '.mmd';
    download(new Blob([mmd], { type: 'text/markdown;charset=utf-8' }), fname);
  }

  function exportMarkdownFile() {
    if (elements.length === 0) { showToast(tr('emptyBoardNotice'), true); return; }
    const b = activeBoard();
    const md = Core.exportBoardToMarkdown({ name: b ? b.name : 'Whiteboard', elements, connections });
    const fname = ((b && b.name) || 'whiteboard').replace(/[<>:"/\\|?*]+/g, '_') + '.md';
    download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), fname);
  }

  function renderPngCanvas(callback) {
    if (elements.length === 0) { showToast(tr('emptyBoardNotice'), true); return; }
    const b = Core.computeBoardBounds(elements);
    if (!b) return;
    const pad = 48;
    const minX = b.minX - pad;
    const minY = b.minY - pad;
    const w = b.width + pad * 2;
    const h = b.height + pad * 2;
    const MAX_SIDE = 16384;
    const MAX_AREA = MAX_SIDE * MAX_SIDE;
    let scale = 2;
    while (scale > 0.25 && (w * scale > MAX_SIDE || h * scale > MAX_SIDE || (w * scale) * (h * scale) > MAX_AREA)) {
      scale -= 0.25;
    }
    if (w * scale > MAX_SIDE || h * scale > MAX_SIDE) {
      showToast('Board too large for PNG export.', true);
      return;
    }
    const theme = activeTheme();
    const off = document.createElement('canvas');
    off.width = Math.ceil(w * scale);
    off.height = Math.ceil(h * scale);
    const oc = off.getContext('2d');
    oc.fillStyle = theme.exportBg;
    oc.fillRect(0, 0, off.width, off.height);
    oc.setTransform(scale, 0, 0, scale, -minX * scale, -minY * scale);
    for (const e of elements) if (e.type === 'frame') drawElement(oc, e, theme);
    drawConnections(oc, theme, null);
    for (const e of elements) if (e.type !== 'frame') drawElement(oc, e, theme);
    off.toBlob(callback, 'image/png');
  }

  function exportPNG() {
    renderPngCanvas((blob) => {
      if (!blob) { showToast('Could not generate PNG.', true); return; }
      const b = activeBoard();
      const fname = ((b && b.name) || 'whiteboard').replace(/[<>:"/\\|?*]+/g, '_') + '.png';
      download(blob, fname);
    });
  }

  function copyPNG() {
    renderPngCanvas(async (blob) => {
      if (!blob) return;
      try {
        if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          showToast(tr('copiedPngNotice'));
          return;
        }
      } catch (e) {}
      showToast(tr('copyPngFailNotice'));
      download(blob, 'whiteboard.png');
    });
  }

  function importJSONFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(reader.result);
        const els = Core.sanitizeElements(d.elements);
        if (els.length === 0) throw new Error('file has no valid elements');
        elements = els;
        connections = Core.sanitizeConnections(d.connections, elements);
        rebuildIndex();
        selection = new Set();
        selectedConn = null;
        history = [];
        histIndex = -1;
        pushHistory();
        saveNow();
        fitToContent();
        showToast(tr('importedCountNotice', { count: els.length }));
      } catch (err) {
        showToast(tr('invalidFileNotice', { msg: err.message }), true);
      }
    };
    reader.readAsText(file);
  }

  function importMermaidText(source) {
    const parsed = Core.parseMermaidFlowchart(source);
    if (!parsed.elements.length) {
      showToast(tr('mermaidEmptyErr'), true);
      return false;
    }
    const viewCenter = Core.toWorld(viewW / 2, viewH / 2, camera);
    const b = Core.computeBoardBounds(parsed.elements) || { minX: 0, minY: 0, width: 0, height: 0 };
    const dx = viewCenter.x - (b.minX + b.width / 2);
    const dy = viewCenter.y - (b.minY + b.height / 2);
    for (const e of parsed.elements) {
      e.x = Math.round(e.x + dx);
      e.y = Math.round(e.y + dy);
    }
    elements.push(...parsed.elements);
    connections.push(...parsed.connections);
    rebuildIndex();
    selection = new Set(parsed.elements.map(e => e.id));
    selectedConn = null;
    commit();
    fitToContent();
    showToast(tr('importedCountNotice', { count: parsed.elements.length }));
    return true;
  }

  function download(blob, name) {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Search ----------
  function openSearch() {
    const bar = document.getElementById('searchBar');
    const inp = document.getElementById('searchInput');
    bar.hidden = false;
    inp.focus();
    inp.select();
    runSearch();
  }

  function runSearch() {
    const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
    const label = document.getElementById('searchCount');
    if (!q) {
      searchMatches = [];
      searchCursor = 0;
      label.textContent = '';
      return;
    }
    searchMatches = [];
    for (const e of elements) {
      if ((e.text || '').toLowerCase().includes(q)) searchMatches.push({ kind: 'el', item: e });
    }
    for (const c of connections) {
      if ((c.label || '').toLowerCase().includes(q)) searchMatches.push({ kind: 'conn', item: c });
    }
    searchCursor = 0;
    if (searchMatches.length === 0) {
      label.textContent = tr('searchNoMatch');
    } else {
      focusSearchResult(0);
    }
  }

  function focusSearchResult(idx) {
    if (!searchMatches.length) return;
    searchCursor = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
    document.getElementById('searchCount').textContent = tr('searchCount', { idx: searchCursor + 1, total: searchMatches.length });
    const hit = searchMatches[searchCursor];
    if (hit.kind === 'el') {
      panToElement(hit.item);
    } else {
      const a = elById(hit.item.from);
      if (a) panToElement(a);
      selectedConn = hit.item.id;
      selection = new Set();
      updateProps();
      draw();
    }
  }

  // ---------- UI Updates ----------
  function setTool(t) {
    tool = t;
    document.querySelectorAll('.tool').forEach(b => {
      const on = b.dataset.tool === t;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    canvas.classList.toggle('is-create', ['note', 'rect', 'diamond', 'ellipse', 'text', 'frame'].includes(t));
    canvas.classList.toggle('is-pan', t === 'hand');
    canvas.classList.toggle('is-connect', t === 'arrow');
    canvas.classList.toggle('is-pen', t === 'pen');
    updateProps();
  }

  function toggleSnapGrid() {
    workspace.snapToGrid = !workspace.snapToGrid;
    document.getElementById('btnSnap').classList.toggle('active', workspace.snapToGrid);
    saveNow();
  }

  function toggleMinimap() {
    workspace.showMinimap = !workspace.showMinimap;
    document.getElementById('btnMinimap').classList.toggle('active', workspace.showMinimap);
    document.getElementById('minimapPanel').hidden = !workspace.showMinimap;
    saveNow();
    draw();
  }

  function toggleZenMode(force) {
    zenMode = typeof force === 'boolean' ? force : !zenMode;
    document.body.classList.toggle('zen-mode', zenMode);
    document.getElementById('zenExitBtn').hidden = !zenMode;
    draw();
  }

  function setTheme(themeId) {
    workspace.theme = themeId;
    Themes.applyTheme(document, themeId);
    document.querySelectorAll('[data-theme-opt]').forEach(b => {
      b.classList.toggle('active', b.dataset.themeOpt === themeId);
    });
    saveNow();
    draw();
  }

  function setGridMode(mode) {
    workspace.gridMode = mode;
    document.querySelectorAll('[data-grid-opt]').forEach(b => {
      b.classList.toggle('active', b.dataset.gridOpt === mode);
    });
    saveNow();
    draw();
  }

  function renderBoardSelector() {
    const sel = document.getElementById('boardSelect');
    if (!sel || !workspace) return;
    sel.innerHTML = '';
    for (const b of workspace.boards) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.name;
      if (b.id === workspace.activeId) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  function updateProps() {
    const props = document.getElementById('props');
    if (action === 'placing' || action === 'rubberband' || action === 'connecting' || action === 'resizing' || action === 'drawing') {
      props.hidden = true;
      return;
    }
    const ids = [...selection];
    const editable = ids.map(elById).filter(Boolean);
    const colorable = editable.filter(e => e.type !== 'text' && e.type !== 'image');
    const textCapable = editable.filter(e => e.type !== 'pen' && e.type !== 'image');
    const strokeCapable = editable.filter(e => e.type === 'rect' || e.type === 'diamond' || e.type === 'ellipse' || e.type === 'pen');
    const isPenMode = tool === 'pen' && editable.length === 0 && !selectedConn;
    const show = editable.length > 0 || !!selectedConn || isPenMode;
    props.hidden = !show;
    if (!show) return;

    const swatchWrap = document.getElementById('swatches');
    const showColor = colorable.length > 0 || !!selectedConn || isPenMode;
    swatchWrap.style.display = showColor ? 'flex' : 'none';
    document.getElementById('vsepColor').style.display = showColor ? '' : 'none';
    document.getElementById('fontGrp').style.display = textCapable.length > 0 ? 'flex' : 'none';
    document.getElementById('penGrp').style.display = (isPenMode || editable.some(e => e.type === 'pen')) ? 'flex' : 'none';
    document.getElementById('arrowGrp').style.display = selectedConn ? 'flex' : 'none';
    document.getElementById('alignGrp').style.display = editable.length >= 2 ? 'flex' : 'none';
    document.getElementById('objActionsGrp').style.display = editable.length > 0 ? 'flex' : 'none';
    document.getElementById('btnDash').style.display = (strokeCapable.length > 0 || selectedConn) ? '' : 'none';
    document.getElementById('btnDelete').style.display = (editable.length > 0 || selectedConn) ? '' : 'none';

    const lockedAny = editable.some(e => e.locked);
    document.getElementById('btnLock').classList.toggle('active', lockedAny);

    if (selectedConn) {
      const cn = connections.find(c => c.id === selectedConn);
      document.getElementById('btnBidir').classList.toggle('active', !!(cn && cn.bidirectional));
      document.getElementById('btnCurved').classList.toggle('active', !!(cn && cn.curved));
      document.getElementById('btnDash').classList.toggle('active', !!(cn && cn.dashed));
    } else {
      document.getElementById('btnDash').classList.toggle('active', strokeCapable.some(e => e.dashed));
    }
    document.getElementById('btnHighlighter').classList.toggle('active', penHighlighter);

    const pw = props.offsetWidth || 280;
    if (editable.length > 0) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity;
      for (const e of editable) {
        minX = Math.min(minX, e.x);
        minY = Math.min(minY, e.y);
        maxX = Math.max(maxX, e.x + e.w);
      }
      const cx = ((minX + maxX) / 2) * camera.zoom + camera.x;
      const top = minY * camera.zoom + camera.y;
      props.style.left = Math.max(8, Math.min(viewW - pw - 8, cx - pw / 2)) + 'px';
      props.style.top = Math.max(70, top - 56) + 'px';
    } else {
      props.style.left = Math.max(8, (viewW - pw) / 2) + 'px';
      props.style.top = '70px';
    }

    const activeFill = isPenMode
      ? penColor.toLowerCase()
      : (colorable.length === 1 ? (colorable[0].color || '').toLowerCase() : '');
    document.querySelectorAll('#props .swatch').forEach(s => {
      s.classList.toggle('sel', !!activeFill && s.dataset.fill.toLowerCase() === activeFill);
    });
  }

  function updateZoomLabel() {
    document.getElementById('zoomLabel').textContent = Math.round(camera.zoom * 100) + '%';
  }

  function applyI18n() {
    const mod = modKeyLabel();
    document.title = tr('appTitle');
    document.documentElement.lang = locale();
    document.querySelectorAll('[data-i18n]').forEach(el => {
      el.textContent = tr(el.dataset.i18n, { mod });
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      el.title = tr(el.dataset.i18nTitle, { mod });
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      el.placeholder = tr(el.dataset.i18nPlaceholder, { mod });
    });
    setSaved(true);
    // Refresh color swatch titles
    document.querySelectorAll('#props .swatch').forEach(s => {
      const c = Core.COLORS.find(x => x.fill === s.dataset.fill);
      if (c) s.title = tr(c.key);
    });
  }

  // ---------- Build Swatches & Wire Event Handlers ----------
  function initUI() {
    const swatchWrap = document.getElementById('swatches');
    swatchWrap.innerHTML = '';
    Core.COLORS.forEach(c => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.background = c.fill;
      b.title = tr(c.key);
      b.setAttribute('aria-label', c.name);
      b.dataset.fill = c.fill;
      b.addEventListener('click', () => {
        if (tool === 'pen' && selection.size === 0) {
          penColor = c.fill === '#FFFFFF' ? '#18181B' : c.fill;
          updateProps();
        } else {
          setColor(c.fill);
        }
      });
      swatchWrap.appendChild(b);
    });

    document.querySelectorAll('.tool').forEach(b => {
      b.addEventListener('click', () => {
        if (b.dataset.tool === 'image') {
          document.getElementById('imageFile').click();
          return;
        }
        setTool(b.dataset.tool);
      });
    });

    // Dropdown toggles
    function wireDropdown(btnId, menuId) {
      const btn = document.getElementById(btnId);
      const menu = document.getElementById(menuId);
      if (!btn || !menu) return;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const wasHidden = menu.hidden;
        closeAllModals();
        menu.hidden = !wasHidden;
      });
    }
    wireDropdown('btnExportMenu', 'exportMenu');
    wireDropdown('btnImportMenu', 'importMenu');
    wireDropdown('btnThemeMenu', 'themeMenu');
    wireDropdown('btnBoardMenu', 'boardMenu');

    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.dropdown') && !ev.target.closest('.modal-card')) {
        document.querySelectorAll('.dropdown-menu').forEach(d => { d.hidden = true; });
      }
    });

    document.getElementById('boardSelect').addEventListener('change', (ev) => {
      activateBoard(ev.target.value, false);
      saveNow();
    });
    document.getElementById('btnNewBoard').onclick = () => {
      closeAllModals();
      document.getElementById('newBoardName').value = tr('newBoardPrefix') + (workspace.boards.length + 1);
      openModal('newBoardModal');
      document.getElementById('newBoardName').focus();
    };
    document.getElementById('btnConfirmNewBoard').onclick = () => {
      const name = document.getElementById('newBoardName').value;
      const tpl = document.getElementById('newBoardTemplate').value;
      closeAllModals();
      createNewBoard(name, tpl);
    };
    document.getElementById('btnRenameBoard').onclick = () => { closeAllModals(); renameCurrentBoard(); };
    document.getElementById('btnDupBoard').onclick = () => { closeAllModals(); duplicateCurrentBoard(); };
    document.getElementById('btnDelBoard').onclick = () => { closeAllModals(); deleteCurrentBoard(); };

    document.getElementById('btnUndo').onclick = undo;
    document.getElementById('btnRedo').onclick = redo;
    document.getElementById('btnSearch').onclick = openSearch;
    document.getElementById('searchInput').addEventListener('input', runSearch);
    document.getElementById('searchInput').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); focusSearchResult(searchCursor + (ev.shiftKey ? -1 : 1)); }
      if (ev.key === 'Escape') { document.getElementById('searchBar').hidden = true; canvas.focus(); }
    });
    document.getElementById('btnSearchNext').onclick = () => focusSearchResult(searchCursor + 1);
    document.getElementById('btnSearchPrev').onclick = () => focusSearchResult(searchCursor - 1);
    document.getElementById('btnSearchClose').onclick = () => { document.getElementById('searchBar').hidden = true; canvas.focus(); };

    document.getElementById('btnSnap').onclick = toggleSnapGrid;
    document.getElementById('btnMinimap').onclick = toggleMinimap;
    document.getElementById('btnZen').onclick = () => toggleZenMode(true);
    document.getElementById('zenExitBtn').onclick = () => toggleZenMode(false);

    document.getElementById('btnLang').onclick = () => {
      workspace.locale = locale() === 'zh-CN' ? 'en' : 'zh-CN';
      applyI18n();
      saveNow();
    };

    document.querySelectorAll('[data-theme-opt]').forEach(b => {
      b.addEventListener('click', () => { setTheme(b.dataset.themeOpt); closeAllModals(); });
    });
    document.querySelectorAll('[data-grid-opt]').forEach(b => {
      b.addEventListener('click', () => { setGridMode(b.dataset.gridOpt); closeAllModals(); });
    });

    document.getElementById('actExportPng').onclick = () => { closeAllModals(); exportPNG(); };
    document.getElementById('actCopyPng').onclick = () => { closeAllModals(); copyPNG(); };
    document.getElementById('actExportSvg').onclick = () => { closeAllModals(); exportSVG(); };
    document.getElementById('actExportJson').onclick = () => { closeAllModals(); exportJSON(); };
    document.getElementById('actExportMermaid').onclick = () => { closeAllModals(); exportMermaidFile(); };
    document.getElementById('actExportMd').onclick = () => { closeAllModals(); exportMarkdownFile(); };

    document.getElementById('actImportJson').onclick = () => { closeAllModals(); document.getElementById('importFile').click(); };
    document.getElementById('actImportImage').onclick = () => { closeAllModals(); document.getElementById('imageFile').click(); };
    document.getElementById('actImportMermaid').onclick = () => {
      closeAllModals();
      openModal('mermaidModal');
      document.getElementById('mermaidInput').focus();
    };

    document.getElementById('btnMermaidSample').onclick = () => {
      document.getElementById('mermaidInput').value = locale() === 'zh-CN'
        ? 'flowchart TD\n  A([开始创作]) --> B[导入双语字幕或封面]\n  B --> C{画幅比例?}\n  C -->|16:9 横屏| D[MV 分镜导出]\n  C -->|9:16 竖屏| E[短视频卡片]\n  D --> F((完成发布))\n  E --> F'
        : 'flowchart TD\n  A([Start]) --> B[Draft Outline]\n  B --> C{Ready?}\n  C -->|Yes| D[Export SVG]\n  C -->|No| B\n  D --> E((Done))';
    };
    document.getElementById('btnConfirmMermaid').onclick = () => {
      const src = document.getElementById('mermaidInput').value;
      if (importMermaidText(src)) closeAllModals();
    };

    document.querySelectorAll('[data-close-modal]').forEach(b => {
      b.addEventListener('click', closeAllModals);
    });

    document.getElementById('importFile').onchange = (ev) => {
      const f = ev.target.files[0];
      ev.target.value = '';
      if (f) importJSONFile(f);
    };
    document.getElementById('imageFile').onchange = (ev) => {
      const f = ev.target.files[0];
      ev.target.value = '';
      if (f) insertImageFile(f);
    };

    document.getElementById('btnClear').onclick = () => {
      if (elements.length === 0 && connections.length === 0) return;
      if (confirm(tr('confirmClear', { mod: modKeyLabel() }))) {
        elements = [];
        connections = [];
        rebuildIndex();
        selection = new Set();
        selectedConn = null;
        commit();
      }
    };

    // Popover buttons
    document.getElementById('btnDelete').onclick = deleteSelected;
    document.getElementById('btnFontUp').onclick = () => setFontSize(2);
    document.getElementById('btnFontDn').onclick = () => setFontSize(-2);
    document.getElementById('btnDash').onclick = toggleDashed;
    document.getElementById('btnLock').onclick = toggleLock;
    document.getElementById('btnLayerFront').onclick = () => reorderSelection('front');
    document.getElementById('btnLayerBack').onclick = () => reorderSelection('back');
    document.getElementById('btnBidir').onclick = () => {
      const cn = connections.find(c => c.id === selectedConn);
      if (cn) { cn.bidirectional = !cn.bidirectional; commit(); }
    };
    document.getElementById('btnCurved').onclick = () => {
      const cn = connections.find(c => c.id === selectedConn);
      if (cn) { cn.curved = !cn.curved; commit(); }
    };
    document.getElementById('btnArrowLabel').onclick = () => {
      const cn = connections.find(c => c.id === selectedConn);
      if (cn) editArrowLabel(cn);
    };
    document.getElementById('btnHighlighter').onclick = () => {
      penHighlighter = !penHighlighter;
      updateProps();
    };
    document.getElementById('penWidthSel').onchange = (ev) => {
      penWidth = Math.max(1, Math.min(24, +ev.target.value || 3));
    };
    document.querySelectorAll('[data-align]').forEach(b => {
      b.addEventListener('click', () => alignSelection(b.dataset.align));
    });
    document.getElementById('btnDistH').onclick = () => distributeSelection('horizontal');
    document.getElementById('btnDistV').onclick = () => distributeSelection('vertical');

    // Zoom & help
    document.getElementById('btnZoomIn').onclick = () => zoomButton(1.2);
    document.getElementById('btnZoomOut').onclick = () => zoomButton(1 / 1.2);
    document.getElementById('btnFit').onclick = fitToContent;
    document.getElementById('zoomLabel').onclick = fitToContent;

    const helpBtn = document.getElementById('helpBtn');
    const helpPanel = document.getElementById('helpPanel');
    helpBtn.onclick = () => {
      helpPanel.hidden = !helpPanel.hidden;
      helpBtn.setAttribute('aria-expanded', helpPanel.hidden ? 'false' : 'true');
      if (!helpPanel.hidden) helpPanel.focus();
    };
    document.addEventListener('pointerdown', (ev) => {
      if (!helpPanel.hidden && !helpPanel.contains(ev.target) && ev.target !== helpBtn) {
        helpPanel.hidden = true;
        helpBtn.setAttribute('aria-expanded', 'false');
      }
    });

    // Minimap click-to-jump
    if (minimapCanvas) {
      minimapCanvas.addEventListener('pointerdown', (ev) => {
        const tf = minimapCanvas._mapTransform;
        if (!tf) return;
        const rect = minimapCanvas.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        const wx = (mx - tf.ox) / tf.scale;
        const wy = (my - tf.oy) / tf.scale;
        camera.x = viewW / 2 - wx * camera.zoom;
        camera.y = viewH / 2 - wy * camera.zoom;
        scheduleSave();
        draw();
      });
    }
  }

  // ---------- Startup ----------
  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', saveNow);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { wrapCache.clear(); draw(); });
  }

  loadWorkspace();
  const hashBoard = Core.decodeBoardHash(location.hash);
  if (hashBoard) {
    const id = Core.uid('board');
    workspace.boards.push({
      id,
      name: hashBoard.name || 'Imported Board',
      updatedAt: Date.now(),
      elements: hashBoard.elements,
      connections: hashBoard.connections,
      camera: { x: 0, y: 0, zoom: 1 },
    });
    activateBoard(id, true);
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', location.pathname + location.search);
    }
    saveNow();
  }

  initUI();
  setTheme(workspace.theme);
  setGridMode(workspace.gridMode);
  document.getElementById('btnSnap').classList.toggle('active', !!workspace.snapToGrid);
  document.getElementById('btnMinimap').classList.toggle('active', !!workspace.showMinimap);
  document.getElementById('minimapPanel').hidden = !workspace.showMinimap;
  applyI18n();
  setTool('select');
  resize();
  if (hashBoard || elements.length <= 2) fitToContent();
})();
