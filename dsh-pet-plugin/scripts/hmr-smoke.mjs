// 热重载场景模拟：连续 apply 两次，确认旧 server 关闭、只有新端口存活、状态文件由新端口写
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import fsp from 'node:fs/promises';
import assert from 'node:assert/strict'; import { pathToFileURL } from 'node:url';
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = fn(); if (v) return v } catch {} await new Promise(r => setTimeout(r, 50)) } return undefined };
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'pet-hmr-')); process.env.LOCALAPPDATA = tmp;
const mod = await import(pathToFileURL(path.resolve('index.js')).href);
const fake = { inject(_d, cb) { cb(fake) }, on() {}, webServer: { _r: new Set(), register(r) { if (this._r.has(r.path)) throw new Error('duplicate route'); this._r.add(r.path); return () => this._r.delete(r.path) } } };
const pf = () => path.join(tmp, 'dsh-desktop-pet', 'dsh-pet-bridge-port.txt');
const d1 = mod.apply(fake); const p1 = await waitFor(() => fs.readFileSync(pf(), 'utf8').trim());
const d2 = mod.apply(fake); const p2 = await waitFor(() => { const v = fs.readFileSync(pf(), 'utf8').trim(); return v !== p1 ? v : undefined });
console.log('p1', p1, 'p2', p2);
let oldAlive = true; try { const r = await fetch(p1 + '/health'); oldAlive = r.ok } catch { oldAlive = false }
console.log(oldAlive ? 'FAIL old port still answers' : 'PASS old port closed');
const h = await (await fetch(p2 + '/health')).json(); console.log('PASS new port health', h.ok, h.base === p2);
await fetch(p2 + '/heartbeat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bridge: true, connected: true, sessionId: 's-hmr', running: true, at: Date.now() }) });
const st = JSON.parse(fs.readFileSync(path.join(tmp, 'dsh-desktop-pet', 'dsh-pet-state.json'), 'utf8'));
assert.equal(st.status, 'busy'); console.log('PASS state mirror busy');
console.log('routes registered:', [...fake.webServer._r]);
d2(); await new Promise(r => setTimeout(r, 200)); await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
