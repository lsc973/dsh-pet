# 小栗子 · 独立桌面宠物

一个**独立于 DeepSeek Harness 之外**的桌面宠物：无边框、透明、始终置顶，可以拖到桌面的任何位置，
浮在其他软件上方；它会读取 DSH 的会话日志，在对话进行中显示进度，在对话结束时弹出提醒卡片。

它不修改 DSH 的安装包；页面侧的 `dsh-pet-bridge` 插件负责把桌宠里输入的消息送进当前对话。

外观可以完全自定义：**5 套内置主题**（小栗子 / 樱花小猫 / 午夜霓虹 / 苔藓森林 / 像素点阵）、
**逐帧精灵图动画**（每个状态一组帧，帧率与循环方式都可以调）、深/浅色、卡片圆角与字体；
还能把自己的主题包和精灵图皮肤放进文件夹直接加载。

它还能**在 Windows 任务栏上散步**：脚踩任务栏上沿来回走、到边就掉头、偶尔停下来歇一会儿；
此时卡片从宠物头顶向上弹出，不离开任务栏。

![五套内置主题与外观面板](assets/showcase.png)

## 快速开始

```powershell
cd dsh-desktop-pet
npm install        # 首次安装 Electron 运行时
node start.cjs     # 启动小栗子
```

启动后小栗子出现在主显示器右下角，并常驻系统托盘。

## 交互

| 操作 | 效果 |
|---|---|
| 拖动小栗子 | 移动窗口到桌面任意位置，松手后记住位置 |
| 单击小栗子 | 展开 / 收起状态卡片 |
| 对话进行中 | 小栗子左右晃动 + 头顶灯泡，徽标显示 `•`，卡片显示当前进度文字 |
| 对话完成 | 小栗子跳一下 + 徽标变 `✓`，自动弹出卡片显示最近回复 |
| 出错了 | 徽标变 `!`，卡片显示错误状态 |
| 卡片里输入一句话 | 通过 `dsh-pet-bridge` 提交到 DSH 当前打开的对话 |
| 卡片上的 🎨 | 打开「主题与动画」面板：换主题、换动画皮肤、切深/浅色、试播每个状态 |
| 右键小栗子 | 回到屏幕右下角 |
| 托盘图标单击 | 隐藏 / 显示 |
| 托盘菜单 | 显示、回到右下角、**闲着的时候自己散步（开关）**、**站到任务栏上 / 在任务栏上散步 / 停下脚步 / 离开任务栏**、主题与动画（含试播各状态）、打开外观文件夹、测试提醒、退出 |
| 把小栗子拖到任务栏边缘 | 松手即吸附站到任务栏上（拖回桌面上方则离开任务栏） |

### 任务栏上的小栗子

三种进入方式：托盘菜单「站到任务栏上」；把小栗子拖到任务栏上沿附近松手；或直接点「在任务栏上散步」。
行走时窗口按 26 px/s 左右平移，到屏幕两侧会掉头，每隔几秒停一下；再次点托盘菜单即可停下脚步。
在任务栏模式下点小栗子，卡片从头顶向上展开、窗口临时长高，关掉卡片后窗口收回宠物高度。
退出时若它还站在任务栏上，下次启动会回到任务栏的同一位置；若当时正在散步，启动后继续走。

> 提示：任务栏设为「自动隐藏」时无法「站」在任务栏上（条本身会收起），此时菜单仍可用但宠物会
> 站在屏幕底边；另外任务栏最右侧的时钟/托盘区会被小栗子路过，不会挡住点击。

### 闲着的时候自己散步

没有任务、也没人碰它时，小栗子会自己上任务栏溜达一圈（默认开启，托盘菜单里可以关掉）：

- 安静的时长够了（约 9 秒）它就自己站上任务栏，随机挑个方向开始走，走法跟手动散步一样：会掉头、会停下来歇一会儿；
- 一旦开始干活（回合开始 / 正在调用工具），它立刻停下并回到桌面原来那一带；这轮结束后重新计时；
- 你点开卡片、把鼠标停在它身上、或者拖动它，散步会暂停；松手或移开鼠标后重新计时再出发；
- 托盘菜单里手动点的「在任务栏上散步」不受空闲引擎管：不会因为状态变化被拉回桌面，要停请点「停下脚步」；
- 开关状态记在 `%APPDATA%\dsh-desktop-pet\pet-window.json` 的 `idleWalk` 字段（`false` 表示关闭）。

判定依据是主进程看到的状态：`busy`（思考 / 工具调用 / 回复中）、`success`、`error` 算「在忙」，
`idle` 才算闲。没有任何会话时也视为闲。

卡片上的「打开 DSH」会把 DeepSeek Harness 主窗口调到前台；「知道了」收起卡片。

## 自定义外观（主题 · 逐帧动画）

三种改法，从简单到彻底：

1. **换内置主题**：卡片 🎨 →「主题」里点一下即可，立即生效并记住；「明暗」可选跟随系统 / 浅色 / 深色。
2. **写一个主题包**（只改配色、圆角、字体、阴影）：在
   `%APPDATA%\dsh-desktop-pet\themes\<名字>\theme.json` 写一份 JSON，回到面板点「重新扫描」。
3. **做一套精灵图皮肤**（每一帧都能自己画）：在 `%APPDATA%\dsh-desktop-pet\skins\<名字>\`
   放 `skin.json` + 图片，把每个状态的帧、帧率、是否循环写进去。

仓库里的 [`skins-example/`](skins-example/) 就是现成模板：

| 路径 | 内容 |
|---|---|
| `skins-example/example-cat/` | 一套 4×3 精灵图皮肤（12 帧，六个状态），复制到 `skins\` 就能用 |
| `skins-example/themes-example/meadow/` | 一个只改配色与圆角的主题包，复制到 `themes\` |

精灵图约定：一张图按 `columns × rows` 切成格子，帧号按**从左到右、从上到下**从 0 开始数。
每个状态可以引用不同的图、任意帧、任意帧率（0.1–60 fps），`"loop": false` 表示停在最后一帧
（适合「完成」「出错」这类姿势）。完整字段、尺寸建议与调试方法见
[docs/APPEARANCE.md](docs/APPEARANCE.md)。

![示例皮肤的六个状态](assets/example-states.png)

脚本也可以帮你生成精灵图：`python scripts/make_sprite_sheets.py` 会重画 4 套内置主题的小猫图，
并刷新 `skins-example/example-cat/cat-sheet.png`。

## 它如何感知 DSH 的对话

DSH 每产生一个事件就向会话日志追加一个 zstd 帧：

```
%USERPROFILE%\.dsh\sessions\<工作区>\<会话ID>\session.v4.jsonl.zstd
```

`session-watcher.js` 每 0.8 秒扫描一次会话目录：

1. 找到最近被写入的会话文件（`stat` 只读取文件大小与修改时间，空闲时几乎没有开销）；
2. 只解码文件尾部的若干帧（zstd 帧可能互相引用，所以按帧边界顺序解码）；
3. 用事件流推导状态：

| 事件 | 推导结果 |
|---|---|
| `turn/start` | `busy` / 正在思考 |
| `tool/call` | `busy` / 正在处理 `<工具>`（`pwsh`、`cua_run_code` 等内部工具名会在卡片里显示成「运行命令」「操作电脑」等标签） |
| `assistant/message`（含 text） | `busy` / 正在回复，并记录回复内容 |
| `turn/end` | `success`，本轮回复作为卡片正文 |
| `turn/end`（aborted / error） | `error` |

只有真正含文字的 assistant 消息才会被当作回复，纯工具调用不会污染卡片内容。

## 从桌宠给 DSH 发消息（页面桥接）

`dsh-pet-plugin/`（包名 `dsh-pet-bridge`，已打包为 `dsh-pet-bridge-1.0.1.tgz` 并装进
`~/.dsh/profiles/desktop`，同时登记在 `dsh.profile.bundles`）提供页面侧桥接：

- 页面里的 `lib/client.js` 每 2 秒刷新一次心跳 `%LOCALAPPDATA%\dsh-desktop-pet\dsh-pet-page.json`
  （桥接在线、当前会话、是否在跑回合）；
- 在桌宠卡片里输入消息后，主进程写入 `dsh-pet-handoff.json`（带一次性 token 与会话 id），
  页面桥接读取后调用 `conversation.input.for(...).setDraft(text)`，60ms 后 `submit(undefined, 'click')`
  把内容提交到**当前打开的对话**，再写回 `dsh-pet-handoff-result.json`；
- 若打开卡片后对话被切换过，token/会话不匹配，页面桥接会回报 `session-switched` 而不会发错对话；
- 若 DSH 窗口没开或桥接不在线，桌宠 12 秒后提示超时并在 `dsh-pet-message.log` 留痕。

**注意**：插件在安装/改版后需要「完全重启 DSH」（退出到托盘图标右键退出再打开）才会在页面里物化；
当前正在进行的这个 DSH 会话启动于插件安装之前，所以页面桥接尚未加载。

## 项目结构

```
dsh-desktop-pet/
├─ start.cjs            启动器：把应用与运行时暂存到 %LOCALAPPDATA%\dsh-desktop-pet 后启动
├─ main.js              主进程：透明置顶窗口、拖拽、托盘、位置记忆、消息握手
├─ preload.js           contextBridge 桥接（拖拽 / 托盘 / 状态推送）
├─ session-watcher.js   读取并解读 DSH 会话日志
├─ renderer/
│  ├─ index.html
│  ├─ app.js            无框架渲染：表情、气泡卡片、外观面板
│  ├─ sprite-skins.js   内置主题表（配色 + 精灵图动画）
│  ├─ theme-engine.js   主题归一化 / CSS 变量 / 拾色器数据
│  └─ sprites.js        逐帧精灵图播放器
├─ assets/
│  ├─ builtin/          内置主题的精灵图（cat-sheet.png × 4）
│  ├─ showcase.png      五套主题的效果图
│  └─ tray.png          托盘图标
└─ skins-example/       可直接复制的主题包与动画皮肤模板
```

## 测试与预览

```powershell
node scripts/smoke-appearance.cjs                 # 主题/动画模型的断言（12 项，不需要 Electron）
node scripts/smoke-idle-walk.cjs                  # 空闲自动散步：自动上栏、真的在走、忙碌停下、开关与卡片暂停（11 项）
node scripts/preview.cjs                          # 起一个隔离实例，把每套主题的每个状态截图出来
node scripts/preview-states.cjs --themes all --mode dark
```

`smoke-idle-walk.cjs` 与 `preview*.cjs` 一样会把应用复制到 `%TEMP%`、用独立的 user-data 目录启动，
**不会改动**你正在用的桌宠设置；只有 `smoke-idle-walk.cjs` 会用环境变量 `PET_IDLE_WALK_MS` 把空闲等待
缩短到 2.5 秒（正式运行是 9 秒）。

## 为什么用 `start.cjs` 启动

Electron 的可执行文件如果直接放在 DSH 工作区目录里启动，会被本机的安全软件（火绒 / 360 / Defender）
在 GUI 初始化阶段拦截，表现为启动即崩溃（`0xC0000005`）。启动器先把应用与运行时复制到
`%LOCALAPPDATA%\dsh-desktop-pet`，再从那里启动，绕开该路径策略；同时它会剔除 DSH 工具环境里注入的
`ELECTRON_RUN_AS_NODE`（否则 Electron 会以纯 Node 模式运行，`ipcMain` 直接为 undefined）。

## 已知限制

- 只在当前用户会话内可见。已接入自启（见下节）。
- 位置以 Electron 的逻辑坐标（DIP）保存，主显示器缩放比例变化后可能需要右键「回到右下角」重新定位。
- 会话状态来自日志文件，因此日志写入有约 1 秒以内的延迟。
- 发消息要求 DSH 主窗口打开且 `dsh-pet-bridge` 已在页面加载（心跳新鲜）；否则会明确提示。

## 随 DSH / 开机自启

`launcher/` 下的脚本把小栗子接到 DSH 的启动入口：

- `launcher/start-dsh-pet.cjs`：启动令牌。先同步并拉起小栗子（三次错峰启动，主进程的单实例心跳锁
  `dsh-pet-instance.json` 保证只留一个），再启动原版 DSH 客户端。
- `launcher/setup-autostart.ps1`：把开始菜单 / 桌面 / 启动文件夹里指向 `DeepSeek Harness.exe` 的快捷方式
  改到令牌，并登记登录启动项。`-Status` 查看、`-Disable` 停用（恢复原快捷方式）、无参数重新启用。
- 原始快捷方式备份在 `%LOCALAPPDATA%\dsh-desktop-pet\launcher-backup`；未改动 DSH 安装目录本身。
- 启动日志：`%LOCALAPPDATA%\dsh-desktop-pet\dsh-pet-autostart.log`。

因此：点开始菜单/桌面的「DeepSeek Harness」、或登录 Windows，都会先出现小栗子再出现 DSH；
重复启动只保留一只。

## 与页面版插件的关系

旧的页面内版本 `dsh-little-orbit` 已在 profile 的 `cordis.patch.yml` 里通过
`- id: little-orbit` + `disabled: true` 停用，因此桌面上只剩这一个独立版小栗子。
若要恢复页面版，把该条目的 `disabled: true` 改为 `false` 并重启 DSH 即可。
