import { realpathSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as esbuild from 'esbuild'

const projectDir = fileURLToPath(new URL('../../../..', import.meta.url))

// esbuild keeps a whole namespace used as a value: `import { z }` or `z.core` ships ~200 KB of zod locale tables.
const ZOD_LOCALE_TABLE = /[\\/]zod[\\/]v4[\\/]locales[\\/](?!en\.js$)[^\\/]+$/
const ZOD_SPECIFIER = /^zod(?:\/|$)/
const ZOD_PROBE_NAMESPACE = 'knotport-zod-probe'
const VIRTUAL_INPUT = /^[\w-]{2,}:/

function keptInputs(metafile, matches) {
  const kept = Object.values(metafile.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(([input, { bytesInOutput }]) => bytesInOutput > 0 && matches(input))
      .map(([input]) => input)
  )
  return [...new Set(kept)]
}

// The exports through which a file can keep a locale table: whole namespaces, or the tables themselves.
async function localeTableExports(zodPath) {
  return ZOD_LOCALE_TABLE.test(zodPath)
    ? Object.keys(await import(pathToFileURL(zodPath).href)).filter(
        (name) => name !== 'en' && name !== 'default'
      )
    : ['z', 'core', 'locales']
}

// Redeclares those exports, so esbuild attributes them to the probe and not to zod.
async function probeSource(zodPath) {
  const zod = JSON.stringify(zodPath)
  const held = await localeTableExports(zodPath)
  return [
    `import * as zod from ${zod}`,
    `export * from ${zod}`,
    ...held.map((name) => `export const ${name} = zod.${name}`),
    'export default zod.default'
  ].join('\n')
}

// Gives every importing file its own zod entry. Tree shaking then empties the entry of each file that
// imports zod well, and leaves bytes in the entry of each file that keeps a locale table.
const zodProbePlugin = {
  name: ZOD_PROBE_NAMESPACE,
  setup(build) {
    build.onResolve({ filter: ZOD_SPECIFIER }, async ({ path, pluginData, ...from }) => {
      if (pluginData === ZOD_PROBE_NAMESPACE) {
        return undefined
      }
      const zod = await build.resolve(path, {
        kind: from.kind,
        importer: from.importer,
        resolveDir: from.resolveDir,
        pluginData: ZOD_PROBE_NAMESPACE
      })
      return zod.errors.length > 0
        ? { errors: zod.errors }
        : {
            path: `${path} from ${from.importer}`,
            namespace: ZOD_PROBE_NAMESPACE,
            pluginData: zod.path
          }
    })
    build.onLoad(
      { filter: /.*/, namespace: ZOD_PROBE_NAMESPACE },
      async ({ pluginData: zodPath }) => ({
        contents: await probeSource(zodPath),
        loader: 'js',
        resolveDir: dirname(zodPath)
      })
    )
  }
}

// Breadth first from the entry points, so each input's recorded importer lies on a shortest chain.
function importChainFinder(metafile, { entryPoints, absWorkingDir = process.cwd() }) {
  const entries = new Set(
    entryPoints.map((entryPoint) => realpathSync(resolve(absWorkingDir, entryPoint)))
  )
  const importedBy = new Map(
    Object.keys(metafile.inputs)
      .filter((input) => entries.has(resolve(absWorkingDir, input)))
      .map((input) => [input, undefined])
  )
  for (const [input] of importedBy) {
    for (const { path } of metafile.inputs[input]?.imports ?? []) {
      if (!importedBy.has(path)) {
        importedBy.set(path, input)
      }
    }
  }
  return (input) => {
    const chain = []
    for (let step = input; step !== undefined; step = importedBy.get(step)) {
      // A virtual route entry re-exports the file that follows it in the chain.
      if (!VIRTUAL_INPUT.test(step)) {
        chain.unshift(relative(projectDir, resolve(absWorkingDir, step)).split('\\').join('/'))
      }
    }
    return chain
  }
}

/** The import chain, entry first, to each file whose zod import keeps the locale tables. */
export async function findZodLocaleTableImporters(buildOptions) {
  const { metafile } = await esbuild.build({
    ...buildOptions,
    plugins: [zodProbePlugin, ...(buildOptions.plugins ?? [])],
    write: false,
    metafile: true,
    logLevel: 'silent'
  })
  const chainTo = importChainFinder(metafile, buildOptions)
  return keptInputs(metafile, (input) => input.startsWith(`${ZOD_PROBE_NAMESPACE}:`))
    .map(chainTo)
    .sort((left, right) => (left.at(-1) < right.at(-1) ? -1 : 1))
}

/** Fails a build whose page carries zod's locale tables, naming the files that import them. */
export async function assertNoZodLocaleTables(metafile, buildOptions) {
  const leaked = keptInputs(metafile, (input) => ZOD_LOCALE_TABLE.test(input))
  if (leaked.length === 0) {
    return
  }
  const importers = await findZodLocaleTableImporters(buildOptions)
  // Without an importer to name, zod's own modules hold the tables; show how the page reaches one.
  const chains =
    importers.length > 0 ? importers : [importChainFinder(metafile, buildOptions)(leaked[0])]
  throw new Error(
    `[build-mobile-web-app-bundle] ${String(leaked.length)} zod locale tables reached the page through:\n` +
      `${chains.map((chain) => `  ${chain.at(-1)}\n    import chain: ${chain.join(' -> ')}`).join('\n')}\n` +
      "Use `import * as z from 'zod'` there, and import nested namespaces like `z.core` directly"
  )
}
