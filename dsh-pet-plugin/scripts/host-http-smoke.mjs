// host-http-smoke.mjs — 直接测试宿主 index.js 的 HTTP 服务（不经过 DSH）。
// 在隔离的 LOCALAPPDATA 下启动插件宿主半，验证 /runtime、/health、/heartbeat、/handoff、/result
// 与 dsh-pet-page.json / dsh-pet-handoff*.json 的真实读写。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'pet-host-smoke-'))
process.env.LOCALAPPDATA = tmp
const { apply } = await import(pathToFileURL(path.resolve(process.cwd(), 'index.js')).href)
let failures = 0
const check = (name, fn) => { try { fn(); console.log('PASS ' + name) } catch (e) { failures++; console.log('FAIL ' + name + ': ' + e.message) } }

// Fake Cordis ctx: inject(['webServer'], cb) calls back with ourselves; on(event, cb) records listeners.
const listeners = []
const fakeCtx = {
  inject(deps, cb) { cb(fakeCtx) },
  on(name, cb) { listeners.push([name, cb]) },
  webServer: { register() { return () => {} } },
}
const dispose = apply(fakeCtx)
const portFile = path.join(tmp, 'dsh-desktop-pet', 'dsh-pet-bridge-port.txt')
let base
for (let i = 0; i < 50; i++) {
  await new Promise(r => setTimeout(r, 100))
  try { base = fs.readFileSync(portFile, 'utf8').trim(); if (base) break } catch {}
}
check('宿主写出 loopback 端口文件', () => { assert.ok(base && base.startsWith('http://127.0.0.1:')) })
const dir = path.join(tmp, 'dsh-desktop-pet')

if (base) {
  const health = await fetch(base + '/health').then(r => r.json())
  check('/health 返回 ok', () => { assert.equal(health.ok, true); assert.ok(health.dir.includes('dsh-desktop-pet')) })

  await fetch(base + '/heartbeat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bridge: true, connected: true, sessionId: 's-host', running: false, at: 1 }) })
  check('/heartbeat 写入 dsh-pet-page.json', () => {
    const beat = JSON.parse(fs.readFileSync(path.join(dir, 'dsh-pet-page.json'), 'utf8'))
    assert.equal(beat.sessionId, 's-host'); assert.equal(beat.connected, true)
  })

  // 桌宠写 handoff -> 页面 GET 取走（文件被删除）-> POST 结果
  fs.writeFileSync(path.join(dir, 'dsh-pet-handoff.json'), JSON.stringify({ token: 'ht-1', text: '你好', sessionId: 's-host' }), 'utf8')
  const claimed = await fetch(base + '/handoff').then(r => r.status === 200 ? r.json() : null)
  check('GET /handoff 取走请求并删除文件', () => {
    assert.equal(claimed.token, 'ht-1'); assert.equal(claimed.text, '你好')
    assert.equal(fs.existsSync(path.join(dir, 'dsh-pet-handoff.json')), false)
  })
  const second = await fetch(base + '/handoff')
  check('handoff 被取走后第二次返回 204', () => { assert.equal(second.status, 204) })

  await fetch(base + '/result', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'ht-1', ok: true, sessionId: 's-host' }) })
  check('/result 写入 dsh-pet-handoff-result.json', () => {
    const res = JSON.parse(fs.readFileSync(path.join(dir, 'dsh-pet-handoff-result.json'), 'utf8'))
    assert.equal(res.token, 'ht-1'); assert.equal(res.ok, true)
  })

  // 页面发现端点：/runtime 路由与 index-inject 注入行
  const runtime = await fetch(base + '/runtime').then(r => r.json())
  check('/runtime 返回 base', () => { assert.equal(runtime.base, base) })

  let injected = false
  for (const [name, cb] of listeners) {
    if (name === 'webserver/index-inject') { const table = []; cb(table); injected = table.some(r => r.kind === 'global' && r.name === '__DSH_PET_BRIDGE_ENDPOINT__' && r.value === base) }
  }
  check('index-inject 注入 __DSH_PET_BRIDGE_ENDPOINT__', () => { assert.equal(injected, true) })
}

try { dispose() } catch {}
await new Promise(r => setTimeout(r, 200))
await fsp.rm(tmp, { recursive: true, force: true })
console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILED')
process.exit(failures === 0 ? 0 : 1)
