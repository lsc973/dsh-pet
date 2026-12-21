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
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, Notification, shell } = require('electron')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { SessionWatcher } = require('./session-watcher')

/** Size of the transparent window; the pet draws itself inside it. */
const WIN_W = 252
const WIN_H = 320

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

function initialPosition(saved) {
  const area = screen.getPrimaryDisplay().workArea
  const x = Number.isFinite(saved.x) ? saved.x : area.x + area.width - WIN_W - EDGE_MARGIN
  const y = Number.isFinite(saved.y) ? saved.y : area.y + area.height - WIN_H - EDGE_MARGIN
  return { x, y }
}

/** Nudge the window back inside the primary display when the saved spot left it partly off-screen. */
function ensureOnScreen() {
  if (!win || win.isDestroyed()) return
  const area = screen.getPrimaryDisplay().workArea
  const [x, y] = win.getPosition()
  const maxX = area.x + area.width - WIN_W
  const maxY = area.y + area.height - WIN_H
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
    title: '小栗子',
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
  // Adopt whatever position Electron settles on, so the saved spot always matches the real one.
  win.on('moved', () => {
    if (!win || win.isDestroyed()) return
    const [wx, wy] = win.getPosition()
    saveSettings({ ...loadSettings(), x: wx, y: wy })
  })
  win.webContents.on('did-finish-load', () => {
    if (petState) win.webContents.send('pet:state', petState)
  })
  win.once('show', () => setTimeout(ensureOnScreen, 120))
}

/* ────────────────────────────── drag / window control IPC ─────────────────────────────── */

ipcMain.handle('pet:drag', (_event, delta) => {
  if (!win || win.isDestroyed()) return
  const [x, y] = win.getPosition()
  const scale = screen.getPrimaryDisplay().scaleFactor || 1
  const next = clampToDisplays(
    Math.round(x + Number(delta?.dx ?? 0) * scale),
    Math.round(y + Number(delta?.dy ?? 0) * scale),
  )
  win.setPosition(next.x, next.y)
})

ipcMain.handle('pet:dragStart', () => {
  if (!win || win.isDestroyed()) return null
  const [x, y] = win.getPosition()
  return { x, y }
})

ipcMain.handle('pet:dragEnd', () => {
  if (!win || win.isDestroyed()) return
  const [x, y] = win.getPosition()
  saveSettings({ ...loadSettings(), x, y })
})

/** While a card or the composer is open the window must accept clicks; a bare pet can stay click-through. */
ipcMain.handle('pet:setClickThrough', (_event, through) => {
  if (!win || win.isDestroyed()) return
  win.setIgnoreMouseEvents(Boolean(through), { forward: true })
})

ipcMain.handle('pet:resetPosition', () => { resetPosition() })

function resetPosition() {
  if (!win || win.isDestroyed()) return
  const area = screen.getPrimaryDisplay().workArea
  const x = area.x + area.width - WIN_W - EDGE_MARGIN
  const y = area.y + area.height - WIN_H - EDGE_MARGIN
  win.setPosition(x, y)
  saveSettings({ ...loadSettings(), x, y })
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

/* ────────────────────────────── bridge: state file ← page ─────────────────────────────── */

const bridgeRoot = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'dsh-desktop-pet')
const stateFile = path.join(bridgeRoot, 'dsh-pet-state.json')
const feedFile = path.join(bridgeRoot, 'dsh-pet-feed.json')
/** The page bridge's heartbeat: `{ bridge: true, connected, sessionId, running, at }`. */
const pageFile = path.join(bridgeRoot, 'dsh-pet-page.json')
/** One-shot hand-off files: the pet writes the request, the page writes the result. */
const handoffFile = path.join(bridgeRoot, 'dsh-pet-handoff.json')
const handoffResultFile = path.join(bridgeRoot, 'dsh-pet-handoff-result.json')
/** Debug trail for the messaging path (appended on failures only). */
const messageLog = path.join(bridgeRoot, 'dsh-pet-message.log')
for (const dir of [bridgeRoot]) { try { fs.mkdirSync(dir, { recursive: true }) } catch { /* ignore */ } }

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
  petState = next
  if (win && !win.isDestroyed()) win.webContents.send('pet:state', next)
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
    // While the page bridge is alive it owns the pet state (it follows page-side events the log
    // feed cannot see yet). Only when the page goes quiet for a few seconds does the log feed fill in.
    if (pageConnected && pageConnectedAt && Date.now() - pageConnectedAt < PAGE_BRIDGE_FRESH_MS) return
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
      title: title || '小栗子',
      body: body || '',
      silent: false,
      timeoutType: 'default',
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
  const iconPath = path.join(__dirname, 'assets', 'tray.png')
  let image = nativeImage.createFromPath(iconPath)
  if (image.isEmpty()) image = nativeImage.createEmpty()
  tray = new Tray(image)
  updateTray()
  tray.on('click', () => {
    if (!win) { createWindow(); return }
    if (win.isVisible()) { trayHide = true; win.hide() } else { trayHide = false; win.show(); win.focus() }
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
    { label: '测试提醒', click: () => showNotification('小栗子：提醒测试', '当对话完成时，我会这样提醒你。') },
    { type: 'separator' },
    { label: '退出小栗子', click: () => { app.isQuitting = true; app.quit() } },
  ])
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

// One companion only: a second launch (logon autostart racing a click, a re-run of the launcher)
// exits immediately and wakes the running pet instead of stacking another window on top of it.
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
/**
 * The lock alone proved unreliable for this staged runtime (three concurrent launches each
 * received it), so the pet also keeps a heartbeat lock file. A new instance waits briefly, then
 * yields to a live owner, wakes it through the standard second-instance message, and exits.
 */
const INSTANCE_FILE = path.join(bridgeRoot, 'dsh-pet-instance.json')
let instanceOwner = false
function readInstance() {
  try { return JSON.parse(fs.readFileSync(INSTANCE_FILE, 'utf8')) } catch { return undefined }
}
function claimInstance() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const holder = readInstance()
    // Another live pet owns the slot when its heartbeat is fresh and its pid answers. A stale record
    // (a crashed run, or a pid that has since been reused) is retired and taken over.
    const fresh = holder && Date.now() - Number(holder.at || 0) < 12000
    const alive = fresh && isAlive(holder.pid)
    if (!alive) {
      try {
        fs.mkdirSync(bridgeRoot, { recursive: true })
        fs.writeFileSync(INSTANCE_FILE, JSON.stringify({ pid: process.pid, at: Date.now(), version: app.getVersion() }), 'utf8')
        const confirm = readInstance()
        if (confirm && Number(confirm.pid) === process.pid) { instanceOwner = true; return true }
      } catch { /* retry */ }
    }
    // Another pet is up: ask it to come forward and step aside.
    if (attempt === 9) {
      app.quit()
      process.exit(0)
    }
    sleepSync(250)
  }
  return false
}
function isAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false
  try { process.kill(Number(pid), 0); return true } catch { return false }
}
function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch { /* ignore */ } }
function heartbeat() {
  if (!instanceOwner) return
  try { fs.writeFileSync(INSTANCE_FILE, JSON.stringify({ pid: process.pid, at: Date.now(), version: app.getVersion() }), 'utf8') } catch { /* ignore */ }
}
claimInstance()
setInterval(heartbeat, 4000).unref?.()
app.on('second-instance', () => {
  if (win) { win.show(); win.focus() }
})

app.whenReady().then(() => {
  // Notifications must be allowed for the pet to announce finished tasks.
  try { notificationsReady = Notification.isSupported() } catch { notificationsReady = false }
  createWindow()
  createTray()
  startWatcher()
  app.on('activate', () => { if (!win) createWindow() })
  setInterval(() => { readBridgeState(); readFeedState(); settleHandoff() }, 200)
  watchBridgeFiles()
})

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
  if (instanceOwner) {
    const holder = readInstance()
    if (holder && Number(holder.pid) === process.pid) { try { fs.unlinkSync(INSTANCE_FILE) } catch { /* ignore */ } }
  }
})
