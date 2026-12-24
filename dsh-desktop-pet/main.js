/**
 * Standalone desktop companion for DeepSeek Harness.
 *
 * A frameless, transparent, always-on-top window that the user can drag anywhere on the desktop,
 * over other applications. Two sources drive it:
 *
 *  - the page-side bridge (`dsh-pet-bridge`) that samples the conversation inside the DSH page
 *    and, on input, sends messages from the pet to the current conversation;
 *  - the session-log watcher kept as a fallback so the pet still reacts when no page bridge is
 *    loaded but DSH is writing session logs.
 *
 * Notifications use Electron's native notifications (Windows toast when installed, with a balloon
 * fallback) plus a short attention bounce of the pet.
 */
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, Notification, shell, protocol } = require('electron')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const os = require('node:os')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { SessionWatcher } = require('./session-watcher')

/** Size of the transparent window; the pet draws itself inside it. */
const WIN_W = 252
const WIN_H = 320

/** `--user-data-dir=<dir> --no-sandbox` is the theme preview / QA instance: never posts to DSH. */
const PREVIEW_MODE = process.argv.some(arg => arg.startsWith('--user-data-dir='))

/**
 * Identity Windows shows for the pet.
 *
 * The pet runs on the bare Electron runtime (`electron.exe` staged into %LOCALAPPDATA%), which
 * Windows otherwise treats as the generic "Electron" app: the atom icon shows up in the taskbar
 * preview and hovering/right-clicking the window offers "Electron / 固定到任务栏 / 关闭窗口".
 * A product name, an AppUserModelID and our own icon make the window a real application called
 * 小栗子. The AppUserModelID must be set before anything creates a window or notification.
 */
const APP_NAME = '小栗子'
const APP_ID = 'com.deepseek-harness.desktop-pet'
const ICON_PNG = path.join(__dirname, 'assets', 'icon.png')

function applyAppIdentity() {
  // Preview/QA instances get an ephemeral userData under %TEMP% instead of the real one. The
  // identity below pins the normal pet to the historical folder (%APPDATA%\dsh-desktop-pet); if it
  // also overrode `--user-data-dir=` the preview would read the user's position/theme and write
  // its synthetic walks, idle clock and settings back into the pet the user is actually using.
  if (PREVIEW_MODE) {
    try {
      const temp = require('node:os').tmpdir()
      const arg = process.argv.find(value => value.startsWith('--user-data-dir='))
      const dir = arg.slice('--user-data-dir='.length)
      if (path.resolve(dir).toLowerCase().startsWith(path.resolve(temp).toLowerCase())) app.setPath('userData', dir)
      else app.setPath('userData', path.join(temp, 'dsh-pet-preview-ud'))
    } catch { /* preview without a writable temp dir: Electron's default remains */ }
    try { app.setName(APP_NAME) } catch { /* older Electron */ }
    return
  }
  // Pinning userData to the historical folder keeps settings, themes, skins and the pet's window
  // position after the product name changes: Electron would otherwise move them to %APPDATA%\小栗子.
  try { app.setPath('userData', path.join(app.getPath('appData'), 'dsh-desktop-pet')) } catch { /* keep default */ }
  try { app.setName(APP_NAME) } catch { /* older Electron */ }
  try {
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
  } catch { /* ignore: non-Windows or already set */ }
}

/** Window/tray icon: the chestnut, at the size each consumer wants. */
function appIcon(size = 256) {
  const image = nativeImage.createFromPath(ICON_PNG)
  return image.isEmpty() ? null : image.resize({ width: size, height: size, quality: 'best' })
}


/**
 * Custom appearances live in one folder inside the pet's user data:
 *
 *   %APPDATA%\dsh-desktop-pet\
 *   ├─ themes\    theme packs (theme.json + optional sprite sheets) — colours, fonts, card chrome
 *   └─ skins\     sprite-sheet skins (skin.json + frames) — per-state frame animations
 *
 * Both are plain folders: the user drops a folder in, calls `pet.appearance.refresh()` from the
 * renderer (or restarts the pet) and the new look shows up. `pet-theme.json` next to them stores
 * the active theme, the active skin and the light/dark choice.
 */
const appearanceRoot = () => path.join(app.getPath('userData'))
const themesDir = () => path.join(appearanceRoot(), 'themes')
const skinsDir = () => path.join(appearanceRoot(), 'skins')
const appearanceStateFile = () => path.join(appearanceRoot(), 'pet-theme.json')
/** A sprite sheet larger than this is refused: the whole sheet is decoded on every frame. */
const MAX_SPRITE_BYTES = 24 * 1024 * 1024
const SPRITE_EXT = /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i
/** Frames are loaded through this custom scheme so the page CSP can allow exactly these files. */
const SPRITE_SCHEME = 'pet-sprite'

function safeRelative(value) {
  const text = String(value ?? '').replace(/\\/g, '/').trim()
  if (!text || text.startsWith('/') || /^[a-zA-Z]:/.test(text)) return ''
  if (text.split('/').some(part => part === '..' || part === '')) return ''
  return text.replace(/^\.\//, '')
}

function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined }
}

/**
 * One appearance folder → JSON skinned by the renderer. Unknown fields are kept: the renderer
 * decides what it understands, so a newer pack does not break an older pet.
 *
 * The sprite sheets are reported two ways: `sprites` maps each declared sheet name to a resource
 * URL (`pet-sprite://…`) the page can load, and `sprite` is the pack's own sprite block with those
 * URLs already substituted, so the renderer can merge it over a preset as-is.
 */
function readAppearanceFolder(dir, manifestName, kind) {
  const manifest = readJsonFile(path.join(dir, manifestName))
  if (!manifest || typeof manifest !== 'object') return undefined
  let baseUrl
  try { baseUrl = pathToFileURL(dir).href } catch { baseUrl = '' }
  const sprites = {}
  const spriteSheets = {}
  for (const [name, value] of Object.entries(manifest.sprite?.sheets ?? {})) {
    const relative = safeRelative(value?.src)
    if (!relative || !SPRITE_EXT.test(relative)) continue
    const file = path.join(dir, relative)
    try {
      const stat = fs.statSync(file)
      if (!stat.isFile() || stat.size > MAX_SPRITE_BYTES) continue
    } catch { continue }
    const src = `${SPRITE_SCHEME}://pack/${encodeURIComponent(dir)}/${relative.replace(/[#?]/g, encodeURIComponent)}`
    const sheet = { ...value, src }
    sprites[name] = sheet
    spriteSheets[name] = sheet
  }
  const sprite = manifest.sprite && Object.keys(spriteSheets).length
    ? { sheets: spriteSheets, states: manifest.sprite.states || manifest.sprite.animations || manifest.animations || {} }
    : null
  return { id: manifest.id, name: manifest.name, description: manifest.description, kind, dir, baseUrl, manifest, sprites, sprite }
}

/**
 * Every usable appearance pack, plus the active selection. Folders that fail to parse are reported
 * in `problems` instead of being silently dropped, so the settings UI can say what is wrong.
 */
function scanAppearance() {
  const problems = []
  const themes = []
  const skins = []
  for (const [dir, manifestName, kind, sink] of [
    [themesDir(), 'theme.json', 'theme', themes],
    [skinsDir(), 'skin.json', 'skin', skins],
  ]) {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const folder = path.join(dir, entry.name)
      const found = readAppearanceFolder(folder, manifestName, kind)
      if (!found) { problems.push(`${kind === 'theme' ? 'themes' : 'skins'}/${entry.name}: 缺少可读取的 ${manifestName}`); continue }
      found.id = String(found.id || entry.name).trim() || entry.name
      found.folder = entry.name
      sink.push(found)
    }
  }
  themes.sort((a, b) => a.id.localeCompare(b.id))
  skins.sort((a, b) => a.id.localeCompare(b.id))
  const state = readJsonFile(appearanceStateFile()) || {}
  return { themes, skins, problems, state: {
    theme: typeof state.theme === 'string' ? state.theme : '',
    skin: typeof state.skin === 'string' ? state.skin : '',
    mode: state.mode === 'dark' || state.mode === 'light' ? state.mode : 'auto',
  } }
}

function saveAppearanceState(patch) {
  const current = readJsonFile(appearanceStateFile()) || {}
  const next = { ...current, ...(patch && typeof patch === 'object' ? patch : {}) }
  try {
    fs.mkdirSync(appearanceRoot(), { recursive: true })
    fs.writeFileSync(appearanceStateFile(), JSON.stringify(next, null, 2), 'utf8')
  } catch { /* best effort: a read-only profile still runs with defaults */ }
  return next
}

/** The appearance as one value, mirrored into the window settings for a restart to remember it. */
let appearance = { theme: '', skin: '', mode: 'auto' }
function applyThemePreferences(saved) {
  const selection = saved && typeof saved === 'object' ? saved : {}
  const state = scanAppearance().state
  appearance = {
    theme: typeof selection.appearance?.theme === 'string' ? selection.appearance.theme : state.theme,
    skin: typeof selection.appearance?.skin === 'string' ? selection.appearance.skin : state.skin,
    mode: selection.appearance?.mode || state.mode,
  }
  if (win && !win.isDestroyed()) win.webContents.send('pet:appearance-changed', appearance)
}

let win = null
let tray = null
let watcher = null
let trayHide = false

/** Latest state shown in the window: { status: idle|busy|done|error, activity, title, text, ... }. */
let petState = { status: 'idle', title: '', text: '', activity: '', connected: false }
/** Last heartbeat from the in-page bridge (wall ms). The log feed only paints the pet while the
 *  page has been quiet for a few seconds. */
let pageConnected = false
let pageConnectedAt = 0
let notificationsReady = false
let lastNotifiedAt = 0

/** Persisted pet position, so the companion returns to where the user left it. */
function settingsFile() { return path.join(app.getPath('userData'), 'pet-window.json') }
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) } catch { return {} }
}
function saveSettings(next) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true })
    fs.writeFileSync(settingsFile(), JSON.stringify(next))
  } catch { /* best effort */ }
}

const EDGE_MARGIN = 40
/**
 * Taskbar mode geometry. In this mode the pet's feet sit on the taskbar's top edge and the window
 * is as short as the pet: the speech card opens upwards instead of pushing the feet off the bar.
 */
const TASKBAR_PET = 148
const TASKBAR_CARD = 176
const TASKBAR_PAD = 8
/** Is the pet currently standing on the taskbar? */
let taskbarMode = false

function initialPosition(saved) {
  const area = screen.getPrimaryDisplay().workArea
  const x = Number.isFinite(saved.x) ? saved.x : area.x + area.width - WIN_W - EDGE_MARGIN
  const y = Number.isFinite(saved.y) ? saved.y : area.y + area.height - WIN_H - EDGE_MARGIN
  return { x, y }
}

/** Nudge the window back inside the primary display when the saved spot left it partly off-screen. */
function ensureOnScreen() {
  if (!win || win.isDestroyed()) return
  const display = screen.getPrimaryDisplay()
  const area = display.workArea
  const [, height] = win.getSize()
  const [x, y] = win.getPosition()
  // Standing on the taskbar the window may reach the bottom of the SCREEN, not just the work area;
  // in every other case it stays inside the work area so it never hides behind the bar.
  const bottom = taskbarMode ? display.bounds.y + display.bounds.height : area.y + area.height
  const maxX = area.x + area.width - WIN_W
  const maxY = bottom - height
  const nextX = Math.min(Math.max(x, area.x), Math.max(area.x, maxX))
  const nextY = Math.min(Math.max(y, area.y), Math.max(area.y, maxY))
  if (nextX !== x || nextY !== y) {
    win.setPosition(nextX, nextY)
    saveSettings({ ...loadSettings(), x: nextX, y: nextY })
  }
}

function createWindow() {
  const saved = loadSettings()
  const { x, y } = initialPosition(saved)
  win = new BrowserWindow({
    width: WIN_W,
    height: WIN_H,
    x,
    y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    title: APP_NAME,
    icon: ICON_PNG,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
  win.on('closed', () => { win = null })
  // Click-through by default; a main-process cursor poll wakes the renderer when the pointer is
  // over the real pet/card. The renderer turns interaction on/off via elementFromPoint.
  setPointerTracker(true)
  if (!PREVIEW_MODE) startPointerPoll(win)
  win.webContents.on('before-input-event', () => { pointerInWindow = true })
  // Adopt whatever position Electron settles on, so the saved spot always matches the real one.
  win.on('moved', () => {
    if (!win || win.isDestroyed()) return
    if (dragState.active) return // a drag ends with its own snap decision in pet:dragEnd
    const [wx, wy] = win.getPosition()
    saveSettings({ ...loadSettings(), x: wx, y: wy })
    if (taskbarMode) {
      // Walking keeps the window on the bar by itself; only re-sync when the user moves it by hand.
      if (taskbarState.walking) taskbarState.x = wx
      else syncTaskbarMode()
    }
    // A programmatic move (idle stroll back to the desktop) is not human interaction: it must not
    // reset the idle clock, or the pet would leave the taskbar only to think it just got attention.
    if (idleWalk.enabled && !dragState.active && !taskbarState.walking && !idleWalk.movingWindow) {
      resetIdleClock()
    }
  })
  win.webContents.on('did-finish-load', () => {
    if (petState) win.webContents.send('pet:state', petState)
    // The boot restore decides first (it may put the pet on the taskbar); only push here when the
    // restore already ran, so the page never sees a "ground" state it then has to undo.
    if (bootRestored) pushTaskbarState()
  })
  win.once('show', () => setTimeout(() => {
    bootRestored = true
    restoreTaskbarOnBoot(saved)
    ensureOnScreen()
    pushTaskbarState()
  }, 120))
}

/**
 * Put the pet back where it was left: if the last quit happened while it stood on the taskbar,
 * snap it onto the bar again at the saved x; otherwise start walking only if it asked to be walking.
 */
let bootRestored = false
function restoreTaskbarOnBoot(saved) {
  if (!win || win.isDestroyed()) return
  if (saved && saved.taskbar === true) {
    const metrics = desktopMetrics()
    const x = Number.isFinite(saved.x) ? saved.x : metrics.range.max
    taskbarMode = true
    taskbarCardHeight = TASKBAR_PET
    idleWalk.movingWindow = true
    try {
      setWindowSize(TASKBAR_PET)
      win.setPosition(Math.min(Math.max(x, metrics.range.min), metrics.range.max), metrics.lineDip - TASKBAR_PET)
    } finally { idleWalk.movingWindow = false }
    pushTaskbarState()
    if (saved.walking === true) startWalking(-1)
  }
}

/* ────────────────────────────── walking on the taskbar ─────────────────────────────── */

/**
 * "Standing on the taskbar" is geometry, not a magic mode: the window's bottom edge lines up with the
 * top edge of the taskbar strip, so the pet's feet rest on the bar. When it stands there the window
 * is pet-height and grows UPWARDS for the speech card, leaving the feet on the bar.
 *
 * Walking is a small main-process engine: a ~30 Hz timer nudges the window a few pixels along the
 * bar, the renderer plays the walk animation and the walk direction, and the pet makes short
 * random pauses (as if looking around) so it reads as strolling rather than sliding.
 */

/** Walk engine state: whether it strolls, which way, how fast, and when it takes a break. */
const taskbarState = {
  walking: false,
  direction: 1,
  speed: 26,        // px/s
  speedFactor: 1,
  pauseUntil: 0,    // wall ms until which the pet stands still
  nextPauseAt: 0,   // wall ms when the next little rest starts
  timer: null,
  lastTick: 0,
  x: null,
}

/** Current taskbar geometry; recomputed on every use so display/taskbar changes are picked up. */
function desktopMetrics() {
  const display = screen.getPrimaryDisplay()
  const work = display.workArea
  const bounds = display.bounds
  const gap = Math.max(0, bounds.y + bounds.height - (work.y + work.height))
  return {
    scale: display.scaleFactor || 1,
    lineDip: work.y + work.height,           // DIP y of the taskbar's top edge
    taskbarHeightDip: gap,
    autoHide: gap <= 8,
    range: { min: work.x + 8, max: work.x + work.width - WIN_W - 8 },
  }
}

/** Is the window's bottom edge currently resting on the taskbar's top edge? */
function isOnTaskbar(win_, metrics) {
  const [, height] = win_.getSize()
  const [, y] = win_.getPosition()
  return Math.abs(y + height - metrics.lineDip) <= 6
}

/** Window height in taskbar mode, as requested by the renderer (pet only ↔ pet + open card). */
let taskbarCardHeight = TASKBAR_PET
function clampTaskbarHeight(value) {
  return Math.max(TASKBAR_PET, Math.min(TASKBAR_PET + TASKBAR_CARD + TASKBAR_PAD, Math.round(Number(value) || TASKBAR_PET)))
}

/** Re-assert the taskbar geometry: feet on the bar, height whatever the renderer needs. */
function setWindowSize(height) {
  if (!win || win.isDestroyed()) return
  // A frameless window created with `resizable: false` ignores setSize on Windows; flip it on just
  // for the call so the window really becomes pet-height (or tall enough for the open card).
  const wasResizable = win.isResizable()
  if (!wasResizable) win.setResizable(true)
  win.setSize(WIN_W, height, false)
  if (!wasResizable) win.setResizable(false)
}

function applyTaskbarGeometry() {
  if (!win || win.isDestroyed() || !taskbarMode) return
  const metrics = desktopMetrics()
  const wanted = clampTaskbarHeight(taskbarCardHeight)
  const [x] = win.getPosition()
  const [, currentHeight] = win.getSize()
  const nextY = metrics.lineDip - wanted
  const nextX = Math.min(Math.max(x, metrics.range.min), metrics.range.max)
  if (currentHeight === wanted && win.getPosition()[1] === nextY && x === nextX) return
  if (currentHeight !== wanted) setWindowSize(wanted)
  win.setPosition(nextX, nextY)
  saveSettings({ ...loadSettings(), x: nextX, y: nextY, taskbar: true })
}

/** Snap the pet onto the taskbar (feet on its top edge) with the short pet window. */
function enterTaskbarMode() {
  if (!win || win.isDestroyed()) return false
  stopWalking()
  idleWalk.movingWindow = true
  try {
    const metrics = desktopMetrics()
    const [x] = win.getPosition()
    taskbarMode = true
    taskbarCardHeight = TASKBAR_PET
    setWindowSize(TASKBAR_PET)
    win.setPosition(Math.min(Math.max(x, metrics.range.min), metrics.range.max), metrics.lineDip - TASKBAR_PET)
    saveSettings({ ...loadSettings(), x: win.getPosition()[0], y: win.getPosition()[1], taskbar: true })
  } finally { idleWalk.movingWindow = false }
  // The page may be mid-load: push again once it is ready so the renderer flips to taskbar layout.
  if (!win.webContents.isLoading()) pushTaskbarState()
  else win.webContents.once('did-finish-load', () => pushTaskbarState())
  return true
}

/** Leave taskbar mode: grow back to the normal window, keeping the pet's feet where they were. */
function exitTaskbarMode() {
  if (!taskbarMode) return
  stopWalking()
  taskbarMode = false
  saveSettings({ ...loadSettings(), walking: false, taskbar: false })
  if (win && !win.isDestroyed()) {
    const [x, y] = win.getPosition()
    const [, height] = win.getSize()
    idleWalk.movingWindow = true
    try {
      setWindowSize(WIN_H)
      win.setPosition(x, y - (WIN_H - height))
    } finally { idleWalk.movingWindow = false }
    saveSettings({ ...loadSettings(), x, y: y - (WIN_H - height), taskbar: false })
  }
  taskbarCardHeight = TASKBAR_PET
  pushTaskbarState()
}

/**
 * After a drag (or any user move): entering or leaving the taskbar strip flips the mode. While the
 * pet is walking the engine owns the geometry, so this only runs for user-driven moves.
 */
function syncTaskbarMode() {
  if (!win || win.isDestroyed()) return
  idleWalk.movingWindow = true
  try {
    const metrics = desktopMetrics()
    const onBar = isOnTaskbar(win, metrics)
    if (onBar && !taskbarMode) {
      taskbarMode = true
      taskbarCardHeight = TASKBAR_PET
      setWindowSize(TASKBAR_PET)
      applyTaskbarGeometry()
      pushTaskbarState()
    } else if (!onBar && taskbarMode) {
      exitTaskbarMode()
    } else if (taskbarMode) {
      applyTaskbarGeometry()
    }
  } finally { idleWalk.movingWindow = false }
  // Any manual reposition is interaction: restart the idle clock so it does not walk off right away.
  resetIdleClock()
}
function taskbarPayload() {
  return {
    mode: taskbarMode ? 'taskbar' : 'ground',
    walking: taskbarState.walking,
    direction: taskbarState.direction,
    autoHide: desktopMetrics().autoHide,
    height: taskbarCardHeight,
  }
}

function pushTaskbarState() {
  if (!win || win.isDestroyed()) return
  win.webContents.send('pet:taskbar-state', taskbarPayload())
}

function startWalking(direction) {
  if (!win || win.isDestroyed()) return
  if (!taskbarMode) enterTaskbarMode()
  // A stroll ends by itself after a while; the idle engine picks it up again on the next quiet spell,
  // so the pet never paces the bar for an hour.
  if (idleWalk.strollTimer) clearTimeout(idleWalk.strollTimer)
  idleWalk.strollTimer = setTimeout(() => {
    idleWalk.strollTimer = null
    if (!taskbarState.walking) return
    const auto = idleWalk.autoWalking
    stopWalking()
    if (auto && taskbarMode) exitTaskbarMode()
    resetIdleClock()
  }, 20000 + Math.random() * 40000)
  idleWalk.strollTimer.unref?.()
  taskbarState.walking = true
  taskbarState.direction = direction >= 0 ? 1 : -1
  taskbarState.pauseUntil = 0
  taskbarState.nextPauseAt = Date.now() + 2000 + Math.random() * 3000
  taskbarState.lastTick = Date.now()
  pushTaskbarState()
  if (!taskbarState.timer) {
    taskbarState.timer = setInterval(walkTick, 33)
    taskbarState.timer.unref?.()
  }
}

function stopWalking() {
  const wasWalking = taskbarState.walking
  taskbarState.walking = false
  if (taskbarState.timer) { clearInterval(taskbarState.timer); taskbarState.timer = null }
  if (idleWalk.strollTimer) { clearTimeout(idleWalk.strollTimer); idleWalk.strollTimer = null }
  if (wasWalking && win && !win.isDestroyed()) {
    win.webContents.send('pet:walk-state', { walking: false, direction: taskbarState.direction, resting: false })
  }
  if (wasWalking) pushTaskbarState()
}

/** One tick: drift by speed*dt, bounce at the range ends, and pause now and then. */
function walkTick() {
  if (!taskbarState.walking || !win || win.isDestroyed()) return
  if (!win.isVisible()) return
  const now = Date.now()
  const dt = Math.min(0.12, (now - taskbarState.lastTick) / 1000)
  taskbarState.lastTick = now
  const metrics = desktopMetrics()
  // Keep the feet on the bar line even during a rest or when the window was moved a few pixels;
  // enlarging for a card must never leave the pet floating above the taskbar.
  const onBarY = metrics.lineDip - (taskbarMode ? taskbarCardHeight : WIN_H)
  const [beforeX, beforeY] = win.getPosition()
  if (beforeY !== onBarY) win.setPosition(beforeX, onBarY)
  if (taskbarState.pauseUntil && now < taskbarState.pauseUntil) return
  if (taskbarState.pauseUntil && now >= taskbarState.pauseUntil) { taskbarState.pauseUntil = 0; taskbarState.nextPauseAt = now + 2500 + Math.random() * 4500; win.webContents.send('pet:walk-state', { walking: true, direction: taskbarState.direction, resting: false }) }
  if (now >= taskbarState.nextPauseAt) {
    taskbarState.pauseUntil = now + 500 + Math.random() * 1500
    win.webContents.send('pet:walk-state', { walking: false, direction: taskbarState.direction, resting: true })
    return
  }
  const [x, y] = win.getPosition()
  let nextX = x + taskbarState.direction * taskbarState.speed * taskbarState.speedFactor * dt
  if (nextX <= metrics.range.min) { nextX = metrics.range.min; taskbarState.direction = 1 }
  if (nextX >= metrics.range.max) { nextX = metrics.range.max; taskbarState.direction = -1 }
  const rx = Math.round(nextX)
  if (rx !== x) {
    win.setPosition(rx, y)
    saveSettings({ ...loadSettings(), x: rx, y })
  }
  taskbarState.x = rx
  win.webContents.send('pet:walk-state', { walking: true, direction: taskbarState.direction, resting: false })
}

ipcMain.handle('pet:taskbar:get', () => taskbarPayload())

ipcMain.handle('pet:taskbar:enter', () => { enterTaskbarMode(); return taskbarPayload() })

ipcMain.handle('pet:taskbar:leave', () => { exitTaskbarMode(); return taskbarPayload() })

ipcMain.handle('pet:taskbar:walk', (_event, direction) => {
  // A walk the user asked for is not an idle stroll: the idle engine must leave it alone.
  idleWalk.autoWalking = false
  if (taskbarState.walking) {
    stopWalking()
    saveSettings({ ...loadSettings(), walking: false })
  } else {
    // Manual walks are not replayed on the next start: waking up to a pet pacing the taskbar is
    // surprising. The idle engine takes over once it has been quiet again.
    startWalking(Number(direction) >= 0 ? 1 : -1)
    saveSettings({ ...loadSettings(), walking: false })
  }
  return taskbarPayload()
})

ipcMain.handle('pet:taskbar:height', (_event, value) => {
  taskbarCardHeight = clampTaskbarHeight(value)
  applyTaskbarGeometry()
  return taskbarPayload()
})

ipcMain.handle('pet:taskbar:metrics', () => desktopMetrics())

/* ────────────────────────────── idle strolling ─────────────────────────────── */

/**
 * When nothing is happening the pet gets bored and goes for a walk on the taskbar by itself.
 *
 * "Nothing happening" is judged from the pet state the main process already tracks (turns, tool
 * calls, success toasts) plus real user activity: an open card, the mouse over the pet, or a drag
 * all count as busy. Rules:
 *
 *   idle for IDLE_BEFORE_WALK_MS  → go up on the taskbar (if not already there) and stroll
 *   state turns busy              → stop right away; an auto-started walk also returns to the desktop
 *   card opened / hovered / drag  → pause until it is idle again
 *
 * On by default; turn it off from the tray menu or `{"idleWalk": false}` in pet-window.json.
 */
const IDLE_BEFORE_WALK_MS = Number(process.env.PET_IDLE_WALK_MS) > 0 ? Number(process.env.PET_IDLE_WALK_MS) : 9000
const idleWalk = {
  enabled: true,
  /** True when the current walk was started by the idle engine (not by the user pressing 散步). */
  autoWalking: false,
  timer: null,
  /** Wall ms when the pet became busy (turn started); 0 while idle. */
  busySince: 0,
  /** Whether the last state seen by pushState counted as busy (for edge-triggered clock resets). */
  busyCounted: false,
  /** Timer that ends a single stroll after a random 20-60 s so the pet never walks forever. */
  strollTimer: null,
  /** Wall ms when the current quiet spell began. */
  idleSince: Date.now(),
  /** True while the engine itself resizes/repositions the window (not a human move). */
  movingWindow: false,
  hover: false,
  cardOpen: false,
}

function petIsBusy() {
  const status = petState?.status
  return status === 'busy' || status === 'success' || status === 'error'
}

/**
 * Should the current state keep the pet from strolling? A "busy" state from the log-feed fallback
 * is ignored while the page bridge is fresh: the feed follows the most recently written session
 * log, which may be some other conversation working in the background, while the page knows what
 * the user is actually looking at.
 */
function countsAsBusy() {
  if (!petIsBusy()) return false
  const pageFresh = pageConnected && pageConnectedAt && Date.now() - pageConnectedAt < PAGE_BRIDGE_FRESH_MS
  return !(pageFresh && petState?.fromBridge !== true)
}

/**
 * How long the pet has been idle. `busySince` marks an ongoing busy/interactive spell (its length,
 * not the quiet time, is what matters then); otherwise the clock runs from `idleSince`, so a pet
 * that has been quiet for an hour stays quiet instead of being restarted every second.
 */
function idleSinceMs() {
  if (idleWalk.busySince) return Date.now() - idleWalk.busySince
  return Date.now() - idleWalk.idleSince
}

/** Start the idle clock now (state changed, card opened, pointer entered, walk stopped...). */
function resetIdleClock() {
  idleWalk.busySince = 0
  idleWalk.idleSince = Date.now()
}

function canStroll() {
  if (!idleWalk.enabled) return false
  if (!win || win.isDestroyed() || !win.isVisible()) return false
  if (idleWalk.hover || idleWalk.cardOpen || dragState.active) return false
  if (countsAsBusy()) return false
  if (taskbarState.walking) return false
  return idleSinceMs() >= IDLE_BEFORE_WALK_MS
}

/** Start strolling because the pet is bored. Remembers that this walk was automatic. */
function startIdleWalk() {
  if (!canStroll()) return false
  idleWalk.autoWalking = true
  const direction = Math.random() < 0.5 ? -1 : 1
  const wasOnBar = taskbarMode
  if (!wasOnBar) {
    // Coming up from the desktop: land at the right end so the first stroll crosses the bar.
    const metrics = desktopMetrics()
    idleWalk.movingWindow = true
    try {
      taskbarMode = true
      taskbarCardHeight = TASKBAR_PET
      setWindowSize(TASKBAR_PET)
      win.setPosition(metrics.range.max, metrics.lineDip - TASKBAR_PET)
    } finally { idleWalk.movingWindow = false }
    saveSettings({ ...loadSettings(), x: metrics.range.max, y: metrics.lineDip - TASKBAR_PET, taskbar: true })
  }
  startWalking(direction)
  return true
}

/**
 * Stop strolling. `fromIdleEngine` means the pet got busy: only then does an automatic walk also
 * hop back down to the desktop, so a walk the user asked for is left alone.
 */
function stopIdleWalk(fromIdleEngine) {
  const wasAuto = idleWalk.autoWalking
  stopWalking()
  idleWalk.autoWalking = false
  if (fromIdleEngine && wasAuto && taskbarMode) exitTaskbarMode()
  resetIdleClock()
}

/**
 * One-second heartbeat: cheap (memory + isVisible). It keeps the idle clock correct while busy and
 * sends the pet for a stroll once the quiet spell is long enough.
 */
function idleTick() {
  if (!win || win.isDestroyed()) return
  const busy = countsAsBusy() || idleWalk.cardOpen || idleWalk.hover || dragState.active
  if (busy) {
    // Remember when the busy spell started, so idleness is counted from when it ends.
    if (!idleWalk.busySince) idleWalk.busySince = Date.now()
    if (taskbarState.walking && idleWalk.autoWalking) stopIdleWalk(true)
    return
  }
  if (idleWalk.busySince) resetIdleClock()
  if (!taskbarState.walking && canStroll()) startIdleWalk()
}

function startIdleLoop() {
  if (idleWalk.timer) return
  idleWalk.timer = setInterval(idleTick, 1000)
  idleWalk.timer.unref?.()
}

function setIdleWalkEnabled(enabled) {
  idleWalk.enabled = Boolean(enabled)
  resetIdleClock()
  saveSettings({ ...loadSettings(), idleWalk: idleWalk.enabled })
  if (!idleWalk.enabled && idleWalk.autoWalking) stopIdleWalk(false)
  updateTray()
  return idleWalk.enabled
}

/** Renderer tells us when the user opens the card or hovers the pet, so the stroll can pause. */
ipcMain.handle('pet:ui:idle', (_event, info) => {
  let changed = false
  if (info && typeof info.cardOpen === 'boolean' && info.cardOpen !== idleWalk.cardOpen) { idleWalk.cardOpen = info.cardOpen; changed = true }
  if (info && typeof info.hover === 'boolean' && info.hover !== idleWalk.hover) { idleWalk.hover = info.hover; changed = true }
  if (!changed) return { enabled: idleWalk.enabled, walking: taskbarState.walking }
  if (idleWalk.cardOpen || idleWalk.hover) {
    if (!idleWalk.busySince) idleWalk.busySince = Date.now()
    if (taskbarState.walking && idleWalk.autoWalking) stopIdleWalk(true)
  } else {
    // Left alone again: give it a moment before it wanders off.
    resetIdleClock()
  }
  return { enabled: idleWalk.enabled, walking: taskbarState.walking }
})

ipcMain.handle('pet:idlewalk:get', () => ({ enabled: idleWalk.enabled, autoWalking: idleWalk.autoWalking, idleForMs: idleSinceMs() }))

ipcMain.handle('pet:idlewalk:set', (_event, enabled) => ({ enabled: setIdleWalkEnabled(enabled), autoWalking: idleWalk.autoWalking }))

/**
 * QA / preview hook: inject a synthetic state through the same pushState path the bridge and the
 * watcher use, so screenshot and idle-walk smoke scripts exercise the real bookkeeping.
 */
ipcMain.handle('pet:state:inject', (_event, next) => {
  if (!next || typeof next !== 'object') return petState
  pushState({ ...next, fromBridge: false, at: Date.now() })
  return petState
})

/* ────────────────────────────── drag / window control IPC ─────────────────────────────── */

ipcMain.handle('pet:drag', (_event, delta) => {
  if (!win || win.isDestroyed()) return
  if (!dragState.active) { dragState.active = true; stopWalking() }
  const [x, y] = win.getPosition()
  const scale = screen.getPrimaryDisplay().scaleFactor || 1
  const next = clampToDisplays(
    Math.round(x + Number(delta?.dx ?? 0) * scale),
    Math.round(y + Number(delta?.dy ?? 0) * scale),
  )
  win.setPosition(next.x, next.y)
})

const dragState = { active: false }

ipcMain.handle('pet:dragStart', () => {
  if (!win || win.isDestroyed()) return null
  const [x, y] = win.getPosition()
  return { x, y }
})

ipcMain.handle('pet:dragEnd', () => {
  if (!win || win.isDestroyed()) return
  dragState.active = false
  const [x, y] = win.getPosition()
  saveSettings({ ...loadSettings(), x, y })
  // Dropping the pet near the taskbar snaps it on; dragging it up onto the desktop frees it.
  const metrics = desktopMetrics()
  const [, height] = win.getSize()
  if (Math.abs(y + height - metrics.lineDip) <= 18 || y + height >= metrics.lineDip) {
    snapToTaskbar(x)
  } else if (taskbarMode) {
    exitTaskbarMode()
    ensureOnScreen()
  }
  // A human just put the pet down: the quiet spell starts over from here.
  resetIdleClock()
})

/** Put the pet on the taskbar at (or near) a given x, feet exactly on the bar. */
function snapToTaskbar(x) {
  if (!win || win.isDestroyed()) return
  const metrics = desktopMetrics()
  stopWalking()
  taskbarMode = true
  if (!taskbarCardHeight) taskbarCardHeight = TASKBAR_PET
  taskbarCardHeight = clampTaskbarHeight(taskbarCardHeight)
  const rx = Math.min(Math.max(Math.round(x ?? win.getPosition()[0]), metrics.range.min), metrics.range.max)
  setWindowSize(taskbarCardHeight)
  win.setPosition(rx, metrics.lineDip - taskbarCardHeight)
  saveSettings({ ...loadSettings(), x: rx, y: metrics.lineDip - taskbarCardHeight, taskbar: true })
  pushTaskbarState()
}

/**
 * The window is a 252×320 stage, while the pet/card only cover part of it. At start-up (and after
 * every card state change) we are click-through so transparent padding never swallows a desktop
 * click. The renderer keeps the area over the pet/card and real buttons interactive.
 *
 * With `forward: true` Windows keeps delivering movement to the window while it is click-through.
 * Pass those positions to the renderer, which turns interactivity on/off with elementFromPoint.
 */
let pointerInWindow = false
let pointerPollTimer = null
const pointerPoll = { pointer: { x: -1, y: -1 }, misses: 0, lastSent: '' }
function stopPointerPoll() {
  if (pointerPollTimer) { clearInterval(pointerPollTimer); pointerPollTimer = null }
}
/**
 * Polls the real cursor from main (~40 Hz): a click-through window does not reliably receive hover
 * moves, so the renderer is told where the pointer is and decides, via elementFromPoint, whether it
 * is over the pet/card. Cheap: one Win32 call per tick. Sent every tick on purpose: an update
 * skipped for "cursor did not move" can miss the renderer listener right after a reload and leave
 * the window click-through while the pointer is visibly on the pet.
 */
function startPointerPoll(owner) {
  stopPointerPoll()
  const CursorPoint = () => (typeof screen.getCursorScreenPoint === 'function' ? screen.getCursorScreenPoint() : null)
  pointerPollTimer = setInterval(() => {
    if (!win || win.isDestroyed() || win !== owner) { stopPointerPoll(); return }
    if (dragState.active) return // the renderer owns pointer capture while dragging
    const pt = CursorPoint()
    if (!pt) return
    // Emit on every tick, not only when the cursor moves: a click can land on the first tick
    // after the renderer (re)attached its listener, and a missed update would leave the window
    // click-through while the pointer sits on the pet — the click then goes to the desktop.
    const [wx, wy] = win.getPosition()
    win.webContents.send('pet:pointer', { hover: true, clientX: pt.x - wx, clientY: pt.y - wy })
  }, 24)
  pointerPollTimer.unref?.()
}
function setPointerTracker(enabled) {
  if (!win || win.isDestroyed()) return
  // Preview/QA instances (own temp user-data-dir) are for screenshots and synthetic events: they
  // must stay fully interactive at boot instead of following the user's real pointer position.
  if (enabled && PREVIEW_MODE) {
    win.setIgnoreMouseEvents(false)
    return
  }
  win.setIgnoreMouseEvents(Boolean(enabled), { forward: true })
}
ipcMain.handle('pet:pointer', (event, info) => forwardPointerMotion(event, info))
function forwardPointerMotion(event, info) {
  if (!win || win.isDestroyed() || !info) return
  const [wx, wy] = win.getPosition()
  const clientX = Number(info.clientX)
  const clientY = Number(info.clientY)
  const [width, height] = win.getSize()
  const inside = clientX >= 0 && clientY >= 0 && clientX < width && clientY < height
  if (!inside && !pointerInWindow) return
  pointerInWindow = inside
  win.webContents.send('pet:pointer', inside ? { hover: true, clientX, clientY } : { hover: false })
}
ipcMain.handle('pet:setClickThrough', (_event, through, options) => {
  if (!win || win.isDestroyed()) return
  win.setIgnoreMouseEvents(Boolean(through), { forward: options?.forward !== false })
})
// Renderer re-probes the OS cursor after a card/state/layout change: the pointer may not have moved
// since the last tick, yet the element under it (pet -> card, card closed) just appeared/vanished.
function sendCurrentPointer() {
  if (!win || win.isDestroyed()) return
  if (!pointerPollTimer) return
  if (dragState.active) return
  const pt = screen.getCursorScreenPoint()
  if (!pt) return
  pointerPoll.pointer = { x: -1, y: -1 }
  const [wx, wy] = win.getPosition()
  win.webContents.send('pet:pointer', { hover: true, clientX: pt.x - wx, clientY: pt.y - wy })
}
ipcMain.handle('pet:pointer:probe', () => { sendCurrentPointer() })

ipcMain.handle('pet:resetPosition', () => { resetPosition() })

function resetPosition() {
  if (!win || win.isDestroyed()) return
  stopWalking()
  const area = screen.getPrimaryDisplay().workArea
  const metrics = desktopMetrics()
  // Right-clicking a pet that is on the taskbar leaves it on the taskbar, at the right end.
  const height = taskbarMode ? taskbarCardHeight || TASKBAR_PET : WIN_H
  setWindowSize(height)
  const x = metrics.range.max
  const y = taskbarMode ? metrics.lineDip - height : area.y + area.height - height - EDGE_MARGIN
  win.setPosition(x, y)
  saveSettings({ ...loadSettings(), x, y, ...(taskbarMode ? { taskbar: true } : {}) })
  setTimeout(ensureOnScreen, 80)
}

/** Keep the window fully on an attached display after a drag. */
function clampToDisplays(x, y) {
  const displays = screen.getAllDisplays()
  const inside = displays.some(display => {
    const area = display.workArea
    return x + WIN_W > area.x && x < area.x + area.width && y + WIN_H > area.y && y < area.y + area.height
  })
  if (inside) return { x, y }
  return initialPosition({})
}

ipcMain.handle('pet:quit', () => { app.isQuitting = true; app.quit() })

ipcMain.handle('pet:openDsh', () => {
  const exe = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  if (fs.existsSync(exe)) {
    try { shell.openPath(exe) } catch { /* ignore */ }
    return true
  }
  try { shell.openExternal('http://127.0.0.1:57424') } catch { /* ignore */ }
  return true
})

/** Ask Windows to re-show the first instance instead of opening a second pet. */
ipcMain.handle('pet:activate', () => {
  if (!win || win.isDestroyed()) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
})

/* ────────────────────────────── appearance: themes & skins ─────────────────────────────── */

/**
 * Serve one sprite image from the appearance folders over `pet-sprite://`. The custom scheme
 * keeps the page CSP strict (`img-src pet-sprite:`) while still letting the user point a pack at
 * any local image. `pet-sprite://p/<folder>/<relative path>` where folder is `themes/<dir>` or
 * `skins/<dir>`.
 */
function registerSpriteScheme() {
  try {
    protocol.handle(SPRITE_SCHEME, (request) => {
      try {
        // pet-sprite://pack/<encoded pack folder>/<relative path>
        const url = new URL(request.url)
        const host = decodeURIComponent(url.hostname || '')
        if (host !== 'pack') return new Response('not found', { status: 404 })
        // pathname: /<encoded folder>/<relative path…>; the folder may itself contain slashes once decoded.
        const raw = url.pathname.split('/').filter(Boolean)
        if (!raw.length) return new Response('not found', { status: 404 })
        const folder = decodeURIComponent(raw[0])
        const relative = safeRelative(raw.slice(1).map(decodeURIComponent).join('/'))
        if (!relative || !SPRITE_EXT.test(relative)) return new Response('not found', { status: 404 })
        const resolved = path.resolve(folder)
        const allowed = [path.resolve(themesDir()), path.resolve(skinsDir())]
        if (!allowed.some(root => resolved === root || resolved.startsWith(root + path.sep))) return new Response('not found', { status: 404 })
        const target = path.resolve(resolved, relative)
        if (!target.startsWith(resolved + path.sep)) return new Response('not found', { status: 404 })
        const stat = fs.statSync(target)
        if (!stat.isFile() || stat.size > MAX_SPRITE_BYTES) return new Response('too large', { status: 413 })
        const body = fs.readFileSync(target)
        const ext = path.extname(target).toLowerCase()
        const type = ext === '.svg' ? 'image/svg+xml' : ext === '.gif' ? 'image/gif' : ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'application/octet-stream'
        return new Response(body, { status: 200, headers: { 'content-type': type, 'cache-control': 'no-cache' } })
      } catch { return new Response('not found', { status: 404 }) }
    })
  } catch { /* scheme already registered (hot reload in dev) */ }
}

ipcMain.handle('pet:appearance:get', () => {
  const scanned = scanAppearance()
  return { ...scanned, active: { ...appearance } }
})

ipcMain.handle('pet:appearance:refresh', () => {
  const scanned = scanAppearance()
  return { ...scanned, active: { ...appearance } }
})

ipcMain.handle('pet:appearance:select', (_event, patch) => {
  const next = saveAppearanceState({
    theme: typeof patch?.theme === 'string' ? patch.theme : appearance.theme,
    skin: typeof patch?.skin === 'string' ? patch.skin : appearance.skin,
    mode: patch?.mode === 'dark' || patch?.mode === 'light' ? patch.mode : 'auto',
  })
  appearance = { theme: next.theme, skin: next.skin, mode: next.mode }
  saveSettings({ ...loadSettings(), appearance })
  if (win && !win.isDestroyed()) win.webContents.send('pet:appearance-changed', appearance)
  return appearance
})

/** Open the appearance folders in Explorer so the user can drop packs in them. */
ipcMain.handle('pet:appearance:openFolder', (_event, which) => {
  const target = which === 'skins' ? skinsDir() : themesDir()
  try { fs.mkdirSync(target, { recursive: true }); shell.openPath(target) } catch { /* ignore */ }
  return target
})

/** One sprite-sheet animation test kick: the renderer plays a state for a few seconds. */
function cyclePreviewState(kind) {
  if (!win || win.isDestroyed()) return
  win.webContents.send('pet:preview-state', kind)
}

/* ────────────────────────────── bridge: state file ← page ─────────────────────────────── */

const bridgeRoot = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'dsh-desktop-pet')
/**
 * Preview/QA instances (`--user-data-dir=` in %TEMP%) read the bridge files of the real pet as a
 * live DSH can be connected at the same time. Copying the feed/state into the preview's own temp
 * folder keeps screenshots reproducible: a real turn switching to "thinking" cannot overwrite a
 * synthetic "working · pwsh" fixture halfway through a capture.
 */
const previewBridgeRoot = PREVIEW_MODE ? path.join(app.getPath('userData'), 'bridge-preview') : ''
if (previewBridgeRoot) { try { fs.mkdirSync(previewBridgeRoot, { recursive: true }) } catch { /* ignore */ } }
if (previewBridgeRoot) {
  for (const name of ['dsh-pet-state.json', 'dsh-pet-feed.json', 'dsh-pet-page.json', 'dsh-pet-handoff-result.json']) {
    try { fs.copyFileSync(path.join(bridgeRoot, name), path.join(previewBridgeRoot, name)) } catch { /* file missing */ }
  }
}
const stateFile = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-state.json')
const feedFile = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-feed.json')
/** The page bridge's heartbeat: `{ bridge: true, connected, sessionId, running, at }`. */
const pageFile = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-page.json')
/** One-shot hand-off files: the pet writes the request, the page writes the result. */
const handoffFile = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-handoff.json')
const handoffResultFile = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-handoff-result.json')
/** Debug trail for the messaging path (appended on failures only). */
const messageLog = path.join(previewBridgeRoot || bridgeRoot, 'dsh-pet-message.log')
for (const dir of [previewBridgeRoot || bridgeRoot]) { try { fs.mkdirSync(dir, { recursive: true }) } catch { /* ignore */ } }

function logMessage(line) {
  try { fs.appendFileSync(messageLog, new Date().toISOString() + ' ' + line + '\n', 'utf8') } catch { /* best effort */ }
}

/** Is the page bridge alive right now? (Its heartbeat refreshes every ~0.7–2 s.) */
const PAGE_FRESH_MS = 6000
function readPageHeartbeat() {
  try {
    const raw = JSON.parse(fs.readFileSync(pageFile, 'utf8'))
    if (!raw || raw.bridge !== true || raw.connected !== true) return undefined
    if (Date.now() - Number(raw.at || 0) > PAGE_FRESH_MS) return undefined
    return raw
  } catch { return undefined }
}

function pushState(next) {
  if (next && next.fromBridge === true && next.connected !== false) {
    pageConnected = true
    pageConnectedAt = Date.now()
    next.pageConnected = true
    next.pageConnectedAt = pageConnectedAt
  } else if (next && next.fromBridge === true) {
    pageConnected = false
  }
  const previousStatus = petState?.status
  petState = next
  if (win && !win.isDestroyed()) win.webContents.send('pet:state', next)
  // Only a real status CHANGE touches the idle clock: the bridge rewrites its state file every
  // second even while idle, and heartbeats must not keep the pet from going for a walk.
  //
  // The page bridge is authoritative. The log-feed fallback only knows the most recent session log,
  // which may belong to another conversation — when it reports "busy" while the page says idle, we
  // are looking at background work, not at the user's turn, so such a state must not count as busy
  // (otherwise the pet would never be allowed to stroll).
  if (typeof idleWalk !== 'undefined' && idleWalk) {
    const busy = countsAsBusy()
    const wasBusy = idleWalk.busyCounted === true
    idleWalk.busyCounted = busy
    if (busy) {
      if (!idleWalk.busySince || previousStatus !== next.status) idleWalk.busySince = Date.now()
      if (taskbarState.walking && idleWalk.autoWalking) stopIdleWalk(true)
    } else if (wasBusy) {
      // Work just ended (or the log feed's background turn does not count): the quiet spell starts now.
      resetIdleClock()
    }
  }
  updateTray()
}

function normalizeBridge(raw) {
  const statusMap = { busy: 'busy', done: 'success', idle: 'idle', error: 'error' }
  return {
    status: statusMap[raw.status] || 'idle',
    activity: raw.activity || '',
    title: raw.title || '',
    text: raw.text || '',
    connected: raw.connected !== false,
    sessionId: raw.sessionId || '',
    fromBridge: true,
    at: Number(raw.updatedAt ?? Date.now()),
  }
}

let stateStamp = 0
function readBridgeState() {
  try {
    const stat = fs.statSync(stateFile)
    if (stat.mtimeMs === stateStamp) return
    stateStamp = stat.mtimeMs
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    if (!raw || typeof raw !== 'object') return
    const next = normalizeBridge(raw)
    const wasBusy = petState.status === 'busy'
    const previous = petState
    pushState(next)
    if (wasBusy && next.status === 'success') notifyFinished(previous)
    if (wasBusy && next.status === 'error') notifyFailed(previous)
  } catch { /* file not written yet */ }
}

/**
 * Read the Host session feed directly (the log watcher writes it every ~300 ms). Using it here
 * instead of only through watcher callbacks means the pet follows sessions that are not open in
 * the page, and it keeps "busy → done" bookkeeping in one place with the page bridge path.
 */
let feedStamp = 0
function readFeedState() {
  try {
    const stat = fs.statSync(feedFile)
    if (stat.mtimeMs === feedStamp) return
    feedStamp = stat.mtimeMs
    const raw = JSON.parse(fs.readFileSync(feedFile, 'utf8'))
    if (!raw || typeof raw !== 'object' || !raw.sessionId) return
    /**
     * The page bridge usually owns the pet state (it follows page-side events the log feed cannot
     * see yet), so while its heartbeat is fresh the feed is ignored — EXCEPT when the feed says the
     * session is running and the bridge says it is not. Two things make the bridge under-report:
     * a background DSH window is timer-throttled (its heartbeat can lag by a minute) and its
     * running-detection depends on a page-side status table. The session log is written by the Host
     * itself, so "the log says busy" is the stronger signal; without this the pet sat on 待命 while
     * a turn was running.
     */
    const pageFresh = pageConnected && pageConnectedAt && Date.now() - pageConnectedAt < PAGE_BRIDGE_FRESH_MS
    if (pageFresh) {
      const feedBusy = raw.status === 'busy' || raw.status === 'error' || raw.status === 'success'
      if (!feedBusy) return
      const current = petState
      const bridgeSaysIdle = !current || current.status === 'idle'
      if (!bridgeSaysIdle) return
    }
    const next = {
      status: raw.status === 'busy' ? 'busy' : raw.status === 'error' ? 'error' : raw.status === 'success' ? 'success' : 'idle',
      activity: raw.activity || '',
      title: raw.title || raw.workspace || '对话',
      text: raw.text || '',
      sessionId: raw.sessionId || '',
      connected: true,
      fromBridge: false,
      at: Date.now(),
    }
    const previous = petState
    const same = previous && previous.sessionId === next.sessionId && previous.status === next.status &&
      previous.title === next.title && previous.text === next.text && previous.activity === next.activity &&
      previous.connected === next.connected && previous.fromBridge === next.fromBridge
    if (same) { petState.at = next.at; return }
    const wasBusy = previous.status === 'busy' && previous.sessionId === next.sessionId
    pushState(next)
    if (wasBusy && next.status === 'success') notifyFinished(previous)
    if (wasBusy && next.status === 'error') notifyFailed(previous)
  } catch { /* no feed yet */ }
}

/* ────────────────────────────── notifications ─────────────────────────────── */

function showNotification(title, body) {
  if (!Notification.isSupported()) return false
  try {
    const n = new Notification({
      title: title || APP_NAME,
      body: body || '',
      silent: false,
      timeoutType: 'default',
      icon: appIcon(64) || undefined,
    })
    n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus() } })
    n.show()
    return true
  } catch { return false }
}

function notifyFinished(state) {
  const now = Date.now()
  if (now - lastNotifiedAt < 2500) return
  lastNotifiedAt = now
  const title = state.title || '对话'
  const text = (state.text || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  showNotification('小栗子：任务完成啦 ✓', `「${title}」已经完成。${text ? ' ' + text : ''}`)
  if (win && !win.isDestroyed()) win.webContents.send('pet:celebrate', { kind: 'done', title, text })
}

function notifyFailed(state) {
  const now = Date.now()
  if (now - lastNotifiedAt < 2500) return
  lastNotifiedAt = now
  const title = state.title || '对话'
  showNotification('小栗子：出了点小问题', `「${title}」没有顺利完成，点我查看。`)
  if (win && !win.isDestroyed()) win.webContents.send('pet:celebrate', { kind: 'error' })
}

ipcMain.handle('pet:testNotify', () => {
  showNotification('小栗子：提醒测试', '当对话完成时，我会这样提醒你。')
  return true
})

/* ────────────────────────────── messaging: pet → page ─────────────────────────────── */

/**
 * One message travels as a hand-off pair: the pet writes `dsh-pet-handoff.json` with a fresh token
 * and the page's current session id, the page bridge (running in the DSH window) paints the draft
 * and presses the real Send, then answers in `dsh-pet-handoff-result.json` with the same token.
 * A token mismatch means the page has switched conversations since the card was opened, which is
 * reported instead of silently sending to the wrong chat.
 */
const pendingHandoff = new Map() // token -> { resolve, timer }

function newToken() {
  return 'pet-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex')
}

/** Watch for the page's answer to a hand-off we just wrote. */
let handoffWatch = null
function watchHandoffResult() {
  if (handoffWatch) return
  try {
    handoffWatch = fs.watch(bridgeRoot, () => settleHandoff())
    handoffWatch.on('error', () => { handoffWatch = null })
  } catch { handoffWatch = null }
}

let resultStamp = 0
function settleHandoff() {
  let raw
  try {
    const stat = fs.statSync(handoffResultFile)
    if (stat.mtimeMs === resultStamp) return
    resultStamp = stat.mtimeMs
    raw = JSON.parse(fs.readFileSync(handoffResultFile, 'utf8'))
    fs.unlinkSync(handoffResultFile)
  } catch { return }
  if (!raw || typeof raw !== 'object') return
  const pending = pendingHandoff.get(raw.token)
  if (!pending) return
  clearTimeout(pending.timer)
  pendingHandoff.delete(raw.token)
  pending.resolve({
    ok: raw.ok === true,
    error: raw.error,
    message: raw.message,
    sessionId: raw.sessionId,
  })
}

ipcMain.handle('pet:sendMessage', async (_event, text) => {
  const value = String(text ?? '').trim()
  if (!value) return { ok: false, error: 'empty', message: '说点什么吧' }
  if (value.length > 8000) return { ok: false, error: 'too-long', message: '消息太长了，最多 8000 字' }
  if (PREVIEW_MODE) return { ok: false, error: 'preview', message: '预览模式不会发送到 DSH' }
  const heartbeat = readPageHeartbeat()
  if (!heartbeat) {
    logMessage('no page heartbeat; DSH bridge not loaded or the DSH window is closed')
    return { ok: false, error: 'no-page', message: 'DSH 窗口没有连接（请打开 DSH 主窗口后再试）' }
  }
  const token = newToken()
  const request = { token, text: value, sessionId: heartbeat.sessionId || '', at: Date.now() }
  try {
    fs.writeFileSync(handoffFile, JSON.stringify(request), 'utf8')
  } catch (error) {
    return { ok: false, error: 'io', message: '写入请求失败：' + String(error?.message ?? error) }
  }
  watchHandoffResult()
  // The page polls every ~0.7 s; give it a generous window before declaring failure.
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingHandoff.delete(token)
      try { fs.unlinkSync(handoffFile) } catch { /* consumed already */ }
      logMessage('handoff timeout token=' + token)
      resolve({ ok: false, error: 'timeout', message: 'DSH 页面没有响应，请确认 DSH 主窗口处于打开状态' })
    }, 12000)
    pendingHandoff.set(token, { resolve, timer })
  })
  if (!result.ok) logMessage('handoff failed token=' + token + ' ' + JSON.stringify(result))
  return result
})

/* ────────────────────────────── tray ─────────────────────────────── */

function createTray() {
  // The tray wants a 16px icon (32 on high-DPI); the app icon is the same chestnut.
  let image = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png'))
  if (image.isEmpty()) image = appIcon(16) || nativeImage.createEmpty()
  tray = new Tray(image)
  updateTray()
  tray.on('click', () => {
    if (!win) { createWindow(); return }
    if (win.isVisible()) { stopWalking(); trayHide = true; win.hide() } else { trayHide = false; win.show(); win.focus() }
  })
  tray.on('double-click', () => { if (win) { win.show(); win.focus(); win.webContents.send('pet:open-chat') } })
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: petState.status === 'busy' ? '小栗子在忙…' : '显示小栗子', click: () => { if (win) { win.show(); win.focus() } } },
    { label: '和小栗子说话', click: () => { if (win) { win.show(); win.focus(); win.webContents.send('pet:open-chat') } } },
    { label: '回到右下角', click: () => resetPosition() },
    { label: '打开 DSH', click: () => ipcMain._openDsh?.() },
    { type: 'separator' },
    { label: '闲着的时候自己散步', type: 'checkbox', checked: idleWalk.enabled, click: () => setIdleWalkEnabled(!idleWalk.enabled) },
    taskbarMode
      ? { label: taskbarState.walking ? '停下脚步' : '在任务栏上散步', click: () => { if (taskbarState.walking) stopWalking(); else startWalking(1) } }
      : { label: '站到任务栏上', click: () => { if (win) { win.show(); enterTaskbarMode() } } },
    { label: '离开任务栏（回到桌面）', enabled: taskbarMode, click: () => exitTaskbarMode() },
    { type: 'separator' },
    {
      label: '主题与动画…',
      submenu: [
        { label: '打开主题选择', click: () => { if (win) { win.show(); win.focus(); win.webContents.send('pet:open-appearance') } } },
        { label: '打开主题文件夹', click: () => openAppearanceFolder('themes') },
        { label: '打开动画皮肤文件夹', click: () => openAppearanceFolder('skins') },
        { type: 'separator' },
        ...appearancePreviewItems(),
      ],
    },
    { type: 'separator' },
    { label: '测试提醒', click: () => showNotification('小栗子：提醒测试', '当对话完成时，我会这样提醒你。') },
    { type: 'separator' },
    { label: '退出小栗子', click: () => { app.isQuitting = true; app.quit() } },
  ])
}

function openAppearanceFolder(which) {
  const target = which === 'skins' ? skinsDir() : themesDir()
  try { fs.mkdirSync(target, { recursive: true }); shell.openPath(target) } catch { /* ignore */ }
}

/** Tray shortcuts to try each animation state on the pet without waiting for a real turn. */
function appearancePreviewItems() {
  const states = [
    ['idle', '待机'], ['thinking', '思考中'], ['responding', '回复中'],
    ['working', '处理中'], ['success', '完成'], ['error', '出错'],
  ]
  return states.map(([state, label]) => ({
    label: `播放「${label}」`,
    click: () => { if (win) { win.show(); win.focus(); cyclePreviewState(state) } },
  }))
}

function updateTray() {
  if (!tray || tray.isDestroyed?.()) return
  try {
    const tooltip = petState.status === 'busy' ? '小栗子 · 正在处理'
      : petState.status === 'success' ? '小栗子 · 已完成 ✓'
        : petState.status === 'error' ? '小栗子 · 出了点问题'
          : '小栗子 · 随时待命'
    tray.setToolTip(tooltip)
    tray.setContextMenu(trayMenu())
  } catch { /* tray may be gone */ }
}

/* ────────────────────────────── watcher fallback & boot ─────────────────────────────── */

function startWatcher() {
  const root = path.join(os.homedir(), '.dsh', 'sessions')
  // The page bridge (`dsh-pet-bridge`) republishes this feed for the pet UI; the log watcher only
  // contributes what the session log knows.
  watcher = new SessionWatcher(root, { feedDir: bridgeRoot })
  watcher.on('change', state => {
    // The page bridge is authoritative while it is loaded and alive; the log watcher fills in idle.
    if (pageConnected && pageConnectedAt && Date.now() - pageConnectedAt < PAGE_BRIDGE_FRESH_MS) return
    const mapped = {
      status: state.status === 'busy' ? 'busy' : state.status === 'error' ? 'error' : state.status === 'success' ? 'success' : 'idle',
      activity: state.activity || '',
      title: state.title || state.workspace || '对话',
      text: state.text || '',
      ID: state.sessionId || '',
      connected: false,
      fromBridge: false,
      at: Date.now(),
    }
    // "Done" fires per session: another conversation that was already idle must neither consume
    // nor inherit the pending reminder.
    const wasBusy = petState.status === 'busy' && (!petState.ID || petState.ID === mapped.ID)
    const previous = petState
    pushState(mapped)
    if (wasBusy && mapped.status === 'success') notifyFinished(previous ?? mapped)
    if (wasBusy && mapped.status === 'error') notifyFailed(mapped)
    // Persist what the log knows, so a restart while DSH is closed still shows the last state.
    try {
      const data = path.join(app.getPath('userData'), 'pet-last-state.json')
      fs.writeFileSync(data, JSON.stringify({ ...mapped, savedAt: Date.now() }), 'utf8')
    } catch { /* best effort */ }
  })
  watcher.start()
}

ipcMain._openDsh = () => {
  const exe = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe')
  if (fs.existsSync(exe)) { try { shell.openPath(exe) } catch { /* ignore */ } }
}

// Windows identity (name / AppUserModelID / icon) before any window or notification exists.
applyAppIdentity()

// One companion only: a second launch (logon autostart racing a click, a re-run of the launcher)
// exits immediately and wakes the running pet instead of stacking another window on top of it.
// A preview/QA instance (`--user-data-dir=...`) is its own application instance and must never be
// blocked by the real pet: the Electron requestSingleInstanceLock() is process-wide per app id, so
// it is skipped there (the heartbeat lock file below is already keyed per user-data dir).
if (!PREVIEW_MODE && !app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
/**
 * The lock alone proved unreliable for this staged runtime (three concurrent launches each
 * received it), so the pet also keeps a heartbeat lock file. A new instance waits (asynchronously —
 * never blocking the main thread, which would stall Electron's own startup) for a live owner to
 * move aside, then yields: it hands over through the standard second-instance message and exits.
 */
const INSTANCE_FILE = path.join(bridgeRoot, 'dsh-pet-instance.json')
let instanceOwner = false
/** Which pet owns this process' user-data directory, for the `--user-data-dir` preview mode. */
const USER_DATA_TAG = (() => {
  try {
    const arg = process.argv.find(value => value.startsWith('--user-data-dir='))
    return arg ? crypto.createHash('sha1').update(arg).digest('hex').slice(0, 8) : ''
  } catch { return '' }
})()
function instanceFile() {
  return USER_DATA_TAG ? path.join(bridgeRoot, `dsh-pet-instance-${USER_DATA_TAG}.json`) : INSTANCE_FILE
}
function readInstance() {
  try { return JSON.parse(fs.readFileSync(instanceFile(), 'utf8')) } catch { return undefined }
}
function writeInstance() {
  try {
    fs.mkdirSync(bridgeRoot, { recursive: true })
    fs.writeFileSync(instanceFile(), JSON.stringify({ pid: process.pid, at: Date.now(), version: app.getVersion() }), 'utf8')
    const confirm = readInstance()
    return Boolean(confirm && Number(confirm.pid) === process.pid)
  } catch { return false }
}
/**
 * Try to become the one pet. Returns 'owner' | 'yield' | 'retry'; the caller decides what a retry
 * means, so this stays usable from an async loop that never blocks the event loop.
 */
function tryClaimInstance() {
  const holder = readInstance()
  // Another live pet owns the slot when its heartbeat is fresh and its pid answers. A stale record
  // (a crashed run, or a pid that has since been reused) is retired and taken over.
  const fresh = holder && Date.now() - Number(holder.at || 0) < 12000
  const alive = fresh && isAlive(holder.pid)
  if (alive) return 'yield'
  if (writeInstance()) { instanceOwner = true; return 'owner' }
  return 'retry'
}
function isAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false
  try { process.kill(Number(pid), 0); return true } catch { return false }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
/**
 * Settle the single-instance question without ever blocking the main thread. A `sleepSync` here
 * used to park Electron's startup thread, so `whenReady()` resolved before the window factory could
 * run and the app fell through its whole bootstrap without showing anything.
 */
async function settleInstance() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = tryClaimInstance()
    if (result === 'owner') return true
    if (result === 'yield') {
      // Another pet is up: ask it to come forward and step aside.
      if (attempt === 9) { app.quit(); process.exit(0) }
      await sleep(250)
      continue
    }
    await sleep(120)
  }
  app.quit()
  process.exit(0)
  return false
}
function heartbeat() {
  if (!instanceOwner) return
  try { fs.writeFileSync(instanceFile(), JSON.stringify({ pid: process.pid, at: Date.now(), version: app.getVersion() }), 'utf8') } catch { /* ignore */ }
}
/**
 * Preview instances (own user-data dir) leave per-directory lock files behind; drop the ones whose
 * owner is gone so the shared bridge folder does not collect stale records.
 */
function pruneStaleInstanceFiles() {
  if (!USER_DATA_TAG) return
  try {
    for (const name of fs.readdirSync(bridgeRoot)) {
      if (!/^dsh-pet-instance-[0-9a-f]{8}\.json$/.test(name)) continue
      const file = path.join(bridgeRoot, name)
      let record
      try { record = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { record = undefined }
      if (!record || !isAlive(record.pid)) { try { fs.unlinkSync(file) } catch { /* ignore */ } }
    }
  } catch { /* bridge folder may not exist yet */ }
}
pruneStaleInstanceFiles()
app.on('second-instance', () => {
  if (win) { win.show(); win.focus() }
})

/** Boot: wait for Electron, settle who is the one pet, then show the window. */
async function boot() {
  await app.whenReady()
  registerSpriteScheme()
  setInterval(heartbeat, 4000).unref?.()
  await settleInstance()
  // Notifications must be allowed for the pet to announce finished tasks.
  try { notificationsReady = Notification.isSupported() } catch { notificationsReady = false }
  createWindow()
  if (!PREVIEW_MODE) createTray()
  if (!PREVIEW_MODE) startWatcher()
  app.on('activate', () => { if (!win) createWindow() })
  setInterval(() => { readBridgeState(); readFeedState(); settleHandoff() }, 200)
  watchBridgeFiles()
  applyThemePreferences(loadSettings())
  // Idle strolling: on unless the user turned it off in a previous session.
  const savedSettings = loadSettings()
  idleWalk.enabled = savedSettings.idleWalk !== false
  resetIdleClock()
  startIdleLoop()
}
// Must run before `ready`: the page's first sprite sheet is requested right after load.
try {
  protocol.registerSchemesAsPrivileged([
    { scheme: SPRITE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, bypassCSP: false } },
  ])
} catch { /* a dev reload may have registered it already */ }
void boot()

/**
 * The page bridge writes its state every ~280 ms, so it is fresher than the log feed. Only let
 * the log feed drive the pet while the page has been quiet for a while — otherwise a stale feed
 * overwrites "已完成" with the previous "思考中" within one poll.
 */
const PAGE_BRIDGE_FRESH_MS = 2500
/** fs.watch is unreliable on network/AV-scanned folders, so poll a fast stat loop as well. */
function watchBridgeFiles() {
  try {
    const dirWatcher = fs.watch(bridgeRoot, () => { readBridgeState(); readFeedState(); settleHandoff() })
    dirWatcher.on('error', () => {})
  } catch { /* directory missing or unwatchable */ }
}

app.on('window-all-closed', () => {
  if (app.isQuitting) app.quit()
})

app.on('before-quit', () => {
  app.isQuitting = true
  if (watcher) watcher.stop()
  // Remember where the pet stood when the user quit (on the bar, and whether it was strolling).
  try {
    const saved = loadSettings()
    if (win && !win.isDestroyed() && taskbarMode) {
      const [x, y] = win.getPosition()
      saveSettings({ ...saved, x, y, taskbar: true, walking: taskbarState.walking })
    } else {
      saveSettings({ ...saved, taskbar: false, walking: false })
    }
  } catch { /* best effort */ }
  if (instanceOwner) {
    const holder = readInstance()
    if (holder && Number(holder.pid) === process.pid) { try { fs.unlinkSync(instanceFile()) } catch { /* ignore */ } }
  }
})
