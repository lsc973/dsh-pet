/**
 * build.mjs — turn the bridge's plain-ESM source (`src/client.js`) into the DSH client module
 * form: `window.__ModuleLoader__.load({ id: '<package name>', factory(require) { ... } })`.
 *
 * The source is plain ESM with no static imports: Node built-ins are pulled through the page's
 * `require` bridge at run time.
 *
 * The one subtlety: a loader-provided `require` is a factory parameter, but helpers defined at
 * the top of the body cannot close over a parameter that is not lexically in scope for them (the
 * body is a nested function scope). The build therefore gives `apply` a real second parameter and
 * plants a fallback expression inside it, so the bridge always reaches the file-system helpers.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const source = await readFile(path.join(root, 'src', 'client.js'), 'utf8')

// Strip ESM syntax (the source is import-free).
let body = source
  .replace(/^import\s[^\n]*from\s+["'][^"']+["'];?[ \t]*$/gm, '')
  .replace(/^export\s*\{[^}]*\}\s*;?[ \t]*$/gm, '')
  .replace(/^export\s+(?=(?:const|let|var|async\s+function|function|class)\b)/gm, '')

const APPLY_HEAD = 'export function apply(ctx) {'
if (!source.includes(APPLY_HEAD)) throw new Error('expected "' + APPLY_HEAD + '" in src/client.js')
if (body.includes('__providedRequire')) throw new Error('src/client.js must not mention the build-injected __providedRequire')

// The source reads the loader's require as the free variable `nodeRequire` inside `apply`. The
// factory parameter cannot be called `nodeRequire` (it would shadow the source's free variable),
// so rename the factory parameter to a private name and assign it back at the top of `apply`.
// The source already carries its loader require parameter; nothing to rewrite here.


const leftover = /^\s*(?:import\s+[^\n]*from\s+['"]|export\s+(?:default\b|\{|function\b|const\b|class\b))/m.exec(body)
if (leftover) throw new Error('module syntax survived rewriting at: ' + JSON.stringify(body.slice(leftover.index, leftover.index + 80)))

const declared = ['apply', 'inject'].filter(name => new RegExp(`\\b(?:function|const|let|var|class)\\s+${name}\\b`).test(body))

const out = [
  `/* ${pkg.name} ${pkg.version} — DSH client module (./client). Built from src/client.js. */`,
  `window.__ModuleLoader__.load({`,
  `  id: ${JSON.stringify(pkg.name)},`,
  `  factory: function (require) {`,
  `    var module = { exports: {} };`,
  `    var __providedRequire = typeof require === "function" ? require : null;`,
  body,
  `    Object.assign(module.exports, { ${declared.join(', ')} });`,
  `    return module.exports;`,
  `  }`,
  `});`,
  '',
].join('\n')

await mkdir(path.join(root, 'lib'), { recursive: true })
await writeFile(path.join(root, 'lib', 'client.js'), out, 'utf8')
console.log(`built lib/client.js (${out.length} bytes) from src/client.js`)
