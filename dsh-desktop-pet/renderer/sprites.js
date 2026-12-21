/**
 * Frame-by-frame sprite animation player for the desktop pet.
 *
 * The player shows one frame of a sprite sheet at a time on a single <img> by moving its
 * `background-position`; no canvas and no per-frame DOM nodes. A skin describes its sheets and
 * per-state playback (see sprite-skins.js / theme-engine.js):
 *
 *   sheets:     { cat: { src, columns, rows } }        // columns×rows grid, frames in reading order
 *   animations: { idle: { sheet, frames: [0, 1], fps: 2.5, loop: true } }
 *
 * `play(state)` returns true when the state has sprites (the caller hides the vector pet), false
 * otherwise. State changes restart at frame 0; a non-looping animation stops on its last frame so
 * the success/error pose stays visible until the state changes.
 */

export class SpritePlayer {
  /** @param {HTMLImageElement} img */
  constructor(img) {
    this.img = img
    this.sheets = {}
    this.animations = {}
    this.timer = null
    this.playing = null
    this.step = 0
    this.frameIndex = -1
    this.loaded = new Map()
    this.onFrame = null
  }

  /** Replace sheets + animations (appearance change) and restart on the given state. */
  configure(sheets, animations) {
    this.stop()
    this.sheets = sheets || {}
    this.animations = animations || {}
    this.playing = null
    this.frameIndex = -1
    this.loaded.clear()
  }

  has(state) {
    return Boolean(this.animations[state])
  }

  /**
   * Show one frame of `state` on the img. Returns true if sprites handled it.
   * @param {string} state idle|thinking|responding|working|success|error
   */
  play(state) {
    const target = this.animations[state]
    if (!target) { this.stop(); return false }
    const restart = !this.playing || this.playing.state !== state
    if (restart) {
      this.clearTimer()
      this.playing = { state, animation: target }
      this.step = 0
      this.preload(target.sheet)
      this.renderCurrent()
      this.scheduleNext()
    } else if (!this.timer && this.playing.animation.loop) {
      // Re-entering the same state after a non-loop animation finished.
      this.scheduleNext()
    }
    return true
  }

  /** Hide sprites and cancel playback. */
  stop() {
    this.clearTimer()
    this.playing = null
    this.img.style.display = 'none'
  }

  clearTimer() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
  }

  preload(sheetName) {
    const sheet = this.sheets[sheetName]
    if (!sheet || this.loaded.has(sheet.src)) return
    const probe = new Image()
    probe.onload = () => { this.loaded.set(sheet.src, true); this.renderCurrent() }
    probe.onerror = () => { this.loaded.set(sheet.src, false) }
    probe.src = sheet.src
    this.loaded.set(sheet.src, 'loading')
  }

  renderCurrent() {
    if (!this.playing) { this.img.style.display = 'none'; return }
    const { animation } = this.playing
    const sheet = this.sheets[animation.sheet]
    if (!sheet) return
    const frame = animation.frames[this.step] ?? animation.frames[0] ?? 0
    const cols = Math.max(1, sheet.columns || 1)
    const rows = Math.max(1, sheet.rows || 1)
    const col = frame % cols
    const row = Math.min(rows - 1, Math.floor(frame / cols))
    const img = this.img
    img.style.display = 'block'
    img.src = sheet.src
    img.alt = ''
    img.draggable = false
    // background-size keeps each frame filling the 128×128 pet box; position selects the cell.
    img.style.backgroundImage = `url("${String(sheet.src).replace(/["\\\n\r]/g, '')}")`
    img.style.backgroundRepeat = 'no-repeat'
    img.style.backgroundSize = `${cols * 100}% ${rows * 100}%`
    img.style.backgroundPosition = cols === 1 ? '0% 0%' : `${(col / (cols - 1)) * 100}%`
    if (rows > 1) img.style.backgroundPositionY = `${(row / (rows - 1)) * 100}%`
    if (this.frameIndex !== frame) {
      this.frameIndex = frame
      if (this.onFrame) { try { this.onFrame(frame) } catch { /* listeners are cosmetic */ } }
    }
  }

  scheduleNext() {
    this.clearTimer()
    if (!this.playing) return
    const { animation, state } = this.playing
    const last = this.step >= animation.frames.length - 1
    if (last && !animation.loop) return
    const fps = Math.max(0.1, Math.min(60, animation.fps || 4))
    this.timer = setTimeout(() => {
      if (!this.playing || this.playing.state !== state) return
      this.step = last ? 0 : this.step + 1
      this.renderCurrent()
      this.scheduleNext()
    }, 1000 / fps)
  }
}

/**
 * Turn a theme/skin pack's raw sprite description into the shape the player + theme engine expect.
 * Main already resolved sheet sources to absolute URLs and attached them to the pack, so this is
 * just a tolerant copy:
 *
 *   raw = { sheets: { cat: { src, columns, rows, frameWidth?, frameHeight? } },
 *           states: { idle: { sheet: 'cat', frames: [0,1], fps: 2.5, loop: true } } }
 */
export function toRuntimeSprite(raw) {
  const sheets = {}
  const states = {}
  if (!raw || typeof raw !== 'object') return { sheets, states }
  for (const [name, sheet] of Object.entries(raw.sheets || {})) {
    if (!sheet || typeof sheet !== 'object' || typeof sheet.src !== 'string' || !sheet.src) continue
    sheets[name] = {
      src: sheet.src,
      columns: Math.max(1, Math.min(64, Math.round(Number(sheet.columns) || 8))),
      rows: Math.max(1, Math.min(64, Math.round(Number(sheet.rows) || 5))),
    }
  }
  for (const [state, anim] of Object.entries(raw.states || {})) {
    if (!anim || typeof anim !== 'object') continue
    const sheetName = typeof anim.sheet === 'string' ? anim.sheet : 'default'
    if (!sheets[sheetName]) continue
    const frames = Array.isArray(anim.frames)
      ? anim.frames.filter(n => Number.isInteger(n) && n >= 0)
      : []
    if (!frames.length) continue
    states[state] = {
      sheet: sheetName,
      frames: frames.slice(0, 240),
      fps: Math.max(0.1, Math.min(30, Number(anim.fps) || 3)),
      loop: anim.loop !== false,
    }
  }
  return { sheets, states }
}

/**
 * A ready-to-copy example skin (also written by scripts/make-example-skin.cjs). The frames are a
 * 4×3 grid: idle 0-1, thinking 2-3, responding 4-5, working 6-7, success 8-10, error 11.
 */
export const EXAMPLE_SKIN = {
  id: 'example-cat',
  name: '示例小猫',
  description: '4×3 精灵图：待机 / 思考 / 回复 / 处理 / 完成 / 出错',
  sprite: {
    sheets: { cat: { src: 'cat-sheet.png', columns: 4, rows: 3 } },
    states: {
      idle: { sheet: 'cat', frames: [0, 1], fps: 2.4, loop: true },
      thinking: { sheet: 'cat', frames: [2, 3], fps: 3.6, loop: true },
      responding: { sheet: 'cat', frames: [4, 5], fps: 6.5, loop: true },
      working: { sheet: 'cat', frames: [6, 7], fps: 7.5, loop: true },
      success: { sheet: 'cat', frames: [8, 9, 10], fps: 8, loop: false },
      error: { sheet: 'cat', frames: [11], fps: 1, loop: false },
    },
  },
}
