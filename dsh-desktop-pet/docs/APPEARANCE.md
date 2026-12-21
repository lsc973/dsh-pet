# 自定义外观：主题与逐帧动画

小栗子的样子由两层数据决定，都可以在不动代码的情况下替换：

- **主题（theme）**：配色、卡片圆角/阴影、字号字体、深色版配色；
- **动画皮肤（sprite skin）**：每个状态播放哪张图的哪几帧、多快、是否循环。

两层互相独立：只换配色仍然用内置的栗子矢量形象；只换动画皮肤则沿用当前主题的配色。
两者都支持**内置预设**和**自己写的包**。

## 1. 打开外观面板

点小栗子展开卡片，点标题栏里的 🎨（或托盘菜单「主题与动画 → 打开主题选择」）：

| 分区 | 作用 |
|---|---|
| 主题 | 小栗子（默认矢量）/ 樱花小猫 / 午夜霓虹 / 苔藓森林 / 像素点阵 + 你自己的主题包 |
| 动画皮肤 | 「默认形象」或皮肤文件夹里的包（皮肤优先于主题自带的动画） |
| 明暗 | 跟随系统 / 浅色 / 深色（每个主题都有深浅两套配色） |
| 试播动画 | 不用等真的对话，直接播放待机 / 思考 / 回复 / 处理 / 完成 / 出错 |
| 底部按钮 | 打开「主题文件夹」、打开「皮肤文件夹」、重新扫描 |

选择会立刻保存到 `%APPDATA%\dsh-desktop-pet\pet-theme.json`，下次启动保持。

## 2. 状态与动作

小栗子按 DSH 的对话状态挑选动画：

| 状态键 | 什么时候播放 | 内置主题的帧 |
|---|---|---|
| `idle` | 没有任务 / DSH 空闲 | 0, 1 循环（呼吸、眨眼） |
| `thinking` | 刚开始回合、还没出内容 | 2, 3 循环（歪头） |
| `responding` | 助手正在输出文字 | 4, 5 循环（说话） |
| `working` | 正在调用工具（工具名不同） | 6, 7 循环（敲键盘） |
| `success` | 本轮完成 | 8, 9, 10 播一次后停在最后一帧 |
| `error` | 本轮出错 / 中止 | 11 静止 |

没有写动画的状态会自动使用矢量栗子的 CSS 动画，所以皮肤可以只做一部分状态。

## 3. 主题包

路径：`%APPDATA%\dsh-desktop-pet\themes\<文件夹名>\theme.json`（文件夹名随意，`id` 才是显示用的标识）。

```jsonc
{
  "id": "meadow",
  "name": "草地野餐",
  "description": "奶油黄底、草绿点缀、圆角卡片",
  "palette": {
    "ink": "#3a3a22",      // 正文
    "soft": "#7a7a55",     // 次要文字
    "card": "#fffdf0",     // 卡片底色
    "line": "#e6dfb8",     // 描边
    "accent": "#6b8e23",   // 强调色（状态文字、按钮）
    "ok": "#3f8a5a",       // 完成
    "bad": "#c0604f",      // 出错
    "onAccent": "#fffdf0", // 强调色上的文字
    "badgeBg": "#fffdf0"   // 右上角徽标底色
  },
  "dark": { /* 同上的深色版本；省略则沿用默认深色 */ },
  "chrome": {
    "radius": 22,                                        // 卡片圆角 px
    "titleSize": 13,                                     // 标题字号
    "bubbleShadow": "0 8px 20px rgba(90,100,40,.3)",      // 卡片阴影
    "font": "\"Microsoft YaHei UI\", sans-serif"          // 可选：整窗字体
  }
}
```

颜色只接受 `#rgb/#rrggbb/#rrggbbaa`、`rgb()/rgba()`、`hsl()/hsla()` 和 CSS 颜色名；
带 `;`、`{}`、`url(`、`expression(` 之类的值会被丢弃（只影响那一项，其余照常生效）。
数字会被夹到合法范围（圆角 0–40，字号 8–32）。

## 4. 动画皮肤包

路径：`%APPDATA%\dsh-desktop-pet\skins\<文件夹名>\skin.json` + 同目录的图片。

```jsonc
{
  "id": "example-cat",
  "name": "示例小猫",
  "sprite": {
    "sheets": {
      "cat": { "src": "cat-sheet.png", "columns": 4, "rows": 3 }
    },
    "states": {
      "idle":       { "sheet": "cat", "frames": [0, 1],     "fps": 2.4, "loop": true  },
      "thinking":   { "sheet": "cat", "frames": [2, 3],     "fps": 3.6, "loop": true  },
      "responding": { "sheet": "cat", "frames": [4, 5],     "fps": 6.5, "loop": true  },
      "working":    { "sheet": "cat", "frames": [6, 7],     "fps": 7.5, "loop": true  },
      "success":    { "sheet": "cat", "frames": [8, 9, 10], "fps": 8,   "loop": false },
      "error":      { "sheet": "cat", "frames": [11],       "fps": 1,   "loop": false }
    }
  }
}
```

要点：

- `sheets` 里每个条目是一张图；`src` 相对 `skin.json` 所在目录，支持 `png` / `webp` / `gif` / `jpg` / `svg` / `avif` / `bmp`，单张不超过 24 MB。
- 帧号 = `行 * columns + 列`，从 0 开始，按阅读顺序。4 列 3 行就是：
  `0 1 2 3 / 4 5 6 7 / 8 9 10 11`。
- 一个状态可以跨图（不同 `sheet`）、跳帧、倒序；`fps` 0.1–60；`loop: false` 停在最后一帧。
- 想省事也可以只写一张图：`"columns": 8, "rows": 1` 做横向长条，或者省略 `frames` 让整张图循环。
- 画面按 128×128 显示，建议单帧做成正方形、留一点内边距（就像内置的 `cat-sheet.png`，单帧 160×160）。
- 图片通过应用自己的 `pet-sprite://` 协议读取，所以页面仍保持严格 CSP；只允许读取 `themes\` 与 `skins\` 目录下的图片文件。

主题包也可以带自己的精灵图：把 `sprite` 块写进 `theme.json` 即可（结构同上），选中该主题时就会用它，
此时「动画皮肤」选「默认形象」即可。

## 5. 调试

- 面板里的「试播动画」可以逐个状态看效果；托盘菜单里也有同样的入口。
- 改完包后点「重新扫描」；如果提示「有 N 个包无法读取」，通常是 `theme.json` / `skin.json` 拼错、
  或图片路径写错、图片超过大小限制。
- 命令行预览（不需要真的在对话）：

  ```powershell
  node scripts/preview-states.cjs --themes all --mode light --out shots
  node scripts/preview-states.cjs --themes sakura --skin example-cat --mode dark
  node scripts/smoke-appearance.cjs     # 主题/动画数据模型的断言
  ```

  预览实例有自己的 user-data 目录，不会动你正在用的桌宠设置，也不会把消息发到 DSH。

## 6. 做一张精灵图

`python scripts/make_sprite_sheets.py` 会生成 4 套内置主题的 `cat-sheet.png`（640×480，4×3，单帧 160×160）
以及 `skins-example/example-cat/cat-sheet.png`。可以照着它的画法改配色、换造型，再配一份 `skin.json`。
