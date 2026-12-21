'use strict'
// DSH 启动器令牌。
// 由 DSH Desktop 的 Electron 运行时以纯 node 模式执行：先拉起小栗子，
// 再启动原桌面客户端。快捷方式指向本脚本，DSH 原始路径写在下面的 REAL 里。
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawn, spawnSync } = require('node:child_process')

const REAL = '@@REAL_EXE@@'
const PET_DIR = '@@PET_DIR@@'          // %LOCALAPPDATA%\dsh-desktop-pet
const PET_CONFIG = '@@PET_CONFIG@@'    // {"autostart":true}
const PET_SOURCE = '@@PET_SOURCE@@'    // 工作区源码目录；部署过时则先刷新
const LOG = path.join(PET_DIR, 'dsh-pet-autostart.log')

function log(line) {
  try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + line + '\n', 'utf8') } catch { /* best effort */ }
}

let config = { autostart: true }
try { config = JSON.parse(fs.readFileSync(PET_CONFIG, 'utf8')) } catch { /* default on */ }
if (config.autostart === false) {
  log('autostart disabled; launching DSH only')
  const keep = spawn(REAL, [], { cwd: path.dirname(REAL), detached: true, stdio: 'ignore' })
  keep.unref()
  process.exit(0)
}

const petEntry = path.join(PET_DIR, 'runtime', 'electron.exe')
const petApp = path.join(PET_DIR, 'main.js')
const env = Object.assign({}, process.env)
delete env.ELECTRON_RUN_AS_NODE // 让桌宠以 GUI Electron 启动，而不是纯 Node

/**
 * The pet uses a fixed single-instance key (Electron derives it from the userData folder). Three
 * staggered launches at logon/click make sure this attempt wins, or invokes the running pet, or
 * gives up — never the reverse.
 */
let launched = false
/** Refresh staged files when the workspace copy is newer, so edits to the pet apply on next start. */
function syncFromSource() {
  if (!PET_SOURCE || !fs.existsSync(PET_SOURCE)) return
  try {
    for (const file of ['main.js', 'preload.js', 'session-watcher.js', 'package.json']) {
      const from = path.join(PET_SOURCE, file)
      const to = path.join(PET_DIR, file)
      let src
      let dst
      try { src = fs.statSync(from) } catch { continue }
      try { dst = fs.statSync(to) } catch { dst = undefined }
      if (!dst || src.mtimeMs > dst.mtimeMs || src.size !== dst.size) {
        fs.copyFileSync(from, to)
        log('synced ' + file)
      }
    }
    // The renderer (face, card, composer, theme engine) and the appearance assets change just as
    // often, so mirror them recursively (nested directories included).
    for (const dir of ['renderer', 'assets']) {
      const from = path.join(PET_SOURCE, dir)
      const to = path.join(PET_DIR, dir)
      if (!fs.existsSync(from)) continue
      const walk = (rel) => {
        fs.mkdirSync(path.join(to, rel), { recursive: true })
        for (const entry of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
          const sub = path.join(rel, entry.name)
          if (entry.isDirectory()) { walk(sub); continue }
          if (!entry.isFile()) continue
          const src = path.join(from, sub), dstPath = path.join(to, sub)
          let dst
          try { dst = fs.statSync(dstPath) } catch { dst = undefined }
          if (!dst || fs.statSync(src).mtimeMs > dst.mtimeMs || fs.statSync(src).size !== dst.size) {
            fs.copyFileSync(src, dstPath)
            log('synced ' + dir + '\\' + sub)
          }
        }
      }
      walk('')
    }
  } catch (error) { log('sync failed: ' + String(error && error.message)) }
}
syncFromSource()
function launchPet() {
  try {
    if (!fs.existsSync(petEntry) || !fs.existsSync(path.join(PET_DIR, 'runtime', 'resources'))) {
      log('pet runtime missing under ' + PET_DIR)
      return
    }
    const child = spawn(petEntry, [petApp, '--no-sandbox', '--autostart'], { cwd: PET_DIR, env, detached: true, stdio: 'ignore' })
    child.unref()
    launched = true
    log('pet launched pid=' + child.pid)
  } catch (error) { log('pet launch failed: ' + String(error && error.message)) }
}
launchPet()

// 留一点时间让桌宠完成单实例登记并成为顶置窗口，再去打开 DSH 主窗口。
setTimeout(() => {
  if (config.secondChance !== false) launchPet()
  setTimeout(() => {
    if (config.thirdChance !== false) launchPet()
  }, 3000)
  try {
    const keep = spawn(REAL, [], { cwd: path.dirname(REAL), detached: true, stdio: 'ignore' })
    keep.unref()
    log('DSH launched launched=' + launched)
  } catch (error) { log('DSH launch failed: ' + String(error && error.message)) }
}, 600)
