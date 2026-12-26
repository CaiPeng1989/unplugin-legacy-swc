# unplugin-legacy-swc

[简体中文](./README.md) | English

Fast legacy-browser syntax downleveling powered by [unplugin](https://github.com/unplugin/unplugin) and [@swc-next/core](https://next.swc.rs/). Its options and defaults align with [`@vitejs/plugin-legacy`](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy) for an easy migration, while supporting multiple bundlers through one unified API.

## Features

- **Fast**: uses `swc-next` by default and only falls back to `@swc/core` when ES5 output (e.g. IE 11) is required.
- **Multi-bundler**: one option set for Vite, Rolldown, Rollup, Rsbuild, Rspack, Webpack, esbuild and Farm.
- **Aligned options**: all 10 public options and defaults match `@vitejs/plugin-legacy`, including `targets`, `polyfills`, `modernPolyfills` and `renderLegacyChunks`.
- **On-demand polyfills**: uses `swc-next`'s `usage-global` mode to detect required core-js polyfills from actual usage, with explicit lists and `additionalLegacyPolyfills` / `additionalModernPolyfills` escape hatches.
- **Modern + legacy output**: modern ESM chunks plus `-legacy` SystemJS chunks and polyfill chunks (script-format chunks on Farm), with automatic HTML injection of `nomodule`, Safari 10.1 fix, modern-browser detection and dynamic import fallback tags (Farm only injects `type="module"` / `nomodule` tags).
- **Build-time only**: the dev server performs no downleveling; legacy artifacts are generated during builds.

## Installation

```bash
pnpm add -D unplugin-legacy-swc
```

When `targets` includes ES5 browsers (such as `ie >= 11`), also install the optional peer dependency `@swc/core`:

```bash
pnpm add -D @swc/core
```

## Usage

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

When configuring Rspack directly, import from `unplugin-legacy-swc/rspack` as well and add it to `plugins`.

Rsbuild / Rspack share the compiler adapter with Webpack: the plugin silently forces `output.module = true` during the build and only scans `.js` assets. If you set `filename` / `chunkFilename` yourself, keep the `.js` extension (the default `.mjs` names produced when `output.module` is enabled are skipped with a build warning); also avoid explicitly locking in non-ESM output options such as `output.library.type: 'commonjs2' / 'umd'`, `output.chunkFormat: 'commonjs'` or `output.scriptType: false` — conflicting options emit a build warning.

<br></details>

<details>
<summary>Webpack</summary><br>

```ts
// webpack.config.ts
import legacy from 'unplugin-legacy-swc/webpack'

export default {
  // ...other options
  output: {
    // module: true is enabled automatically by the plugin
    filename: '[name].js',
    chunkFilename: 'assets/[name].js'
  },
  plugins: [legacy({ targets: ['ie >= 11'] })]
}
```

The plugin silently forces `output.module = true` and defines `import.meta.env.LEGACY`, but only scans `.js` assets: if you keep the default `[name].mjs` / `[id].mjs` names produced with `output.module`, legacy generation and HTML injection are skipped with a build warning. Do not explicitly lock in non-ESM output options such as `output.library.type: 'commonjs2' / 'umd'`, `output.chunkFormat: 'commonjs'` or `output.scriptType: false`; conflicting options also emit a build warning. When `mode: 'development'` is set, the plugin returns early without modifying the config.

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
    // ...TypeScript transform and other plugins
    legacy({ targets: ['ie >= 11'] })
  ]
}
```

`output.format` must be `'es'` (Rollup normalizes `'esm'` to `'es'`); with non-ESM output the plugin emits a warning and skips, without throwing or producing legacy artifacts. In `generateBundle`, the plugin derives `-legacy` SystemJS chunks and polyfill chunks from the modern ESM output and injects legacy tags into any `.html` assets already present in the bundle. Rollup does not handle HTML entries itself, so `index.html` must first be emitted as an asset by another plugin or build script, and that plugin must run before `legacy`.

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
    // ...HTML asset plugin
    legacy({ targets: ['ie >= 11'] })
  ]
}
```

`output.format` must be `'es'` or `'esm'`; non-ESM output produces warnings in both `renderChunk` and `generateBundle` and is skipped without throwing. Because Rolldown's `OutputChunk.code` is read-only, the plugin captures the original chunk sources and injects the modern entry guard in `renderChunk`, then derives legacy assets and re-emits HTML with injected tags in `generateBundle`. As with Rollup, the HTML entry must be emitted as an asset by the host build pipeline.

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

The plugin takes over disk writing internally to emit legacy artifacts. Only `format: 'esm'` is supported; other formats are skipped in `setup` with a warning emitted via `onEnd`, producing no legacy artifacts. esbuild has no built-in HTML pipeline, so HTML must be emitted as an output file (e.g. via `entryPoints` + the `copy` loader) for the plugin to inject legacy tags into its `<script>` elements.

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

Farm 2 emits a script-format (non-ESM) runtime, so this entry requires neither ESM nor SystemJS: legacy chunks are IIFE-wrapped scripts, with `@swc/helpers` exposed through the `window.__unpluginLegacyHelpers` global installed by the legacy polyfill chunk, and `externalSystemJS` always excludes SystemJS in this mode. HTML selects modern and legacy scripts via `type="module"` / `nomodule`; it does not inject the Safari 10.1 fix, modern-browser detection or dynamic import fallback inline scripts, and `cspHashes` does not apply.

<br></details>

## Exports

| Entry                              | Purpose                                                                      |
| ---------------------------------- | ---------------------------------------------------------------------------- |
| `unplugin-legacy-swc`              | unplugin factory (`default`), plus `cspHashes`, `Options`, `ResolvedOptions` |
| `unplugin-legacy-swc/vite`         | Vite plugin; also exports `cspHashes` and `Options`                          |
| `unplugin-legacy-swc/rspack`       | Rspack / Rsbuild plugin                                                      |
| `unplugin-legacy-swc/webpack`      | Webpack plugin                                                               |
| `unplugin-legacy-swc/rollup`       | Rollup plugin                                                                |
| `unplugin-legacy-swc/rolldown`     | Rolldown plugin                                                              |
| `unplugin-legacy-swc/esbuild`      | esbuild plugin                                                               |
| `unplugin-legacy-swc/farm`         | Farm plugin                                                                  |
| `unplugin-legacy-swc/types`        | Type exports                                                                 |
| `unplugin-legacy-swc/package.json` | Package metadata                                                             |

## Options

The option names and defaults below align with [`@vitejs/plugin-legacy`](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy#options). The implementation differs in that syntax downleveling is performed by `@swc-next/core` (falling back to `@swc/core` only for ES5 output) and polyfill detection uses `swc-next`'s `usage-global` mode instead of `@babel/preset-env`.

### `targets`

- **Type:** `string | string[] | { [key: string]: string }`
- **Default:** `'last 2 versions and not dead, > 0.3%, Firefox ESR'` (if unset, the plugin loads [browserslist config sources](https://github.com/browserslist/browserslist#queries) first and falls back to this value)

Passed to SWC when rendering **legacy chunks**. Supports [Browserslist](https://github.com/browserslist/browserslist#best-practices) queries as well as object form (e.g. `{ ie: '11' }`).

- Non-ES5 targets are lowered by `@swc-next/core`. If any target browser lacks ES2015 class support (e.g. IE 11), the plugin falls back to the optional peer dependency `@swc/core` for true ES5 output, so it must be installed.
- In Vite, this value is also converted via `browserslist-to-esbuild` and overrides `build.cssTarget`. Object-form targets use a fixed set of fallback CSS targets with a warning; prefer a Browserslist string or array.
- When `targets` is not set, the base directory used to load the project's browserslist config differs by entry: Vite uses `config.root`, Rspack / Webpack use `compiler.options.context`, esbuild uses `absWorkingDir`, Farm uses `config.root`, and Rollup / Rolldown use `process.cwd()`. Pass `targets` explicitly if the build is launched from outside the project root.

### `modernTargets`

- **Type:** `string | string[]`
- **Default:** `'edge>=105, firefox>=106, chrome>=105, safari>=16.4, chromeAndroid>=105, iOS>=16.4'`

Used when collecting polyfills for **modern chunks** (Browserslist syntax). This value overrides Vite's `build.target`. The default target set corresponds to browsers supporting dynamic import, async generator and `import.meta.resolve`.

Do not set this option unless `renderLegacyChunks` is `false`: overriding the built-in modern targets may leave browsers between the legacy and modern sets unsupported (the plugin emits a warning in that case).

### `polyfills`

- **Type:** `boolean | string[]`
- **Default:** `true`

Controls generation of the legacy polyfill chunk:

- `true`: detects required core-js polyfills based on the target browser ranges and **actual usage** in the final bundle (via `swc-next`'s `polyfill.mode: 'usage-global'`), and additionally adds `Promise` polyfills required by SystemJS on IE 11.
- `string[]`: explicitly lists polyfills to include. See [Polyfill Specifiers](#polyfill-specifiers).
- `false`: skips detection and generation of the legacy polyfill chunk (handle polyfills yourself), while still emitting syntax-lowered legacy chunks.

### `additionalLegacyPolyfills`

- **Type:** `string[]`
- **Default:** `[]`

Adds custom import paths to the legacy polyfill chunk. Since usage-based detection only covers ES language features, manually specify DOM API or proposal polyfills here, e.g. `core-js/proposals/global-this`. Entries are used verbatim as import paths and are not normalized as module names.

### `additionalModernPolyfills`

- **Type:** `string[]`
- **Default:** `[]`

Adds custom import paths to the modern polyfill chunk, with the same semantics as above.

### `modernPolyfills`

- **Type:** `boolean | string[]`
- **Default:** `false`

Generates a separate ESM polyfill chunk for the modern build, targeting browsers that support native ESM but lack widely-available features.

- `true`: auto-detects based on `modernTargets`.
- `string[]`: explicitly lists polyfills to include. See [Polyfill Specifiers](#polyfill-specifiers).

When `modernTargets` is not set, **avoid `true`**: `core-js@3` is aggressive in polyfill inclusion for bleeding-edge features and auto-detection can add a noticeable amount of polyfills. If you do not rely on bleeding-edge runtime features, it is usually possible to avoid modern polyfills altogether, or use `modernTargets` / an on-demand polyfill service instead.

### `renderLegacyChunks`

- **Type:** `boolean`
- **Default:** `true`

Set to `false` to disable legacy chunks. This is mainly useful together with `modernPolyfills` to inject polyfills into the modern build only:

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

`renderLegacyChunks` and `renderModernChunks` cannot both be `false`; doing so throws an error.

### `externalSystemJS`

- **Type:** `boolean`
- **Default:** `false`

Excludes `systemjs/dist/s.min.js` from the `polyfills-legacy-*.js` chunk, for setups that provide the SystemJS runtime themselves.

### `renderModernChunks`

- **Type:** `boolean`
- **Default:** `true`

Set to `false` to emit only legacy bundles that support all `targets`. This also removes `<script type="module">` and `modulepreload` tags from HTML. It is useful when running the project locally over the `file:` protocol, where loading modern chunks with `type="module"` triggers CORS restrictions.

### `assumptions`

- **Type:** `Record<string, boolean>`
- **Default:** `{}`

Compiler assumptions passed to SWC; see [SWC assumptions](https://swc.rs/docs/configuration/compilation#jscassumptions). Actual support depends on the downleveling path:

- Non-ES5 path (`@swc-next/core`): only 8 supported keys are forwarded — `constantSuper`, `ignoreFunctionLength`, `noDocumentAll`, `objectRestNoSymbols`, `privateFieldsAsProperties`, `pureGetters`, `setPublicClassFields`, `setSpreadProperties`; other keys are ignored.
- ES5 fallback path (`@swc/core`): all keys are forwarded.

Application code can branch on `import.meta.env.LEGACY`: `true` in legacy chunks, `false` in modern chunks and during development.

## Polyfill Specifiers

Polyfill specifier strings for `polyfills` and `modernPolyfills` can be any of the following:

- Any [`core-js` 3 sub import path](https://unpkg.com/browse/core-js@latest/) containing `/` — e.g. `es/map` imports `core-js/es/map`
- Any [individual `core-js` 3 module](https://unpkg.com/browse/core-js@latest/modules/) without `/` — e.g. `es.array.iterator` imports `core-js/modules/es.array.iterator.js`
- `regenerator*` — imports `regenerator-runtime/runtime.js`

**Example**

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

## Browsers that support ESM but not widely-available features

The modern build assumes native ESM plus dynamic import, async generator and `import.meta.resolve`. The plugin prepends `__vite_legacy_guard` to modern entry chunks and injects a runtime check plus fallback script into HTML: browsers with native ESM but without those features (e.g. Legacy Edge) fall back to the legacy bundle loaded via SystemJS.

This approach has two drawbacks:

- The modern bundle is downloaded by all ESM browsers.
- Browsers without those features throw a syntax error before loading the legacy bundle.

The following features are considered widely-available: dynamic import, async generator, `import.meta.resolve`.

## Output

For all entries except Farm:

- Modern chunks stay ESM and receive an entry `__vite_legacy_guard`.
- Legacy chunks are emitted with a `-legacy` suffix as bare `System.register(...)` modules; `@swc/helpers` are inlined into each chunk so `System.register` never contains bare helper specifiers.
- `polyfills-legacy-*.js` contains core-js polyfills and the SystemJS runtime (ES5-safe). When `modernPolyfills` is enabled, an additional `polyfills-*.js` (ESM) is emitted.
- HTML receives the `nomodule` legacy entry (loaded via `System.import`), Safari 10.1 `noModule` fix, `import.meta.resolve` modern-browser detector and dynamic import fallback script.

Farm is the exception: legacy chunks are IIFE-wrapped scripts rather than `System.register` modules, with `@swc/helpers` provided by the `window.__unpluginLegacyHelpers` global registry; HTML selects modern and legacy scripts via `type="module"` / `nomodule` and does not inject the Safari 10.1 fix, modern-browser detector or dynamic import fallback scripts, nor does it use `cspHashes`.

## Content Security Policy

> This section applies to all entries except Farm. Farm does not use SystemJS or inject the inline scripts below, so none of these hashes are needed.

Inline scripts are required for the Safari 10.1 `nomodule` fix, SystemJS initialization, modern-browser detection and dynamic import fallback. With a strict CSP policy, add the corresponding hashes to your `script-src` list:

```ts
import { cspHashes } from 'unplugin-legacy-swc/vite'
// or: import { cspHashes } from 'unplugin-legacy-swc'

// `cspHashes` are SHA-256 base64 values without the `sha256-` prefix
const scriptSrc = cspHashes.map((hash) => `'sha256-${hash}'`).join(' ')
```

The current values are:

- `sha256-MS6/3FCg4WjP9gwgaBGwLpRCY6fZBgwmhVCdrPrNf3E=`
- `sha256-ysgIWujJSAmVE1S/N4MvuUaAtGJOkl+6NrwPiJwp14c=`
- `sha256-w36slEqa9euNKxfvkw+LLGsDIr++3rsZXpZxtmRh8Aw=`
- `sha256-M/3wybT29f2G1XYM8ok1VK5HWnTOQpc/0/pEuNNRnCA=`

Note that these values could change between minor versions. We recommend generating the CSP header from the exported `cspHashes` variable; if you copy the values manually, pin the minor version using `~`.

When using the `regenerator-runtime` polyfill, it attempts to use `globalThis` to register itself. If `globalThis` is unavailable (including IE 11), it falls back to a dynamic `Function(...)` call that violates CSP. To avoid dynamic `eval` in that case, add `core-js/proposals/global-this` to `additionalLegacyPolyfills`.

## Dependency notes

Runtime `dependencies` are installed automatically for consumers (including the required `esbuild`, `@swc-next/core`, `core-js`, `systemjs`, etc.). Framework packages (`vite`, `rollup`, `rolldown`, `webpack`, `@rspack/core`, `@farmfe/core`) and `@swc/core` (needed only for ES5 fallback) are optional `peerDependencies` supplied by the consumer.

## Known limitations

- Library mode is not supported; avoid `worker.plugins`.
- Meta-frameworks such as Astro and Nuxt do not run Vite's `transformIndexHtml`, so legacy HTML tags cannot be injected directly and no `./astro` or `./nuxt` entry is provided.
- `unplugin-legacy-swc/rollup`, `unplugin-legacy-swc/rolldown` and `unplugin-legacy-swc/esbuild` all warn and skip on non-ESM output; Webpack / Rspack / Rsbuild also emit a build warning when conflicting non-ESM output options or zero `.js` assets are detected.
- Rspack / Webpack (including Rsbuild) only scan `.js` assets for legacy generation and force `output.module = true`; keep `.js` filenames and avoid explicitly locking in non-ESM output options.
- With Rollup, Rolldown, Rspack, Webpack, esbuild or Farm directly, the HTML entry must be produced by the host build pipeline.

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```

`pnpm test` includes real headless Chrome (CDP) regressions covering CSR, multi-HTML, SSR hydration and `targets: ['iOS >= 10', 'Android >= 5']` on both modern and nomodule legacy paths. Set `CHROME_PATH` if your browser is installed in a non-default location. Complete TypeScript examples for every entry live in `playground/`; contributor conventions are documented in [`AGENT.MD`](./AGENT.MD).

## Thanks

- [@vitejs/plugin-legacy](https://github.com/vitejs/vite/tree/main/packages/plugin-legacy) — source of alignment for options, default targets and HTML injection strategy.
- [unplugin](https://github.com/unplugin/unplugin) and [unplugin-starter](https://github.com/unplugin/unplugin-starter) — unified plugin system and project scaffold.
- [vite-plugin-legacy-swc](https://github.com/CyanSalt/vite-plugin-legacy-swc) — key reference for `swc-next` and SystemJS downleveling.
- [@swc-next/core](https://next.swc.rs/) / [SWC](https://swc.rs/) — fast syntax downleveling compiler.
- [core-js](https://github.com/zloirock/core-js), [systemjs](https://github.com/systemjs/systemjs) and [esbuild](https://esbuild.github.io/) — polyfills, module runtime and chunk bundling.

## License

[MIT](./LICENSE)
