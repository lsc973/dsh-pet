/**
 * Launcher: copies the app into a neutral runtime folder and starts it.
 *
 * Electron on this machine crashes at GUI startup when its executable lives inside the DSH
 * workspace directory (security software treats that path differently), so the launcher stages a
 * self-contained copy under %LOCALAPPDATA%\dsh-desktop-pet and runs it from there. The staged copy
 * is refreshed on every start, so editing the source here is enough.
 *
 * Running it again while the pet is alive does not open another window: the launch is handed to the
 * running instance (which asks Windows to put the pet in front), so the launcher only ever manages
 * one companion.
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const ROOT = __dirname
const STAGE = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'dsh-desktop-pet')
const FILES = ['main.js', 'preload.js', 'session-watcher.js', 'package.json']
const DIRS = ['renderer', 'assets']
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')

function stageApp() {
  fs.mkdirSync(STAGE, { recursive: true })
  for (const file of FILES) fs.copyFileSync(path.join(ROOT, file), path.join(STAGE, file))
  for (const dir of DIRS) {
    const target = path.join(STAGE, dir)
    fs.rmSync(target, { recursive: true, force: true })
    fs.cpSync(path.join(ROOT, dir), target, { recursive: true })
  }
  return STAGE
}

/** The Electron runtime must also live outside the workspace; reuse the installed copy if staged. */
function stageRuntime() {
  const runtimeDir = path.join(STAGE, 'runtime')
  const staged = path.join(runtimeDir, 'electron.exe')
  const sourceDist = path.join(ROOT, 'node_modules', 'electron', 'dist')
  if (!fs.existsSync(sourceDist)) throw new Error('Electron runtime is missing; run: npm install')
  if (!fs.existsSync(staged)) {
    fs.rmSync(runtimeDir, { recursive: true, force: true })
    fs.mkdirSync(runtimeDir, { recursive: true })
    fs.cpSync(sourceDist, runtimeDir, { recursive: true })
  }
  return staged
}

const app = stageApp()
const exe = stageRuntime()
const env = { ...process.env }
// The DSH tool shell sets this so its own binary behaves as Node; a GUI Electron must not see it.
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(exe, [app, '--no-sandbox'], { cwd: STAGE, env, detached: true, stdio: 'ignore' })
child.unref()
console.log(`小栗子已启动（运行时：${exe}）`)
