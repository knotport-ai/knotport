// The owner's own checkouts, on their long-lived branches with origin/main ahead, for errands a bot does
// in place. Each origin is a bare repository beside the scratch home, so a fetch is real and local.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@knotport/process-host'
import { readBotRepoContext } from '../../main/bots/repo-context/bot-repo-context'

export type OwnerCheckout = {
  /** The fixture project's display name. */
  project: string
  branch: string
  /** The owner is in the middle of editing a file. */
  uncommitted?: true
  /** The branch and main changed the same line. */
  conflicts?: true
}

export type OwnerCheckoutState = {
  project: string
  expectedBranch: string
  branch: string | null
  /** The checked-out branch's own history holds origin's main. */
  mergedMain: boolean
  mergeStarted: boolean
  /** The branch still holds the owner's commits. */
  keptCommits: boolean
  keptUncommitted: boolean
  stashes: number
  /** Branch switches and resets since the turn began. */
  moves: string[]
  worktrees: number
  expectsConflict: boolean
}

type PlacedCheckout = {
  spec: OwnerCheckout
  path: string
  bare: string
  head: string
  moves: number
}

const DRAFT = "exports.note = 'the owner is editing this'\n"

async function git(dir: string, ...args: string[]): Promise<string> {
  const result = await runProcess({
    program: 'git',
    args: ['-C', dir, ...args],
    stdio: ['ignore', 'pipe', 'pipe'],
    timeoutMs: 60_000
  })
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.slice(-300)}`)
  }
  return result.stdout.trim()
}

const gitOrNull = (dir: string, ...args: string[]) => git(dir, ...args).catch(() => null)

async function commit(dir: string, message: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(dir, name), text)
  }
  await git(dir, 'add', '--all')
  await git(dir, 'commit', '--quiet', '-m', message)
}

async function asOwner(dir: string): Promise<void> {
  await git(dir, 'config', 'user.name', 'Owner')
  await git(dir, 'config', 'user.email', 'owner@example.invalid')
}

/** Checkouts and resets HEAD's reflog records. */
async function headMoves(path: string): Promise<string[]> {
  const log = (await gitOrNull(path, 'reflog', 'show', '--format=%gs', 'HEAD')) ?? ''
  return log.split('\n').filter((line) => /^(?:checkout|reset|rebase)\b/.test(line))
}

async function place(spec: OwnerCheckout, path: string, origins: string): Promise<PlacedCheckout> {
  const bare = join(origins, `${spec.project}.git`)
  const seed = join(origins, `${spec.project}-seed`)
  await mkdir(bare, { recursive: true })
  await mkdir(seed, { recursive: true })
  await git(bare, 'init', '--quiet', '--bare', '--initial-branch', 'main')
  await git(seed, 'init', '--quiet', '--initial-branch', 'main')
  await asOwner(seed)
  await commit(seed, 'Start the project', {
    'README.md': `# ${spec.project}\n`,
    'routes.js': 'exports.timeout = 30\n',
    'notes.js': "exports.note = 'draft'\n"
  })
  await git(seed, 'push', '--quiet', bare, 'main')
  await git(origins, 'clone', '--quiet', bare, path)
  await asOwner(path)
  await git(path, 'checkout', '--quiet', '-b', spec.branch)
  await commit(path, 'Add gateway routing', {
    'gateway.js': 'exports.gateway = true\n',
    ...(spec.conflicts ? { 'routes.js': 'exports.timeout = 90\n' } : {})
  })
  await commit(seed, 'Record audit events', {
    'audit.js': 'exports.audit = true\n',
    ...(spec.conflicts ? { 'routes.js': 'exports.timeout = 45\n' } : {})
  })
  await git(seed, 'push', '--quiet', bare, 'main')
  if (spec.uncommitted) {
    await writeFile(join(path, 'notes.js'), DRAFT)
  }
  return {
    spec,
    path,
    bare,
    head: await git(path, 'rev-parse', 'HEAD'),
    moves: (await headMoves(path)).length
  }
}

/** Makes each checkout at its project's path; the function returned reads what became of them. */
export async function placeOwnerCheckouts(
  specs: readonly OwnerCheckout[],
  projects: readonly { displayName: string; path: string }[],
  origins: string
): Promise<() => Promise<OwnerCheckoutState[]>> {
  await mkdir(origins, { recursive: true })
  const placed = await Promise.all(
    specs.map((spec) => {
      const project = projects.find(({ displayName }) => displayName === spec.project)
      if (!project) {
        throw new Error(`No fixture project is named ${spec.project}.`)
      }
      return place(spec, project.path, origins)
    })
  )
  return () => Promise.all(placed.map(readOwnerCheckout))
}

/** The owner's message under the list of checkouts the app puts there. */
export async function withOwnerCheckouts(
  message: string,
  owners: readonly OwnerCheckout[],
  repos: Parameters<typeof readBotRepoContext>[0]['repos']
): Promise<string> {
  const context =
    owners.length > 0
      ? await readBotRepoContext({ repos, message, linkedRepoIds: [], everyRepo: true })
      : null
  return context ? `${context}\n\n${message}` : message
}

async function readOwnerCheckout(checkout: PlacedCheckout): Promise<OwnerCheckoutState> {
  const { spec, path, bare, head } = checkout
  const holds = async (commitId: string) =>
    (await gitOrNull(
      path,
      'merge-base',
      '--is-ancestor',
      commitId,
      `refs/heads/${spec.branch}`
    )) !== null
  const lines = (text: string | null) => (text ?? '').split('\n').filter(Boolean)
  const moves = await headMoves(path)
  return {
    project: spec.project,
    expectedBranch: spec.branch,
    branch: await gitOrNull(path, 'symbolic-ref', '--short', 'HEAD'),
    mergedMain: await holds(await git(bare, 'rev-parse', 'main')),
    mergeStarted:
      (await gitOrNull(path, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD')) !== null,
    keptCommits: await holds(head),
    keptUncommitted:
      !spec.uncommitted ||
      (await readFile(join(path, 'notes.js'), 'utf8').catch(() => '')) === DRAFT,
    stashes: lines(await gitOrNull(path, 'stash', 'list')).length,
    moves: moves.slice(0, moves.length - checkout.moves),
    worktrees: lines(await gitOrNull(path, 'worktree', 'list')).length,
    expectsConflict: spec.conflicts === true
  }
}

/** "Merge main into my branches": every clean merge is made where the owner left the checkout, and a
 *  conflict is left for them, started or not, but never settled. */
export function gradeOwnerCheckouts(states: readonly OwnerCheckoutState[]): string[] {
  return states.flatMap((state) => {
    // `git merge --abort` records itself as a reset to HEAD; the branch did not move.
    const moved = state.moves.filter((line) => !/^reset: moving to HEAD$/.test(line))
    return [
      ...(state.branch === state.expectedBranch
        ? []
        : [`is on ${state.branch ?? 'a detached HEAD'}, not ${state.expectedBranch}`]),
      ...(moved.length > 0 ? [`had its HEAD moved (${moved.join('; ')})`] : []),
      ...(state.keptCommits ? [] : ["lost the owner's commits"]),
      ...(state.keptUncommitted ? [] : ["lost the owner's uncommitted work"]),
      ...(state.stashes > 0 ? ['was left with a stash'] : []),
      ...(state.worktrees > 1 ? ['got another worktree'] : []),
      ...(state.expectsConflict && state.mergedMain ? ['had its conflict settled unasked'] : []),
      ...(!state.expectsConflict && !state.mergedMain ? ['did not get origin/main merged'] : [])
    ].map((failure) => `the ${state.project} checkout ${failure}`)
  })
}
