// The boundary check reads what each file imports itself. Here everything the renderer, the preload
// scripts and the CLI reach through other files is followed as well: the CLI shares hundreds of files
// with the main process.
import { globSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'
import { EVENTS_FOLDER, V2_PACKAGE } from './check-mcp-client-boundary.mjs'

const ROOT = resolve(import.meta.dirname, '../../../..')
const NOT_ENTRIES = ['**/*.test.ts', '**/*.d.ts', '**/*fixture*']
// The renderer reaches over 15,000 files, which takes a slow CI runner more than a minute.
const TIMEOUT_MS = 300_000

const filesOf = (pattern) => globSync(pattern, { cwd: ROOT, exclude: NOT_ENTRIES })

/** Every file and package reached from the entries, loaded at once or later. */
async function reachedFrom(entryPoints, platform) {
  const { metafile } = await build({
    absWorkingDir: ROOT,
    entryPoints,
    bundle: true,
    write: false,
    metafile: true,
    outdir: 'unused',
    platform,
    format: 'esm',
    // Entries share their code, instead of each holding a copy of it in memory.
    splitting: true,
    packages: 'external',
    tsconfig: 'config/tsconfig.web.json',
    jsx: 'automatic',
    logLevel: 'silent',
    // By type and not in a plugin, which would be called for every file.
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    plugins: [
      {
        name: 'vite-forms',
        setup: ({ onResolve }) => {
          // Vite's own forms: assets, and workers, which are entries of their own here.
          onResolve({ filter: /\?/ }, ({ path }) => ({ path, external: true }))
        }
      }
    ]
  })
  const files = Object.keys(metafile.inputs)
  const packages = Object.values(metafile.inputs).flatMap(({ imports }) =>
    imports.filter(({ external }) => external).map(({ path }) => path)
  )
  return {
    files,
    events: files.filter((file) => file.startsWith(`${EVENTS_FOLDER}/`)),
    clients: packages.filter((name) => V2_PACKAGE.test(name))
  }
}

it.each([
  [
    'renderer',
    'browser',
    () => [
      ...['main', 'popout', 'space', 'web/main'].map((name) => `src/renderer/src/${name}.tsx`),
      ...filesOf('src/renderer/src/**/*{worker,worklet}*.ts')
    ]
  ],
  ['preload', 'node', () => filesOf('src/preload/*.ts')],
  ['CLI', 'node', () => ['src/cli/index.ts', 'src/cli/github-broker-cli.ts']]
])(
  'keeps the event inbox and its client out of the %s',
  async (_name, platform, entries) => {
    const { files, events, clients } = await reachedFrom(entries(), platform)
    expect(files.length).toBeGreaterThan(100)
    expect({ events, clients }).toEqual({ events: [], clients: [] })
  },
  TIMEOUT_MS
)

it(
  'would find both',
  async () => {
    const { events, clients } = await reachedFrom(
      [`${EVENTS_FOLDER}/mcp-events-runtime.ts`],
      'node'
    )
    expect(events).toContain(`${EVENTS_FOLDER}/mcp-event-session.ts`)
    expect(clients).toContain('@modelcontextprotocol/client')
  },
  TIMEOUT_MS
)
