/* dsh-pet-bridge 1.0.1 — DSH client module (./client). Built from src/client.js. */
window.__ModuleLoader__.load({
  id: "dsh-pet-bridge",
  factory: function (require) {
    var module = { exports: {} };
    var __providedRequire = typeof require === "function" ? require : null;
/**
 * dsh-pet-bridge — browser half of the Chestnut desktop companion (pure browser build).
 *
 * The DSH desktop page is a sandboxed renderer: it has NO Node integration. So this module never
 * touches `node:fs` / `require`. Everything is exchanged over loopback HTTP with the Host half
 * (`index.js`), which owns the files the pet window reads and writes:
 *
 *   POST {base}/heartbeat  -> { sessionId, running, at }        -> Host writes dsh-pet-page.json
 *   GET  {base}/handoff    -> { token, text, sessionId } | 204   -> Host claims dsh-pet-handoff.json
 *   POST {base}/result     -> { token, ok, ... }                -> Host writes dsh-pet-handoff-result.json
 *
 * The loopback base is published by the Host through a `<meta name="dsh-pet-bridge-endpoint">` tag
 * injected by webServer's index-injection hook, and as a fallback on the page's own origin via
 * the `/plugins/dsh-pet-bridge/runtime` route. Neither is needed if the plugin is disposed.
 */

const DEFAULT_BASE = ''
const HEARTBEAT_MS = 2000
const POLL_MS = 700
const MAX_TEXT = 8000
const FETCH_TIMEOUT_MS = 2500

/* ────────────────────────────── endpoint discovery ─────────────────────────────── */

/**
 * Find the loopback base URL of the Host half. Tries, in order:
 *  1. `<meta name="dsh-pet-bridge-endpoint" content="http://127.0.0.1:PORT">` in the page head
 *     (written by webServer's `index-inject` event from the Host half);
 *  2. `window.__DSH_PET_BRIDGE_ENDPOINT__` (set by a Host-injected inline script);
 *  3. `globalThis.__dshPetBridgeEndpoint` (tests / manual override);
 *  4. same-origin `GET /plugins/dsh-pet-bridge/runtime` (Host route, returns `{ port }`).
 * @returns {Promise<string|undefined>} base URL without trailing slash, or undefined.
 */
async function discoverBase() {
  try {
    const override = globalThis.__dshPetBridgeEndpoint
    if (typeof override === 'string' && override) return override.replace(/\/+$/, '')
    // Prefer the same-origin dynamic route first: it answers the CURRENT host port, so a host
    // hot reload (new loopback port) is picked up without reloading the page.
    if (typeof fetch === 'function' && typeof location !== 'undefined') {
      const response = await fetchWithTimeout(location.origin + '/plugins/dsh-pet-bridge/runtime', { cache: 'no-store' })
      if (response && response.ok) {
        const data = await response.json().catch(() => undefined)
        if (data && data.base) return String(data.base).replace(/\/+$/, '')
      }
    }
    if (typeof document !== 'undefined') {
      const meta = document.querySelector('meta[name="dsh-pet-bridge-endpoint"]')
      const content = meta && meta.getAttribute('content')
      if (content) return content.replace(/\/+$/, '')
    }
    if (typeof window !== 'undefined' && typeof window.__DSH_PET_BRIDGE_ENDPOINT__ === 'string') {
      return window.__DSH_PET_BRIDGE_ENDPOINT__.replace(/\/+$/, '')
    }
  } catch { /* fall through */ }
  return undefined
}

/* ────────────────────────────── HTTP helpers ─────────────────────────────── */

function fetchWithTimeout(url, init) {
  if (typeof fetch !== 'function') return Promise.resolve(undefined)
  let timer
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      try { controller && controller.abort() } catch { /* ignore */ }
      resolve(undefined)
    }, FETCH_TIMEOUT_MS)
  })
  const request = Promise.resolve(fetch(url, Object.assign({}, init, controller ? { signal: controller.signal } : {})))
    .catch(() => undefined)
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer))
}

function jsonPost(url, body) {
  return fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/* ────────────────────────────── Cordis access ─────────────────────────────── */

const isFn = value => typeof value === 'function'

/** Read a Cordis service through the plugin context; the proxy can throw on unknown keys. */
function service(ctx, key) {
  try {
    const direct = ctx[key]
    if (direct !== undefined && direct !== null) return direct
  } catch { /* not provided */ }
  try { return isFn(ctx.get) ? ctx.get(key) : undefined } catch { return undefined }
}

/** Snapshot a store-like handle without letting a getter throw. */
function snap(store) {
  try {
    if (!store) return undefined
    if (isFn(store.getSnapshot)) return store.getSnapshot()
    if (isFn(store.get)) return store.get()
    return store
  } catch { return undefined }
}

/** The Session binding the user currently has open in the page. */
function currentBinding(ctx) {
  const uiSession = service(ctx, 'uiSession')
  const adapter = uiSession && uiSession.adapter
  const binding = snap(adapter && adapter.current)
  if (binding && (binding.sessionId || binding.key)) return binding
  const alt = snap(adapter && adapter.binding)
  if (alt && (alt.sessionId || alt.key)) return alt
  return undefined
}

function sessionIdOf(binding) {
  if (!binding) return ''
  const id = binding.sessionId ?? binding.key ?? binding.id
  return typeof id === 'string' ? id : ''
}

/**
 * Whether the given Session currently runs a turn.
 *
 * The client services moved between DSH releases, so every known shape is tried, from newest to
 * oldest, and the first definite answer wins:
 *   1. `uiSession.sessionStatus.getSnapshot()` — the 0.2/0.3 status table (`Map<sessionId,
 *      { running, pendingInteraction, completionUnread }>`), also exposed as `uiSession.status`;
 *   2. `uiSession.sessionStatus.get(sessionId)` — the older Map-like accessor;
 *   3. `sessions.list` rows (`byId[id].running`, `byId[id].status === 'running'`) — the controller's
 *      own list, the same data the status table is seeded from;
 *   4. `uiSession` binding's session store snapshot (`openState === 'open'` is NOT running — only an
 *      explicit `running: true` counts).
 * Anything that throws or returns nothing simply falls through; "cannot tell" reports false rather
 * than claiming work that may not be there.
 */
function runningOf(ctx, sessionId) {
  if (!sessionId) return false
  const readStatus = (status) => {
    if (!status) return undefined
    if (typeof status === 'boolean') return status
    if (typeof status === 'object') return status.running === true ? true : status.running === false ? false : undefined
    return undefined
  }
  const fromTable = (table) => {
    if (!table) return undefined
    try {
      if (isFn(table.get) && !isFn(table.getSnapshot)) { const v = readStatus(table.get(sessionId)); if (v !== undefined) return v }
    } catch { /* Map access on a proxy may throw */ }
    const snapshots = []
    try { if (isFn(table.getSnapshot)) snapshots.push(table.getSnapshot()) } catch { /* ignore */ }
    try { if (isFn(table.get)) { const whole = table.get(); if (whole instanceof Map) snapshots.push(whole) } } catch { /* ignore */ }
    for (const snapshot of snapshots) {
      if (!snapshot) continue
      if (snapshot instanceof Map) {
        const v = readStatus(snapshot.get(sessionId))
        if (v !== undefined) return v
        continue
      }
      if (typeof snapshot === 'object') {
        if (typeof snapshot.get === 'function') {
          try { const v = readStatus(snapshot.get(sessionId)); if (v !== undefined) return v } catch { /* not a map-like */ }
        }
        const v = readStatus(snapshot[sessionId])
        if (v !== undefined) return v
      }
    }
    return undefined
  }
  try {
    const uiSession = service(ctx, 'uiSession')
    for (const holder of [uiSession, service(ctx, 'sessionStatus')]) {
      if (!holder) continue
      for (const candidate of [holder.sessionStatus, holder.status, holder]) {
        const v = fromTable(candidate)
        if (v !== undefined) return v
      }
    }
  } catch { /* service missing on this DSH version */ }
  try {
    const sessions = service(ctx, 'sessions')
    const list = sessions && (isFn(sessions.list && sessions.list.getSnapshot) ? sessions.list : sessions.list)
    const snapshot = list && isFn(list.getSnapshot) ? list.getSnapshot() : snap(list)
    const rows = snapshot && (snapshot.byId || snapshot.rows)
    if (rows) {
      const row = typeof rows.get === 'function' ? rows.get(sessionId) : rows[sessionId]
      if (row) {
        if (row.running === true) return true
        if (row.running === false) return false
        if (row.status === 'running' || row.status === 'busy' || row.status === 'streaming') return true
      }
    }
  } catch { /* list not ready */ }
  try {
    const binding = currentBinding(ctx)
    const session = binding && binding.session
    const snapState = session && isFn(session.getSnapshot) ? session.getSnapshot() : snap(session)
    if (snapState && typeof snapState === 'object') {
      if (snapState.running === true) return true
      if (snapState.running === false) return false
    }
  } catch { /* binding store not ready */ }
  return false
}

/* ────────────────────────────── hand-off execution ─────────────────────────────── */

/**
 * Paint the draft and press the page's own Send.
 * @param ctx - plugin context with the Client services.
 * @param request - `{ token, text, sessionId }` from the pet.
 * @returns result document the pet polls for.
 */
async function submitHandoff(ctx, request) {
  const text = String(request.text ?? '').slice(0, MAX_TEXT)
  if (!text.trim()) return { ok: false, error: 'empty', message: '消息是空的' }
  const binding = currentBinding(ctx)
  const sessionId = sessionIdOf(binding)
  if (!binding || !sessionId) return { ok: false, error: 'no-session', message: 'DSH 里当前没有打开的对话' }
  if (request.sessionId && sessionId !== request.sessionId) {
    return { ok: false, error: 'session-switched', message: 'DSH 当前对话已经切换，请重新输入' }
  }
  const conversation = service(ctx, 'conversation')
  // `IConversation.input` is a resolver object, not a function: resolve the facade per session ctx.
  const resolver = conversation && conversation.input
  const input = resolver && binding.ctx
    ? (isFn(resolver.for) ? resolver.for(binding.ctx) : resolver)
    : undefined
  if (!input || !isFn(input.setDraft) || !isFn(input.submit)) {
    return { ok: false, error: 'unsupported', message: '当前 DSH 版本没有暴露输入框接口' }
  }
  input.setDraft(text)
  // Submit on the next frame so the editor commits the draft before the submit transaction reads it.
  await new Promise(resolve => setTimeout(resolve, 60))
  input.submit(undefined, 'click')
  return { ok: true, sessionId }
}

/* ────────────────────────────── lifecycle ─────────────────────────────── */

/**
 * Public plugin face. The entry system calls `apply` once per materialised client bundle.
 * Runs entirely in the sandboxed page: no Node modules, no `require` use.
 * @param ctx - browser plugin context.
 */
function apply(ctx) {
  let disposed = false
  let busy = false
  let lastBeat = 0
  let lastSeen = ''
  let lastToken = ''
  let base
  let basePromise

  const getBase = () => {
    if (base) return Promise.resolve(base)
    if (!basePromise) {
      basePromise = discoverBase().then(found => { base = found; if (!found) basePromise = undefined; return found })
    }
    return basePromise
  }
  /** Forget the cached base after a failed request so the next tick re-discovers the host port. */
  const resetBase = () => {
    base = undefined
    basePromise = undefined
  }

  const beat = async () => {
    const resolved = await getBase()
    if (!resolved) return
    const binding = currentBinding(ctx)
    const sessionId = sessionIdOf(binding)
    const next = {
      bridge: true,
      connected: true,
      sessionId,
      running: sessionId ? runningOf(ctx, sessionId) : false,
      at: Date.now(),
    }
    // Every tick posts: a background DSH window is timer-throttled by Chromium (about once per
    // minute), and the pet's heartbeat freshness window is 6 s, so skip-on-unchanged would die.
    lastSeen = JSON.stringify([next.sessionId, next.running])
    lastBeat = Date.now()
    const posted = await jsonPost(resolved + '/heartbeat', next)
    // A failed heartbeat usually means the host hot-reloaded and moved to a new loopback port.
    if (!posted || !posted.ok) resetBase()
  }

  const drain = async () => {
    if (busy) return
    const resolved = await getBase()
    if (!resolved) return
    busy = true
    try {
      const response = await fetchWithTimeout(resolved + '/handoff', { cache: 'no-store' })
      if (!response) { resetBase(); return }
      if (response.status !== 200) return
      const request = await response.json().catch(() => undefined)
      if (!request || typeof request !== 'object' || !request.token) return
      let result
      try { result = await submitHandoff(ctx, request) } catch (error) {
        result = { ok: false, error: 'exception', message: String((error && error.message) || error).slice(0, 200) }
      }
      await jsonPost(resolved + '/result', Object.assign({ token: request.token, at: Date.now() }, result))
    } finally { busy = false }
  }

  const tick = () => {
    if (disposed) return
    Promise.resolve(beat()).catch(() => {})
    drain().catch(() => {})
  }

  tick()
  const timer = setInterval(tick, POLL_MS)
  return () => {
    disposed = true
    clearInterval(timer)
    // A disposed bridge leaves a clear offline marker for the pet.
    const resolved = base
    if (resolved) jsonPost(resolved + '/heartbeat', { bridge: true, connected: false, sessionId: '', running: false, at: Date.now() }).catch(() => {})
  }
}

/** Declared dependencies: the page services this module consumes if present. */
const inject = []

    Object.assign(module.exports, { apply, inject });
    return module.exports;
  }
});
