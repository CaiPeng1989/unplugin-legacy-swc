# AGENT.MD

本文件面向在本仓库中工作的 AI Agent / 开发者，记录项目现状、架构约定、编辑约束与验证流程。**修改代码前先读这里，改动后按文末清单验证。**

## 1. 项目概况

- 包名：`unplugin-legacy-swc`（版本 `0.0.1`，ESM，`type: module`），基于 `unplugin-starter` 构建。
- 目标：用 `@swc-next/core` 快速做旧浏览器语法降级与 polyfill 注入，公开参数与默认值对齐 `@vitejs/plugin-legacy`（Vite 8 main 分支）。
- 包管理：`pnpm@12.30.1`；`pnpm-workspace.yaml` 中通过 `overrides.typescript: npm:typescript-native-bridge` 使用 TS 原生桥接（tsgo），并配置 `allowBuilds`（`@swc/core`、`@swc-next/core`、`core-js`、`esbuild`）与 `minimumReleaseAgeExclude`（`webpack@5.114.4`）。
- 仅在**构建阶段**执行实际转换：Vite dev 只触发 `:config` 的 `import.meta.env.LEGACY = false` 定义与告警；webpack/rspack 在 `mode === 'development'` 时直接 return；其余打包器无 dev server。

## 2. 常用命令

```bash
pnpm install            # 安装并同步 pnpm-lock.yaml
pnpm run typecheck      # tsc --noEmit（typescript-native-bridge / tsgo）
pnpm run build          # tsdown，产出 dist/*.js 与 dist/*.d.ts
pnpm test               # vitest run（11 个测试文件、29 个用例）
pnpm run lint           # oxlint（typeAware + typeCheck）
pnpm run format         # oxfmt（semi: false, singleQuote: true, trailingComma: none）
```

运行 TS 编写的 playground 构建脚本依赖 Node 原生类型擦除（如 `node playground/esbuild/build.ts`）。带配置文件的打包器示例：

```bash
pnpm exec rollup -c playground/rollup/rollup.config.ts
pnpm exec rolldown -c playground/rolldown/rolldown.config.ts
node playground/rspack/build.ts
node playground/webpack/build.ts
node playground/esbuild/build.ts
node playground/farm/build.ts
pnpm --dir playground/vite exec vite build
pnpm --dir playground/rsbuild exec rsbuild build
```

`pnpm test` 中的 `test/browser.test.ts` 会启动真实 headless Chrome（通过 CDP）验证 CSR、多 HTML、SSR hydration 以及 `targets: ['iOS >= 10', 'Android >= 5']` 的 legacy 路径。浏览器查找由 `findChrome()` 按 `CHROME_PATH` / `CHROME_BIN`、系统环境变量（`PROGRAMFILES`、`PROGRAMFILES(X86)`、`SystemDrive`）、用户目录（`LOCALAPPDATA`）及 macOS/Linux 常见路径解析，不硬编码系统盘；若安装在其他位置，可通过 `CHROME_PATH` 指定。Windows 下清理 Chrome profile 目录带重试，勿删除该容错逻辑。

## 3. 目录与模块映射

### 导出入口（`package.json` exports → `./dist/*.js`）
`.`、`./vite`、`./rspack`、`./webpack`、`./rollup`、`./rolldown`、`./esbuild`、`./farm`、`./types`、`./package.json`。

`src/*.ts` 中每个入口文件都只是 `create<Framework>Plugin(unpluginFactory)` 的薄封装；`src/index.ts` 的 `unpluginFactory` 按 `meta.framework` 分发到对应适配器，并先调用 `resolveOptions(options)` 做参数校验。

### 核心层 `src/core/`
| 文件 | 职责 |
| --- | --- |
| `swc.ts` | `transformLegacyChunk`（ES5 回退 / swc-next 三段转换 / helper 内联 / SystemJS 转换 / env 标记替换）、`detectPolyfills`、`resolveSwcMinifyOptions` |
| `polyfills.ts` | `buildPolyfillChunk`（core-js + SystemJS IIFE 或 modern ESM polyfill）、`buildGlobalHelperRegistry`（Farm global helper） |
| `html.ts` | `createLegacyHtmlTags`、`serializeLegacyTags`、`createModernChunkLegacyGuard` |
| `filename.ts` | `-legacy` 文件名生成、`isLegacyChunk` / `isLegacyBundle` |
| `constants.ts` | `PLUGIN_NAME`、默认 targets、HTML id、IIFE 名称、正则等共享常量 |

### 适配器层 `src/adapters/`
| 文件 | 机制 |
| --- | --- |
| `vite.ts` | 对齐官方插件的多插件结构（`:config`、`:mark-legacy-output`、`:generate-polyfill-chunk`、`:post-process`）；后三个均 `apply: 'build'` |
| `shared.ts` | `deriveLegacyAssets`、`rewriteChunkReferences`、`injectLegacyHtmlTags`，供 rollup/rolldown/esbuild/farm 复用 |
| `rollup.ts` / `rolldown.ts` | `generateBundle` 派生 legacy 产物；Rolldown 需在 `renderChunk` 捕获原始源码并用 `preliminaryFileName` 解析哈希占位符，HTML 资产用 delete + `emitFile` 重发射（`OutputChunk.code` 只读） |
| `compiler.ts` | webpack/rspack 共用，挂 `thisCompilation` + `processAssets` 两阶段（生成 legacy 资产、重写 HTML） |
| `esbuild.ts` | `setup` 强制 `write = false`、`metafile = true`、define `import.meta.env.LEGACY`；`onEnd` 派生产物、重建 `result.outputFiles`，按原 `write` 设置自行写盘 |
| `farm.ts` | `finalizeResources` 派生 `-legacy` 资源，`transformHtml` 注入 `type="module"` 与 `nomodule` 标签；`helperMode: 'global'` |

### 配置与测试
- `src/options.ts` / `src/types.ts` / `src/snippets.ts`：选项解析、类型、内联脚本片段与 `cspHashes`。
- `tsdown.config.ts`：`entry: ['src/*.ts']`、`dts: true`、`clean: true`、`fixedExtension: false`、`deps.neverBundle`（框架与 SWC/esbuild/unplugin 均不打包）。
- `test/*.test.ts`：11 个文件覆盖 options、html、swc、vite、rollup、rolldown、compiler(rspack/webpack)、rsbuild、esbuild、farm 与真实 Chrome 浏览器回归。
- `playground/*`：每个公开出口都有完整 TS 示例；`playground/regression`、`playground/regression-next` 是浏览器回归夹具。

## 4. 必须维持的关键约束

1. **公开参数对齐 `@vitejs/plugin-legacy`**：10 个参数及默认值不变（`targets`、`modernTargets`、`polyfills`、`additionalLegacyPolyfills`、`additionalModernPolyfills`、`modernPolyfills`、`renderLegacyChunks`、`renderModernChunks`、`externalSystemJS`、`assumptions`）。不要新增与官方不同的公开选项。
2. **`@swc/helpers` 必须内联进每个 legacy chunk**：swc-next 固定外部化 helper，SystemJS 模式采用三段流程（swc-next `module: 'preserve'` → 静态内联 `@swc/helpers/*` → swc-next `module: 'systemjs'`）。静态内联来自构建期脚本 `scripts/generate-helpers.ts` 预打包生成的 `src/core/swc-helpers.generated.ts`（`pnpm build:helpers` 在 `pnpm build` 前自动执行，产物已提交）；仅对未知 helper 名或非标准 import 形态回退到 esbuild 整块打包。绝不要把 `@swc/helpers/_/*` 作为裸模块名写进 `System.register` 依赖数组或注册成命名 SystemJS 模块（裸标识符解析失败）。
3. **SystemJS 输出不包外层 IIFE**：helper 与用户变量都在 `System.register` 的 `declare` 回调内，顶层只有 `System.register(...)`；仅非 SystemJS 的 script 格式（Farm）保留外层 IIFE 做作用域隔离。
4. **swc-next 解析模式**：对 `.js` 文件名必须显式传 `parser: { sourceType: 'module', lang: 'js' }`，否则按 script 解析并输出 CJS `require`，导致无法包成 `System.register` 且残留原生 `import()`。
5. **ES5 安全**：legacy polyfill chunk 与 global helper registry 的 esbuild `target` 必须为 `'es5'`；ES5 浏览器目标（如 IE11）走 `@swc/core` 回退分支。
6. **Farm 资源可写性**：`finalizeResources` 中 native resource 对象直接改 `bytes` 不落盘，必须 `JSON.parse(JSON.stringify())` 克隆为纯对象替换；新增资源需完整字段（含 `nameHash`、`emitted`、`origin`、`specialPlaceholders`）。HTML 注入放 `transformHtml`。
7. **CSP 片段稳定性**：`src/snippets.ts` 中 `safari10NoModuleFix`、`systemJSInlineCode`、`detectModernBrowserCode`、`dynamicFallbackInlineCode` 字符串被 `cspHashes` 按内容做 SHA-256，改动内容会破坏 CSP hash 稳定性，除非同步更新对外 `cspHashes` 约定。
8. **依赖边界**：`dependencies`（11 个）全部为运行时直接引用，含必需的 `esbuild`（polyfill 打包、helper 内联、legacy 压缩）；不得把 `esbuild` 再同时声明为 peer。框架与 `@swc/core` 放 optional `peerDependencies`，不要加入 `dependencies`。`devDependencies` 不进入消费端。
9. **构建产物命名**：`tsdown.config.ts` 的 `fixedExtension: false` 不能改（否则输出 `.mjs/.d.mts` 与 `exports` 的 `./dist/*.js` 不匹配）。修改 `exports` 时同步 `src/*.ts` 入口与 `tsdown.config.ts`。
10. **源码语言**：`scripts/`、`playground/` 与 `test/` 下保持纯 TypeScript，不新增 `.js`/`.mjs`/`.cjs` 源码（脚本由 Node ≥22 直接运行 `.ts`）。Rspack 测试用 `builtin:swc-loader`，Webpack 测试用 `experiments.typescript: true` + 规则 `resolve: { fullySpecified: false }`。

## 5. 已知限制

- 不支持 library mode（Vite 适配器 `configResolved` 抛错）；不支持 `worker.plugins`（仅告警）。
- Astro / Nuxt 等元框架不执行 Vite `transformIndexHtml`，因此不提供 `./astro`、`./nuxt` 出口；`unplugin@3.8` 也无这两个框架。
- `./esbuild` 仅处理 `format: 'esm'`；`./rolldown` 遇到非 ESM 输出会 warn 并跳过。
- `externalSystemJS: true` 时由消费端自行提供 SystemJS 运行时。

## 6. 改完代码后的验证清单

```bash
pnpm run typecheck && pnpm run build && pnpm test
```

- 如改动涉及某框架适配器，额外实际跑一次对应 `playground/<framework>` 构建检查产物（含 `-legacy` chunk、polyfill、HTML 标签）。
- 如改动涉及 `src/snippets.ts` 或 HTML 标签，必须跑 `test/browser.test.ts` 的真实 Chrome 回归。
- 如改动涉及 `package.json`，跑 `pnpm install` 同步 `pnpm-lock.yaml`，并复查 `dependencies` / `peerDependencies` 边界。
- 清理测试遗留的 `playground/*/dist*` 目录（`.gitignore` 已忽略，但保持工作区整洁）。
