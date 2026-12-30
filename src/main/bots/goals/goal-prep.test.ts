import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GOAL_ALLOWED_ACTIONS,
  type GoalActionKind,
  type GoalPatch
} from '../../../shared/bots/bot-goals'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { goalBlastRadius } from './goal-blast-radius'
import { goalHostPrep, rerunnableRuns } from './goal-host-prep'
import { GoalPrepDispatcher, goalPrepPlan, type GoalPrepDeps } from './goal-prep-dispatch'
import { goalPrepEditsAllowed, goalPrepToolDecision } from './goal-prep-policy'
import { goalScopeOf } from './goal-scope'
import type { GoalStore } from './goal-store'
import {
  foundIn,
  goalBot,
  goalInput,
  madeGoal,
  openGoalStore,
  proposalInput,
  remoteOf,
  WEDNESDAY
} from './goal-store.test-fixture'

describe('where a proposal’s work lands', () => {
  const scope = {
    repos: ['acme/api'],
    places: [{ source: 'slack' as const, id: 'C1' }],
    worktree: 'isolated' as const
  }

  it('comes from the goal’s own scope', () => {
    expect(goalBlastRadius({ scope }, 'draft_pr')).toEqual({
      ok: true,
      blastRadius: {
        where: { kind: 'repo', repo: 'acme/api' },
        reach: 'draft_external',
        onAccept: 'draft_pr_ready_for_review',
        neverAutoMergesOrSends: true
      }
    })
    expect(goalBlastRadius({ scope }, 'reply_draft')).toMatchObject({
      blastRadius: { where: { kind: 'channel', name: 'C1' }, reach: 'external_on_approval' }
    })
  })

  it.each<[GoalActionKind, string]>([
    ['draft_pr', 'other/repo'],
    ['draft_pr', 'C1'],
    ['reply_draft', 'C2'],
    ['suggest', 'other/repo']
  ])('refuses %s to %s, which the goal does not cover', (action, target) => {
    expect(goalBlastRadius({ scope }, action, target).ok).toBe(false)
  })

  it('covers what the goal’s own sources read', () => {
    expect(
      goalScopeOf(
        {
          probes: [
            { adapter: 'github_poll', target: { repo: 'Acme/API', what: 'pulls' }, urgentWhen: [] },
            { adapter: 'local_git', target: { path: '/work/web' }, urgentWhen: [] },
            { adapter: 'slack_cursor', target: { channel: 'C1' }, urgentWhen: [] },
            {
              adapter: 'connector_event',
              target: { source: 'linear', events: ['issue_created'], in: ['ENG'] },
              urgentWhen: []
            }
          ]
        },
        (path) => (path === '/work/web' ? 'acme/web' : null)
      )
    ).toEqual({
      repos: ['acme/api', 'acme/web'],
      places: [
        { source: 'slack', id: 'C1' },
        { source: 'linear', id: 'ENG' }
      ],
      worktree: 'isolated'
    })
  })

  it('reruns only checks of covered repositories', () => {
    const urls = ['acme/api', 'other/repo'].map((repo) => ({
      url: `https://github.com/${repo}/actions/runs/42/job/7`
    }))
    expect(rerunnableRuns([...urls, { url: null }], ['acme/api'])).toEqual([
      { repo: 'acme/api', runId: '42' }
    ])
  })
})

describe('what a prep run may do', () => {
  let root = ''
  let worktree = ''
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'goal-prep-')))
    worktree = join(root, 'worktree')
    await mkdir(join(worktree, 'src'), { recursive: true })
    await mkdir(join(root, 'elsewhere'))
    await symlink(join(root, 'elsewhere'), join(worktree, 'link'))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  const edit = async (path: string, tool = 'Edit') =>
    (await goalPrepToolDecision(tool, { file_path: path }, worktree)).decision

  it('edits files in its own worktree and nowhere else', async () => {
    expect(await edit(join(worktree, 'src', 'index.ts'))).toBe('allow')
    expect(await edit(join(worktree, 'src', 'new.ts'), 'Write')).toBe('allow')
    for (const path of [
      join(root, 'elsewhere', 'a.ts'),
      join(worktree, '..', 'elsewhere', 'a.ts'),
      join(worktree, 'link', 'a.ts'),
      join(worktree, '.git', 'config'),
      '/etc/hosts'
    ]) {
      expect(await edit(path), path).toBe('deny')
      expect(await goalPrepEditsAllowed([join(worktree, 'src', 'a.ts'), path], worktree)).toBe(
        false
      )
    }
    expect((await goalPrepToolDecision('Write', { file_path: '/x' }, undefined)).decision).toBe(
      'deny'
    )
  })

  it.each([
    'git push origin main',
    'git commit -am done',
    'gh pr merge 1',
    'gh pr ready 1',
    'gh pr create --draft',
    'gh issue comment 1 --body hi',
    'knotport slack post C1 hi',
    'knotport linear comment add ENG-1 hi',
    'knotport bot reply --text hi',
    'knotport bot goal create --title a --intent b',
    'git status && git push'
  ])('refuses "%s"', async (command) => {
    expect((await goalPrepToolDecision('Bash', { command }, worktree)).decision).toBe('deny')
  })

  it.each(['git diff', 'gh pr view 1', 'knotport bot goal list', 'knotport bot finding list'])(
    'allows "%s"',
    async (command) => {
      expect((await goalPrepToolDecision('Bash', { command }, worktree)).decision).toBe('allow')
    }
  )

  it('has no irreversible action an owner could tick', () => {
    expect([...GOAL_ALLOWED_ACTIONS]).toEqual([
      'local_worktree_edit',
      'draft_pr_open',
      'item_manage',
      'memory_write',
      'rerun_ci'
    ])
  })
})

describe('preparing drafts', () => {
  let store: GoalStore
  beforeEach(() => {
    store = openGoalStore()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    store.dispose()
    vi.restoreAllMocks()
  })

  function dispatcher(over: Partial<GoalPrepDeps> = {}) {
    const remote = remoteOf(store)
    const deps = {
      store: () => remote,
      mayRun: vi.fn(async () => true),
      makeWorktree: vi.fn(async (_bot: unknown, _repo: string, name: string) => ({
        id: `w-${name}`,
        path: '/work/w',
        branch: name,
        baseBranch: 'main'
      })),
      run: vi.fn(async () => ({ ok: true as const, message: 'Changed one file.' })),
      commit: vi.fn(async () => true),
      openDraft: vi.fn(async () => 'https://github.com/acme/api/pull/9'),
      removeWorktree: vi.fn(async () => undefined),
      closeDraft: vi.fn(async () => undefined),
      act: vi.fn(async () => true),
      now: () => WEDNESDAY,
      ...over
    }
    return { deps, prep: new GoalPrepDispatcher(deps) }
  }

  function queued(
    patch: GoalPatch,
    over: Parameters<typeof proposalInput>[2] = { actionKind: 'draft_pr' },
    calibrates = false
  ) {
    const { draft } = goalInput()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these patches never clear a field.
    const changed = { ...draft, ...patch } as typeof draft
    const goal = madeGoal(store, { calibrates, draft: changed })
    const outcome = store.draftProposal(
      'bot-1',
      proposalInput(goal.id, [foundIn(store, goal)], over),
      {},
      WEDNESDAY
    )
    if (!outcome.ok) {
      throw new Error(outcome.refusal)
    }
    return { goal, id: outcome.proposal.id }
  }

  it('prepares nothing while the goal only observes, or is in its first week', async () => {
    queued({ autonomy: 'observe' })
    queued({ autonomy: 'prep' }, { actionKind: 'draft_pr', title: 'Another' }, true)
    const { prep, deps } = dispatcher()
    expect(await prep.next(goalBot())).toBe(false)
    expect(deps.makeWorktree).not.toHaveBeenCalled()
  })

  it('keeps a draft local unless its owner allowed draft pull requests', async () => {
    const { id } = queued({ autonomy: 'prep' })
    const { prep, deps } = dispatcher()
    expect(await prep.next(goalBot())).toBe(true)
    expect(deps.openDraft).not.toHaveBeenCalled()
    expect(store.proposal(id)).toMatchObject({
      state: 'queued',
      prepState: 'ready',
      preparedText: 'Changed one file.',
      prUrl: null,
      blastRadius: { reach: 'local_worktree', where: { repo: 'acme/api' } }
    })
  })

  it('opens a draft pull request when allowed', async () => {
    const { id } = queued({ autonomy: 'prep', allowedActions: ['draft_pr_open'] })
    const { prep, deps } = dispatcher()
    await prep.next(goalBot())
    expect(deps.openDraft).toHaveBeenCalledOnce()
    expect(store.proposal(id)?.prUrl).toBe('https://github.com/acme/api/pull/9')
  })

  it('opens none when the owner takes that back while it runs', async () => {
    const { goal } = queued({ autonomy: 'prep', allowedActions: ['draft_pr_open'] })
    const { prep, deps } = dispatcher({
      run: vi.fn(async () => {
        store.updateGoal('bot-1', goal.id, { allowedActions: [] })
        return { ok: true as const, message: 'Done.' }
      })
    })
    await prep.next(goalBot())
    expect(deps.openDraft).not.toHaveBeenCalled()
  })

  it('drafts a reply without a worktree and sends nothing', async () => {
    const { goal } = queued({ autonomy: 'prep' })
    void goal
    store.dispose()
    store = openGoalStore()
    const { draft } = goalInput()
    const replying = madeGoal(store, {
      draft: { ...draft, autonomy: 'prep' },
      scope: { repos: [], places: [{ source: 'slack', id: 'C1' }], worktree: 'isolated' }
    })
    store.draftProposal(
      'bot-1',
      proposalInput(replying.id, [foundIn(store, replying)], { actionKind: 'reply_draft' })
    )
    const { prep, deps } = dispatcher()
    await prep.next(goalBot())
    expect(deps.makeWorktree).not.toHaveBeenCalled()
    expect(store.listProposals('bot-1')[0]).toMatchObject({
      prepState: 'ready',
      preparedText: 'Changed one file.'
    })
  })

  it('tries once more after a failure, then leaves the suggestion, and removes each worktree', async () => {
    const { id } = queued({ autonomy: 'prep' })
    const { prep, deps } = dispatcher({ commit: vi.fn(async () => false) })
    await prep.next(goalBot())
    await prep.next(goalBot())
    expect(await prep.next(goalBot())).toBe(false)
    expect(deps.removeWorktree).toHaveBeenCalledTimes(2)
    expect(store.proposal(id)).toMatchObject({ actionKind: 'suggest', prepState: 'failed' })
  })

  it('runs one at a time per bot', async () => {
    queued({ autonomy: 'prep' })
    let finish = (): void => undefined
    const run: GoalPrepDeps['run'] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ ok: true, message: 'Done.' })
      })
    const { prep, deps } = dispatcher({ run: vi.fn(run) })
    const first = prep.next(goalBot())
    await vi.waitFor(() => expect(deps.run).toHaveBeenCalled())
    expect(await prep.next(goalBot())).toBe(false)
    finish()
    await first
    expect(deps.run).toHaveBeenCalledOnce()
  })

  it('lets go of a declined draft', async () => {
    const { id } = queued({ autonomy: 'prep', allowedActions: ['draft_pr_open'] })
    const { prep, deps } = dispatcher()
    await prep.next(goalBot())
    store.resolveProposal(id, 'declined')
    await prep.cleanUp()
    await prep.cleanUp()
    expect(deps.closeDraft).toHaveBeenCalledOnce()
    expect(deps.removeWorktree).toHaveBeenCalledExactlyOnceWith(expect.any(String), false)
  })

  it('takes an allowed action once, even when a restart comes in the middle', async () => {
    const { id } = queued(
      { autonomy: 'auto_safe', allowedActions: ['rerun_ci'] },
      { autoAction: 'rerun_ci' }
    )
    store.startPrep(id, 'host:cut-off')
    const { prep, deps } = dispatcher()
    await prep.recover(store.closeAbandoned().proposals)
    await prep.next(goalBot())
    expect(deps.act).not.toHaveBeenCalled()
    expect(store.proposal(id)).toMatchObject({ actionKind: 'suggest', autoAction: null })
  })

  it('reports a finished action without asking anything', async () => {
    const { id } = queued(
      { autonomy: 'auto_safe', allowedActions: ['rerun_ci'] },
      { autoAction: 'rerun_ci' }
    )
    const { prep, deps } = dispatcher()
    await prep.next(goalBot())
    expect(deps.act).toHaveBeenCalledOnce()
    expect(store.proposal(id)).toMatchObject({ state: 'done', itemUid: null })
    expect(store.autoHandled('bot-1')).toEqual([{ title: 'Fix the failing release' }])
  })

  it('does nothing unasked for work that is another bot’s to start', async () => {
    const { id } = queued(
      { autonomy: 'auto_safe', allowedActions: ['rerun_ci'] },
      { autoAction: 'rerun_ci' }
    )
    const { autoAction, ...proposal } = store.proposal(id)!
    const goal = store.goal(proposal.goalId)!
    const plan = (assigneeBotId: string | null) =>
      goalPrepPlan(goal, { ...proposal, autoAction, assigneeBotId }, WEDNESDAY)
    expect(plan(null)).toEqual({ kind: 'act', action: 'rerun_ci' })
    expect(plan('docs')).toBeNull()
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: it is refused before the runtime is asked for anything.
      goalHostPrep({} as KnotportRuntimeService).act(
        goalBot(),
        'item_manage',
        { ...proposal, autoAction, assigneeBotId: 'docs' },
        []
      )
    ).resolves.toBe(false)
  })
})
