import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(rootDir, 'packages', 'orca-plugin')
const distDir = path.join(pluginDir, 'dist')
const bundledExpertsDir = path.join(pluginDir, 'experts')
const rootExpertsDir = path.join(rootDir, 'experts')
const coreDistEntry = path.join(rootDir, 'packages', 'core', 'dist', 'index.js')

try {
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/s', '/c', 'orca', 'plugin', 'types', pluginDir], {
      stdio: 'inherit'
    })
  } else {
    execFileSync('orca', ['plugin', 'types', pluginDir], {
      stdio: 'inherit'
    })
  }
} catch (error) {
  console.warn('Warning: failed to refresh .orca/types via orca CLI:', error)
}

await mkdir(distDir, { recursive: true })

await build({
  entryPoints: [path.join(pluginDir, 'worker-src', 'worker.ts')],
  outfile: path.join(distDir, 'worker.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  packages: 'bundle',
  external: ['node:*'],
  conditions: ['module', 'import', 'node'],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"
  },
  alias: {
    '@prompt-optimizer/core': coreDistEntry
  },
  nodePaths: [
    path.join(rootDir, 'packages', 'core', 'node_modules'),
    path.join(rootDir, 'node_modules')
  ],
  sourcemap: false,
  logLevel: 'info'
})

await writeFile(
  path.join(distDir, 'worker.d.mts'),
  [
    "import type { Activate } from 'orca/worker'",
    'declare const activate: Activate',
    'export default activate',
    'export declare function deactivate(): void',
    ''
  ].join('\n'),
  'utf8'
)

await rm(bundledExpertsDir, { recursive: true, force: true })
await cp(rootExpertsDir, bundledExpertsDir, { recursive: true })

console.log('Built packages/orca-plugin/dist/worker.mjs and synced experts/.')
