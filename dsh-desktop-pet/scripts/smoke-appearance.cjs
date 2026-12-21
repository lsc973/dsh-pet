/**
 * Smoke test for the appearance model: theme sanitising, sheet/animation resolution, and the
 * sprite player's frame math (run in a tiny DOM stub, so it needs no Electron).
 *
 *   node scripts/smoke-appearance.cjs
 */
const assert = require('node:assert')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const url = file => pathToFileURL(path.join(ROOT, file)).href

let passed = 0
let failed = 0
function check(name, fn) {
  try {
    const result = fn()
    if (result instanceof Promise) throw new Error('use checkAsync for promises')
    console.log(`  ✓ ${name}`)
    passed++
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.message}`)
    failed++
  }
}

async function main() {
  const skins = await import(url('renderer/sprite-skins.js'))
  const engine = await import(url('renderer/theme-engine.js'))
  const sprites = await import(url('renderer/sprites.js'))
  // Image is only used to warm the cache in the browser; the frame math runs against a stub.
  globalThis.Image = class { set src(_value) { /* no decode in Node */ } }

  console.log('theme engine')
  check('每个内置主题都有完整配色', () => {
    for (const id of Object.keys(skins.PRESETS)) {
      const preset = skins.PRESETS[id]
      for (const key of Object.keys(skins.DEFAULT_PALETTE)) {
        assert.ok(preset.theme.palette[key], `${id}.palette.${key} 缺失`)
        assert.ok(preset.theme.dark[key], `${id}.dark.${key} 缺失`)
      }
    }
  })
  check('默认主题不带精灵图（矢量栗子）', () => {
    const app = engine.buildAppearance({ themeId: 'chestnut', presets: skins.PRESETS })
    assert.strictEqual(app.hasSprite, false)
    assert.strictEqual(app.themeId, 'chestnut')
  })
  check('樱花主题解析出 6 个状态的逐帧动画', () => {
    const app = engine.buildAppearance({ themeId: 'sakura', presets: skins.PRESETS })
    assert.strictEqual(app.hasSprite, true)
    assert.deepStrictEqual(Object.keys(app.animations).sort(), ['error', 'idle', 'responding', 'success', 'thinking', 'working'])
    assert.strictEqual(app.sheets.cat.columns, 4)
    assert.strictEqual(app.sheets.cat.rows, 3)
    assert.strictEqual(app.animations.success.loop, false)
    assert.strictEqual(app.animations.idle.loop, true)
  })
  check('深色模式取 dark 调色板', () => {
    const light = engine.buildAppearance({ themeId: 'midnight', mode: 'light', presets: skins.PRESETS })
    const dark = engine.buildAppearance({ themeId: 'midnight', mode: 'dark', presets: skins.PRESETS })
    assert.strictEqual(light.isDark, false)
    assert.strictEqual(dark.isDark, true)
    assert.strictEqual(dark.palette.card, '#1a1b2e')
  })
  check('非法颜色与注入内容被丢弃', () => {
    const palette = engine.sanitizePalette({
      accent: 'red;background:url(evil)', ink: '#123', soft: 'rgb(10, 20, 30)',
      card: 'expression(alert(1))', line: 'x'.repeat(200),
    })
    assert.deepStrictEqual(palette, { ink: '#123', soft: 'rgb(10, 20, 30)' })
    const chrome = engine.sanitizeChrome({ radius: 9999, font: 'Arial; background: url(x)', bubbleShadow: '0 2px 4px red' })
    assert.strictEqual(chrome.radius, 40)
    assert.strictEqual(chrome.font, undefined)
    assert.strictEqual(chrome.bubbleShadow, '0 2px 4px red')
  })
  check('用户主题包覆盖内置配色，可带自己的精灵图', () => {
    const pack = {
      id: 'meadow',
      name: '草地野餐',
      manifest: { palette: { accent: '#6b8e23' }, chrome: { radius: 22 } },
      sprite: {
        sheets: { cat: { src: 'pet-sprite://themes/meadow/sheet.png', columns: 4, rows: 3 } },
        states: { idle: { sheet: 'cat', frames: [0, 1], fps: 2, loop: true }, bogus: { sheet: 'nope', frames: [0] } },
      },
    }
    const app = engine.buildAppearance({ themeId: 'meadow', themePacks: [pack], presets: skins.PRESETS })
    assert.strictEqual(app.themeId, 'meadow')
    assert.strictEqual(app.palette.accent, '#6b8e23')
    assert.strictEqual(app.chrome.radius, 22)
    assert.deepStrictEqual(Object.keys(app.animations), ['idle'])
    assert.strictEqual(app.sheets.cat.src, 'pet-sprite://themes/meadow/sheet.png')
  })
  check('动画皮肤覆盖主题自带的动画', () => {
    const skin = {
      id: 'example-cat',
      name: '示例小猫',
      sprite: {
        sheets: { cat: { src: 'pet-sprite://skins/example-cat/cat-sheet.png', columns: 4, rows: 3 } },
        states: { idle: { sheet: 'cat', frames: [8, 9], fps: 9, loop: false } },
      },
    }
    const app = engine.buildAppearance({ themeId: 'sakura', skinId: 'example-cat', skinPacks: [skin], presets: skins.PRESETS })
    assert.strictEqual(app.skinId, 'example-cat')
    assert.deepStrictEqual(app.animations.idle.frames, [8, 9])
    assert.strictEqual(app.animations.thinking.frames[0], 2)
    assert.ok(app.sheets.cat.src.includes('skins/example-cat'))
  })
  check('主题/皮肤列表包含内置与自定义', () => {
    const themes = engine.listThemes(skins.PRESETS, [{ id: 'meadow', name: '草地野餐' }])
    assert.deepStrictEqual(themes.map(t => t.id), ['chestnut', 'sakura', 'midnight', 'forest', 'pixel', 'meadow'])
    assert.strictEqual(themes.at(-1).kind, 'custom')
    const list = engine.listSkins([{ id: 'example-cat', name: '示例小猫', sprite: { states: { idle: {} } } }])
    assert.deepStrictEqual(list.map(s => s.id), ['', 'example-cat'])
  })

  console.log('sprite player')
  check('帧号换算成精灵图网格位置', () => {
    const img = { style: {} }
    const player = new sprites.SpritePlayer(img)
    player.configure({ cat: { src: 'file:///sheet.png', columns: 4, rows: 3 } }, {
      idle: { sheet: 'cat', frames: [0], fps: 1, loop: true },
      success: { sheet: 'cat', frames: [8, 9, 10], fps: 8, loop: false },
    })
    assert.strictEqual(player.play('idle'), true)
    assert.strictEqual(img.style.backgroundPosition, '0%')
    assert.strictEqual(img.style.backgroundPositionY, '0%')
    player.play('success')
    // frame 8 in a 4x3 grid = column 0, row 2 → last row
    assert.strictEqual(img.style.backgroundPositionY, '100%')
    assert.strictEqual(img.style.backgroundSize, '400% 300%')
    player.stop()
    assert.strictEqual(img.style.display, 'none')
  })
  check('没有对应动画的状态交给矢量形象', () => {
    const img = { style: {} }
    const player = new sprites.SpritePlayer(img)
    player.configure({}, {})
    assert.strictEqual(player.play('idle'), false)
  })
  check('toRuntimeSprite 过滤坏帧和未知 sheet', () => {
    const raw = sprites.toRuntimeSprite({
      sheets: { cat: { src: 'x.png', columns: '4', rows: '3' }, broken: {} },
      states: {
        idle: { sheet: 'cat', frames: [0, -1, 'a', 2], fps: 99, loop: true },
        bad: { sheet: 'broken', frames: [0] },
      },
    })
    assert.deepStrictEqual(Object.keys(raw.sheets), ['cat'])
    assert.deepStrictEqual(raw.states.idle.frames, [0, 2])
    assert.strictEqual(raw.states.idle.fps, 30)
    assert.strictEqual(raw.states.bad, undefined)
  })
  check('示例皮肤覆盖全部六个状态', () => {
    assert.deepStrictEqual(Object.keys(sprites.EXAMPLE_SKIN.sprite.states).sort(), ['error', 'idle', 'responding', 'success', 'thinking', 'working'])
    assert.deepStrictEqual(sprites.EXAMPLE_SKIN.sprite.states.success.frames, [8, 9, 10])
  })

  console.log(`\n${passed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}

main().catch(error => { console.error(error); process.exit(1) })
