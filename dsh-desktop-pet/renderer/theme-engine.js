/**
 * Theme engine for the desktop pet: turns an appearance description into live CSS + a skin.
 *
 * The renderer gets appearance data from two places, and both go through {@link normalizeAppearance}:
 *   1. the main process (`petHost.getAppearance()`): a scan of the user's theme/skin folders;
 *   2. the bundled tables in `sprite-skins.js`.
 *
 * Output shape (all plain values, safe to hand around):
 *   {
 *     palette: { ink, soft, card, line, accent, ok, bad, onAccent, badgeBg },
 *     chrome:  { bubbleShadow, stageShadow, radius, titleSize, baseSize, font },
 *     sheets:  { [name]: { src, columns, rows, frameWidth?, frameHeight?, layout? } },
 *     animations: { [state]: { sheet, frames, fps, loop } },
 *   }
 * `null` palette fields are dropped by the caller (CSS keeps the stylesheet default).
 */

const COLOR_KEYS = ['ink', 'soft', 'card', 'line', 'accent', 'ok', 'bad', 'onAccent', 'badgeBg']
const SHADOW_KEYS = ['bubbleShadow', 'stageShadow']
/** Guard rails: a pack is user data, so nothing may smuggle CSS or huge values into the page. */
const MAX_TEXT = 160

function safeColor(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 64) return null
  // Parentheses are legal inside rgb()/hsl(), so each accepted shape is checked on its own; the
  // generic character blacklist only applies to identifiers and hex colors.
  if (/^#[0-9a-f]{3,8}$/i.test(text)) return text
  if (/^rgba?\([0-9.,\s%]+\)$/i.test(text)) return text
  if (/^hsla?\([0-9.,\s%deg]+\)$/i.test(text)) return text
  if (/^[a-z]{3,20}$/i.test(text)) return text
  return null
}

function safeText(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > MAX_TEXT) return null
  if (/[;{}<>\\]|\/\*/.test(text)) return null
  return text
}

function safeNumber(value, { min = 0, max = 400 } = {}) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.min(max, Math.max(min, n))
}

/** Palette → only valid colors, missing keys omitted so the stylesheet default survives. */
export function sanitizePalette(source) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const key of COLOR_KEYS) {
    const color = safeColor(source[key])
    if (color) out[key] = color
  }
  return out
}

export function sanitizeChrome(source) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const key of SHADOW_KEYS) {
    const shadow = safeText(source[key])
    if (shadow) out[key] = shadow
  }
  const radius = safeNumber(source.radius, { min: 0, max: 40 })
  if (radius !== null) out.radius = radius
  const titleSize = safeNumber(source.titleSize, { min: 8, max: 32 })
  if (titleSize !== null) out.titleSize = titleSize
  const baseSize = safeNumber(source.baseSize, { min: 8, max: 24 })
  if (baseSize !== null) out.baseSize = baseSize
  const font = safeText(source.font)
  if (font) out.font = font
  return out
}

/**
 * Sheets from either a bundled preset (`assets/builtin/...` relative to this module) or a pack
 * (already absolute URLs resolved by the main process through `pet-sprite://`).
 */
function sanitizeSheets(source) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const [name, sheet] of Object.entries(source)) {
    if (!sheet || typeof sheet !== 'object' || typeof sheet.src !== 'string' || !sheet.src) continue
    const columns = Math.round(safeNumber(sheet.columns, { min: 1, max: 64 }) ?? 1)
    const rows = Math.round(safeNumber(sheet.rows, { min: 1, max: 64 }) ?? 1)
    out[String(name)] = {
      src: sheet.src,
      columns,
      rows,
      frameWidth: safeNumber(sheet.frameWidth, { min: 1, max: 4096 }) ?? null,
      frameHeight: safeNumber(sheet.frameHeight, { min: 1, max: 4096 }) ?? null,
      layout: sheet.layout === 'auto' ? 'auto' : 'grid',
    }
  }
  return out
}

function sanitizeAnimations(source, sheets) {
  const out = {}
  if (!source || typeof source !== 'object') return out
  for (const [state, raw] of Object.entries(source)) {
    if (!raw || typeof raw !== 'object') continue
    const sheetName = typeof raw.sheet === 'string' ? raw.sheet : 'default'
    if (!sheets[sheetName]) continue
    const frames = Array.isArray(raw.frames)
      ? raw.frames.filter(n => Number.isInteger(n) && n >= 0 && n < 4096)
      : []
    if (!frames.length) continue
    out[state] = {
      sheet: sheetName,
      frames,
      fps: safeNumber(raw.fps, { min: 0.1, max: 60 }) ?? 4,
      loop: raw.loop !== false,
    }
  }
  return out
}

/** Merge a pack's `sprite` over a base one; pack sheets win on name collisions. */
function mergeSprite(base, override) {
  if (!override) return base
  const sheets = { ...(base?.sheets || {}), ...(override.sheets || {}) }
  const states = { ...(base?.states || {}), ...(override.states || {}) }
  return { sheets, states }
}

/**
 * Build the live appearance for one theme preset id plus the user's packs.
 *
 * @param {object} options
 * @param {string} options.themeId   preset id or user theme pack id
 * @param {string} [options.skinId]  user skin pack id; its sprite overrides the theme's
 * @param {'auto'|'light'|'dark'} [options.mode]
 * @param {object[]} [options.themePacks] scanned user theme packs (with absolute sheet URLs)
 * @param {object[]} [options.skinPacks]  scanned user skin packs
 * @param {Record<string, object>} options.presets bundled presets
 */
export function buildAppearance({ themeId, skinId, mode = 'auto', themePacks = [], skinPacks = [], presets }) {
  const themePack = themePacks.find(pack => pack.id === themeId) || null
  const skinPack = (skinPacks || []).find(pack => pack.id === skinId) || null
  const preset = presets[themeId] || presets.chestnut || null
  const dark = mode === 'dark' || (mode === 'auto' && prefersDark())

  const baseTheme = preset?.theme || {}
  const themeSource = themePack?.manifest || {}
  const palette = {
    ...sanitizePalette(baseTheme.palette),
    ...sanitizePalette(themeSource.palette || themeSource.theme?.palette || themeSource.palette),
  }
  const darkPalette = {
    ...sanitizePalette(baseTheme.dark || baseTheme.palette),
    ...sanitizePalette(themeSource.dark || themeSource.theme?.dark || themeSource.dark),
  }
  const chrome = {
    ...sanitizeChrome(baseTheme.chrome),
    ...sanitizeChrome(themeSource.chrome || themeSource.theme?.chrome),
  }

  const sprite = mergeSprite(
    mergeSprite(preset?.sprite, themePack?.sprite),
    skinPack?.sprite,
  )
  const sheets = sanitizeSheets(sprite?.sheets)
  const animations = sanitizeAnimations(sprite?.states, sheets)

  return {
    themeId: themePack?.id || (preset ? themeId : 'chestnut'),
    skinId: skinPack?.id || '',
    name: themePack?.name || preset?.name || '小栗子',
    mode,
    isDark: dark,
    palette: dark ? darkPalette : palette,
    darkPalette,
    lightPalette: palette,
    chrome,
    sheets,
    animations,
    hasSprite: Object.keys(animations).length > 0,
  }
}

function prefersDark() {
  try { return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) } catch { return false }
}

/** Palette → CSS custom properties on <body>; keys the pack omitted are cleared back to defaults. */
export function applyPalette(palette, dark) {
  const style = document.body.style
  for (const key of COLOR_KEYS) {
    const varName = '--' + key.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase())
    const value = palette[key]
    if (value) style.setProperty(varName, value)
    else style.removeProperty(varName)
  }
  style.setProperty('--badge-bg', palette.badgeBg || palette.card || '')
  document.body.classList.toggle('dark', Boolean(dark))
}

export function applyChrome(chrome) {
  const style = document.body.style
  if (chrome.bubbleShadow) style.setProperty('--bubble-shadow', chrome.bubbleShadow)
  else style.removeProperty('--bubble-shadow')
  if (chrome.stageShadow) style.setProperty('--stage-shadow', chrome.stageShadow)
  else style.removeProperty('--stage-shadow')
  if (chrome.radius !== undefined) style.setProperty('--radius', chrome.radius + 'px')
  else style.removeProperty('--radius')
  if (chrome.titleSize !== undefined) style.setProperty('--title-size', chrome.titleSize + 'px')
  else style.removeProperty('--title-size')
  if (chrome.baseSize !== undefined) style.setProperty('--base-size', chrome.baseSize + 'px')
  else style.removeProperty('--base-size')
  if (chrome.font) style.setProperty('--font', chrome.font)
  else style.removeProperty('--font')
}

/** Preset ids in picker order, plus the packs the user dropped in. */
export function listThemes(presets, themePacks = []) {
  const builtin = Object.entries(presets).map(([id, preset]) => ({
    id,
    name: preset.name,
    description: preset.description || '',
    kind: 'builtin',
    hasSprite: Boolean(preset.sprite),
  }))
  const custom = themePacks.map(pack => ({
    id: pack.id,
    name: pack.name || pack.id,
    description: pack.description || '自定义主题包',
    kind: 'custom',
    hasSprite: Boolean(pack.sprite && Object.keys(pack.sprite.states || {}).length),
  }))
  return [...builtin, ...custom]
}

export function listSkins(skinPacks = []) {
  return [
    { id: '', name: '默认形象', description: '跟随主题自带的形象', kind: 'builtin', states: [] },
    ...skinPacks.map(pack => ({
      id: pack.id,
      name: pack.name || pack.id,
      description: pack.description || '自定义动画皮肤',
      kind: 'custom',
      states: Object.keys(pack.sprite?.states || pack.manifest?.sprite?.states || {}),
    })),
  ]
}
