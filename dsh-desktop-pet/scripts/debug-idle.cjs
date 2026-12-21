/**
 * Trace the idle strolling decision on a *copy* of the staged pet (never the installed files).
 *
 *   node scripts/debug-idle.cjs
 *
 * Prints one line per idle tick: busy flags, idle age, taskbar mode and walking state, plus every
 * enter/exit of the taskbar geometry with the call stack that caused it. Used to explain "the pet
 * does/doesn't stroll on the real desktop" without guessing.
 */
const { execSync, spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const staged = path.join(process.env.LOCALAPPDATA, 'dsh-desktop-pet')
const instant = path.join(os.tmpdir(), 'dsh-pet-idle-trace')
const logFile = path.join(os.tmpdir(), 'idle-trace.log')
const seconds = Number(process.argv[2] || 25)

fs.rmSync(instant, { recursive: true, force: true })
fs.mkdirSync(instant, { recursive: true })
for (const file of ['main.js', 'preload.js', 'session-watcher.js', 'package.json']) fs.copyFileSync(path.join(staged, file), path.join(instant, file))
for (const dir of ['renderer', 'assets']) fs.cpSync(path.join(staged, dir), path.join(instant, dir), { recursive: true })

const trace = `const TR=(m)=>{try{require('node:fs').appendFileSync(${JSON.stringify(logFile)},Date.now()%100000+' '+m+'\\n')}catch{}};\r\n`
let main = fs.readFileSync(path.join(instant, 'main.js'), 'utf8')
main = main
  .replace('function idleTick() {', `${trace}function idleTick() {
  TR('tick busy=' + countsAsBusy() + ' raw=' + (petState && petState.status) + ' fromBridge=' + (petState && petState.fromBridge) + ' pageFresh=' + Boolean(pageConnected && Date.now() - pageConnectedAt < 2500) + ' card=' + idleWalk.cardOpen + ' hover=' + idleWalk.hover + ' idle=' + Math.round(idleSinceMs()) + ' walking=' + taskbarState.walking + ' visible=' + Boolean(win && win.isVisible()));`)
  .replace('function enterTaskbarMode() {', "function enterTaskbarMode() {\n  TR('ENTER taskbar');")
  .replace('function exitTaskbarMode() {', "function exitTaskbarMode() {\n  TR('EXIT taskbar <- ' + String(new Error().stack).split('\\n').slice(2, 4).join(' | '));")
  .replace('function syncTaskbarMode() {', "function syncTaskbarMode() {\n  TR('SYNC <- ' + String(new Error().stack).split('\\n').slice(2, 4).join(' | '));")
fs.writeFileSync(path.join(instant, 'main.js'), main)
try { fs.unlinkSync(logFile) } catch { /* ignore */ }

const exe = path.join(staged, 'runtime', 'electron.exe')
const userData = path.join(os.tmpdir(), 'dsh-pet-idle-trace-ud')
const env = { ...process.env, ...(process.argv[3] ? { PET_IDLE_WALK_MS: process.argv[3] } : {}) }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(exe, [instant, '--no-sandbox', `--user-data-dir=${userData}`], { env, stdio: 'ignore', detached: true, cwd: os.tmpdir() })
child.unref()
console.log(`tracing a copy of the installed pet for ${seconds}s (log: ${logFile})`)

setTimeout(() => {
  try { console.log(fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(0, 60).join('\n')) } catch { console.log('(no trace written)') }
  try { execSync('taskkill /F /PID ' + child.pid, { stdio: 'ignore' }) } catch { /* already gone */ }
  process.exit(0)
}, seconds * 1000)
