import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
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

it.skipIf(process.platform !== 'darwin')('checks the staged resource telemetry capability', () => {
  const root = mkdtempSync(join(tmpdir(), 'packaged-resources-'))
  try {
    const bin = join(root, 'bin')
    mkdirSync(bin)
    for (const [name] of [...runtime.nativeRuntimeFiles('darwin'), ['knotport']]) {
      writeFileSync(join(bin, name), '', { mode: 0o755 })
    }
    const daemon = join(bin, 'knotportd-rs')
    const verify = () =>
      runtime.verifyPackagedNativeRuntime(root, 'darwin', { verifySignature: false })
    writeFileSync(daemon, '#!/bin/sh\necho \'{"v":1}\'\n')
    expect(verify).toThrow(/lacks resource telemetry/)
    writeFileSync(
      daemon,
      '#!/bin/sh\n[ "$*" = "resources --capabilities" ] || exit 1\necho \'{"v":1,"resourceTelemetry":"supported"}\'\n'
    )
    expect(verify()).toContain(realpathSync(daemon))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
