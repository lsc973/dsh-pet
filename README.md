<div align="center">

# 小栗子 · DSH 桌面宠物

**一只住在 Windows 桌面上的「小栗子」，跟着 DeepSeek Harness 一起工作。**

透明置顶、可拖动、对话进行中会晃动、完成后跳一下提醒 —— 甚至可以直接在它的气泡里打字，把消息送进 DSH 当前打开的对话。

`Electron` · `DSH 页面插件` · `loopback HTTP 桥接` · `MIT`

</div>

---

## 这是什么

这个仓库包含两个相互配合的部分：

| 目录 | 包名 | 角色 |
| --- | --- | --- |
| [`dsh-desktop-pet/`](dsh-desktop-pet/README.md) | `dsh-desktop-pet` | 独立 Electron 桌面宠物「小栗子」：透明置顶窗口、拖拽、托盘、位置记忆、气泡卡片、会话日志感知 |
| [`dsh-pet-plugin/`](dsh-pet-plugin/README.md) | `dsh-pet-bridge` | DeepSeek Harness 插件：把一个纯浏览器页面侧模块注入 DSH，通过本机回环 HTTP 与桌宠交换心跳与消息 |

两个部分共用一条约定好的**本机文件协议**（JSON 文件放在 `%LOCALAPPDATA%\dsh-desktop-pet\`），因此可以各自独立开发和调试。

![五套内置主题与外观面板](dsh-desktop-pet/docs/screenshots/showcase.png)

## 它能做什么

- **对话进行中**：小栗子左右晃动、头顶冒出灯泡，徽标显示 `•`，卡片显示「正在思考 / 正在处理 `<工具名>`」。
- **对话完成**：蹦一下、徽标变 `✓`、自动弹出卡片显示最近一条回复，并弹系统通知。
- **出错了**：徽标变 `!`，卡片显示错误状态。
- **桌宠里打字发消息**：点气泡里的输入框，回车后消息进入 DSH 当前打开的对话，效果和你自己在 DSH 输入框里按回车一样。
- **不干扰桌面**：无边框、透明、始终置顶、可拖到任意位置并记住位置；托盘图标一键隐藏/显示，右键回到右下角。
- **外观可自定义**：5 套内置主题（小栗子 / 樱花小猫 / 午夜霓虹 / 苔藓森林 / 像素点阵）、深浅色、
  **逐帧精灵图动画**（每个状态一组帧，帧率和循环方式都能调）；还能把自己的主题包和皮肤放进文件夹加载。
  详见 [自定义外观](dsh-desktop-pet/docs/APPEARANCE.md)。

## 架构

```
+---------------------------+            +-------------------------------+
|       DeepSeek Harness     |            |       桌面小栗子 (Electron)    |
|   (Electron 页面 = 沙箱)     |            |                               |
|                            |            |   main.js     窗口 / 托盘 /    |
|  dsh-pet-bridge 页面模块      |  fetch     |                 拖拽 / 握手    |
|  src/client.js -> lib/     | ---------> |   renderer/   气泡卡片 / 动画   |
|  (纯浏览器，仅 HTTP)  |<---------|   session-watcher.js  会话日志感知 |
|                            |  轮询/结果   |                               |
+------|---------------------+            +---------------|---------------+
       |   宿主侧 index.js：在 127.0.0.1 随机端口上起 HTTP 服务   |
       v                                                         v
 %LOCALAPPDATA%\dsh-desktop-pet\  <----  心跳 / 状态 / handoff JSON 文件  ----+
```

**状态（DSH → 桌宠）**

1. 宿主半边 `index.js` 在 `127.0.0.1` 上启动一个随机端口的 HTTP 服务，并通过 `webServer.register` 暴露同源 `/plugins/dsh-pet-bridge/runtime` 告诉页面端当前端口。
2. 页面端 `lib/client.js` 每 2 秒 `POST /heartbeat`，宿主把状态写到 `dsh-pet-state.json`（`status: busy|idle`、`connected`、`sessionId`、`updatedAt`），同时写 `dsh-pet-page.json`。
3. 桌宠主进程读取这些文件更新界面。同时 `session-watcher.js` 也会直接尾随 `%USERPROFILE%\.dsh\sessions\...\session.v4.jsonl.zstd`，**即使页面插件没加载**也能从日志推导思考/完成状态。

**外观（主题 → 逐帧动画）**

1. `renderer/sprite-skins.js` 是内置主题表：每套主题给出浅色/深色两份配色、卡片外壳参数，以及一张精灵图
   （`assets/builtin/<主题>/cat-sheet.png`，4 列 3 行 = 12 帧）。
2. `renderer/theme-engine.js` 把「主题 + 用户主题包 + 用户动画皮肤」归一化成一份外观数据，颜色/数值都会先清洗再写进 CSS 变量。
3. `renderer/sprites.js` 按状态（待机 / 思考 / 回复 / 处理 / 完成 / 出错）逐帧播放精灵图；图片经应用自带的
   `pet-sprite://` 协议读取，页面仍保持严格 CSP。
4. 用户包放在 `%APPDATA%\dsh-desktop-pet\themes\<名字>\theme.json` 与 `%APPDATA%\dsh-desktop-pet\skins\<名字>\skin.json`，
   面板里点「重新扫描」即可看到；[`dsh-desktop-pet/skins-example/`](dsh-desktop-pet/skins-example) 是可复制的模板。

**消息（桌宠 → DSH 当前对话）**

1. 在气泡里输入内容后，桌宠写入 `dsh-pet-handoff.json`，里面带一次性 token 与会话 id。
2. 页面端发现 handoff 后先 `POST /result` 回报状态，再把文本填进当前对话的草稿并提交，最后写 `dsh-pet-handoff-result.json`。
3. 如果打开卡片后会话被切换过，token/会话不匹配，页面端会回报 `session-switched`，**不会把消息发错对话**。
4. DSH 窗口没开或桥接不在线时，桌宠约 12 秒后提示超时并在 `dsh-pet-message.log` 留痕。

## 环境要求

- **Windows 10/11**（桌宠和自启脚本都是 Windows 专用）
- **Node.js 18+**（开发时使用 20/22）与 npm
- **DeepSeek Harness**：桌面端，且已有一个 profile（默认 `desktop`）

## 快速开始

### 1. 启动桌宠

```powershell
cd dsh-desktop-pet
npm install      # 首次会下载约 350MB 的 Electron 运行时，不入库
node start.cjs   # 启动小栗子
```

启动后它出现在主显示器右下角并常驻托盘。`npm start` 等价于 `node start.cjs`。

> 为什么不直接 `electron .`？桌面宠自己在工作区目录里直接启动时，可能被本机安全软件在 GUI 初始化阶段拦截；`start.cjs` 会先把应用与运行时复制到 `%LOCALAPPDATA%\dsh-desktop-pet` 再启动，并剔除 DSH 环境里的 `ELECTRON_RUN_AS_NODE`。`npm run direct` 仅供排查使用。

### 2. 安装 DSH 桥接插件

把 `dsh-pet-plugin/` 放进 DSH profile，或在 DSH 里通过插件管理安装。以 Windows 默认 profile `desktop` 为例：

```powershell
# 在仓库根目录执行；不存在的目录先创建
$profileDir = "$env:USERPROFILE\.dsh\profiles\desktop"
Copy-Item -Recurse -Force dsh-pet-plugin "$profileDir\node_modules\dsh-pet-bridge"
```

然后确保 profile 的 `package.json` 里登记了这个 bundle（`dsh.profile.bundles` 是一个字符串数组）：

```json
{
  "dsh": {
    "profile": {
      "bundles": ["dsh-pet-bridge"]
    }
  }
}
```

并在 profile 的 `cordis.patch.yml` 里启用它（也可以先看插件自带的 [`cordis.patch.yml`](dsh-pet-plugin/cordis.patch.yml)）：

```yaml
- insert:
    - id: pet-bridge
      name: dsh-pet-bridge
```

> 不要删除已安装包里的 `lib/client.js` —— DSH 客户端加载不到它会直接报 `MissingClientBundleError`。
>
> **安装或改版插件后必须完全退出 DSH 再重新打开**（托盘图标右键退出，而不是只关窗口）。当前正在运行的会话不会热加载新代码。

### 3. 可选：随 DSH / 开机自启

`dsh-desktop-pet/launcher/` 里提供了把桌宠接到 DSH 启动入口的脚本（详见 [桌宠 README](dsh-desktop-pet/README.md)）：

- `start-dsh-pet.cjs`：启动令牌，先拉起小栗子（单实例锁保证只留一只）再启动原版 DSH；
- `setup-autostart.ps1`：把开始菜单 / 桌面 / 启动文件夹里的 `DeepSeek Harness.exe` 快捷方式改到令牌，并登记登录启动项（`-Status` 查看、`-Disable` 还原）；
- 改动只涉及快捷方式和登录项，不修改 DSH 安装目录本身。

## 测试

在 `dsh-pet-plugin/` 目录下执行（都是纯 Node 脚本，不需要启动 DSH）：

```powershell
cd dsh-pet-plugin
node scripts/build.mjs            # 从 src/client.js 构建 lib/client.js
node scripts/smoke-http.mjs       # 页面端沙箱模拟冒烟（5 项断言）
node scripts/host-http-smoke.mjs  # 宿主 HTTP 冒烟（8 项断言）
node scripts/hmr-smoke.mjs        # 连续热重载 / 端口重绑校验
```

桌宠侧有消息握手的冒烟脚本 `dsh-desktop-pet/scripts/smoke-messaging.cjs`。

## 开发须知

- **页面端是纯浏览器代码**：DSH 桌面页面运行在 `sandbox: true, contextIsolation: true, nodeIntegration: false` 的窗口中，不能用 Node 的 `require`、`fs`、`path` 等模块，也不能直接起 HTTP 服务。因此 `src/client.js` 只用 `fetch` 访问宿主在 `127.0.0.1` 上暴露的接口；`scripts/build.mjs` 把它打包成 DSH 的客户端模块格式。
- **`export const inject = []` 只能写成数组**：写成 `{ optional: [...] }` 之类的对象时，Cordis 不支持，插件会永远卡在 `waiting for activation`。
- **宿主侧单例**：`index.js` 用 `Symbol.for('dsh-pet-bridge.runtime.v1')` 保存进程级 runtime，每次 `apply(ctx)` 先 teardown 上一个 HTTP 服务与路由再重建，避免热重载后留下多实例、旧端口或重复路由。
- **端口动态发现**：页面端优先读同源 `/plugins/dsh-pet-bridge/runtime` 拿到 `{ base }` 当前端口，请求失败后重新发现，不写死端口。
- **改了插件要完全重启 DSH**：宿主侧代码不能靠页面热重载生效；页面端修改 `src/client.js` 后要重新 `node scripts/build.mjs`，并完全重启 DSH。

### 本机文件协议速查

全部位于 `%LOCALAPPDATA%\dsh-desktop-pet\`：

| 文件 | 写入方 | 内容 |
| --- | --- | --- |
| `dsh-pet-page.json` | 宿主 `POST /heartbeat` | 页面桥接在线心跳 |
| `dsh-pet-state.json` | 宿主 | 镜像状态：`status`（`busy` / `idle`）、`connected`、`sessionId`、`updatedAt` |
| `dsh-pet-feed.json` | 桌宠 | 从会话日志解出的紧凑摘要 |
| `dsh-pet-handoff.json` | 桌宠 | 一次性的待发送消息（token + 会话 id + 文本） |
| `dsh-pet-handoff-result.json` | 页面桥接 `POST /result` | 发送结果，如 `ok` / `session-switched` |

宿主 HTTP 接口：`GET /health`、`GET /runtime`、`GET /handoff`（取走并删除 handoff）、`POST /heartbeat`、`POST /result`。

## 仓库内容与排除项

- 已包含两个组件的完整源码、构建产物（`lib/client.js`）、插件元数据（`cordis.patch.yml`、`locale/`、`icon.svg`）与测试脚本。
- **不包含**：`node_modules/`（Electron 运行时约 350MB，`npm install` 自取）、个人 profile 快照与备份（`dsh-pet-plugin/backups/`）、安装包 `*.tgz`、本机日志与运行态、排障用的个人路径记录。
- 仓库没有附带开源许可证文件；如需公开分发请先补充 `LICENSE`。

## 许可证

`dsh-pet-bridge` 的 `package.json` 声明为 MIT；`dsh-desktop-pet` 未单独声明。引用或二次分发前请自行确认。
