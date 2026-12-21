/** Shared CDP + launch helpers for the appearance preview scripts. */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')

function electronBinary() {
  const staged = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'dsh-desktop-pet', 'runtime', 'electron.exe')
  if (fs.existsSync(staged)) return { binary: staged, stagedApp: true }
  try { return { binary: require(path.join(ROOT, 'node_modules', 'electron')), stagedApp: false } } catch {
    throw new Error('找不到 Electron：先运行 npm install（或先从 start.cjs 启动一次以暂存运行时）')
  }
}

/** Copy the current sources into %TEMP% so the QA instance never runs the real pet's files. */
function stageCopy() {
  const dir = path.join(os.tmpdir(), 'dsh-pet-preview')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const file of ['main.js', 'preload.js', 'session-watcher.js', 'package.json']) fs.copyFileSync(path.join(ROOT, file), path.join(dir, file))
  for (const sub of ['renderer', 'assets']) fs.cpSync(path.join(ROOT, sub), path.join(dir, sub), { recursive: true })
  // example skin folder so the picker has a custom pack to show during QA
  if (fs.existsSync(path.join(ROOT, 'skins-example'))) fs.cpSync(path.join(ROOT, 'skins-example'), path.join(dir, 'skins-example'), { recursive: true })
  return dir
}

/**
 * Launch a QA instance: own copy of the app in %TEMP%, own user-data dir under %TEMP%.
 * Preview mode (user-data-dir) also means a send attempt is refused instead of reaching DSH.
 */
function launchPet(port) {
  const { binary } = electronBinary()
  const appDir = stageCopy()
  const userData = path.join(os.tmpdir(), 'dsh-pet-preview-ud')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE // DSH tool shells export this; GUI Electron must not run as Node
  const exe = binary
  const args = [appDir, '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`]
  const child = spawn(exe, args, { env, stdio: 'ignore', detached: true, cwd: os.tmpdir() })
  child.unref()
  return { child, userData, appDir }
}

async function waitForTarget(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      const targets = await response.json()
      const page = targets.find(target => target.type === 'page' && /renderer[\\/]index\.html/.test(target.url))
      if (page?.webSocketDebuggerUrl) return page
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 300))
  }
  throw new Error(`没有连上桌宠的调试端口 ${port}`)
}

/** Minimal CDP client: one websocket, request/response by id. */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url)
    this.id = 0
    this.pending = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve())
      this.ws.addEventListener('error', () => reject(new Error('CDP 连接失败')))
    })
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(event.data)
      const entry = this.pending.get(message.id)
      if (!entry) return
      this.pending.delete(message.id)
      if (message.error) entry.reject(new Error(message.error.message))
      else entry.resolve(message.result)
    })
  }

  async send(method, params = {}) {
    await this.ready
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'evaluate 失败')
    return result.result?.value
  }

  close() { try { this.ws.close() } catch { /* ignore */ } }
}

/** Screenshot the page itself: works even when the OS window is click-through or covered. */
async function capture(cdp, file) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
  return file
}

module.exports = { ROOT, electronBinary, stageCopy, launchPet, waitForTarget, Cdp, capture }
