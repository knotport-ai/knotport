// What Knotport itself does around a goal's draft: its worktree, its commit, its draft pull request,
// and the few reversible actions an owner may allow unasked. No model reaches any of these.
import type { GoalFinding } from '../../../shared/bots/bot-goals'
import type { Bot } from '../../../shared/bot-types'
import { containsSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import type { Repo } from '../../../shared/repository/repo-types'
import { ghExecFileAsync } from '../../git/command-runner/hosted-cli/gh-exec-file'
import { gitExecFileAsync } from '../../git/command-runner/git-exec-file'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeFolder } from '../bot-home'
import type { GoalHostAction, GoalPrepDeps, GoalWorktree } from './goal-prep-dispatch'
import { addPlannedItem } from './goal-proposal-item'
import type { StoredGoalProposal } from './goal-proposal-row'

const DIFF_CHARS = 20 * 1024 * 1024
/** The commit is Knotport's, so no hook of the repository runs in it. */
const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

/** `owner/repo` of a repository added to Knotport, when it is on github.com. */
export function githubNameOf(repo: Pick<Repo, 'gitRemoteIdentity'>): string | null {
  const key = repo.gitRemoteIdentity?.canonicalKey.toLowerCase() ?? ''
  return /^github\.com\/([a-z0-9._-]+\/[a-z0-9._-]+)$/.exec(key)?.[1] ?? null
}

/** The Actions runs these findings link to in repositories the goal covers. */
export function rerunnableRuns(
  evidence: readonly Pick<GoalFinding, 'url'>[],
  repos: readonly string[]
): { repo: string; runId: string }[] {
  const runs = new Map<string, { repo: string; runId: string }>()
  for (const { url } of evidence) {
    const [, repo, runId] =
      /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:[/?#]|$)/.exec(
        url ?? ''
      ) ?? []
    if (repo && runId && repos.includes(repo.toLowerCase())) {
      runs.set(`${repo}/${runId}`, { repo, runId })
    }
  }
  return [...runs.values()]
}

export async function commitGoalDraft(worktree: GoalWorktree, title: string): Promise<boolean> {
  const git = (args: string[]) => gitExecFileAsync(args, { cwd: worktree.path })
  await git(['add', '--all'])
  const staged = await git(['diff', '--cached', '--name-only'])
  if (!staged.stdout.trim()) {
    return false
  }
  await git([...NO_HOOKS, 'commit', '--no-verify', '-m', title])
  return true
}

async function openGoalDraft(
  runtime: KnotportRuntimeService,
  worktree: GoalWorktree,
  repo: string,
  draft: { title: string; body: string }
): Promise<string | null> {
  const local = runtime.listRepos().find((entry) => githubNameOf(entry) === repo)
  const git = (args: string[], maxBuffer?: number) =>
    gitExecFileAsync(args, { cwd: worktree.path, ...(maxBuffer ? { maxBuffer } : {}) })
  const { stdout: diff } = await git(['show', '--format=%B', '--no-ext-diff', 'HEAD'], DIFF_CHARS)
  if (!local || containsSecretLike(diff) || containsSecretLike(`${draft.title}\n${draft.body}`)) {
    return null
  }
  // Its own new branch and no other; without force, so an existing one is never overwritten.
  await git([
    ...NO_HOOKS,
    'push',
    '--no-verify',
    local.gitRemoteIdentity?.remoteName ?? 'origin',
    `HEAD:refs/heads/${worktree.branch}`
  ])
  const opened = await runtime.createHostedReview({
    repoSelector: `id:${local.id}`,
    worktreeSelector: `id:${worktree.id}`,
    provider: 'github',
    base: worktree.baseBranch,
    head: worktree.branch,
    ...draft,
    draft: true
  })
  return opened.ok ? opened.url : null
}

async function runHostAction(
  runtime: KnotportRuntimeService,
  bot: Bot,
  action: GoalHostAction,
  proposal: StoredGoalProposal,
  evidence: readonly GoalFinding[]
): Promise<boolean> {
  if (proposal.assigneeBotId !== null) {
    return false
  }
  if (action === 'item_manage') {
    await addPlannedItem(runtime, bot, { title: proposal.title, description: proposal.ask })
    return true
  }
  if (action === 'memory_write') {
    await runtime.bots.memory.add(
      bot.id,
      botHomeFolder(bot),
      { text: proposal.ask.slice(0, 1000), kind: 'fact', scope: `goal:${proposal.goalId}` },
      { authority: 'bot', source: 'goal' }
    )
    return true
  }
  const goal = await runtime.goals.goal(proposal.goalId)
  const runs = rerunnableRuns(evidence, goal?.scope.repos ?? [])
  for (const { repo, runId } of runs) {
    await ghExecFileAsync(
      ['api', '-X', 'POST', `repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`],
      { env: { ...process.env, GH_PROMPT_DISABLED: '1' } }
    )
  }
  return runs.length > 0
}

export function goalHostPrep(
  runtime: KnotportRuntimeService
): Pick<
  GoalPrepDeps,
  'makeWorktree' | 'commit' | 'openDraft' | 'removeWorktree' | 'closeDraft' | 'act'
> {
  return {
    makeWorktree: async (bot, repo, name) => {
      const local = runtime.listRepos().find((entry) => githubNameOf(entry) === repo)
      if (!local) {
        throw new Error('that repository is not in Knotport on this computer')
      }
      const { worktree } = await runtime.createManagedWorktree({
        repoSelector: `id:${local.id}`,
        name,
        createdWithAgent: bot.agent,
        runHooks: false,
        setupDecision: 'skip',
        activate: false,
        lineage: { noParent: true }
      })
      const branch = worktree.branch.replace(/^refs\/heads\//, '')
      const base = (worktree.baseRef ?? local.worktreeBaseRef ?? 'main').replace(
        /^refs\/(?:heads|remotes)\//,
        ''
      )
      const remote = `${local.gitRemoteIdentity?.remoteName ?? 'origin'}/`
      return {
        id: worktree.id,
        path: worktree.path,
        branch,
        baseBranch: base.startsWith(remote) ? base.slice(remote.length) : base
      }
    },
    commit: commitGoalDraft,
    openDraft: (worktree, repo, draft) => openGoalDraft(runtime, worktree, repo, draft),
    removeWorktree: async (worktreeId, force) => {
      await runtime.removeManagedWorktree(`id:${worktreeId}`, { force, runHooks: false })
    },
    closeDraft: async (prUrl) => {
      const [, repo, number] =
        /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/.exec(prUrl) ?? []
      if (repo && number) {
        await ghExecFileAsync(
          ['api', '-X', 'PATCH', `repos/${repo}/pulls/${number}`, '-f', 'state=closed'],
          { env: { ...process.env, GH_PROMPT_DISABLED: '1' } }
        )
      }
    },
    act: (bot, action, proposal, evidence) =>
      runHostAction(runtime, bot, action, proposal, evidence)
  }
}
