import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readDefaultHost } from './environment-default-host'

it('reports the default host as unknown, without waiting, when no Knotport runs for the profile', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'knotport-default-host-'))
  vi.stubEnv('KNOTPORT_SESSION_TOOL_TOKEN', undefined)
  try {
    const started = Date.now()
    expect(await readDefaultHost(profile)).toEqual({ known: false })
    expect(Date.now() - started).toBeLessThan(4_000)
  } finally {
    vi.unstubAllEnvs()
    rmSync(profile, { recursive: true, force: true })
  }
})
