/**
 * dsh-pet-bridge — host half of the Chestnut desktop companion.
 *
 * The DSH desktop page is a sandboxed renderer with no Node integration, so the page half cannot
 * touch `node:fs`. This Host half owns all file access and exposes a tiny loopback HTTP server on
 * 127.0.0.1 (random free port) that the page half talks to:
 *
 *   POST /heartbeat   { bridge, connected, sessionId, running, at }  -> dsh-pet-page.json
 *                                                                     + dsh-pet-state.json mirror
 *   GET  /handoff     -> { token, text, sessionId } | 204             -> claims dsh-pet-handoff.json
 *   POST /result      { token, ok, ... }                              -> dsh-pet-handoff-result.json
 *   GET  /runtime     -> { base }                                     -> lets the page discover the port
 *   GET  /health      -> { ok: true, dir }
 *
 * Reload safety: the DSH host hot-reloads plugins, which calls this `apply()` again in the same
 * process. A process-global runtime record makes every apply() tear down the previous server,
 * route and index listeners first, so only one loopback server exists at a time. The page half
 * re-discovers the base URL when a heartbeat/handoff request fails, so a port change is seamless.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const name = 'dsh-pet-bridge'

const HEARTBEAT_FILE = 'dsh-pet-page.json'
const HANDOFF_FILE = 'dsh-pet-handoff.json'
const RESULT_FILE = 'dsh-pet-handoff-result.json'
const STATE_FILE = 'dsh-pet-state.json'
const PORT_FILE = 'dsh-pet-bridge-port.txt'
const RUNTIME_KEY = Symbol.for('dsh-pet-bridge.runtime.v1')

/** Bridge directory under %LOCALAPPDATA%\dsh-desktop-pet (same as the pet window). */
function bridgeDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  const dir = path.join(base, 'dsh-desktop-pet')
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* exists */ }
  return dir
}

function writeJsonAtomic(file, value) {
  const tmp = file + '.' + Date.now() + '.tmp'
  const body = JSON.stringify(value)
  try {
    fs.writeFileSync(tmp, body, 'utf8')
    try { fs.renameSync(tmp, file) } catch { fs.writeFileSync(file, body, 'utf8'); try { fs.unlinkSync(tmp) } catch { /* ignore */ } }
  } catch { /* pet may not exist yet */ }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined }
}

/** Process-global runtime shared across hot reloads of this plugin. */
function runtime() {
  let state = globalThis[RUNTIME_KEY]
  if (!state) {
    state = { base: '', server: null, dir: '', disposeRoute: undefined, disposeInject: undefined, routeRegistered: false }
    globalThis[RUNTIME_KEY] = state
  }
  return state
}

/** Tear down a previous activation (if any): stop accepting connections and remove web routes. */
function teardownPrevious(state) {
  if (state.server) {
    try { state.server.closeAllConnections?.() } catch { /* ignore */ }
    try { state.server.close() } catch { /* ignore */ }
    state.server = null
  }
  if (typeof state.disposeRoute === 'function') {
    try { state.disposeRoute() } catch { /* ignore */ }
    state.disposeRoute = undefined
    state.routeRegistered = false
  }
  if (typeof state.disposeInject === 'function') {
    try { state.disposeInject() } catch { /* ignore */ }
    state.disposeInject = undefined
  }
  state.base = ''
}

/**
 * Host plugin face. Registers the loopback server and publishes its endpoint to the page.
 * @param ctx - Cordis host context (may provide `webServer` once web is up).
 */
export function apply(ctx) {
  const state = runtime()
  teardownPrevious(state)

  const dir = bridgeDir()
  state.dir = dir
  const pageFile = path.join(dir, HEARTBEAT_FILE)
  const handoffFile = path.join(dir, HANDOFF_FILE)
  const resultFile = path.join(dir, RESULT_FILE)
  const stateFile = path.join(dir, STATE_FILE)
  const portFile = path.join(dir, PORT_FILE)

  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const send = (code, obj) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' })
        res.end(obj === undefined ? '' : JSON.stringify(obj))
      }
      let body
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined } catch { return send(400, { ok: false, error: 'bad-json' }) }

      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' })
        return res.end()
      }
      if (req.url && req.url.split('?')[0] === '/heartbeat' && req.method === 'POST' && body && typeof body === 'object') {
        writeJsonAtomic(pageFile, body)
        // Mirror the bridge state for the pet window: it reads dsh-pet-state.json and treats
        // a stale or missing file as 'disconnected'.
        const now = Date.now()
        const connected = body.connected === true
        writeJsonAtomic(stateFile, {
          status: connected ? (body.running ? 'busy' : 'idle') : 'idle',
          connected,
          sessionId: body.sessionId || '',
          updatedAt: now,
        })
        return send(200, { ok: true })
      }
      if (req.url && req.url.split('?')[0] === '/handoff' && req.method === 'GET') {
        const request = readJson(handoffFile)
        if (!request || typeof request !== 'object') { res.writeHead(204, { 'access-control-allow-origin': '*' }); return res.end() }
        // Claim it exactly once: the page then submits and posts the result.
        try { fs.unlinkSync(handoffFile) } catch { /* already claimed */ }
        return send(200, request)
      }
      if (req.url && req.url.split('?')[0] === '/result' && req.method === 'POST' && body && typeof body === 'object') {
        writeJsonAtomic(resultFile, body)
        return send(200, { ok: true })
      }
      const pathname = req.url ? req.url.split('?')[0] : ''
      if (pathname === '/runtime') return send(200, { base: state.base })
      if (pathname === '/health') return send(200, { ok: true, dir, base: state.base })
      return send(404, { ok: false, error: 'not-found' })
    })
  })

  state.server = server
  server.on('error', () => { /* port conflict or shutdown: the page will keep retrying discovery */ })
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port
    state.base = 'http://127.0.0.1:' + port
    try { fs.writeFileSync(portFile, state.base, 'utf8') } catch { /* best effort */ }
  })

  // Publish the endpoint to the page through the web carrier when it is up.
  try {
    const register = webCtx => {
      try {
        const webServer = webCtx.webServer
        if (!webServer || typeof webServer.register !== 'function') return
        if (!state.routeRegistered) {
          // The handler reads state.base dynamically, so it always answers the current port.
          const registered = webServer.register({
            kind: 'prefix',
            path: '/plugins/dsh-pet-bridge/runtime',
            auth: 'anonymous',
            handler: (_req, res) => {
              res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
              res.end(JSON.stringify({ base: state.base }))
            },
          })
          if (typeof registered === 'function') state.disposeRoute = registered
          state.routeRegistered = true
        }
        if (typeof webCtx.on === 'function') {
          webCtx.on('webserver/index-inject', table => {
            if (!Array.isArray(table) || !state.base) return
            table.push({ kind: 'html', placement: 'head', html: '<meta name="dsh-pet-bridge-endpoint" content="' + state.base + '">' })
            table.push({ kind: 'global', name: '__DSH_PET_BRIDGE_ENDPOINT__', value: state.base })
          })
        }
      } catch { /* web carrier not compatible: page still has same-origin route discovery */ }
    }
    if (ctx && typeof ctx.inject === 'function') ctx.inject(['webServer'], register)
  } catch { /* optional web wiring */ }

  // Return a disposer so Cordis can shut the server down cleanly on plugin dispose/reload.
  return () => {
    try { server.closeAllConnections?.() } catch { /* ignore */ }
    try { server.close() } catch { /* ignore */ }
    if (state.server === server) state.server = null
    if (state.base) state.base = ''
    try { if (fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').startsWith('http://127.0.0.1:' + (server.address()?.port ?? ''))) fs.unlinkSync(portFile) } catch { /* ignore */ }
  }
}
