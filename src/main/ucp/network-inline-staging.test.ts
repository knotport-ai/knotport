import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { networkStagingDir, stageInlineNetworkContent } from './network-inline-staging'

describe('stageInlineNetworkContent', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'ucp-staging-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('stages under the app data folder, never the working directory', async () => {
    const dir = networkStagingDir(root)
    expect(dir).toBe(join(root, 'ucp-network-staging'))
    const path = await stageInlineNetworkContent(dir, 'menu', '# Menu')
    expect(dirname(path)).toBe(dir)
    expect(path.startsWith(process.cwd())).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('# Menu')
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it('never reuses a file and never lets a slug leave the folder', async () => {
    const dir = networkStagingDir(root)
    const first = await stageInlineNetworkContent(dir, 'menu', 'a')
    const second = await stageInlineNetworkContent(dir, 'menu', 'b')
    expect(first).not.toBe(second)
    const escaped = await stageInlineNetworkContent(dir, '../../etc', 'c')
    expect(dirname(escaped)).toBe(dir)
    expect(escaped).toMatch(/resource-[0-9a-f]{8}\.md$/)
  })
})
