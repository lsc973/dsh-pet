/**
 * Plain-DOM renderer for the standalone desktop companion.
 *
 * No React, no bundler: the window is a small always-on-top surface, so the lightest possible
 * DOM updates keep dragging and animations smooth while the user works.
 */
const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
body {
  --ink: #4a3026; --soft: #88675b; --card: #fffcf7; --line: #eadfd4; --accent: #b8683d;
  --ok: #397965; --bad: #b85f48;
  font-family: "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
  font-size: 12px; line-height: 1.45; color: var(--ink); user-select: none;
}
body.dark { --ink: #f3e6dc; --soft: #bba69c; --card: #2e2725; --line: #4e403b; --accent: #e8a67a; --ok: #8fd6bd; --bad: #f0a08c; }
#stage { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; padding: 4px 4px 0; }

/* ── the chestnut ── */
.pet {
  position: relative; width: 128px; height: 128px; flex: none; margin: 0 auto;
  cursor: grab; filter: drop-shadow(0 6px 10px rgba(64, 42, 35, .22));
  transition: transform .18s ease;
}
.pet:active { cursor: grabbing; }
.pet:hover { transform: translateY(-2px); }
.pet svg { width: 100%; height: 100%; display: block; overflow: visible; }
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
  border-radius: 11px; background: var(--card); border: 1px solid var(--line);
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
  background: var(--card); border: 1px solid var(--line); border-radius: 14px;
  padding: 8px 10px 9px; box-shadow: 0 10px 26px rgba(64,42,35,.22);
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
.card .dot.success + .state, .card .dot.error + .state { color: inherit; }
.card .mini {
  flex: none; width: 22px; height: 22px; padding: 0; border-radius: 7px; border: 1px solid var(--line);
  background: transparent; color: var(--soft); font-size: 13px; line-height: 1; cursor: pointer; display: grid; place-items: center;
}
.card .mini:hover { border-color: var(--accent); color: var(--accent); }
.card .title { font-size: 12px; font-weight: 650; margin: 1px 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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

.hint { display: none; }
`

const zh = {
  idle: '随时待命', thinking: '正在思考', responding: '正在回复', working: '正在处理',
  success: '已完成', error: '出了点问题',
  idleText: '有新任务时，我会在这里陪你。',
  openDsh: '打开 DSH', dismiss: '知道了', chat: '和小栗子说话',
  doneTitle: '任务已完成',
  askPlaceholder: '跟我说点什么…', send: '发送',
  sent: '已发送', sending: '发送中…',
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
pet.innerHTML = artMarkup()
stage.append(pet)

const badge = document.createElement('span')
badge.className = 'badge'
pet.append(badge)

const card = document.createElement('div')
card.className = 'card'
card.hidden = true
card.innerHTML = [
  '<div class="top"><span class="dot"></span><span class="state"></span><button class="mini" data-act="chat" title="和小栗子说话">💬</button><button class="mini" data-act="fold" title="收起">–</button></div>',
  '<div class="title"></div>',
  '<p class="text"></p>',
  '<div class="composer" hidden><input class="ask" type="text" maxlength="8000" autocomplete="off" spellcheck="false"><button class="send" data-act="send"></button></div>',
  '<div class="notice"></div>',
  '<div class="foot"><button class="primary" data-act="open"></button><button class="ghost" data-act="dismiss"></button></div>',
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
openBtn.textContent = zh.openDsh
dismissBtn.textContent = zh.dismiss
sendBtn.textContent = zh.send
askEl.placeholder = zh.askPlaceholder

/** Chestnut character as plain SVG markup (same artwork as the page plugin). */
function artMarkup() {
  return `
<svg viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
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
  </g>
</svg>`
}

/* ── state & rendering ──────────────────────────────────────── */
let state = { status: 'idle', title: '', text: '', activity: '', workspace: '' }
let cardOpen = false
let dismissed = false
let composerOpen = false
let sending = false

function statusLabel(current) {
  if (current.status === 'busy') {
    const activity = current.activity || ''
    if (activity === 'responding') return zh.responding
    if (activity && !['thinking', 'responding'].includes(activity)) return `${zh.working} · ${activity}`
    return zh.thinking
  }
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
    ? (state.activity && !['thinking', 'responding'].includes(state.activity)
      ? `${zh.working}：${state.activity}` : zh.thinking)
    : state.text || zh.idleText
  const face = pet.querySelector('.face')
  const sleeping = pet.querySelector('.sleeping')
  const idea = pet.querySelector('.idea')
  if (face && sleeping && idea) {
    face.style.display = status === 'idle' ? 'none' : ''
    sleeping.style.display = status === 'idle' ? '' : 'none'
    idea.style.display = status === 'busy' ? '' : 'none'
  }
  // Composer only makes sense with an open card; the footer action buttons hide while it is open.
  composerEl.hidden = !composerOpen
  footEl.hidden = composerOpen
  sendBtn.disabled = sending
  sendBtn.textContent = sending ? zh.sending : zh.send
}

function setCard(open) {
  cardOpen = open
  card.hidden = !open
  if (!open) composerOpen = false
  host?.setClickThrough?.(false).catch?.(() => {})
}

function openComposer() {
  composerOpen = true
  noticeEl.textContent = ''
  noticeEl.className = 'notice'
  setCard(true)
  render()
  setTimeout(() => { try { askEl.focus() } catch { /* ignore */ } }, 30)
}

/* ── drag: move the OS window itself ────────────────────────── */
let drag = null
pet.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  drag = { x: event.screenX, y: event.screenY, moved: false, id: event.pointerId }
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
  pet.classList.remove('drag')
  if (moved) {
    host?.dragEnd?.()
    pet.dataset.suppressClick = '1'
  }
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
host?.onState?.(next => {
  const wasBusy = state.status === 'busy'
  const before = state
  state = next || state
  if (wasBusy && (state.status === 'success' || state.status === 'error') && !dismissed) {
    composerOpen = false
    setCard(true)
  }
  if (state.status === 'busy') dismissed = false
  render()
  // While a turn is running, refresh the open card's content if it is visible.
  if (cardOpen && !composerOpen && wasBusy && state.status === 'busy') render()
})

host?.onCelebrate?.(() => {
  dismissed = false
  render()
})

host?.onOpenChat?.(() => { openComposer() })

/* ── card controls ──────────────────────────────────────────── */
openBtn.addEventListener('click', () => { host?.openDsh?.(); setCard(false) })
dismissBtn.addEventListener('click', () => { dismissed = true; setCard(false); render() })
foldBtn.addEventListener('click', () => { setCard(false); render() })
chatBtn.addEventListener('click', () => { openComposer() })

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
    noticeEl.textContent = '已交给 DSH 当前对话，等它回复吧 ✓'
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

/* Start collapsed: the bare pet shows status through its face and badge. */
setCard(false)
render()
