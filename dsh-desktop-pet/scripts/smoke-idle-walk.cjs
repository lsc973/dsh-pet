/**
 * Smoke test for the idle strolling engine, driven through the renderer's debug hook + the real
 * main-process engine on an isolated QA instance (own user data, never touches the real pet).
 *
 *   node scripts/smoke-idle-walk.cjs
 *
 * What it checks:
 *   1. the idle walk is enabled by default and reports its state;
 *   2. after the idle delay the pet goes onto the taskbar and starts walking by itself;
 *   3. the window really moves along the taskbar (sampled over ~3 s);
 *   4. a "busy" state stops the stroll and returns the pet to the desktop;
 *   5. turning the feature off keeps it on the desktop, turning it back on lets it stroll again;
 *   6. opening the card also pauses a stroll.
 *
 * The idle delay is shortened to IDLE_WALK_TEST_MS via the env var so the test runs in seconds.
 */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { waitForTarget, Cdp, ROOT } = require('./preview-lib.cjs')

const IDLE_WALK_TEST_MS = 2500
let pass = 0
let fail = 0
function check(name, ok, extra) {
  if (ok) { console.log(`  ✓ ${name}`); pass++ } else { console.log(`  ✗ ${name}${extra ? '  ' + extra : ''}`); fail++ }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function launch(port) {
  const app = path.join(os.tmpdir(), 'dsh-pet-idlewalk')
  fs.rmSync(app, { recursive: true, force: true })
  fs.mkdirSync(app, { recursive: true })
  for (const file of ['main.js', 'preload.js', 'session-watcher.js', 'package.json']) fs.copyFileSync(path.join(ROOT, file), path.join(app, file))
  for (const dir of ['renderer', 'assets']) fs.cpSync(path.join(ROOT, dir), path.join(app, dir), { recursive: true })
  const userData = path.join(os.tmpdir(), 'dsh-pet-idlewalk-ud')
  fs.rmSync(userData, { recursive: true, force: true })
  const exe = path.join(process.env.LOCALAPPDATA, 'dsh-desktop-pet', 'runtime', 'electron.exe')
  const env = { ...process.env, PET_IDLE_WALK_MS: String(IDLE_WALK_TEST_MS) }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exe, [app, '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { env, stdio: 'ignore', detached: true, cwd: os.tmpdir() })
  child.unref()
  return child
}

/** Sample the real OS window rect of the QA instance (title 小栗子, 252 wide). */
function sampleRects(pid) {
  const script = `Add-Type 'using System;using System.Runtime.InteropServices;public class RW{public delegate bool E(IntPtr h,IntPtr l);[DllImport("user32.dll")]public static extern bool EnumWindows(E c,IntPtr l);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[StructLayout(LayoutKind.Sequential)]public struct R{public int L,T,Ri,B;}}'
$rows=@(); $f=[RW+E]{ param($h,$l) if([RW]::IsWindowVisible($h)){ $p=[uint32]0; [void][RW]::GetWindowThreadProcessId($h,[ref]$p); $rc=New-Object RW+R; [void][RW]::GetWindowRect($h,[ref]$rc); if(($rc.Ri-$rc.L) -eq 252 -and ($rc.B-$rc.T) -le 400 -and $p -gt 0){ $script:rows += "$p,$($rc.L),$($rc.T),$($rc.B-$rc.T)" } }; return $true }; [void][RW]::EnumWindows($f,[IntPtr]::Zero); $rows -join ";"`
  const file = path.join(os.tmpdir(), `idle-rects-${Date.now()}.ps1`)
  fs.writeFileSync(file, script)
  try {
    const { execFileSync } = require('node:child_process')
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8' }).trim()
    return out
  } catch { return '' }
  finally { try { fs.unlinkSync(file) } catch { /* ignore */ } }
}

async function main() {
  const port = 9600 + Math.floor(Math.random() * 250)
  const child = launch(port)
  let cdp
  try {
    const target = await waitForTarget(port)
    cdp = new Cdp(target.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await sleep(1200)

    const state = () => cdp.evaluate('window.__dshPetDebug ? window.__dshPetDebug.get() : null')
    const idle = () => cdp.evaluate('window.petHost.getIdleWalk()')
    const taskbar = () => cdp.evaluate('window.petHost.getTaskbar()')

    console.log('idle walk engine')
    const initial = await idle()
    check('默认开启自动散步', initial?.enabled === true, JSON.stringify(initial))

    // 2. it goes up on the taskbar and starts walking on its own
    await sleep(IDLE_WALK_TEST_MS + 2500)
    const afterIdle = await taskbar()
    check('闲置后自动上任务栏并开始散步', afterIdle?.mode === 'taskbar' && afterIdle?.walking === true, JSON.stringify(afterIdle))
    const idleState = await idle()
    check('标记为“自动散步”而不是手动散步', idleState?.autoWalking === true, JSON.stringify(idleState))

    // 3. the OS window really moves along the bar
    const ids = new Set([child.pid])
    const samples = []
    for (let i = 0; i < 6; i++) {
      samples.push(sampleRects(child.pid))
      await sleep(500)
    }
    const mine = samples
      .flatMap(row => String(row).split(';'))
      .map(entry => entry.split(',').filter(Boolean))
      .filter(parts => parts.length === 4)
      .map(parts => ({ pid: Number(parts[0]), x: Number(parts[1]), y: Number(parts[2]), h: Number(parts[3]) }))
      // only our own QA window: the real pet and other Electron apps may also have 252-wide windows
      .filter(rect => rect.h <= 400 && rect.h >= 100 && rect.y > 0 && ids.has(rect.pid))
    const xs = [...new Set(mine.map(rect => rect.x))]
    const ys = [...new Set(mine.map(rect => rect.y))]
    check('窗口真的沿着任务栏移动（x 有变化）', xs.length > 1, `x 采样=${xs.join(',')}`)
    check('移动时脚始终踩在任务栏上沿（y 不变）', ys.length === 1, `y 采样=${ys.join(',')}`)
    check('任务栏模式下窗口就是宠物高度（148）', [...new Set(mine.map(rect => rect.h))].join(',') === '148', `h 采样=${[...new Set(mine.map(rect => rect.h))].join(',')}`)

    // 4. busy stops the stroll and goes back to the desktop
    await cdp.evaluate(`window.__dshPetDebug.pushState({ status: 'busy', activity: 'pwsh', title: '测试', text: '' })`)
    await sleep(1500)
    const busyTaskbar = await taskbar()
    check('忙碌时停止散步并回到桌面', busyTaskbar?.mode === 'ground' && busyTaskbar?.walking === false, JSON.stringify(busyTaskbar))

    // back to idle: it should wander off again
    await cdp.evaluate(`window.__dshPetDebug.pushState({ status: 'idle', activity: '', title: '', text: '' })`)
    await sleep(IDLE_WALK_TEST_MS + 2500)
    const again = await taskbar()
    check('重新闲置后会再次自动散步', again?.mode === 'taskbar' && again?.walking === true, JSON.stringify(again))

    // 5. disabling keeps it put
    await cdp.evaluate('window.petHost.setIdleWalk(false)')
    await sleep(600)
    const stopped = await taskbar()
    check('关闭开关后立刻停下', stopped?.walking === false, JSON.stringify(stopped))
    await cdp.evaluate(`window.__dshPetDebug.pushState({ status: 'idle', activity: '', title: '', text: '' })`)
    await sleep(IDLE_WALK_TEST_MS + 2000)
    const offTaskbar = await taskbar()
    check('关闭开关后不再自动散步', offTaskbar?.walking === false, JSON.stringify(offTaskbar))
    await cdp.evaluate('window.petHost.setIdleWalk(true)')

    // 6. an open card pauses the stroll too
    await cdp.evaluate('window.__dshPetDebug.openCard()')
    await sleep(600)
    const cardTaskbar = await taskbar()
    check('卡片打开时散步暂停', cardTaskbar?.walking === false, JSON.stringify(cardTaskbar))
  } finally {
    try { cdp?.close() } catch { /* ignore */ }
    try { child.kill() } catch { /* ignore */ }
  }
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}

main().catch(error => { console.error('测试失败：', error.message); process.exit(1) })
