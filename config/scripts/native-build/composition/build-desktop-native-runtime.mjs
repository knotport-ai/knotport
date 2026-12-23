import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import runtime from '../../desktop-distribution/runtime-verification/packaged-native-runtime.cjs'
import { buildJournalFileLock } from '../build-journal-file-lock.mjs'
import { buildKnotportSidecar } from '../build-knotport-sidecar.mjs'
import { buildKnotportTerminalHost } from '../build-knotport-terminal-host.mjs'
import { buildRustBinary } from '../rust-binary-build.mjs'

const repoRoot = resolve(import.meta.dirname, '../../../..')
const wrapperScript = 'config/scripts/native-build/composition/build-desktop-native-runtime.mjs'

export function buildDesktopNativeRuntime(platform, arch) {
  const builders = {
    'journal-file-lock': buildJournalFileLock,
    'knotport-sidecar': buildKnotportSidecar,
    'knotport-terminal-host': buildKnotportTerminalHost,
    'knotportd-rs': (output, arch, options) =>
      buildRustBinary(
        {
          crateName: 'knotportd-rs',
          extraInputs: ['src/shared/file-watch/workspace-watch-exclusions.json'],
          workspaceDir: 'native',
          dependencies: [
            'native/knotport-fs-watch',
            'native/knotport-git',
            'native/knotport-journal',
            'native/knotport-resource'
          ],
          staticWindowsCrt: true,
          wrapperScript
        },
        output,
        arch,
        options
      ),
    'knotport-guard': (output, arch, options) =>
      buildRustBinary(
        { crateName: 'knotport-guard', crateDir: 'crates/knotport-guard', wrapperScript },
        output,
        arch,
        options
      )
  }
  for (const [name, directory] of runtime.nativeRuntimeFiles(platform, arch)) {
    const build = builders[name.replace(/\.exe$/, '')]
    build(join(repoRoot, directory, name), arch, { platform, glibcFloor: 'desktop' })
  }
}

export function supportsDesktopNativeRuntimeHost(platform, arch) {
  return platform === 'darwin'
    ? arch === 'arm64' || arch === 'x64'
    : platform === 'linux' && arch === 'x64'
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (
    process.argv.length !== 2 ||
    !supportsDesktopNativeRuntimeHost(process.platform, process.arch)
  ) {
    console.error(
      'The desktop runtime command requires a native macOS arm64 or x64 host, or a Linux x64 host.'
    )
    process.exitCode = 1
  } else {
    buildDesktopNativeRuntime(process.platform, process.arch)
  }
}
