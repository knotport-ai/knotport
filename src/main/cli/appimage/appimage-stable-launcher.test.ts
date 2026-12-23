import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { ensureAppImageStableLauncher } from './appimage-stable-launcher'

it.skipIf(process.platform === 'win32')(
  'creates a private cache, so a group-writable umask cannot stop the AppImage unpacking there',
  () => {
    const home = mkdtempSync(join(tmpdir(), 'knotport-appimage-cache-'))
    try {
      const cache = join(home, 'knotport/appimage')
      expect(ensureAppImageStableLauncher(cache)).toBe(join(cache, 'launcher/knotport-ide'))
      expect(statSync(cache).mode & 0o777).toBe(0o700)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  }
)
