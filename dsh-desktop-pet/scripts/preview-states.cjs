/**
 * State-accurate screenshot driver for the desktop pet's appearance: themes, sprite skins, animations.
 *
 * Switches theme / skin / mode through the appearance panel, closes it, then pushes synthetic
 * `pet:state` values through the renderer's debug hook (the same path the main process uses) and
 * captures each state. Used to review every theme × state before publishing.
 *
 *   node scripts/preview-states.cjs --themes sakura,midnight --mode dark --out shots
 *   node scripts/preview-states.cjs --themes all --mode light --skin example-cat
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { waitForTarget, launchPet, Cdp, capture, ROOT } = require('./preview-lib.cjs')

const ALL_THEMES = ['chestnut', 'sakura', 'midnight', 'forest', 'pixel']

function parseArgs(argv) {
  const out = { port: 0, out: path.join(os.tmpdir(), 'dsh-pet-shots'), themes: ALL_THEMES.slice(), mode: 'light', skin: '', panel: true, keep: false, launch: true, states: ['idle', 'thinking', 'responding', 'working', 'success', 'error'] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; const next = () => argv[++i]
    if (a === '--port') { out.port = Number(next()) || 0; out.launch = false }
    else if (a === '--out') out.out = path.resolve(next())
    else if (a === '--themes') { const v = next(); out.themes = v === 'all' ? ALL_THEMES.slice() : v.split(',').filter(Boolean) }
    else if (a === '--states') out.states = next().split(',').filter(Boolean)
    else if (a === '--mode') out.mode = next() === 'dark' ? 'dark' : 'light'
    else if (a === '--skin') out.skin = next()
    else if (a === '--keep') out.keep = true
    else if (a === '--no-panel') out.panel = false
  }
  return out
}

const STATE_FIXTURES = {
  idle: { status: 'idle', title: '', text: '', activity: '' },
  thinking: { status: 'busy', activity: 'thinking', title: '主题与动画', text: '' },
  responding: { status: 'busy', activity: 'responding', title: '主题与动画', text: '好的，我来给桌宠加上主题和逐帧动画。' },
  working: { status: 'busy', activity: 'cua_run_code', title: '主题与动画', text: '' },
  success: { status: 'success', activity: '', title: '主题与动画', text: '已全部完成，随时可以检查效果。' },
  error: { status: 'error', activity: '', title: '主题与动画', text: '出了点问题，请再试一次。' },
}

async function main() {
  const o = parseArgs(process.argv.slice(2))
  let child
  let port = o.port
  if (o.launch) { port = 9700 + Math.floor(Math.random() * 200); child = launchPet(port).child; console.log('预览实例端口', port) }
  const target = await waitForTarget(port)
  const cdp = new Cdp(target.webSocketDebuggerUrl)
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
  await new Promise(r => setTimeout(r, 900))
  const snap = async name => { await new Promise(r => setTimeout(r, 260)); const f = path.join(o.out, name + '.png'); await capture(cdp, f); console.log('  ✓', name + '.png') }
  const pick = async (list, id) => {
    const got = await cdp.evaluate(`(() => { const box = document.querySelector('[data-list="${list}"]'); const chip = box.querySelector('[data-id="${id}"]'); if (!chip) return 'missing'; chip.click(); return box.querySelector('[data-active="1"]')?.dataset.id })()`)
    if (String(got) !== String(id)) console.warn(`  ! ${list} 找不到 "${id}"（实际 ${got}）`)
  }
  try {
    await cdp.evaluate(`window.__dshPetDebug.openAppearance()`)
    await pick('modes', o.mode)
    if (o.skin) {
      if (o.skin === 'example-cat') {
        // The bundled example skin is only in the picker when the pack is in the user's skins folder:
        // stage a copy into the QA user data dir so the refresh finds it.
        const ud = path.join(os.tmpdir(), 'dsh-pet-preview-ud')
        const dest = path.join(ud, 'skins', 'example-cat')
        fs.rmSync(dest, { recursive: true, force: true })
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.cpSync(path.join(ROOT, 'skins-example', 'example-cat'), dest, { recursive: true })
        await cdp.evaluate(`window.petHost.refreshAppearance().then(() => document.querySelector('[data-list="skins"] .chip') && 1)`)
        await cdp.evaluate(`window.__dshPetDebug.openAppearance()`)
      }
      await pick('skins', o.skin)
    }
    for (const theme of o.themes) {
      await pick('themes', theme)
      await cdp.evaluate(`window.__dshPetDebug.closeCard()`)
      for (const name of o.states) {
        const res = await cdp.evaluate(`window.__dshPetDebug.pushState(${JSON.stringify(STATE_FIXTURES[name])})`)
        if (!res || res.state.status !== STATE_FIXTURES[name].status) console.warn('  pushState 失败', name, res)
        await snap(`${theme}${o.skin ? '-' + o.skin : ''}-${name}-${o.mode}`)
      }
      if (o.panel) {
        await cdp.evaluate(`window.__dshPetDebug.openAppearance()`)
        await snap(`${theme}${o.skin ? '-' + o.skin : ''}-panel-${o.mode}`)
        await cdp.evaluate(`window.__dshPetDebug.closeCard()`)
      }
    }
  } finally {
    cdp.close()
    if (child && !o.keep) { try { child.kill() } catch { /* ignore */ } }
  }
}
main().catch(e => { console.error('失败：', e.message); process.exit(1) })
