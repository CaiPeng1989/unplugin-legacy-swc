# unplugin-legacy-swc

[English](./README.en.md) | 简体中文

基于 [unplugin](https://github.com/unplugin/unplugin) 与 [@swc-next/core](https://next.swc.rs/) 的快速旧浏览器语法降级插件，配置参数与默认值对齐 [`@vitejs/plugin-legacy`](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy)，降低迁移成本，同时面向多个构建工具提供统一能力。

## 特性

- **速度快**：默认使用 `swc-next` 降级；仅在需要 ES5（如 IE 11）时按需回退到 `@swc/core`。
- **多构建工具**：同一套选项覆盖 Vite、Rolldown、Rollup、Rsbuild、Rspack、Webpack、esbuild、Farm。
- **参数对齐**：10 个公开选项及默认值与 `@vitejs/plugin-legacy` 一致，包含 `targets`、`polyfills`、`modernPolyfills`、`renderLegacyChunks` 等。
- **按需 polyfill**：由 `swc-next` 的 `usage-global` 模式按代码实际使用探测 core-js polyfill，也支持显式指定与 `additionalLegacyPolyfills` / `additionalModernPolyfills`。
- **现代/旧版双产物**：现代 ESM chunk + `-legacy` SystemJS chunk + polyfill chunk（Farm 为 script 格式），自动向 HTML 注入 `nomodule`、Safari 10.1 修复、现代浏览器检测与动态 import 回退标签（Farm 仅注入 `type="module"` / `nomodule` 标签）。
- **构建期执行**：开发服务器不做降级转换，仅在构建时生成 legacy 产物。

## 安装

```bash
pnpm add -D unplugin-legacy-swc
```

`targets` 包含 ES5 浏览器（如 `ie >= 11`）时，还需安装可选 peer 依赖 `@swc/core`：

```bash
pnpm add -D @swc/core
```

## 用法

<details>
<summary>Vite</summary><br>

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import legacy from 'unplugin-legacy-swc/vite'

export default defineConfig({
  plugins: [
    legacy({
      targets: ['defaults', 'not IE 11']
    })
  ]
})
```

<br></details>

<details>
<summary>Rsbuild / Rspack</summary><br>

```ts
// rsbuild.config.ts
import { defineConfig } from '@rsbuild/core'
import legacy from 'unplugin-legacy-swc/rspack'

export default defineConfig({
  tools: {
    rspack: {
      plugins: [legacy({ targets: ['ie >= 11'] })]
    }
  }
})
```

直接配置 Rspack 时同样从 `unplugin-legacy-swc/rspack` 引入并加入 `plugins`。

Rsbuild / Rspack 与 Webpack 共用编译器适配器：插件会在构建时静默将 `output.module` 置为 `true`，并只扫描 `.js` 资产。若自行指定 `filename` / `chunkFilename`，请保留 `.js` 扩展名（开启 `output.module` 后 Webpack / Rspack 默认的 `.mjs` 会被跳过，此时插件会发出编译警告）；同时避免显式锁定 `output.library.type: 'commonjs2' / 'umd'`、`output.chunkFormat: 'commonjs'`、`output.scriptType: false` 等非 ESM 输出选项，冲突时插件会发出警告。

<br></details>

<details>
<summary>Webpack</summary><br>

```ts
// webpack.config.ts
import legacy from 'unplugin-legacy-swc/webpack'

export default {
  // ...其他配置
  output: {
    // module: true 会由插件自动开启
    filename: '[name].js',
    chunkFilename: 'assets/[name].js'
  },
  plugins: [legacy({ targets: ['ie >= 11'] })]
}
```

插件会静默将 `output.module` 置为 `true` 并注入 `import.meta.env.LEGACY` 定义，但只扫描 `.js` 资产：若沿用开启 `output.module` 后的默认 `[name].mjs` / `[id].mjs`，legacy 生成与 HTML 注入会被跳过并发出编译警告。也不要显式锁定 `output.library.type: 'commonjs2' / 'umd'`、`output.chunkFormat: 'commonjs'`、`output.scriptType: false` 等非 ESM 输出配置，冲突时插件会发出警告。`mode: 'development'` 时插件直接跳过，不改写配置。

<br></details>

<details>
<summary>Rollup</summary><br>

```ts
// rollup.config.ts
import legacy from 'unplugin-legacy-swc/rollup'

export default {
  input: 'src/main.ts',
  output: { format: 'es', dir: 'dist' },
  plugins: [
    // ...TypeScript 转换等插件
    legacy({ targets: ['ie >= 11'] })
  ]
}
```

`output.format` 必须为 `'es'`（Rollup 会将 `'esm'` 规范化为 `'es'`）；非 ESM 输出时插件会发出警告并跳过，不会报错，也不会生成 legacy 产物。插件在 `generateBundle` 阶段从现代 ESM 产物派生 `-legacy` SystemJS chunk 与 polyfill chunk，并向 bundle 中已存在的 `.html` 资产注入标签。Rollup 本身不处理 HTML 入口，需要先由其他插件或构建脚本将 `index.html` 作为 asset 发出，并确保该插件在 `legacy` 之前完成 emit。

<br></details>

<details>
<summary>Rolldown</summary><br>

```ts
// rolldown.config.ts
import legacy from 'unplugin-legacy-swc/rolldown'

export default {
  input: { main: 'src/main.ts' },
  output: { format: 'esm', dir: 'dist' },
  plugins: [
    // ...HTML 资产插件
    legacy({ targets: ['ie >= 11'] })
  ]
}
```

`output.format` 需为 `'es'` 或 `'esm'`；遇到非 ESM 输出会在 `renderChunk` 与 `generateBundle` 中发出警告并跳过，不报错。由于 Rolldown 的 `OutputChunk.code` 是只读的，插件会在 `renderChunk` 中捕获原始源码并注入现代入口 guard，在 `generateBundle` 中派生 legacy 资产并重新 emit 注入标签后的 HTML。与 Rollup 一样，HTML 入口需先由宿主构建流程作为 asset 发出。

<br></details>

<details>
<summary>esbuild</summary><br>

```ts
import { build } from 'esbuild'
import legacy from 'unplugin-legacy-swc/esbuild'

await build({
  entryPoints: ['src/main.ts', 'src/index.html'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  splitting: true,
  loader: { '.html': 'copy' },
  plugins: [legacy({ targets: ['ie >= 11'] })]
})
```

插件会在内部接管写盘流程并生成 legacy 产物；仅对 `format: 'esm'` 生效，其他格式会在 `setup` 阶段跳过并通过 `onEnd` 发出警告，不生成 legacy 产物。esbuild 无内置 HTML 管线，需像示例一样把 HTML 作为输出文件（例如 `entryPoints` + `copy` loader），插件才会向其中的 `<script>` 注入 legacy 标签。

<br></details>

<details>
<summary>Farm</summary><br>

```ts
// farm.config.ts
import { defineConfig } from '@farmfe/core'
import legacy from 'unplugin-legacy-swc/farm'

export default defineConfig({
  plugins: [legacy({ targets: ['ie >= 11'] })]
})
```

Farm 2 输出 script 格式（非 ESM）运行时，因此该出口不要求 ESM，也不使用 SystemJS：legacy chunk 为 IIFE 包裹的脚本，`@swc/helpers` 由 legacy polyfill chunk 通过 `window.__unpluginLegacyHelpers` 全局提供，`externalSystemJS` 在此模式恒排除 SystemJS。HTML 通过 `type="module"` / `nomodule` 选择 modern 与 legacy 脚本，不注入 Safari 10.1 修复、现代浏览器检测及动态 import 回退等内联脚本，也不适用 `cspHashes`。

<br></details>

## 导出入口

| 入口                               | 用途                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `unplugin-legacy-swc`              | unplugin 工厂（`default`），以及 `cspHashes`、`Options`、`ResolvedOptions` |
| `unplugin-legacy-swc/vite`         | Vite 插件，同时导出 `cspHashes` 与 `Options`                               |
| `unplugin-legacy-swc/rspack`       | Rspack / Rsbuild 插件                                                      |
| `unplugin-legacy-swc/webpack`      | Webpack 插件                                                               |
| `unplugin-legacy-swc/rollup`       | Rollup 插件                                                                |
| `unplugin-legacy-swc/rolldown`     | Rolldown 插件                                                              |
| `unplugin-legacy-swc/esbuild`      | esbuild 插件                                                               |
| `unplugin-legacy-swc/farm`         | Farm 插件                                                                  |
| `unplugin-legacy-swc/types`        | 类型导出                                                                   |
| `unplugin-legacy-swc/package.json` | 包元数据                                                                   |

## 配置项

以下选项的名称与默认值对齐 [`@vitejs/plugin-legacy`](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy#options)。差异在于：语法降级由 `@swc-next/core` 完成（仅在需要 ES5 时回退到 `@swc/core`），polyfill 探测由 `swc-next` 的 `usage-global` 模式完成，而非 `@babel/preset-env`。

### `targets`

- **类型：** `string | string[] | { [key: string]: string }`
- **默认值：** `'last 2 versions and not dead, > 0.3%, Firefox ESR'`（若未设置，会先加载项目的 browserslist 配置源，找不到时回退到该默认值）

用于渲染 **legacy chunk** 的浏览器目标，支持 [Browserslist](https://github.com/browserslist/browserslist#best-practices) 语法，也可以传对象形式（如 `{ ie: '11' }`）。

- 非 ES5 目标由 `@swc-next/core` 降级；若目标包含不支持 ES2015 class 的浏览器（如 IE 11），会回退到可选 peer 依赖 `@swc/core` 以输出真正的 ES5 代码，需先安装它。
- 在 Vite 中，该值还会通过 `browserslist-to-esbuild` 转换后覆盖 `build.cssTarget`（CSS 语法降级目标）。对象形式会使用一组固定的兼容 CSS 目标并输出警告，建议改用 Browserslist 字符串或数组。
- 未显式传入 `targets` 时，各出口读取项目 browserslist 配置的基准目录不同：Vite 用 `config.root`，Rspack / Webpack 用 `compiler.options.context`，esbuild 用 `absWorkingDir`，Farm 用 `config.root`，Rollup / Rolldown 则用 `process.cwd()`。若从非项目根目录启动构建，建议显式传入 `targets`。

### `modernTargets`

- **类型：** `string | string[]`
- **默认值：** `'edge>=105, firefox>=106, chrome>=105, safari>=16.4, chromeAndroid>=105, iOS>=16.4'`

为 **modern chunk** 收集 polyfill 时使用的浏览器目标（Browserslist 语法）。该值会覆盖 Vite 的 `build.target`；默认目标集合对应支持动态 import、async generator 与 `import.meta.resolve` 的浏览器。

默认行为下不建议显式设置该选项：除非将 `renderLegacyChunks` 设为 `false`，否则覆盖内置现代目标会让处于 legacy 与 modern 之间的部分浏览器失去支持（插件会发出警告）。

### `polyfills`

- **类型：** `boolean | string[]`
- **默认值：** `true`

控制 legacy polyfill chunk 的生成：

- `true`：按 `targets` 与最终产物中的**实际使用**自动探测所需 core-js polyfill（由 `swc-next` 的 `polyfill.mode: 'usage-global'` 完成），并额外为 SystemJS 在 IE 11 下补充 `Promise` 相关 polyfill。
- `string[]`：显式指定要包含的 polyfill 列表，见下方 [Polyfill 说明符](#polyfill-说明符)。
- `false`：不探测、不生成 legacy polyfill chunk（由宿主自行处理），但仍会生成经过语法降级的 legacy chunk。

### `additionalLegacyPolyfills`

- **类型：** `string[]`
- **默认值：** `[]`

向 legacy polyfill chunk 追加自定义导入路径。由于基于使用情况的探测只覆盖 ES 语言特性，DOM API 等 polyfill 需要通过该选项手动加入，例如 `core-js/proposals/global-this`。此项按原始导入路径直接使用，不做模块名归一化。

### `additionalModernPolyfills`

- **类型：** `string[]`
- **默认值：** `[]`

向 modern polyfill chunk 追加自定义导入路径，用途同上。

### `modernPolyfills`

- **类型：** `boolean | string[]`
- **默认值：** `false`

为 modern 构建单独生成一个 ESM polyfill chunk，供支持原生 ESM 但缺少部分广泛可用特性的浏览器使用。

- `true`：按 `modernTargets` 自动探测。
- `string[]`：显式指定 polyfill 列表，见 [Polyfill 说明符](#polyfill-说明符)。

在未显式设置 `modernTargets` 时**不建议**使用 `true`：由于 core-js 覆盖了大量较新的特性，自动探测可能引入体积可观的 polyfill。若不强依赖前沿运行时特性，通常无需为现代构建注入 polyfill，也可配合 `modernTargets` 或按需 polyfill 服务使用。

### `renderLegacyChunks`

- **类型：** `boolean`
- **默认值：** `true`

设为 `false` 可关闭 legacy chunk 生成。典型场景是配合 `modernPolyfills` 使用，仅向现代构建注入 polyfill：

```ts
import legacy from 'unplugin-legacy-swc/vite'

export default {
  plugins: [
    legacy({
      modernPolyfills: ['es.promise.finally'],
      renderLegacyChunks: false
    })
  ]
}
```

`renderLegacyChunks` 与 `renderModernChunks` 不能同时为 `false`，否则会直接抛出错误。

### `externalSystemJS`

- **类型：** `boolean`
- **默认值：** `false`

设为 `true` 时不将 `systemjs/dist/s.min.js` 打进 `polyfills-legacy-*.js`，适用于自行在页面中提供 SystemJS 运行时的场景。

### `renderModernChunks`

- **类型：** `boolean`
- **默认值：** `true`

设为 `false` 时仅输出支持全部 `targets` 的 legacy 产物，同时会移除 HTML 中的 `<script type="module">` 与 `modulepreload` 标签。使用 `file:` 协议本地打开构建产物时，加载 `type="module"` chunk 会触发 CORS 限制，此时可设为 `false`。

### `assumptions`

- **类型：** `Record<string, boolean>`
- **默认值：** `{}`

传给 SWC 的编译假设，详见 [SWC assumptions](https://swc.rs/docs/configuration/compilation#jscassumptions)。实际支持范围取决于降级路径：

- 非 ES5 路径（`@swc-next/core`）：仅透传其支持的 8 个键 —— `constantSuper`、`ignoreFunctionLength`、`noDocumentAll`、`objectRestNoSymbols`、`privateFieldsAsProperties`、`pureGetters`、`setPublicClassFields`、`setSpreadProperties`，其余键会被忽略。
- ES5 回退路径（`@swc/core`）：全部透传。

代码中可以通过 `import.meta.env.LEGACY` 区分 modern 与 legacy 产物：legacy 中为 `true`，modern 与开发环境下为 `false`。

## Polyfill 说明符

`polyfills` 与 `modernPolyfills` 数组中的元素可以是：

- `core-js` 3 的子导入路径（含 `/`），例如 `es/map` → `core-js/es/map`；
- `core-js/modules` 下的独立模块名（不含 `/`），例如 `es.array.iterator` → `core-js/modules/es.array.iterator.js`；
- `regenerator*` → `regenerator-runtime/runtime.js`。

```ts
import legacy from 'unplugin-legacy-swc/vite'

export default {
  plugins: [
    legacy({
      targets: ['defaults', 'not IE 11'],
      polyfills: ['es.promise.finally', 'es/map', 'es/set'],
      modernPolyfills: ['es.promise.finally']
    })
  ]
}
```

## 支持 ESM 但缺少广泛可用特性的浏览器

现代构建默认使用原生 ESM，并假设浏览器支持动态 import、async generator 与 `import.meta.resolve`。插件会向现代入口插入 `__vite_legacy_guard`，并在 HTML 中注入运行时检测与回退脚本：支持原生 ESM 但缺少上述特性的浏览器（如 Legacy Edge）会改用 legacy 产物，由 SystemJS 加载。

该机制存在以下代价：

- 所有 ESM 浏览器都会下载现代 bundle；
- 缺少这些特性的浏览器会先触发语法错误，再加载 legacy 产物（控制台中可见相应报错）。

上述特性被视为广泛可用：dynamic import、async generator、`import.meta.resolve`。

## 产物说明

除 Farm 外，各出口的产物形态如下：

- 现代 chunk 保持 ESM，并在入口插入 `__vite_legacy_guard`；
- 旧版 chunk 以 `-legacy` 后缀输出，语法降级为裸 `System.register(...)` 模块，且 `@swc/helpers` 已内联到各 chunk 内，不会在 `System.register` 中留下裸模块依赖；
- `polyfills-legacy-*.js` 包含 core-js polyfill 与 SystemJS 运行时（ES5 安全）；启用 `modernPolyfills` 时额外产出 `polyfills-*.js`（ESM）；
- HTML 中注入 `nomodule` legacy 入口（经 `System.import` 加载）、Safari 10.1 `noModule` 修复、现代浏览器检测与动态 import 回退脚本。

Farm 出口例外：legacy chunk 是 IIFE 包裹的 script 而非 `System.register`，`@swc/helpers` 由 `window.__unpluginLegacyHelpers` 全局注册表提供；HTML 通过 `type="module"` 与 `nomodule` 选择 modern / legacy 脚本，不注入 Safari 10.1 修复、现代浏览器检测及动态 import 回退脚本，也不使用 `cspHashes`。

## Content Security Policy

> 本节适用于除 Farm 之外的出口。Farm 不使用 SystemJS，也不注入以下内联脚本，无需配置这些哈希。

插件需要内联脚本来实现 Safari 10.1 `nomodule` 修复、SystemJS 初始化、现代浏览器检测与动态 import 回退。若站点有严格的 CSP 策略，需将对应哈希加入 `script-src`：

```ts
import { cspHashes } from 'unplugin-legacy-swc/vite'
// 或 import { cspHashes } from 'unplugin-legacy-swc'

// cspHashes 为不含 `sha256-` 前缀的 SHA-256 base64 值
const scriptSrc = cspHashes.map((hash) => `'sha256-${hash}'`).join(' ')
```

当前值为：

- `sha256-MS6/3FCg4WjP9gwgaBGwLpRCY6fZBgwmhVCdrPrNf3E=`
- `sha256-ysgIWujJSAmVE1S/N4MvuUaAtGJOkl+6NrwPiJwp14c=`
- `sha256-w36slEqa9euNKxfvkw+LLGsDIr++3rsZXpZxtmRh8Aw=`
- `sha256-M/3wybT29f2G1XYM8ok1VK5HWnTOQpc/0/pEuNNRnCA=`

这些值可能随小版本变化，建议从导出的 `cspHashes` 动态生成 CSP 头；若手动复制，请用 `~` 锁定小版本。

此外，若使用 `regenerator-runtime` polyfill，它在缺少 `globalThis` 的环境（包括 IE 11）中会尝试通过动态 `Function(...)` 注册自身，从而违反 CSP。可将 `core-js/proposals/global-this` 加入 `additionalLegacyPolyfills` 以避免该行为。

## 依赖说明

运行时 `dependencies` 会在消费端自动安装（包含必需的 `esbuild`、`@swc-next/core`、`core-js`、`systemjs` 等）。框架相关的 `vite`、`rollup`、`rolldown`、`webpack`、`@rspack/core`、`@farmfe/core` 以及 ES5 回退所需的 `@swc/core` 均为可选 `peerDependencies`，由消费端按实际使用的工具提供。

## 已知限制

- 不支持 library 模式；不建议放入 `worker.plugins`。
- Astro、Nuxt 等元框架不执行 Vite 的 `transformIndexHtml`，因此无法直接注入 legacy HTML 标签，本包不提供 `./astro` 与 `./nuxt` 出口。
- `unplugin-legacy-swc/rollup`、`unplugin-legacy-swc/rolldown` 与 `unplugin-legacy-swc/esbuild` 遇到非 ESM 输出都会发出警告并跳过；Webpack / Rspack / Rsbuild 在检测到冲突的非 ESM 输出选项或零 `.js` 资产时也会发出警告。
- Rspack / Webpack（含 Rsbuild）的 legacy 生成只扫描 `.js` 资产，且插件会强制 `output.module = true`；请保持 `.js` 文件名，避免显式锁定非 ESM 输出选项。
- 直接使用 Rollup / Rolldown / Rspack / Webpack / esbuild / Farm 时，HTML 入口需由宿主构建流程提供。

## 本地开发

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

`pnpm test` 包含真实 headless Chrome（CDP）回归测试，验证 CSR、多 HTML、SSR hydration 与 `targets: ['iOS >= 10', 'Android >= 5']` 的 modern / nomodule legacy 路径。若浏览器不在默认路径，可通过 `CHROME_PATH` 指定可执行文件。各构建工具的完整 TS 示例见 `playground/`，开发约定见 [`AGENT.MD`](./AGENT.MD)。

## 致谢

- [@vitejs/plugin-legacy](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy) — 选项、默认目标与 HTML 注入策略的对齐来源。
- [unplugin](https://github.com/unplugin/unplugin) 与 [unplugin-starter](https://github.com/unplugin/unplugin-starter) — 统一的跨构建工具插件框架与项目脚手架。
- [vite-plugin-legacy-swc](https://github.com/CyanSalt/vite-plugin-legacy-swc) — `swc-next` 与 SystemJS 降级思路的重要参考。
- [@swc-next/core](https://next.swc.rs/) / [SWC](https://swc.rs/) — 高速语法降级编译器。
- [core-js](https://github.com/zloirock/core-js)、[systemjs](https://github.com/systemjs/systemjs) 与 [esbuild](https://esbuild.github.io/) — polyfill、模块运行时与产物打包。

## 许可证

[MIT](./LICENSE)
