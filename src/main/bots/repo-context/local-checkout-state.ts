// What a local checkout holds right now: its branch and how much uncommitted or stashed work sits in
// it. Read-only and bounded; it reads no file contents, remote URLs or config values.
import { runProcess } from '@knotport/process-host'
import type { Repo } from '../../../shared/repository/repo-types'
import { isGitRepoKind } from '../../../shared/repository/repo-kind'
import { isRepoOnCatalogHost } from '../../../shared/execution-host/execution-host'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'

export type LocalCheckoutState = {
  /** Null on a detached HEAD. */
  currentBranch: string | null
  /** The commit checked out, shortened; null before the first commit. */
  head: string | null
  /** Changed files, untracked ones included (an untracked folder counts once). */
  uncommitted: number
  stashes: number
  /** Against the branch's upstream, as last fetched; null without one. */
  upstream: { name: string; ahead: number; behind: number } | null
}

const STATUS_ARGS = [
  '--no-optional-locks',
  'status',
  '--porcelain=v2',
  '--branch',
  '--show-stash',
  '--untracked-files=normal'
]

/** Reads `git status --porcelain=v2 --branch --show-stash`. */
export function parseCheckoutStatus(output: string): LocalCheckoutState {
  let currentBranch: string | null = null
  let head: string | null = null
  let upstream: string | null = null
  let ahead = 0
  let behind = 0
  let stashes = 0
  let uncommitted = 0
  for (const line of output.split('\n')) {
    const [, name, value = ''] = /^# (\S+) (.*)$/.exec(line) ?? []
    if (name === 'branch.head') {
      currentBranch = value === '(detached)' ? null : value
    } else if (name === 'branch.oid') {
      head = value === '(initial)' ? null : value.slice(0, 9)
    } else if (name === 'branch.upstream') {
      upstream = value
    } else if (name === 'branch.ab') {
      const counts = /^\+(\d+) -(\d+)$/.exec(value)
      ahead = Number(counts?.[1] ?? 0)
      behind = Number(counts?.[2] ?? 0)
    } else if (name === 'stash') {
      stashes = Number(value) || 0
    } else if (/^[12u?] /.test(line)) {
      uncommitted += 1
    }
  }
  return {
    currentBranch,
    head,
    uncommitted,
    stashes,
    upstream: upstream ? { name: upstream, ahead, behind } : null
  }
}

/** Null when git cannot say in time (a missing folder, a huge tree on a slow disk). */
export async function readLocalCheckoutState(
  path: string,
  timeoutMs: number
): Promise<LocalCheckoutState | null> {
  // A caller inside a git hook would otherwise point git at its own repository.
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env
  try {
    const result = await runProcess({
      program: 'git',
      args: STATUS_ARGS,
      cwd: path,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeoutMs
    })
    return result.code === 0 ? parseCheckoutStatus(result.stdout) : null
  } catch {
    return null
  }
}

/** Git projects whose files are on this computer; another host's paths mean nothing here. */
export function localGitRepos<
  T extends Pick<Repo, 'kind' | 'connectionId' | 'executionHostId' | 'hiddenAt'>
>(repos: readonly T[]): T[] {
  return repos.filter(
    (repo) => isGitRepoKind(repo) && isRepoOnCatalogHost(repo) && repo.hiddenAt === undefined
  )
}

/** `on gateway/public-relay, 2 uncommitted, 1 stash`. */
export function describeCheckoutState(state: LocalCheckoutState | null): string {
  if (!state) {
    return 'state not read'
  }
  const { currentBranch, head, uncommitted, stashes, upstream } = state
  return [
    currentBranch
      ? `on ${inlineUntrusted(currentBranch)}`
      : `detached at ${head ?? 'no commit yet'}`,
    uncommitted > 0 ? `${uncommitted} uncommitted` : 'clean',
    ...(stashes > 0 ? [`${stashes} ${stashes === 1 ? 'stash' : 'stashes'}`] : []),
    ...(upstream && (upstream.ahead > 0 || upstream.behind > 0)
      ? [`${upstream.ahead} ahead, ${upstream.behind} behind ${inlineUntrusted(upstream.name)}`]
      : [])
  ].join(', ')
}
