import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { preparedLaunchRoots } from './universal-agent-sandbox-roots'

it.skipIf(process.platform === 'win32')(
  'resolves symlinked launchers without granting their surrounding folders',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'guard-runtime-roots-'))
    try {
      const link = join(root, 'bin', 'knotport')
      const target = join(root, 'installation', 'program')
      await Promise.all([mkdir(dirname(link)), mkdir(dirname(target))])
      await writeFile(target, '', { mode: 0o755 })
      await symlink(target, link)
      await symlink(target, join(dirname(link), 'agent'))
      const roots = await preparedLaunchRoots(
        { KNOTPORT_CLI_COMMAND: link, PATH: dirname(link) },
        ['agent'],
        root
      )
      expect(roots).toContain(await realpath(target))
      expect(roots).toContain(link)
      expect(roots).not.toContain(await realpath(dirname(target)))
      expect(roots).not.toContain(await realpath(root))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
