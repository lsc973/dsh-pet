/**
 * Screenshot driver for the desktop pet's appearance: themes, sprite skins, animation states.
 *
 * Talks to a QA instance through the Chrome DevTools Protocol: switches theme / skin / mode and a
 * preview animation state, then captures the window to PNGs for a human to review.
 *
 *   node scripts/preview.cjs                          # launch a QA instance, shoot every theme × state
 *   node scripts/preview.cjs --themes sakura,pixel --states idle,success --mode dark
 *   node scripts/preview.cjs --port 9355              # drive an instance already started with --remote-debugging-port
 *   node scripts/preview.cjs --skin 1 --out shots     # also exercise a custom skin pack (see --help)
 *
 * The QA instance is copied to %TEMP%\dsh-pet-preview and uses %TEMP%\dsh-pet-preview-ud as its
 * user data, so the real pet's settings, chosen theme and bridge files are never touched. A user
 * data dir also puts main.js in preview mode: sending a message is refused there, not forwarded to DSH.
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { waitForTarget, launchPet, Cdp, capture, ROOT } = require('./preview-lib.cjs')

function parseArgs(argv) {
  const out = {
    port: 0, out: path.join(os.tmpdir(), 'dsh-pet-shots'), themes: ['chestnut', 'sakura', 'midnight', 'forest', 'pixel'],
    states: ['idle', 'thinking', 'responding', 'working', 'success', 'error'], mode: 'light', keep: false, launch: true,
    skins: [''], panel: true, wait: 420,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i]
    if (arg === '--port') { out.port = Number(next()) || 0; out.launch = false }
    else if (arg === '--out') out.out = path.resolve(next())
    else if (arg === '--themes') out.themes = String(next()).split(',').filter(Boolean)
    else if (arg === '--states') out.states = String(next()).split(',').filter(Boolean)
    else if (arg === '--skins') out.skins = String(next()).split(',').map(s => s === 'default' ? '' : s)
    else if (arg === '--mode') out.mode = next() === 'dark' ? 'dark' : 'light'
    else if (arg === '--keep') out.keep = true
    else if (arg === '--no-panel') out.panel = false
    else if (arg === '--help' || arg === '-h') { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]); process.exit(0) }
  }
  return out
}

const CLICK_PET = `(() => { const pet = document.querySelector('.pet'); pet.dispatchEvent(new MouseEvent('click', { bubbles: true })); return document.querySelector('.card:not([hidden])') !== null })()`
const APPEARANCE_OPEN = `(() => { const el = document.querySelector('.appearance'); if (el.dataset.open !== '1') document.querySelector('[data-act="appearance"]').click(); return el.dataset.open })()`
const PICK = (list, id) => `(() => { const box = document.querySelector('[data-list="${list}"]'); const chip = box.querySelector('[data-id="${id}"]'); if (!chip) return 'missing:' + [...box.querySelectorAll('.chip')].map(c => c.dataset.id).join('|'); chip.click(); return box.querySelector('[data-active="1"]')?.dataset.id })()`

async function main() {
  const options = parseArgs(process.argv.slice(2))
  let child
  let port = options.port
  if (options.launch) {
    port = 9355 + Math.floor(Math.random() * 300)
    child = launchPet(port).child
    console.log(`已启动预览实例（端口 ${port}，独立 user-data-dir，不会写入真实桌宠设置）`)
  }
  const target = await waitForTarget(port)
  const cdp = new Cdp(target.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await new Promise(resolve => setTimeout(resolve, 900))

  const shots = []
  const snap = async name => {
    await new Promise(resolve => setTimeout(resolve, options.wait))
    const file = path.join(options.out, `${name}.png`)
    await capture(cdp, file)
    shots.push(file)
    console.log('  ✓ ' + path.basename(file))
  }

  try {
    await cdp.evaluate(CLICK_PET)
    await cdp.evaluate(APPEARANCE_OPEN)
    const pick = async (list, id) => {
      const got = await cdp.evaluate(PICK(list, id))
      if (String(got) !== String(id)) console.warn(`  ! ${list} 里找不到 "${id}"（实际：${got}）`)
      return got
    }
    await pick('modes', options.mode)
    for (const skin of options.skins) {
      await pick('skins', skin)
      for (const theme of options.themes) {
        await pick('themes', theme)
        for (const state of options.states) {
          await pick('preview', state)
          await snap(`${theme}${skin ? '-' + skin : ''}-${state}-${options.mode}`)
        }
        if (options.panel) { await pick('preview', ''); await snap(`${theme}${skin ? '-' + skin : ''}-panel-${options.mode}`) }
      }
    }
  } finally {
    cdp.close()
    if (child && !options.keep) { try { child.kill() } catch { /* ignore */ } }
  }
  console.log(`\n共 ${shots.length} 张截图 → ${options.out}`)
}

main().catch(error => { console.error('预览失败：', error.message); process.exit(1) })
