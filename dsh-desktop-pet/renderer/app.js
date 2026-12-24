/**
 * Plain-DOM renderer for the standalone desktop companion.
 *
 * No React, no bundler: the window is a small always-on-top surface, so the lightest possible
 * DOM updates keep dragging and animations smooth while the user works.
 *
 * Appearance is data driven (see sprite-skins.js / theme-engine.js / sprites.js): a theme sets the
 * palette + card chrome through CSS custom properties, and a skin supplies per-state frame
 * animations. Without a sprite skin the built-in vector chestnut keeps animating through CSS.
 */
import { PRESETS, STATES } from './sprite-skins.js'
import { buildAppearance, applyPalette, applyChrome, listThemes, listSkins } from './theme-engine.js'
import { SpritePlayer } from './sprites.js'

const STYLE = `
:root {
  --ink: #4a3026; --soft: #88675b; --card: #fffcf7; --line: #eadfd4; --accent: #b8683d;
  --ok: #397965; --bad: #b85f48; --badge-bg: #fffcf7;
  --bubble-shadow: 0 10px 26px rgba(64,42,35,.22);
  --stage-shadow: 0 6px 10px rgba(64,42,35,.22);
  --radius: 14px; --title-size: 12px; --base-size: 12px;
  --font: "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
  color-scheme: light dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
body {
  font-family: var(--font);
  font-size: var(--base-size); line-height: 1.45; color: var(--ink); user-select: none;
}
body.dark { color-scheme: dark; }
#stage { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; padding: 4px 4px 0; }

/* ── standing on the taskbar: pet at the bottom, card opens upwards ── */
body.taskbar #stage { flex-direction: column-reverse; justify-content: flex-start; padding: 4px 4px 2px; }
body.taskbar .card { margin: 0 0 4px; animation: popUp .16s ease-out; }
/* the card's tail now points down, at the pet below it */
body.taskbar .card::before {
  top: auto; bottom: -6px; border-left: none; border-top: none;
  border-right: 1px solid var(--line); border-bottom: 1px solid var(--line);
}
@keyframes popUp { from { opacity: 0; transform: translateY(-6px) scale(.97) } to { opacity: 1; transform: none } }
/* walking: a small step bob so the drift reads as walking; the whole pet flips by direction */
body.taskbar .pet.walking .lo-body, body.taskbar .pet.walking .sprite { animation: stepBob .34s ease-in-out infinite; }
body.taskbar .pet.face-left .art, body.taskbar .pet.face-left .sprite { transform: scaleX(-1); }
@keyframes stepBob { 0%,100% { transform: translateY(0) rotate(0) } 50% { transform: translateY(-3px) rotate(-1.4deg) } }

/* ── the pet ── */
.pet {
  position: relative; width: 128px; height: 128px; flex: none; margin: 0 auto;
  cursor: grab; filter: drop-shadow(var(--stage-shadow));
  transition: transform .18s ease;
}
.pet:active { cursor: grabbing; }
.pet:hover { transform: translateY(-2px); }
.pet .art, .pet .sprite { width: 100%; height: 100%; display: block; overflow: visible; }
.pet .sprite { object-fit: contain; }
.pet .lo-body { transform-origin: 80px 141px; animation: breathe 4.4s ease-in-out infinite; }
.pet .lo-shadow { transform-origin: 80px 146px; animation: shadow 4.4s ease-in-out infinite; }
.pet.busy .lo-body { animation: busy .9s ease-in-out infinite alternate; }
.pet.success .lo-body { animation: hop .7s ease-out 2; }
.pet.error .lo-body { animation: shake .5s ease-in-out 2; }
.pet.drag .lo-body { animation: none; }
@keyframes breathe { 0%,100% { transform: scaleY(1) translateY(0) } 50% { transform: scaleY(1.03) translateY(-2px) } }
@keyframes shadow { 50% { transform: scaleX(.94); opacity: .55 } }
@keyframes busy { from { transform: translateY(0) rotate(-1.6deg) } to { transform: translateY(-4px) rotate(1.6deg) } }
@keyframes hop { 0%,100% { transform: translateY(0) } 45% { transform: translateY(-12px) rotate(3deg) } }
@keyframes shake { 0%,100% { transform: rotate(0) } 25% { transform: rotate(-4deg) } 75% { transform: rotate(4deg) } }

.badge {
  position: absolute; top: 16px; right: 4px; min-width: 21px; height: 21px; padding: 0 5px;
  border-radius: 11px; background: var(--badge-bg); border: 1px solid var(--line);
  display: grid; place-items: center; font-size: 11px; font-weight: 800; color: var(--accent);
  box-shadow: 0 2px 6px rgba(64,42,35,.18);
}
.badge[data-status="success"] { color: var(--ok); }
.badge[data-status="error"] { color: var(--bad); }
.badge[data-status="idle"] { display: none; }
.badge.pulse { animation: badgePulse 1.1s ease-in-out infinite; }
@keyframes badgePulse { 0%,100% { transform: scale(1); opacity: .85 } 50% { transform: scale(1.12); opacity: 1 } }

/* ── speech card ── */
.card {
  position: relative; width: 100%; flex: none; margin: 4px 0 0;
  background: var(--card); border: 1px solid var(--line); border-radius: var(--radius);
  padding: 8px 10px 9px; box-shadow: var(--bubble-shadow);
  animation: pop .16s ease-out;
}
.card::before {
  content: ""; position: absolute; top: -6px; left: 50%; width: 10px; height: 10px;
  background: var(--card); border-left: 1px solid var(--line); border-top: 1px solid var(--line);
  transform: translateX(-50%) rotate(45deg);
}
.card[hidden] { display: none; }
@keyframes pop { from { opacity: 0; transform: translateY(6px) scale(.97) } to { opacity: 1; transform: none } }
.card .top { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; }
.card .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex: none; }
.card .dot.busy { animation: pulse 1.1s ease-in-out infinite; }
.card .dot.success { background: var(--ok); }
.card .dot.error { background: var(--bad); }
@keyframes pulse { 0%,100% { opacity: .35 } 50% { opacity: 1 } }
.card .state { font-size: 11px; font-weight: 700; letter-spacing: .02em; color: var(--accent); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card .state[data-status="success"] { color: var(--ok); }
.card .state[data-status="error"] { color: var(--bad); }
.card .mini {
  flex: none; width: 22px; height: 22px; padding: 0; border-radius: 7px; border: 1px solid var(--line);
  background: transparent; color: var(--soft); font-size: 13px; line-height: 1; cursor: pointer; display: grid; place-items: center;
}
.card .mini:hover { border-color: var(--accent); color: var(--accent); }
.card .title { font-size: var(--title-size); font-weight: 650; margin: 1px 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card .text {
  font-size: 11.5px; color: var(--soft); margin: 0 0 7px; max-height: 60px; overflow: hidden;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
  -webkit-user-select: text; user-select: text; word-break: break-word;
}
.card .foot { display: flex; gap: 6px; }
.card .foot[hidden] { display: none; }
.card button.primary, .card button.ghost {
  flex: 1; font: inherit; font-size: 11px; padding: 4px 6px; border-radius: 8px; cursor: pointer; border: 1px solid var(--line);
  background: transparent; color: var(--ink); white-space: nowrap;
}
.card button.primary { background: var(--accent); border-color: var(--accent); color: #fffaf3; font-weight: 600; }
.card button.primary:hover { filter: brightness(1.06); }
.card button.ghost:hover { border-color: var(--accent); color: var(--accent); }

/* ── composer ── */
.card .composer { display: flex; gap: 5px; margin-top: 2px; }
.card .composer[hidden] { display: none; }
.card input.ask {
  flex: 1; min-width: 0; font: inherit; font-size: 11.5px; color: var(--ink); background: transparent;
  border: 1px solid var(--line); border-radius: 9px; padding: 5px 8px; outline: none;
}
.card input.ask:focus { border-color: var(--accent); }
.card input.ask::placeholder { color: var(--soft); opacity: .85; }
.card .composer button.send {
  flex: none; font: inherit; font-size: 11px; font-weight: 600; padding: 0 10px; border-radius: 9px; cursor: pointer;
  border: 1px solid var(--accent); background: var(--accent); color: #fffaf3;
}
.card .composer button.send:disabled { opacity: .45; cursor: default; }
.card .notice { font-size: 10.5px; color: var(--bad); margin-top: 5px; min-height: 0; }
.card .notice:empty { display: none; }
.card .notice.ok { color: var(--ok); }

/* ── appearance panel (replaces the card body while it is open) ── */
.appearance { display: none; }
.appearance[data-open="1"] { display: block; }
.appearance .group { margin: 2px 0 6px; }
.appearance .label { font-size: 10.5px; font-weight: 700; color: var(--accent); letter-spacing: .02em; margin-bottom: 3px; }
.appearance .chips { display: flex; flex-wrap: wrap; gap: 4px; }
.appearance .chip {
  font: inherit; font-size: 10.5px; padding: 3px 8px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--line); background: transparent; color: var(--ink); white-space: nowrap;
}
.appearance .chip:hover { border-color: var(--accent); color: var(--accent); }
.appearance .chip[data-active="1"] { background: var(--accent); border-color: var(--accent); color: #fffaf3; font-weight: 600; }
.appearance .row { display: flex; gap: 4px; margin-top: 2px; }
.appearance .top-actions { display: flex; justify-content: space-between; margin-bottom: 6px; }
.appearance .top-actions button {
  width: 22px; height: 22px; padding: 0; border-radius: 7px; border: 1px solid var(--line);
  background: transparent; color: var(--soft); font-size: 13px; line-height: 1; cursor: pointer;
  display: grid; place-items: center;
}
.appearance .top-actions button:hover { border-color: var(--accent); color: var(--accent); }
.appearance .row button {
  flex: 1; font: inherit; font-size: 10.5px; padding: 3px 6px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--line); background: transparent; color: var(--ink); white-space: nowrap;
}
.appearance .row button:hover { border-color: var(--accent); color: var(--accent); }
.appearance .hint { font-size: 10px; color: var(--soft); margin-top: 4px; line-height: 1.35; }
.appearance .hint:empty { display: none; }
.appearance .scroll { max-height: 152px; overflow-y: auto; padding-right: 2px; }
.appearance .scroll::-webkit-scrollbar { width: 5px; }
.appearance .scroll::-webkit-scrollbar-thumb { background: var(--line); border-radius: 3px; }
`

const zh = {
  idle: '随时待命', thinking: '正在思考', responding: '正在回复', working: '正在处理',
  success: '已完成', error: '出了点问题',
  idleText: '有新任务时，我会在这里陪你。',
  openDsh: '打开 DSH', dismiss: '知道了', chat: '和小栗子说话',
  askPlaceholder: '跟我说点什么…', send: '发送',
  sent: '已交给 DSH 当前对话，等它回复吧 ✓', sending: '发送中…',
  appearance: '主题与动画', back: '返回',
}

const STATE_LABEL = { idle: '待机', thinking: '思考', responding: '回复', working: '处理', success: '完成', error: '出错' }

/**
 * Friendly wording for tool calls. `activity` is the raw tool name from the session log (pwsh,
 * cua_run_code, read_image…) — show what the user is doing, not the internal identifier. Tool
 * names are matched case-insensitively so a renamed or differently-cased tool still maps.
 */
const TOOL_LABEL = {
  pwsh: '运行命令', bash: '运行命令', shell: '运行命令', cmd: '运行命令', sh: '运行命令', terminal: '运行命令',
  read: '读取文件', read_file: '读取文件', write: '写入文件', write_file: '写入文件',
  edit: '编辑文件', apply_patch: '编辑文件', delete: '删除文件', move: '移动文件', copy: '复制文件',
  glob: '查找文件', grep: '搜索内容', search: '搜索内容', find_files: '查找文件', list_dir: '查看目录',
  webfetch: '浏览网页', web_fetch: '浏览网页', websearch: '搜索网页', web_search: '搜索网页',
  read_image: '查看图片', image_view: '查看图片', view_image: '查看图片',
  cua_run_code: '操作电脑', computer_use: '操作电脑', cua: '操作电脑',
  modlens_read_image: '识别图片', todo_write: '整理待办', get_goal: '查看目标', create_goal: '设定目标', update_goal: '更新目标',
  ask_user_question: '等待你的选择', present: '展示结果', job_output: '查看后台任务', job_list: '查看后台任务',
  job_kill: '停止后台任务', workflow: '调度子任务', spawn_agent: '调度子任务', send_message: '发送消息',
  skill: '调用技能', list_agents: '查看子任务', read_pdf: '读取文档', office: '处理文档', docx: '处理文档', xlsx: '处理表格', ppt: '制作演示',
}
/** Friendly activity name: 'thinking' / 'responding' pass through; tools become short Chinese labels. */
function activityLabel(activity) {
  const raw = String(activity ?? '').trim()
  if (!raw || raw === 'thinking' || raw === 'responding') return raw
  const known = TOOL_LABEL[raw] || TOOL_LABEL[raw.toLowerCase()]
  if (known) return known
  // Skill names look like `namespace:skill-name`: give the readable half rather than the raw id.
  const tail = raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw
  const pretty = tail.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  return pretty ? pretty.slice(0, 24) : '工具'
}
/** Status line for a busy state: 思考 / 回复 / 正在处理 · 运行命令. */
function busyLabel(current) {
  const activity = current.activity || ''
  if (activity === 'responding') return zh.responding
  if (activity && activity !== 'thinking') return `${zh.working} · ${activityLabel(activity)}`
  return zh.thinking
}

const host = window.petHost

/* ── DOM skeleton ───────────────────────────────────────────── */
const style = document.createElement('style')
style.textContent = STYLE
document.head.append(style)
const stage = document.createElement('div')
stage.id = 'stage'
document.body.append(stage)

const pet = document.createElement('div')
pet.className = 'pet'
pet.innerHTML = `
<svg class="art" viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${artMarkup()}</svg>
<img class="sprite" alt="" draggable="false" style="display:none">
`
stage.append(pet)

const badge = document.createElement('span')
badge.className = 'badge'
pet.append(badge)

const card = document.createElement('div')
card.className = 'card'
card.hidden = true
card.innerHTML = [
  '<div class="top"><span class="dot"></span><span class="state"></span><button class="mini" data-act="chat" title="和小栗子说话">💬</button><button class="mini" data-act="appearance" title="主题与动画">🎨</button><button class="mini" data-act="fold" title="收起">–</button></div>',
  '<div class="title"></div>',
  '<p class="text"></p>',
  '<div class="composer" hidden><input class="ask" type="text" maxlength="8000" autocomplete="off" spellcheck="false"><button class="send" data-act="send"></button></div>',
  '<div class="notice"></div>',
  '<div class="foot"><button class="primary" data-act="open"></button><button class="ghost" data-act="dismiss"></button></div>',
  '<div class="appearance" data-open="0">',
  '  <div class="top-actions"><button data-act="appearance-back" title="返回对话">←</button><button class="done" data-act="fold" title="收起">–</button></div>',
  '  <div class="scroll">',
  '    <div class="group"><div class="label">主题</div><div class="chips" data-list="themes"></div></div>',
  '    <div class="group"><div class="label">动画皮肤</div><div class="chips" data-list="skins"></div></div>',
  '    <div class="group"><div class="label">明暗</div><div class="chips" data-list="modes"></div></div>',
  '    <div class="group"><div class="label">试播动画</div><div class="chips" data-list="preview"></div></div>',
  '  </div>',
  '  <div class="row"><button data-act="open-themes">主题文件夹</button><button data-act="open-skins">皮肤文件夹</button><button data-act="refresh">重新扫描</button></div>',
  '  <div class="hint"></div>',
  '</div>',
].join('')
stage.append(card)

const dotEl = card.querySelector('.dot')
const stateEl = card.querySelector('.state')
const titleEl = card.querySelector('.title')
const textEl = card.querySelector('.text')
const composerEl = card.querySelector('.composer')
const askEl = card.querySelector('.ask')
const sendBtn = card.querySelector('[data-act="send"]')
const noticeEl = card.querySelector('.notice')
const footEl = card.querySelector('.foot')
const openBtn = card.querySelector('[data-act="open"]')
const dismissBtn = card.querySelector('[data-act="dismiss"]')
const foldBtn = card.querySelector('[data-act="fold"]')
const chatBtn = card.querySelector('[data-act="chat"]')
const appearanceBtn = card.querySelector('[data-act="appearance"]')
const appearanceEl = card.querySelector('.appearance')
const appearanceHint = card.querySelector('.appearance .hint')
const appearanceBackBtn = card.querySelector('[data-act="appearance-back"]')
const artEl = pet.querySelector('.art')
const spriteEl = pet.querySelector('.sprite')
openBtn.textContent = zh.openDsh
dismissBtn.textContent = zh.dismiss
sendBtn.textContent = zh.send
askEl.placeholder = zh.askPlaceholder

/** Chestnut character as plain SVG markup (same artwork as the page plugin). */
function artMarkup() {
  return `
  <defs><radialGradient id="lo-nut" cx="42%" cy="25%">
    <stop offset="0" stop-color="#df9a60"/><stop offset=".65" stop-color="#b8703e"/><stop offset="1" stop-color="#995835"/>
  </radialGradient></defs>
  <ellipse class="lo-shadow" cx="80" cy="146" rx="43" ry="6" fill="#402a23" opacity=".14"/>
  <g class="lo-body">
    <path d="M73 53C72 38 61 28 48 21c-3-2-1-7 3-9 8 3 14 4 21 12" fill="none" stroke="#895033" stroke-width="5.5" stroke-linecap="round"/>
    <path d="M48 19c12 4 22 10 26 23l-23-14c-5-3-6-7-3-9Z" fill="#6b986d"/>
    <path d="M51 23c7 3 14 8 18 13" fill="none" stroke="#9eba8b" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M79 52c7-6 18-10 28-5-4 6-10 10-19 10Z" fill="#537d57"/>
    <path d="M80 143c-24 0-39-8-39-27 0-19 4-36 9-46 6-12 17-17 30-17s27 5 34 17c7 12 12 32 12 47 0 18-21 26-46 26Z" fill="url(#lo-nut)"/>
    <path d="M43 99c7 17 21 28 38 30 14 0 24-2 34-8-15 16-33 22-49 17-14-5-21-17-23-32Z" fill="#995733" opacity=".38"/>
    <path d="M48 74c6-15 14-22 28-25 12-2 24 1 33 11-7 13-23 22-61 14Z" fill="#edc7a0"/>
    <path d="M48 74c16 7 40 6 61-14l1 5c-16 18-42 23-64 13Z" fill="#d7a47b" opacity=".65"/>
    <g class="face" fill="#523629">
      <ellipse class="eye" cx="68" cy="86" rx="4.6" ry="5.8"/><ellipse class="eye" cx="92" cy="86" rx="4.6" ry="5.8"/>
      <circle cx="66.5" cy="84" r="1.5" fill="#fff2da"/><circle cx="90.5" cy="84" r="1.5" fill="#fff2da"/>
      <path d="M75 94q5 4 10 0" fill="none" stroke="#754533" stroke-width="2.3" stroke-linecap="round"/>
    </g>
    <g class="sleeping" fill="#523629" style="display:none">
      <path d="M61 87q7 5 14 0" fill="none" stroke="#523629" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M85 87q7 5 14 0" fill="none" stroke="#523629" stroke-width="2.6" stroke-linecap="round"/>
    </g>
    <g fill="#d88b6e" opacity=".6"><ellipse cx="54" cy="95" rx="5" ry="3"/><ellipse cx="105" cy="95" rx="5" ry="3"/></g>
    <g class="feet" fill="#935b36"><path d="M46 132q5-5 10-4l7 5-2 7q-10 2-15-8Z" stroke="#995733" stroke-width="1"/><path d="M113 132q-5-5-10-4l-7 5 2 7q10 2 15-8Z" stroke="#995733" stroke-width="1"/></g>
    <g class="idea" style="display:none" fill="none" stroke="#f0b355" stroke-width="3.4" stroke-linecap="round">
      <path d="M80 24v6m-13-2 4 4m-13 6 4 2m32-12-4 4m13 6-4 2"/>
    </g>
  </g>`
}

/* ── appearance: data, sprite player, panel ─────────────────── */
const sprite = new SpritePlayer(spriteEl)
/** Latest scan of the user's theme/skin folders plus the active selection. */
let scan = { themes: [], skins: [], problems: [], active: { theme: 'chestnut', skin: '', mode: 'auto' } }
let appearance = buildAppearance({ themeId: 'chestnut', mode: 'auto', presets: PRESETS })
/** A tray/test "preview this state" request, valid until the next real state arrives. */
let previewState = ''
let previewTimer = null

function rebuildAppearance(options = {}) {
  const active = scan.active || {}
  appearance = buildAppearance({
    themeId: options.themeId ?? active.theme ?? 'chestnut',
    skinId: options.skinId ?? active.skin ?? '',
    mode: options.mode ?? active.mode ?? 'auto',
    themePacks: scan.themes,
    skinPacks: scan.skins,
    presets: PRESETS,
  })
  applyPalette(appearance.palette, appearance.isDark)
  applyChrome(appearance.chrome)
  sprite.configure(appearance.sheets, appearance.animations)
  render()
  renderAppearancePanel()
}

/** Which animation state the current pet status maps to. */
function stateKey() {
  const status = state.status || 'idle'
  if (status === 'busy') {
    const activity = state.activity || ''
    if (activity === 'responding') return 'responding'
    if (activity && !['thinking', 'responding'].includes(activity)) return 'working'
    return 'thinking'
  }
  if (status === 'success') return 'success'
  if (status === 'error') return 'error'
  return 'idle'
}

/** Play the animation for the current (or previewed) state; falls back to the vector pet. */
function paintPet() {
  const key = previewState || stateKey()
  const spriteHandled = appearance.hasSprite && sprite.play(key)
  artEl.style.display = spriteHandled ? 'none' : ''
  if (!spriteHandled) sprite.stop()
  return spriteHandled
}

function renderAppearancePanel() {
  const themes = listThemes(PRESETS, scan.themes)
  const skins = listSkins(scan.skins)
  const fill = (listName, items, activeId, act) => {
    const box = card.querySelector(`[data-list="${listName}"]`)
    box.textContent = ''
    for (const item of items) {
      const chip = document.createElement('button')
      chip.className = 'chip'
      chip.dataset.active = item.id === activeId ? '1' : ''
      chip.dataset.act = act
      chip.dataset.id = item.id
      chip.textContent = item.name
      chip.title = item.description || item.name
      box.append(chip)
    }
  }
  fill('themes', themes, scan.active?.theme || 'chestnut', 'pick-theme')
  fill('skins', skins, scan.active?.skin || '', 'pick-skin')
  fill('modes', [
    { id: 'auto', name: '跟随系统' }, { id: 'light', name: '浅色' }, { id: 'dark', name: '深色' },
  ], scan.active?.mode || 'auto', 'pick-mode')
  fill('preview', [
    { id: '', name: '跟随状态' },
    ...STATES.map(key => ({ id: key, name: STATE_LABEL[key] || key })),
  ], previewState, 'preview')
  const spriteThemes = themes.filter(item => item.hasSprite).map(item => item.name)
  const notes = []
  if (appearance.hasSprite) notes.push(`正在用逐帧动画：${appearance.isDark ? '深色' : '浅色'}配色`)
  else if (spriteThemes.length) notes.push(`可选逐帧动画主题：${spriteThemes.join('、')}`)
  if (scan.problems.length) notes.push(`有 ${scan.problems.length} 个包无法读取：${scan.problems[0]}`)
  notes.push('把自己的精灵图放进「皮肤文件夹」，或修改主题文件夹里的 theme.json 后点「重新扫描」。')
  appearanceHint.textContent = notes.join(' ')
  appearanceBackBtn.title = '返回对话'
}

async function loadAppearance(refresh = false) {
  try {
    const next = refresh ? await host?.refreshAppearance?.() : await host?.getAppearance?.()
    if (next) scan = { ...scan, ...next }
  } catch { /* preview/QA without a host keeps the built-in look */ }
  rebuildAppearance()
}

function setCard(open) {
  cardOpen = open
  card.hidden = !open
  if (!open) { composerOpen = false; setAppearanceOpen(false) }
  syncPointer()
  reportIdle()
  requestLayout()
}

/* ── click-through: only the pet and real controls take clicks ───────────────
 * The window is 252×320 for the whole lifetime, but the pet is 128×128 and the card only fills a
 * strip below it. Leaving the whole window opaque swallowed clicks in that invisible padding
 * (you could not click what was beside the pet). Main toggles ignoreMouseEvents as the pointer
 * enters/leaves the actual pet/card, so transparent areas pass clicks through to the app behind.
 */
let pointerOverInteractive = false
let dragging = false
let pointerSyncFrame = 0
let lastPointer = { clientX: -1, clientY: -1 }
const INTERACTIVE_SELECTOR = '.pet, .card'
function syncPointer(forceThrough) {
  if (pointerSyncFrame) return
  pointerSyncFrame = requestAnimationFrame(() => {
    pointerSyncFrame = 0
    const through = forceThrough === undefined ? !(pointerOverInteractive || dragging) : forceThrough
    host?.setClickThrough?.(through, { forward: true })?.catch?.(() => {})
    // A resting pointer where a card just appeared/disappeared: re-read the OS cursor once the
    // layout above has settled (pop animations are ~160 ms, height requests are debounced ~20 ms).
    host?.probePointer?.()?.catch?.(() => {})
  })
}
function setPointerOver(value) {
  if (pointerOverInteractive === value) return
  pointerOverInteractive = value
  pet.classList.toggle('hover', value)
  syncPointer()
}
// Re-check where the cursor is: moving a card into the pointer must make it clickable at once,
// and a pointer left over an area that just disappeared becomes click-through again.
function probePointer(clientX, clientY) {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return
  if (clientX < 0 && clientY < 0) return
  lastPointer = { clientX, clientY }
  if (clientX < 0 || clientY < 0 || clientX >= innerWidth || clientY >= innerHeight) { setPointerOver(false); return }
  const hit = document.elementFromPoint(clientX, clientY)
  setPointerOver(Boolean(hit && hit.closest(INTERACTIVE_SELECTOR)))
}
window.addEventListener('mousemove', event => probePointer(event.clientX, event.clientY), true)
window.addEventListener('mouseleave', () => { if (!dragging) setPointerOver(false) })
window.addEventListener('blur', () => { if (!dragging) setPointerOver(false) })
document.documentElement.addEventListener('mouseleave', () => { if (!dragging) setPointerOver(false) })

/**
 * Tell the main process whether the user is interacting with the pet (card open, pointer over it).
 * The idle engine uses those flags to pause the automatic stroll while the pet is in use.
 */
let hoverState = false
function reportIdle() {
  host?.reportIdle?.({ cardOpen, hover: hoverState })?.catch?.(() => {})
}

/**
 * Taskbar mode layout. On the taskbar the window is only as tall as the pet, so the card opens
 * UPWARDS: `#stage` flips to column-reverse and the window grows to fit the card, with the pet's
 * feet staying glued to the bar. When the card is closed the window shrinks back to pet height,
 * so the bar never has an invisible block of window above the pet swallowing clicks.
 */
let taskbarMode = 'ground'
let layoutTimer = null
function requestLayout() {
  if (taskbarMode !== 'taskbar') return
  if (layoutTimer) return
  layoutTimer = setTimeout(() => {
    layoutTimer = null
    if (taskbarMode !== 'taskbar') return
    const petHeight = 132
    const cardHeight = cardOpen ? (appearanceOpen ? 262 : composerOpen ? 222 : 190) : 0
    const height = Math.min(360, petHeight + (cardHeight ? cardHeight + 14 : 6))
    host?.setTaskbarHeight?.(height)
  }, 20)
}

function applyTaskbarMode(mode) {
  taskbarMode = mode === 'taskbar' ? 'taskbar' : 'ground'
  document.body.classList.toggle('taskbar', taskbarMode === 'taskbar')
  requestLayout()
  probePointer(lastPointer.clientX, lastPointer.clientY)
}

function setAppearanceOpen(open) {
  appearanceOpen = open && cardOpen
  appearanceEl.dataset.open = appearanceOpen ? '1' : '0'
  for (const el of [titleEl, textEl, noticeEl]) el.style.display = appearanceOpen ? 'none' : ''
  if (appearanceOpen) {
    noticeEl.textContent = ''
    renderAppearancePanel()
  }
}

/* ── state & rendering ──────────────────────────────────────── */
let state = { status: 'idle', title: '', text: '', activity: '', workspace: '' }
let cardOpen = false
let dismissed = false
let composerOpen = false
let appearanceOpen = false
let sending = false

function statusLabel(current) {
  if (current.status === 'busy') return busyLabel(current)
  if (current.status === 'success') return zh.success
  if (current.status === 'error') return zh.error
  return zh.idle
}

function render() {
  const status = state.status || 'idle'
  pet.className = 'pet ' + (status === 'busy' ? 'busy' : status === 'success' ? 'success' : status === 'error' ? 'error' : '')
  badge.dataset.status = status
  badge.textContent = status === 'success' ? '✓' : status === 'error' ? '!' : status === 'busy' ? '•' : ''
  badge.className = 'badge' + (status === 'busy' ? ' pulse' : '')
  stateEl.dataset.status = status
  stateEl.textContent = statusLabel(state)
  dotEl.className = 'dot ' + status
  titleEl.textContent = state.title || state.workspace || ''
  textEl.textContent = state.status === 'busy' && !state.text
    ? (state.activity && state.activity !== 'thinking'
      ? `${zh.working}：${activityLabel(state.activity)}` : zh.thinking)
    : state.text || zh.idleText
  const face = pet.querySelector('.face')
  const sleeping = pet.querySelector('.sleeping')
  const idea = pet.querySelector('.idea')
  const spriteHandled = paintPet()
  if (face && sleeping && idea) {
    face.style.display = status === 'idle' ? 'none' : ''
    sleeping.style.display = status === 'idle' ? '' : 'none'
    idea.style.display = status === 'busy' ? '' : 'none'
  }
  if (spriteHandled) pet.classList.add('sprite-mode')
  else pet.classList.remove('sprite-mode')
  // Composer only makes sense with an open card; the footer action buttons hide while it is open.
  composerEl.hidden = !composerOpen || appearanceOpen
  footEl.hidden = composerOpen || appearanceOpen
  sendBtn.disabled = sending
  sendBtn.textContent = sending ? zh.sending : zh.send
}

function openComposer() {
  composerOpen = true
  setAppearanceOpen(false)
  noticeEl.textContent = ''
  noticeEl.className = 'notice'
  setCard(true)
  render()
  setTimeout(() => { try { askEl.focus() } catch { /* ignore */ } }, 30)
}

function openAppearance() {
  composerOpen = false
  setCard(true)
  setAppearanceOpen(true)
  render()
}

/* ── drag: move the OS window itself ────────────────────────── */
let drag = null
// Hovering the pet pauses an automatic stroll, so it does not walk away from the cursor.
pet.addEventListener('pointerenter', () => { hoverState = true; reportIdle() })
pet.addEventListener('pointerleave', () => { hoverState = false; reportIdle() })
pet.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  hoverState = true
  reportIdle()
  drag = { x: event.screenX, y: event.screenY, moved: false, id: event.pointerId }
  dragging = true
  setPointerOver(true)
  try { pet.setPointerCapture?.(event.pointerId) } catch { /* ignore */ }
})
pet.addEventListener('pointermove', event => {
  if (!drag || event.pointerId !== drag.id) return
  const dx = event.screenX - drag.x, dy = event.screenY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 4) return
  drag.moved = true
  drag.x = event.screenX
  drag.y = event.screenY
  pet.classList.add('drag')
  host?.drag?.({ dx, dy })
})
const endDrag = event => {
  if (!drag || (event && event.pointerId !== drag.id)) return
  const moved = drag.moved
  drag = null
  dragging = false
  pet.classList.remove('drag')
  if (moved) {
    host?.dragEnd?.()
    pet.dataset.suppressClick = '1'
  }
  if (event) probePointer(event.clientX, event.clientY)
  else setPointerOver(false)
}
pet.addEventListener('pointerup', endDrag)
pet.addEventListener('pointercancel', endDrag)
pet.addEventListener('click', () => {
  if (pet.dataset.suppressClick === '1') { delete pet.dataset.suppressClick; return }
  setCard(!cardOpen)
  render()
})
pet.addEventListener('contextmenu', event => {
  event.preventDefault()
  host?.resetPosition?.()
})

/* ── state updates pushed from the main process ─────────────── */
function applyState(next) {
  const wasBusy = state.status === 'busy'
  state = next || state
  if (wasBusy && (state.status === 'success' || state.status === 'error') && !dismissed) {
    composerOpen = false
    setAppearanceOpen(false)
    setCard(true)
  }
  if (state.status === 'busy') dismissed = false
  // A real state change ends a manual animation preview.
  if (previewState && (state.status === 'busy' || previewState === stateKey())) clearPreview()
  render()
  if (cardOpen && !composerOpen && !appearanceOpen && wasBusy && state.status === 'busy') render()
  // A card may have appeared under a resting pointer (task complete); let it take clicks now.
  probePointer(lastPointer.clientX, lastPointer.clientY)
}
host?.onState?.(applyState)

/**
 * Debug hook for the screenshot driver (scripts/preview-states.cjs): push a synthetic state
 * exactly the way the main process would, and read back what the pet is showing.
 */
window.__dshPetDebug = {
  pushState: next => { if (window.petHost && window.petHost.reportState) window.petHost.reportState(next); else applyState(next); return { state: { ...state }, preview: previewState } },
  get: () => ({
    state: { ...state },
    appearance: { theme: appearance.themeId, skin: appearance.skinId, dark: appearance.isDark, hasSprite: appearance.hasSprite },
    sprite: { visible: spriteEl.style.display !== 'none', position: spriteEl.style.backgroundPosition, sheet: spriteEl.src },
  }),
  openCard: () => { setCard(true); render() },
  closeCard: () => { setCard(false); render() },
  openAppearance: () => { openAppearance() },
}

host?.onCelebrate?.(() => {
  dismissed = false
  render()
})

host?.onOpenChat?.(() => { openComposer() })
host?.onOpenAppearance?.(() => { openAppearance() })
host?.onAppearance?.(async () => { await loadAppearance() })
host?.onTaskbarState?.(payload => {
  if (!payload) return
  applyTaskbarMode(payload.mode)
  if (payload.mode !== 'taskbar') return
  if (payload.walking) pet.classList.add('walking')
  else pet.classList.remove('walking')
  pet.classList.toggle('face-left', Number(payload.direction) < 0)
  requestLayout()
})
host?.onWalkState?.(info => {
  if (!info) return
  pet.classList.toggle('walking', Boolean(info.walking))
  pet.classList.toggle('face-left', Number(info.direction) < 0)
})
/** Main tells us when the cursor is over the actual window (or left it), so click-through state
 *  follows the real pointer even when only transparent padding was crossed. */
host?.onPointer?.(info => {
  if (!info) return
  if (info.hover === false) { setPointerOver(false); return }
  if (info.hover === true) {
    const x = Number(info.clientX ?? -1), y = Number(info.clientY ?? -1)
    const [width, height] = [innerWidth, innerHeight]
    lastPointer = { clientX: x, clientY: y }
    // elementFromPoint with coordinates outside the viewport returns null -> transparent.
    const hit = (x >= 0 && y >= 0 && x < width && y < height) ? document.elementFromPoint(x, y) : null
    const over = Boolean(hit && hit.closest(INTERACTIVE_SELECTOR))
    if (over !== pointerOverInteractive) { pointerOverInteractive = over; pet.classList.toggle('hover', over) }
  }
})
host?.onPreviewState?.(kind => {
  previewState = STATES.includes(kind) ? kind : ''
  if (previewTimer) clearTimeout(previewTimer)
  // A preview lasts a few seconds, then the pet returns to following the real state.
  previewTimer = setTimeout(() => { previewState = ''; render(); renderAppearancePanel() }, 6000)
  render()
  renderAppearancePanel()
  if (previewState) { setCard(true); render() }
})

/* ── card controls ──────────────────────────────────────────── */
openBtn.addEventListener('click', () => { host?.openDsh?.(); setCard(false) })
dismissBtn.addEventListener('click', () => { dismissed = true; setCard(false); render() })
foldBtn.addEventListener('click', () => { setCard(false); render() })
chatBtn.addEventListener('click', () => { openComposer() })
appearanceBtn.addEventListener('click', () => { appearanceOpen ? (setAppearanceOpen(false), render()) : openAppearance() })

card.addEventListener('click', event => {
  const target = event.target.closest('[data-act]')
  if (!target) return
  const act = target.dataset.act
  const id = target.dataset.id ?? ''
  if (act === 'pick-theme' || act === 'pick-skin' || act === 'pick-mode') {
    const key = act === 'pick-theme' ? 'theme' : act === 'pick-skin' ? 'skin' : 'mode'
    scan.active = { ...(scan.active || {}), [key]: id }
    rebuildAppearance()
    host?.selectAppearance?.({ [key]: id })?.catch?.(() => {})
    return
  }
  if (act === 'preview') {
    previewState = id
    if (previewTimer) clearTimeout(previewTimer)
    if (previewState) previewTimer = setTimeout(() => { previewState = ''; render(); renderAppearancePanel() }, 6000)
    render()
    renderAppearancePanel()
    return
  }
  if (act === 'open-themes') { host?.openAppearanceFolder?.('themes'); return }
  if (act === 'open-skins') { host?.openAppearanceFolder?.('skins'); return }
  if (act === 'refresh') { void loadAppearance(true); return }
})

appearanceBackBtn.addEventListener('click', () => { setAppearanceOpen(false); render() })

function clearPreview() {
  previewState = ''
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null }
}

async function doSend() {
  if (sending) return
  const text = askEl.value.trim()
  if (!text) { try { askEl.focus() } catch { /* ignore */ } return }
  sending = true
  noticeEl.textContent = ''
  noticeEl.className = 'notice'
  render()
  let result
  try { result = await host?.sendMessage?.(text) } catch (error) { result = { ok: false, message: String(error?.message ?? error) } }
  sending = false
  if (result && result.ok) {
    askEl.value = ''
    noticeEl.textContent = zh.sent
    noticeEl.className = 'notice ok'
    render()
  } else {
    noticeEl.textContent = (result && result.message) || '发送失败，请再试一次'
    noticeEl.className = 'notice'
    render()
  }
}

sendBtn.addEventListener('click', () => { void doSend() })
askEl.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void doSend() }
  if (event.key === 'Escape') { composerOpen = false; render() }
  event.stopPropagation()
})

// OS light/dark flips re-resolve the palette while the appearance is in "auto" mode.
try {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => rebuildAppearance())
} catch { /* older Chromium without addEventListener on MediaQueryList */ }

/* Start collapsed: the bare pet shows status through its face and badge. */
setCard(false)
render()
void loadAppearance()
