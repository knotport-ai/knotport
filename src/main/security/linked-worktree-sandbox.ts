import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

async function pointer(path: string): Promise<string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size <= 0 || stat.size > 4096) {
      return null
    }
    const data = Buffer.alloc(stat.size)
    const { bytesRead } = await file.read(data, 0, data.length, 0)
    return bytesRead === data.length ? data.toString('utf8').trimEnd() : null
  } finally {
    await file.close()
  }
}

/** Git keeps a linked worktree's index and objects outside its checkout. Trust its enrolled repo and Git's reciprocal registration. */
export async function linkedWorktreeSandbox(
  repo: string | undefined,
  cwd: string,
  sandbox: AgentSandboxLaunchOptions | undefined
): Promise<AgentSandboxLaunchOptions | undefined> {
  if (
    (process.platform !== 'darwin' && process.platform !== 'linux') ||
    !repo ||
    !sandbox ||
    sandbox.actsFor !== 'owner' ||
    sandbox.tainted ||
    sandbox.profile === 'confined-chat'
  ) {
    return sandbox
  }
  try {
    const [root, checkout] = await Promise.all([realpath(repo), realpath(cwd)])
    if (root === checkout) {
      return sandbox
    }
    const common = join(root, '.git')
    const gitfile = join(checkout, '.git')
    const link = await pointer(gitfile)
    if (!link?.startsWith('gitdir: ')) {
      return sandbox
    }
    const admin = resolve(checkout, link.slice(8))
    if (dirname(admin) !== join(common, 'worktrees') || (await realpath(admin)) !== admin) {
      return sandbox
    }
    const backlink = await pointer(join(admin, 'gitdir'))
    if (!backlink || resolve(admin, backlink) !== gitfile) {
      return sandbox
    }

    const existing = async (names: string[]) =>
      (
        await Promise.all(
          names.map(async (name) => {
            const path = join(common, name)
            return (await realpath(path).catch(() => null)) === path ? path : null
          })
        )
      ).filter((path): path is string => path !== null)
    const packed = await Promise.all(
      ['packed-refs', 'packed-refs.lock'].map(async (name) => {
        const path = join(common, name)
        const safe = await lstat(path).then(
          (stat) => stat.isFile(),
          (error: NodeJS.ErrnoException) => error.code === 'ENOENT'
        )
        return safe ? path : null
      })
    )
    const [read, write] = await Promise.all([
      existing(['HEAD', 'config', 'packed-refs', 'shallow', 'info', 'refs', 'worktrees']),
      existing(['objects', 'refs/heads', 'logs/refs/heads'])
    ])
    return {
      ...sandbox,
      readableRoots: [...(sandbox.readableRoots ?? []), ...read],
      writableRoots: [
        ...(sandbox.writableRoots ?? []),
        admin,
        ...write,
        ...packed.filter((path): path is string => path !== null)
      ]
    }
  } catch {
    return sandbox
  }
}
