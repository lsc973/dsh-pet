/**
 * Appearance model for the desktop pet: themes (palette / chrome) and sprite-sheet animations.
 *
 * Everything here is plain data. The renderer's theme engine consumes a normalized `appearance`
 * value, never these raw tables, so the same shapes work for bundled presets and for user packs
 * dropped into `%APPDATA%\dsh-desktop-pet\themes` / `\skins`.
 *
 *   theme preset   { name, description, theme: { palette, dark, chrome }, sprite?: { sheets, states } }
 *   theme pack     themes/<dir>/theme.json  — { id, name, palette, dark, chrome, sprite?: {...} }
 *   skin pack      skins/<dir>/skin.json    — { id, name, sprite: { sheets, states } }
 *
 * Sprite sheets: one image (png / webp / gif / jpg / svg) holding frames in a `columns × rows` grid;
 * `frames` are zero-based indices in reading order, `fps` the playback rate, `loop` whether the
 * last frame wraps. A state with no animation keeps the built-in vector chestnut.
 *
 * Palette keys the renderer reads: ink, soft, card, line, accent, ok, bad, onAccent.
 * Chrome keys: badgeBg, bubbleShadow, stageShadow, radius, titleSize, baseSize, font.
 */

export const STATES = ['idle', 'thinking', 'responding', 'working', 'success', 'error']

export const DEFAULT_PALETTE = {
  ink: '#4a3026', soft: '#88675b', card: '#fffcf7', line: '#eadfd4', accent: '#b8683d',
  ok: '#397965', bad: '#b85f48', onAccent: '#fffaf3', badgeBg: '#fffcf7',
}

export const DEFAULT_DARK = {
  ink: '#f3e6dc', soft: '#bba69c', card: '#2e2725', line: '#4e403b', accent: '#e8a67a',
  ok: '#8fd6bd', bad: '#f0a08c', onAccent: '#2e2725', badgeBg: '#2e2725',
}

export const DEFAULT_CHROME = {
  badgeBg: '', bubbleShadow: '0 10px 26px rgba(64,42,35,.22)', stageShadow: '0 6px 10px rgba(64,42,35,.22)',
  radius: 14, titleSize: 12, baseSize: 12, font: '',
}

/**
 * Bundled presets. `sprite` points at sheets under ../assets/builtin/<id>/ and reuses the
 * same 4×3 / 12-frame layout as the bundled example skin, so a preset is both a colour theme and
 * a complete animated character.
 */
export const PRESETS = {
  chestnut: {
    name: '小栗子',
    description: '默认主题：暖色栗子，矢量表情 + 状态动画',
    theme: {
      palette: DEFAULT_PALETTE,
      dark: DEFAULT_DARK,
      chrome: DEFAULT_CHROME,
    },
  },
  sakura: {
    name: '樱花小猫',
    description: '淡粉背景、玫红点缀，配一只樱花小猫',
    theme: {
      palette: {
        ink: '#4a2b3a', soft: '#8c6274', card: '#fff7fa', line: '#f1d7e2', accent: '#d26087',
        ok: '#3f8a6e', bad: '#c75b5b', onAccent: '#fffafd', badgeBg: '#fff7fa',
      },
      dark: {
        ink: '#f7e6ee', soft: '#c5a3b5', card: '#2e2229', line: '#503a45', accent: '#f2a2c0',
        ok: '#8fd6bd', bad: '#f0a08c', onAccent: '#2e2229', badgeBg: '#2e2229',
      },
      chrome: { ...DEFAULT_CHROME, bubbleShadow: '0 10px 26px rgba(140,60,95,.24)', stageShadow: '0 6px 10px rgba(140,60,95,.22)' },
    },
    sprite: {
      sheets: { cat: { src: '../assets/builtin/sakura/cat-sheet.png', columns: 4, rows: 3 } },
      states: {
        idle: { sheet: 'cat', frames: [0, 1], fps: 2.2, loop: true },
        thinking: { sheet: 'cat', frames: [2, 3], fps: 3.6, loop: true },
        responding: { sheet: 'cat', frames: [4, 5], fps: 6.5, loop: true },
        working: { sheet: 'cat', frames: [6, 7], fps: 7.5, loop: true },
        success: { sheet: 'cat', frames: [8, 9, 10], fps: 8, loop: false },
        error: { sheet: 'cat', frames: [11], fps: 1, loop: false },
      },
    },
  },
  midnight: {
    name: '午夜霓虹',
    description: '墨蓝底、青紫光晕，配霓虹猫',
    theme: {
      palette: {
        ink: '#e9e6ff', soft: '#a6a2c8', card: '#1a1b2e', line: '#343652', accent: '#7ee0d3',
        ok: '#6ee7b7', bad: '#ff8a8a', onAccent: '#141526', badgeBg: '#1a1b2e',
      },
      dark: {
        ink: '#e9e6ff', soft: '#a6a2c8', card: '#1a1b2e', line: '#343652', accent: '#7ee0d3',
        ok: '#6ee7b7', bad: '#ff8a8a', onAccent: '#141526', badgeBg: '#1a1b2e',
      },
      chrome: { ...DEFAULT_CHROME, bubbleShadow: '0 10px 26px rgba(0,0,0,.5)', stageShadow: '0 6px 14px rgba(80,70,200,.45)', font: '"Microsoft YaHei UI", "Segoe UI", sans-serif' },
    },
    sprite: {
      sheets: { cat: { src: '../assets/builtin/midnight/cat-sheet.png', columns: 4, rows: 3 } },
      states: {
        idle: { sheet: 'cat', frames: [0, 1], fps: 2.4, loop: true },
        thinking: { sheet: 'cat', frames: [2, 3], fps: 4, loop: true },
        responding: { sheet: 'cat', frames: [4, 5], fps: 7, loop: true },
        working: { sheet: 'cat', frames: [6, 7], fps: 8, loop: true },
        success: { sheet: 'cat', frames: [8, 9, 10], fps: 8, loop: false },
        error: { sheet: 'cat', frames: [11], fps: 1, loop: false },
      },
    },
  },
  forest: {
    name: '苔藓森林',
    description: '苔绿与米白，卡片更圆，配一只森林猫',
    theme: {
      palette: {
        ink: '#253528', soft: '#66755f', card: '#f7f4ea', line: '#d8d6c2', accent: '#4f7a4b',
        ok: '#397965', bad: '#b85f48', onAccent: '#f7f4ea', badgeBg: '#f7f4ea',
      },
      dark: {
        ink: '#e2edda', soft: '#a8b8a2', card: '#242b22', line: '#3d4a3a', accent: '#8fbe82',
        ok: '#8fd6bd', bad: '#f0a08c', onAccent: '#242b22', badgeBg: '#242b22',
      },
      chrome: { ...DEFAULT_CHROME, radius: 18, titleSize: 13, bubbleShadow: '0 10px 24px rgba(30,50,25,.28)' },
    },
    sprite: {
      sheets: { cat: { src: '../assets/builtin/forest/cat-sheet.png', columns: 4, rows: 3 } },
      states: {
        idle: { sheet: 'cat', frames: [0, 1], fps: 2, loop: true },
        thinking: { sheet: 'cat', frames: [2, 3], fps: 3.2, loop: true },
        responding: { sheet: 'cat', frames: [4, 5], fps: 6, loop: true },
        working: { sheet: 'cat', frames: [6, 7], fps: 7, loop: true },
        success: { sheet: 'cat', frames: [8, 9, 10], fps: 8, loop: false },
        error: { sheet: 'cat', frames: [11], fps: 1, loop: false },
      },
    },
  },
  pixel: {
    name: '像素点阵',
    description: '等宽字体、方形边角，配一只 8-bit 小猫',
    theme: {
      palette: {
        ink: '#2b2140', soft: '#6a5d87', card: '#fffdf2', line: '#cfc3e0', accent: '#7a4dbf',
        ok: '#3c8c5a', bad: '#c04a3f', onAccent: '#fffdf2', badgeBg: '#fffdf2',
      },
      dark: {
        ink: '#ece4ff', soft: '#b3a6d0', card: '#241d33', line: '#43365d', accent: '#c9a2ff',
        ok: '#8fd6bd', bad: '#f0a08c', onAccent: '#241d33', badgeBg: '#241d33',
      },
      chrome: { ...DEFAULT_CHROME, radius: 4, font: '"Consolas", "Courier New", monospace', bubbleShadow: '4px 4px 0 rgba(60,40,90,.35)', stageShadow: '3px 3px 0 rgba(60,40,90,.3)' },
    },
    sprite: {
      sheets: { cat: { src: '../assets/builtin/pixel/cat-sheet.png', columns: 4, rows: 3 } },
      states: {
        idle: { sheet: 'cat', frames: [0, 1], fps: 1.6, loop: true },
        thinking: { sheet: 'cat', frames: [2, 3], fps: 3, loop: true },
        responding: { sheet: 'cat', frames: [4, 5], fps: 5, loop: true },
        working: { sheet: 'cat', frames: [6, 7], fps: 6, loop: true },
        success: { sheet: 'cat', frames: [8, 9, 10], fps: 6, loop: false },
        error: { sheet: 'cat', frames: [11], fps: 1, loop: false },
      },
    },
  },
}
