import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  ensureRemoteKnotportdNodeRuntime,
  remoteNodeRuntimeDir
} from './knotportd-remote-node-runtime'
import { createLocalKnotportdHostTransport } from './knotportd-local-host-transport'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

it.runIf(process.platform === 'linux')(
  'promotes a bundled Node runtime and checks its digest and version on reuse',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'knotport-bundled-node-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const executable = join(root, 'bundled-node')
    const body = '#!/bin/sh\necho v24.99.1\n'
    writeFileSync(executable, body, { mode: 0o755 })
    const options = {
      conn: createLocalKnotportdHostTransport(),
      host: getRemoteHostPlatform('linux-x64'),
      slotDir: join(root, 'knotportd-0.1.0+111111111111'),
      target: 'linux-x64-glibc',
      archivePath: () => Promise.reject(new Error('unexpected archive acquisition')),
      bundledNodeExecutablePath: executable,
      expectedNodeSha256: createHash('sha256').update(body).digest('hex'),
      expectedNodeVersion: '24.99.1'
    } as const
    await expect(ensureRemoteKnotportdNodeRuntime(options)).resolves.toMatchObject({
      transfer: 'uploaded'
    })
    await expect(ensureRemoteKnotportdNodeRuntime(options)).resolves.toMatchObject({
      transfer: 'cached'
    })
    await expect(
      ensureRemoteKnotportdNodeRuntime({ ...options, expectedNodeVersion: '24.99.2' })
    ).rejects.toThrow()
    await expect(
      ensureRemoteKnotportdNodeRuntime({ ...options, expectedNodeSha256: 'f'.repeat(64) })
    ).rejects.toThrow('KNOTPORT_NODE_RUNTIME_HASH_MISMATCH')
    expect(
      existsSync(
        remoteNodeRuntimeDir(options.host, options.slotDir, options.target, 'f'.repeat(64))
      )
    ).toBe(false)
  }
)
