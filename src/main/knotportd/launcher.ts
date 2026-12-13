import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { KNOTPORTD_SERVER_ENTRY_FILENAME } from '../../shared/remote-runtime/knotportd-distribution/knotportd-artifacts'
import {
  assertKnotportdServerRuntime,
  handoffToBundledKnotportd
} from './runtime-launch/knotportd-bundled-runtime'
import { KNOTPORTD_EXIT_CONFIGURATION } from './serve-startup/knotportd-configuration-exit'
import { enableManagedKnotportdCompileCache } from './runtime-launch/knotportd-compile-cache'

declare const KNOTPORTD_SERVER_SHA256: string

let loadServer: (() => void) | undefined

try {
  if (!handoffToBundledKnotportd()) {
    assertKnotportdServerRuntime()
    const entry = realpathSync(process.argv[1] ?? __filename)
    const server = join(dirname(entry), KNOTPORTD_SERVER_ENTRY_FILENAME)
    if (
      createHash('sha256').update(readFileSync(server)).digest('hex') !== KNOTPORTD_SERVER_SHA256
    ) {
      throw new Error('The Knotport server does not match its launcher')
    }
    loadServer = () => {
      enableManagedKnotportdCompileCache(dirname(entry))
      createRequire(entry)(server)
    }
  }
} catch (error) {
  console.error('knotportd: failed to launch:', error)
  process.exit(KNOTPORTD_EXIT_CONFIGURATION)
}

loadServer?.()
