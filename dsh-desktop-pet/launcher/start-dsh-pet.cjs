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
    // The renderer (pet face, card, composer) changes just as often: mirror it recursively.
    const rendererFrom = path.join(PET_SOURCE, 'renderer')
    const rendererTo = path.join(PET_DIR, 'renderer')
    if (fs.existsSync(rendererFrom)) {
      fs.mkdirSync(rendererTo, { recursive: true })
      for (const name of fs.readdirSync(rendererFrom)) {
        const from = path.join(rendererFrom, name)
        const to = path.join(rendererTo, name)
        if (!fs.statSync(from).isFile()) continue
        let dst
        try { dst = fs.statSync(to) } catch { dst = undefined }
        if (!dst || fs.statSync(from).mtimeMs > dst.mtimeMs || fs.statSync(from).size !== dst.size) {
          fs.copyFileSync(from, to)
          log('synced renderer\\' + name)
        }
      }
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
