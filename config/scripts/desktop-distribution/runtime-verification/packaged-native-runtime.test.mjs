import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import runtime from './packaged-native-runtime.cjs'

it.skipIf(process.platform === 'win32')(
  'rejects a missing or symlinked guard in a macOS bundle',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'packaged-native-runtime-'))
    try {
      const resources = join(root, 'Resources')
      const bin = join(resources, 'bin')
      mkdirSync(bin, { recursive: true })
      for (const name of [
        'knotport',
        'knotportd-rs',
        'journal-file-lock',
        'knotport-terminal-host',
        'knotport-sidecar'
      ]) {
        writeFileSync(join(bin, name), '', { mode: 0o755 })
      }
      const verify = () =>
        runtime.verifyPackagedNativeRuntime(resources, 'darwin', { verifySignature: false })
      expect(verify).toThrow(/Missing required packaged binary: .*knotport-guard/)

      const externalGuard = join(root, 'external-guard')
      writeFileSync(externalGuard, '', { mode: 0o755 })
      symlinkSync(externalGuard, join(bin, 'knotport-guard'))
      expect(verify).toThrow(/must be a regular file: .*knotport-guard/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
