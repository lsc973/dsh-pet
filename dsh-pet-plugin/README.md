# dsh-pet-bridge · 小栗子桌宠桥接

DeepSeek Harness 插件。它把一个纯浏览器页面模块注入 DSH，通过本机回环 HTTP 与独立的桌面小栗子交换心跳与消息：

- **页面 → 桌宠**：每 2 秒 `POST /heartbeat`，由宿主镜像写入 `dsh-pet-state.json`（`status` / `connected` / `sessionId` / `updatedAt`），供桌宠显示页面在线状态与当前会话。
- **桌宠 → 当前对话**：桌宠写入 `dsh-pet-handoff.json`，页面端取走后把文本填进 DSH 当前对话的草稿并提交，再通过 `POST /result` 写回 `dsh-pet-handoff-result.json`。

## 包内结构

| 路径 | 作用 |
| --- | --- |
| `src/client.js` | 页面端源码：纯浏览器，只用 `fetch`，**不能用 Node 模块** |
| `lib/client.js` | 构建产物（由 `scripts/build.mjs` 生成），实际打开的浏览器模块 |
| `index.js` | 宿主半边：启动 `127.0.0.1` 随机端口的 HTTP 服务，注册同源 runtime 路由并注入端点元信息 |
| `client.js` | 占位入口（DSH 客户端模块格式） |
| `cordis.patch.yml` | 插件包自带的启用补丁 |
| `locale/`、`icon.svg` | 插件本地化与图标 |
| `package.json` | 包元数据、`dsh.client` 声明与导出映射 |
| `scripts/` | 构建与冒烟脚本 |

## HTTP 接口（宿主 `index.js`）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /health` | 返回 `{ ok: true, dir, base }` |
| `GET /runtime` | 返回当前端口 `{ base }` |
| `GET /handoff` | 取走并删除待发送的 `dsh-pet-handoff.json` |
| `POST /heartbeat` | 写入 `dsh-pet-page.json`，并镜像写 `dsh-pet-state.json` |
| `POST /result` | 写入 `dsh-pet-handoff-result.json` |

宿主还通过 `webServer.register` 注册同源路由 `/plugins/dsh-pet-bridge/runtime`，并通过 `webserver/index-inject` 注入 `<meta name="dsh-pet-bridge-endpoint">` 与 `window.__DSH_PET_BRIDGE_ENDPOINT__`，页面端据此发现端口；请求失败时自动重新发现。

## 安装与启用

把本目录（包名 `dsh-pet-bridge`）放进 DSH profile 的 `node_modules/dsh-pet-bridge`，并在 profile 里登记与启用（示例 profile 为 `desktop`）：

```jsonc
// profile 的 package.json
{
  "dsh": {
    "profile": {
      "bundles": ["dsh-pet-bridge"]
    }
  }
}
```

```yaml
# profile 的 cordis.patch.yml
- insert:
    - id: pet-bridge
      name: dsh-pet-bridge
```

安装或改版后**完全退出 DSH 再重新打开**才会加载新代码。不要删除 `lib/client.js`，否则客户端会报 `MissingClientBundleError`。

## 使用

1. 先按仓库根目录的说明启动桌宠（`dsh-desktop-pet`）。
2. 在 DSH 页面正常打开一个对话，桥接会自动发送心跳并同步状态。
3. 在小栗子的气泡输入框里打字，回车 → 消息进入 DSH 当前打开的对话。
4. 如果输入后对话被切换过，token / 会话不匹配时会回报 `session-switched`，不会发错对话；DSH 未打开或桥接不在线时，桌宠约 12 秒提示超时。

## 已知限制

- 消息只作用于**当前打开的对话**，要换对话先在 DSH 里切换。
- 发送走的是页面自身的提交通道：草稿写入后由页面提交，行为与在输入框里按回车一致。
- 页面心跳依赖 DSH 窗口处于打开状态；窗口关闭时桌宠仍可通过会话日志显示进度，但无法接收输入的消息。
- 状态与心跳文件位于 `%LOCALAPPDATA%\dsh-desktop-pet\`，仅供本机使用，不应在不同机器之间共享。

## 开发与测试

```powershell
node scripts/build.mjs            # src/client.js -> lib/client.js（DSH client module factory 格式）
node scripts/smoke-http.mjs       # 页面端沙箱模拟冒烟
node scripts/host-http-smoke.mjs  # 宿主 HTTP 冒烟
node scripts/hmr-smoke.mjs        # 连续 apply() 热重载：旧端口关闭、新端口健康、路由不重复
```

### 关键约束

- 页面端必须保持纯浏览器：`export const inject = []` 只能用数组形式（对象形式会让插件卡在 `waiting for activation`）；不能用 `require` / `node:fs`。
- 宿主侧通过 `Symbol.for('dsh-pet-bridge.runtime.v1')` 保存进程级 runtime，每次 `apply(ctx)` 先 teardown 旧服务与路由，避免多实例或端口泄漏。
- 端口不写死：页面优先通过同源 `/runtime` 发现当前端口。
