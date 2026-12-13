import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { classifyStandaloneKnotportdInstall } from './knotportd-remote-updater-eligibility'

const roots: string[] = []
afterEach(async () => {
  while (roots.length > 0) {
    await rm(roots.pop()!, { recursive: true, force: true })
  }
})

async function basePackage(versionFile: string): Promise<{ installRoot: string; data: string }> {
  const root = await mkdtemp(join(tmpdir(), 'knotportd-eligibility-'))
  roots.push(root)
  await mkdir(join(root, 'knotport-server', 'bin'), { recursive: true })
  await mkdir(join(root, 'knotport-server', 'knotportd'))
  await writeFile(join(root, 'knotport-server', 'bin', 'knotport-ide'), '#!/bin/sh\n')
  await writeFile(join(root, 'knotport-server', 'VERSION'), versionFile)
  return { installRoot: join(root, 'knotport-server', 'knotportd'), data: join(root, 'data') }
}

describe('classifyStandaloneKnotportdInstall', () => {
  const identity = 'knotport 1.4.300\nknotportd 0.1.0+aaaaaaaaaaaa\ntarget linux-x64-glibc\n'

  it('tells a Node package, a Bun package and an unreadable manifest apart', async () => {
    const node = await basePackage(`${identity}node 24.1.0\n`)
    const bun = await basePackage(`${identity}runtime standalone-bun\n`)
    const invalid = await basePackage(`${identity}runtime something-else\n`)

    await expect(classifyStandaloneKnotportdInstall(node.installRoot, node.data)).resolves.toBe(
      'node-tarball'
    )
    await expect(classifyStandaloneKnotportdInstall(bun.installRoot, bun.data)).resolves.toBe(
      'standalone-bun'
    )
    await expect(
      classifyStandaloneKnotportdInstall(invalid.installRoot, invalid.data)
    ).resolves.toBe('none')
  })

  it('recognizes a slot only once this profile has activated or journaled it', async () => {
    const { data } = await basePackage(identity)
    const slot = join(data, '.knotport-remote', 'knotportd-0.1.0+bbbbbbbbbbbb')
    await mkdir(slot, { recursive: true })

    await expect(classifyStandaloneKnotportdInstall(slot, data)).resolves.toBe('none')
    await writeFile(join(data, '.knotport-remote', 'knotportd-active.json'), '{}')
    await expect(classifyStandaloneKnotportdInstall(slot, data)).resolves.toBe('activated-slot')

    // The server sees its own root with links resolved while the data root keeps its configured spelling.
    const alias = join(data, '..', 'data-alias')
    await symlink(data, alias, 'junction')
    await expect(classifyStandaloneKnotportdInstall(await realpath(slot), alias)).resolves.toBe(
      'activated-slot'
    )
  })
})
