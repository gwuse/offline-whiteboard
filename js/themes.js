(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.WhiteboardThemes = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const THEMES = {
    light: {
      id: 'light',
      colorScheme: 'light',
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
      guideLine: '#EC4899',
      rubberFill: 'rgba(124, 58, 237, 0.08)',
      ui: {
        '--background': '#FAFAFA',
        '--card': '#FFFFFF',
        '--foreground': '#09090B',
        '--muted': '#F4F4F5',
        '--muted-foreground': '#71717A',
        '--border': '#E4E4E7',
        '--primary': '#7C3AED',
        '--primary-hover': '#6D28D9',
        '--primary-soft': '#F5F3FF',
        '--ring': 'rgba(124, 58, 237, 0.35)',
        '--destructive': '#DC2626',
        '--destructive-bg': '#FEF2F2',
        '--tool-ink': '#3F3F46',
      },
    },
    warm: {
      id: 'warm',
      colorScheme: 'light',
      canvasBg: '#F8F4EC',
      exportBg: '#FAF7F0',
      gridDot: '#D6CEBF',
      gridLine: '#E7E0D3',
      textPrimary: '#292524',
      textOnFill: '#1C1917',
      textMuted: '#78716C',
      arrowColor: '#57534E',
      arrowBadgeBg: '#FAF7F0',
      arrowBadgeBorder: '#DDD5C7',
      frameBg: 'rgba(235, 227, 213, 0.45)',
      frameBorder: '#A8A29E',
      frameTitleBg: '#E7DFD1',
      selection: '#B45309',
      guideLine: '#DC2626',
      rubberFill: 'rgba(180, 83, 9, 0.09)',
      ui: {
        '--background': '#F8F4EC',
        '--card': '#FFFDF8',
        '--foreground': '#1C1917',
        '--muted': '#F2ECE1',
        '--muted-foreground': '#78716C',
        '--border': '#E2D9C8',
        '--primary': '#B45309',
        '--primary-hover': '#92400E',
        '--primary-soft': '#FEF3C7',
        '--ring': 'rgba(180, 83, 9, 0.35)',
        '--destructive': '#DC2626',
        '--destructive-bg': '#FEF2F2',
        '--tool-ink': '#44403C',
      },
    },
    dark: {
      id: 'dark',
      colorScheme: 'dark',
      canvasBg: '#111318',
      exportBg: '#111318',
      gridDot: '#2A2F3A',
      gridLine: '#1E232C',
      textPrimary: '#F4F4F5',
      textOnFill: '#18181B',
      textMuted: '#A1A1AA',
      arrowColor: '#CBD5E1',
      arrowBadgeBg: '#1E293B',
      arrowBadgeBorder: '#334155',
      frameBg: 'rgba(30, 41, 59, 0.45)',
      frameBorder: '#475569',
      frameTitleBg: '#1E293B',
      selection: '#A78BFA',
      guideLine: '#F472B6',
      rubberFill: 'rgba(167, 139, 250, 0.14)',
      ui: {
        '--background': '#111318',
        '--card': '#1A1D24',
        '--foreground': '#F4F4F5',
        '--muted': '#252A34',
        '--muted-foreground': '#9CA3AF',
        '--border': '#2E3440',
        '--primary': '#8B5CF6',
        '--primary-hover': '#7C3AED',
        '--primary-soft': 'rgba(139, 92, 246, 0.18)',
        '--ring': 'rgba(167, 139, 250, 0.42)',
        '--destructive': '#F87171',
        '--destructive-bg': 'rgba(239, 68, 68, 0.14)',
        '--tool-ink': '#E5E7EB',
      },
    },
    blueprint: {
      id: 'blueprint',
      colorScheme: 'dark',
      canvasBg: '#0B1E33',
      exportBg: '#0B1E33',
      gridDot: '#1E3A5F',
      gridLine: '#163150',
      textPrimary: '#E0F2FE',
      textOnFill: '#0F172A',
      textMuted: '#7DD3FC',
      arrowColor: '#7DD3FC',
      arrowBadgeBg: '#0F2944',
      arrowBadgeBorder: '#1E4976',
      frameBg: 'rgba(15, 41, 68, 0.5)',
      frameBorder: '#38BDF8',
      frameTitleBg: '#103457',
      selection: '#38BDF8',
      guideLine: '#FDE047',
      rubberFill: 'rgba(56, 189, 248, 0.15)',
      ui: {
        '--background': '#0B1E33',
        '--card': '#102742',
        '--foreground': '#E0F2FE',
        '--muted': '#173659',
        '--muted-foreground': '#7DD3FC',
        '--border': '#1E4976',
        '--primary': '#38BDF8',
        '--primary-hover': '#0EA5E9',
        '--primary-soft': 'rgba(56, 189, 248, 0.16)',
        '--ring': 'rgba(56, 189, 248, 0.45)',
        '--destructive': '#FCA5A5',
        '--destructive-bg': 'rgba(239, 68, 68, 0.16)',
        '--tool-ink': '#BAE6FD',
      },
    },
  };

  function getTheme(id) {
    return THEMES[id] || THEMES.light;
  }

  function listThemes() {
    return Object.keys(THEMES);
  }

  function applyTheme(doc, id) {
    const theme = getTheme(id);
    if (!doc || !doc.documentElement) return theme;
    const root = doc.documentElement;
    for (const [k, v] of Object.entries(theme.ui)) {
      root.style.setProperty(k, v);
    }
    root.dataset.theme = theme.id;
    const metaScheme = doc.querySelector('meta[name="color-scheme"]');
    if (metaScheme) metaScheme.setAttribute('content', theme.colorScheme);
    return theme;
  }

  function hexLuminance(hex) {
    if (typeof hex !== 'string') return 1;
    const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
    if (!m) return 1;
    const n = parseInt(m[1], 16);
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function textColorForElement(el, theme) {
    const t = getTheme(typeof theme === 'string' ? theme : (theme && theme.id));
    if (!el || el.type === 'text' || el.type === 'frame') {
      return t.textPrimary;
    }
    const lum = hexLuminance(el.color || '#FFFFFF');
    return lum < 0.35 ? '#F8FAFC' : t.textOnFill;
  }

  return {
    THEMES,
    getTheme,
    listThemes,
    applyTheme,
    textColorForElement,
    hexLuminance,
  };
}));
