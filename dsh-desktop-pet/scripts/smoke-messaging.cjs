// End-to-end test of the pet main process's messaging hand-off, with a simulated page bridge.
// 1) loads dsh-desktop-pet/main.js under stubbed Electron + session-watcher modules
// 2) writes a fresh page heartbeat, invokes pet:sendMessage, asserts the request file appears
// 3) simulates the page's answer, asserts the IPC promise resolves with ok
// 4) checks a stale token cannot settle a pending request and that an offline page is reported
const fs = require('node:fs'), os = require('node:os'), path = require('node:path')

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-msg-'))
process.env.LOCALAPPDATA = root
const bridge = path.join(root, 'dsh-desktop-pet')
fs.mkdirSync(bridge, { recursive: true })
const pageFile = path.join(bridge, 'dsh-pet-page.json')
const handoffFile = path.join(bridge, 'dsh-pet-handoff.json')
const resultFile = path.join(bridge, 'dsh-pet-handoff-result.json')
fs.writeFileSync(pageFile, JSON.stringify({ bridge: true, connected: true, sessionId: 'session-x', running: false, at: Date.now() }))

const handlers = {}
const quitCalls = { count: 0 }
const electron = {
  app: {
    isQuitting: false,
    requestSingleInstanceLock: () => true,
    on: () => {},
    whenReady: () => new Promise(() => {}),
    getPath: () => process.env.TEMP,
    getVersion: () => 'test',
    // The real Electron quits the process here; the stub records it so a regression is visible.
    quit: () => { quitCalls.count += 1 },
  },
  ipcMain: { handle: (name, fn) => { handlers[name] = fn } },
  BrowserWindow: function () {},
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }],
  },
  Tray: function () {},
  Menu: {},
  nativeImage: {},
  Notification: {},
  shell: {},
}
const sessionWatcher = { SessionWatcher: function () { return { on() {}, start() {}, stop() {} } } }

const here = path.dirname(path.dirname(__filename))
const src = fs.readFileSync(path.join(here, 'main.js'), 'utf8')
new Function('require', 'module', 'exports', '__dirname', '__filename', 'process', src)(
  id => (id === 'electron' ? electron : id === './session-watcher' ? sessionWatcher : require(id)),
  { exports: {} }, {}, here, path.join(here, 'main.js'), process)

const send = handlers['pet:sendMessage']
if (typeof send !== 'function') throw new Error('pet:sendMessage handler not registered')
if (quitCalls.count !== 0) throw new Error('module quit during load (single-instance claim failed)')

;(async () => {
  // 1. Happy path: the page answers after reading the request.
  const replyPromise = send({}, '你好，小栗子')
  let request = null
  for (let i = 0; i < 40 && !request; i++) {
    await new Promise(r => setTimeout(r, 30))
    try { request = JSON.parse(fs.readFileSync(handoffFile, 'utf8')) } catch { /* not written yet */ }
  }
  if (!request || !request.token || request.text !== '你好，小栗子' || request.sessionId !== 'session-x') {
    throw new Error('bad hand-off request: ' + JSON.stringify(request))
  }
  console.log('request written:', JSON.stringify(request))
  fs.writeFileSync(resultFile, JSON.stringify({ token: request.token, ok: true, sessionId: 'session-x', at: Date.now() }))
  const reply = await replyPromise
  console.log('reply:', JSON.stringify(reply))
  if (reply.ok !== true || reply.sessionId !== 'session-x') throw new Error('reply not resolved with ok')
  if (fs.existsSync(resultFile)) throw new Error('result file was not consumed')

  // 2. A stale token answer must not settle the pending request.
  const stalePromise = send({}, '再来一条')
  let second = null
  for (let i = 0; i < 40 && !second; i++) {
    await new Promise(r => setTimeout(r, 30))
    try { second = JSON.parse(fs.readFileSync(handoffFile, 'utf8')) } catch { /* not written yet */ }
  }
  fs.writeFileSync(resultFile, JSON.stringify({ token: 'someone-else', ok: true }))
  await new Promise(r => setTimeout(r, 300))
  fs.writeFileSync(resultFile, JSON.stringify({ token: second.token, ok: false, error: 'session-switched', message: 'switched' }))
  const staleReply = await stalePromise
  console.log('stale-token handling:', JSON.stringify(staleReply))
  if (staleReply.ok !== false || staleReply.error !== 'session-switched') throw new Error('stale token not ignored')

  // 3. No live page bridge => clear no-page error instead of a hanging wait.
  fs.writeFileSync(pageFile, JSON.stringify({ bridge: true, connected: false, sessionId: '', running: false, at: Date.now() }))
  const offline = await send({}, '在吗')
  console.log('offline:', JSON.stringify(offline))
  if (offline.ok !== false || offline.error !== 'no-page') throw new Error('offline not reported')

  fs.rmSync(root, { recursive: true, force: true })
  console.log('PASS pet: hand-off request/result handshake, stale-token guard, offline report')
  process.exit(0)
})().catch(error => { console.error('FAIL', error && error.message); fs.rmSync(root, { recursive: true, force: true }); process.exit(1) })
