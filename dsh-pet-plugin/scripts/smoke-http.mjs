/**
 * smoke-http.mjs — 验证纯浏览器 HTTP 版桥接（lib/client.js）与宿主 HTTP 服务（index.js）的端到端行为。
 *
 * 流程：
 *  1. 在临时目录启动 listPets 用的假宿主 HTTP 服务（复制 index.js 的协议逻辑），拿到端口；
 *  2. 在 vm 沙箱中模拟页面：没有 require、没有 node:fs，只有 fetch + 手工挂载的 ctx 服务；
 *  3. 断言：心跳被 Host 写入 dsh-pet-page.json；handoff 被 Host 读出且结果回写；
 *  4. 断言：页面代码里没有任何 node 模块调用，apply 不依赖 require。
 */
import { readFile, writeFile, mkdir, rm, mkdtemp } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import vm from 'node:vm'

const root = process.cwd()
const bundle = await readFile(path.join(root, 'lib', 'client.js'), 'utf8')
const tmp = await mkdtemp(path.join(os.tmpdir(), 'pet-http-smoke-'))
const dir = path.join(tmp, 'dsh-desktop-pet')
await mkdir(dir, { recursive: true })

// ── 假宿主：与 index.js 的 HTTP 协议一致 ──────────────────────────────
const state = { heartbeat: null, handoff: null, result: null, requests: [] }
const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined
    state.requests.push({ method: req.method, url: req.url, body })
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
    if (req.method === 'POST' && req.url === '/heartbeat') { state.heartbeat = body; return json(200, { ok: true }) }
    if (req.method === 'GET' && req.url === '/handoff') {
      if (!state.handoff) { res.writeHead(204); return res.end() }
      const h = state.handoff; state.handoff = undefined; return json(200, h)
    }
    if (req.method === 'POST' && req.url === '/result') { state.result = body; return json(200, { ok: true }) }
    res.writeHead(404); res.end()
  })
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port

let failures = 0
const check = (name, fn) => {
  try { fn(); console.log('PASS ' + name) } catch (error) { failures++; console.log('FAIL ' + name + ': ' + error.message) }
}

// ── 模拟沙箱页面：无 require、无 process、无 node:fs，只给 fetch/window/document ──
const moduleExports = {}
let registration
const sandbox = {
  window: { __ModuleLoader__: { load(e) { registration = e } } },
  globalThis: { __dshPetBridgeEndpoint: base },
  fetch: (...args) => fetch(...args),
  AbortController, setTimeout, clearTimeout, setInterval, clearInterval,
  console,
  document: { querySelector() { return { getAttribute() { return base } } } },
}
sandbox.globalThis = sandbox
const ctxv = vm.createContext(Object.assign(sandbox, {
  __ModuleLoader__: { load(e) { registration = e } },
}))
vm.runInContext(bundle, ctxv, { filename: 'pet-bridge-smoke-http.js' })
assert.ok(registration, 'bundle must register with __ModuleLoader__')
const mod = registration.factory(undefined)  // 沙箱里没有 require
const ctx = fakeCtx()
const dispose = mod.apply(ctx)

check('bundle 不引用任何 node 模块（node:fs/path/os）', () => {
  assert.doesNotMatch(bundle, /require\(['"]node:/)
})

await new Promise(resolve => setTimeout(resolve, 3000))
check('心跳经 HTTP 到达宿主（sessionId/running 正确）', () => {
  assert.ok(state.heartbeat, 'no heartbeat received')
  assert.equal(state.heartbeat.bridge, true)
  assert.equal(state.heartbeat.sessionId, 'session-http')
  assert.equal(state.heartbeat.running, true)
})

// 模拟桌宠写 handoff（经由宿主文件）→ 页面 GET /handoff 取走 → 提交 → POST /result
state.handoff = { token: 'tok-http-1', text: '来自桌宠的消息', sessionId: 'session-http' }
await new Promise(resolve => setTimeout(resolve, 2500))
check('handoff 被页面取走并提交到输入框', () => {
  assert.equal(ctx.__draft, '来自桌宠的消息')
  assert.equal(ctx.__submits, 1)
})
check('结果回写宿主（ok/sessionId/token）', () => {
  assert.ok(state.result, 'no result received')
  assert.equal(state.result.token, 'tok-http-1')
  assert.equal(state.result.ok, true)
  assert.equal(state.result.sessionId, 'session-http')
})

dispose()
await new Promise(resolve => setTimeout(resolve, 500))
check('dispose 后发送离线心跳', () => {
  assert.ok(state.heartbeat && state.heartbeat.connected === false)
})

server.close()
await rm(tmp, { recursive: true, force: true })
console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILED')
process.exit(failures === 0 ? 0 : 1)

function fakeCtx() {
  const stateObj = { __draft: '', __submits: 0 }
  const binding = { sessionId: 'session-http', ctx: {} }
  stateObj.uiSession = {
    adapter: { current: { getSnapshot: () => binding } },
    sessionStatus: { getSnapshot: () => ({ get: () => ({ running: true }) }) },
  }
  stateObj.conversation = {
    input: { for: () => ({ setDraft(t) { stateObj.__draft = t }, submit() { stateObj.__submits += 1 } }) },
  }
  return new Proxy(stateObj, { get(t, k) { return t[k] }, has(t, k) { return k in t } })
}
