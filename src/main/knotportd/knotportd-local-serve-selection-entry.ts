// The bundled command runtime prints one KNOTPORT_SERVE_RUNTIME selection; diagnostics use stderr.
import { basename, dirname, join } from 'node:path'
import process from 'node:process'
import {
  formatServeRuntimeSelection,
  KNOTPORTD_LOCAL_SERVE_SELECTION_FLAGS as FLAGS
} from '../../shared/remote-runtime/serve-supervisor/knotportd-local-serve-selection'
import { selectServeRuntime } from './serve-startup/knotportd-local-serve-selection'
import { pruneDesktopKnotportdArtifactCache } from './artifact-slots/knotportd-artifact-cache-retention'
import { findAppImageNodeRuntime } from '../node-runtime/appimage-bundled-node-runtime'

function flagValue(argv: readonly string[], flag: string): string | null {
  const index = argv.indexOf(flag)
  return index === -1 ? null : (argv[index + 1] ?? null)
}

async function run(argv: readonly string[]): Promise<void> {
  const userDataPath = flagValue(argv, FLAGS.userData)
  const appRoot = flagValue(argv, FLAGS.appRoot)
  if (!userDataPath || !appRoot) {
    throw new Error(`${FLAGS.userData} and ${FLAGS.appRoot} are required`)
  }
  const resourcesPath =
    process.resourcesPath ??
    (basename(appRoot) === 'app.asar.unpacked' ? dirname(appRoot) : undefined)
  const selection = await selectServeRuntime({
    env: process.env,
    platform: process.platform,
    userDataPath,
    templateDirs: [
      ...(resourcesPath ? [join(resourcesPath, 'knotportd-template')] : []),
      join(appRoot, 'out', 'knotportd-template')
    ],
    bundledNodeRuntime: findAppImageNodeRuntime(resourcesPath)
  })
  // knotportd skips desktop startup, so bound the slot cache here too.
  await pruneDesktopKnotportdArtifactCache(
    userDataPath,
    selection.kind === 'knotportd' ? [selection.version] : []
  ).catch(() => [])
  process.stdout.write(`${formatServeRuntimeSelection(selection)}\n`, () => process.exit(0))
}

run(process.argv.slice(2)).catch((error: unknown) => {
  // Selection failure falls back to Electron rather than failing knotport serve.
  const reason = `knotportd selection failed: ${error instanceof Error ? error.message : String(error)}`
  process.stdout.write(`${formatServeRuntimeSelection({ kind: 'electron', reason })}\n`, () =>
    process.exit(0)
  )
})
