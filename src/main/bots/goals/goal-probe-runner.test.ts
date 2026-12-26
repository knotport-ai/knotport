import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GoalProbeAdapterId, GoalProbeInput } from '../../../shared/bots/bot-goal-probes'
import { GoalProbeRunner, probeBackoffMs, type GoalProbeAdapters } from './goal-probe-runner'
import type { GoalStore } from './goal-store'
import { madeGoal, openGoalStore, remoteOf, WEDNESDAY } from './goal-store.test-fixture'
import { githubPollProbe } from './probes/github-poll-probe'
import { groupChatProbe } from './probes/group-chat-probe'
import { itemsProbe } from './probes/items-probe'
import { linearCursorProbe } from './probes/linear-cursor-probe'
import { localGitProbe } from './probes/local-git-probe'
import type { GoalProbeAdapter } from './probes/probe-adapter'
import { slackCursorProbe } from './probes/slack-cursor-probe'
import { connectorEventProbe } from './probes/connector-event-probe'

const MINUTE = 60_000
const iso = (at: number): string => new Date(at).toISOString()

let store: GoalStore
let now = WEDNESDAY
beforeEach(() => {
  now = WEDNESDAY
  store = openGoalStore()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  store.dispose()
  vi.restoreAllMocks()
})

const unused: GoalProbeAdapter = {
  minIntervalMs: MINUTE,
  head: async () => {
    throw new Error('unused')
  },
  poll: async () => {
    throw new Error('unused')
  }
}

function runnerWith(adapters: Partial<Record<GoalProbeAdapterId, GoalProbeAdapter>>) {
  const all: GoalProbeAdapters = {
    connector_event: connectorEventProbe,
    github_poll: unused,
    linear_cursor: unused,
    slack_cursor: unused,
    group_chat: unused,
    local_git: unused,
    items: unused,
    ...adapters
  }
  const remote = remoteOf(store)
  return new GoalProbeRunner({
    store: () => remote,
    adapters: all,
    bots: () => new Set(['bot-1']),
    found: () => undefined,
    now: () => now
  })
}

/** Makes a goal on one probe, as confirming it does. */
async function watch(runner: GoalProbeRunner, probe: GoalProbeInput) {
  const started = await runner.start('bot-1', [probe])
  if (!started.ok) {
    throw new Error(started.refusal)
  }
  return madeGoal(store, { probes: started.probes }, now)
}

const HISTORY = 500
/** Sources holding 500 things from before the goal, and what one new thing adds to each. */
const sources: [GoalProbeInput, () => { adapter: GoalProbeAdapter; add: () => void }][] = [
  [
    { adapter: 'slack_cursor', target: { channel: 'C1' }, urgentWhen: [] },
    () => {
      const messages = Array.from({ length: HISTORY }, (_, index) => ({
        ref: `m${index}`,
        text: 'old',
        at: WEDNESDAY - index * MINUTE
      }))
      return {
        adapter: slackCursorProbe(async () => ({ messages })),
        add: () => messages.push({ ref: 'new', text: 'new', at: WEDNESDAY + MINUTE })
      }
    }
  ],
  [
    { adapter: 'github_poll', target: { repo: 'acme/api', what: 'pulls' }, urgentWhen: [] },
    () => {
      const entry = (number: number, at: number) => ({
        number,
        title: 'A change',
        html_url: `https://github.com/acme/api/pull/${number}`,
        state: 'open',
        created_at: iso(at),
        updated_at: iso(at)
      })
      const pulls = Array.from({ length: HISTORY }, (_, index) =>
        entry(index + 1, WEDNESDAY - index * MINUTE)
      )
      return {
        adapter: githubPollProbe(async () => ({
          notModified: false,
          etag: `"${pulls.length}"`,
          body: JSON.stringify(pulls)
        })),
        add: () => pulls.unshift(entry(HISTORY + 1, WEDNESDAY + MINUTE))
      }
    }
  ],
  [
    { adapter: 'group_chat', target: { groupId: 'g1' }, urgentWhen: [] },
    () => {
      const message = (sequence: number) => ({
        id: `m${sequence}`,
        sequence,
        author: { kind: 'owner' as const },
        text: 'hello',
        createdAt: WEDNESDAY
      })
      const messages = Array.from({ length: HISTORY }, (_, index) => message(index + 1))
      return {
        adapter: groupChatProbe(
          (_bot, _group, limit) =>
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the probe reads only these fields.
            messages.slice(-limit) as never
        ),
        add: () => messages.push(message(HISTORY + 1))
      }
    }
  ],
  [
    { adapter: 'items', target: {}, urgentWhen: [] },
    () => {
      const item = (id: number) => ({
        uid: `u${id}`,
        number: id,
        title: 'An item',
        status: 'planned' as const,
        lastEventId: id,
        lastActivityAt: WEDNESDAY
      })
      const items = Array.from({ length: HISTORY }, (_, index) => item(index + 1))
      return {
        adapter: itemsProbe({
          latestEventId: async () => Math.max(...items.map(({ lastEventId }) => lastEventId)),
          recent: async (_bot, limit) => items.toReversed().slice(0, limit),
          proposalItems: async () => new Set()
        }),
        add: () => items.push(item(HISTORY + 1))
      }
    }
  ],
  [
    { adapter: 'linear_cursor', target: { team: 'ENG' }, urgentWhen: [] },
    () => {
      const issue = (index: number, at: number) => ({
        identifier: `ENG-${index}`,
        title: 'An issue',
        url: `https://linear.app/acme/issue/ENG-${index}`,
        createdAt: iso(at),
        updatedAt: iso(at)
      })
      const issues = Array.from({ length: HISTORY }, (_, index) =>
        issue(index + 1, WEDNESDAY - index * MINUTE)
      )
      return {
        adapter: linearCursorProbe(async ({ limit }) => ({
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the probe reads only these fields.
          issues: issues.slice(0, limit) as never
        })),
        add: () => issues.unshift(issue(HISTORY + 1, WEDNESDAY + MINUTE))
      }
    }
  ]
]

describe('a new goal', () => {
  it.each(sources)('brings up nothing older than itself from $adapter', async (probe, make) => {
    const { adapter, add } = make()
    const runner = runnerWith({ [probe.adapter]: adapter })
    await watch(runner, probe)
    now += 60 * MINUTE
    await runner.tick()
    expect(store.listFindings('bot-1')).toEqual([])
    add()
    now += 60 * MINUTE
    await runner.tick()
    expect(store.listFindings('bot-1')).toHaveLength(1)
    now += 60 * MINUTE
    await runner.tick()
    expect(store.listFindings('bot-1')).toHaveLength(1)
  })

  it('is not made when a source can not say what is newest', async () => {
    for (const head of [
      async () => '',
      async () => {
        throw new Error('offline')
      }
    ]) {
      const runner = runnerWith({ items: { ...unused, head } })
      const started = await runner.start('bot-1', [
        { adapter: 'items', target: {}, urgentWhen: [] }
      ])
      expect(started.ok).toBe(false)
    }
  })

  it('is not made for a target its source does not know', async () => {
    const started = await runnerWith({}).start('bot-1', [
      { adapter: 'github_poll', target: { repo: 'acme/api', what: 'stars' }, urgentWhen: [] }
    ])
    expect(started.ok).toBe(false)
  })
})

describe('polling', () => {
  const items: GoalProbeInput = { adapter: 'items', target: {}, urgentWhen: [] }

  it('keeps to each source’s interval and doubles the wait after a failure', async () => {
    const poll = vi.fn().mockRejectedValue(new Error('secret-token in here'))
    const runner = runnerWith({ items: { minIntervalMs: MINUTE, head: async () => '1', poll } })
    await watch(runner, items)
    await runner.tick()
    expect(poll).toHaveBeenCalledTimes(0)
    now += MINUTE
    await runner.tick()
    expect(poll).toHaveBeenCalledTimes(1)
    now += MINUTE
    await runner.tick()
    expect(poll).toHaveBeenCalledTimes(1)
    now += MINUTE
    await runner.tick()
    expect(poll).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('secret-token')
    expect(probeBackoffMs(MINUTE, 50)).toBe(6 * 60 * MINUTE)
  })

  it('marks what an urgent condition matched', async () => {
    const adapter: GoalProbeAdapter = {
      minIntervalMs: MINUTE,
      head: async () => '1',
      poll: async () => ({
        watermark: '2',
        facts: ['ci_failed', 'pr_opened'].map((event) => ({
          source: 'github',
          key: event,
          event,
          summary: event,
          occurredAt: now,
          fields: {}
        }))
      })
    }
    const runner = runnerWith({ items: adapter })
    await watch(runner, { ...items, urgentWhen: [{ event: 'ci_failed' }] })
    now += MINUTE
    await runner.tick()
    expect(
      store.listFindings('bot-1').map(({ summary, urgentCandidate }) => [summary, urgentCandidate])
    ).toEqual(
      expect.arrayContaining([
        ['ci_failed', true],
        ['pr_opened', false]
      ])
    )
  })

  it('does not run a paused goal', async () => {
    const poll = vi.fn()
    const runner = runnerWith({ items: { minIntervalMs: MINUTE, head: async () => '1', poll } })
    const goal = await watch(runner, items)
    store.updateGoal('bot-1', goal.id, { status: 'paused' })
    now += 60 * MINUTE
    await runner.tick()
    expect(poll).not.toHaveBeenCalled()
  })
})

describe('GitHub', () => {
  const target = { repo: 'acme/api', what: 'checks' }
  const context = { botId: 'bot-1', signal: new AbortController().signal, now: WEDNESDAY }

  it('sends back the ETag it kept, and an unchanged answer adds nothing', async () => {
    const read = vi.fn(async (_repo: string, _endpoint: string, etag: string | null) =>
      etag === '"one"'
        ? ({ notModified: true, etag } as const)
        : ({ notModified: false, etag: '"one"', body: '{"check_runs":[]}' } as const)
    )
    const probe = githubPollProbe(read)
    const head = await probe.head(target, context)
    const polled = await probe.poll(target, head, context)
    expect(polled).toEqual({ facts: [], watermark: head })
    expect(read.mock.calls.map(([, , etag]) => etag)).toEqual([null, '"one"'])
  })

  it('reports only checks that ended badly', async () => {
    const run = (id: number, conclusion: string) => ({
      id,
      name: `check ${id}`,
      head_sha: 'abcdef123456',
      conclusion,
      completed_at: iso(WEDNESDAY + MINUTE)
    })
    const probe = githubPollProbe(async () => ({
      notModified: false,
      etag: null,
      body: JSON.stringify({ check_runs: [run(1, 'success'), run(2, 'failure')] })
    }))
    const { facts } = await probe.poll(
      target,
      JSON.stringify({ etag: null, since: WEDNESDAY }),
      context
    )
    expect(facts.map(({ event, key }) => [event, key])).toEqual([['ci_failed', 'check:acme/api:2']])
  })
})

describe('a local checkout', () => {
  it('says when it moved, without fetching', async () => {
    const commands: string[][] = []
    let oid = 'a'.repeat(40)
    const probe = localGitProbe(async (_path, args) => {
      commands.push(args)
      return `# branch.oid ${oid}\n# branch.head main\n# branch.ab +0 -0\n`
    })
    const context = { botId: 'bot-1', signal: new AbortController().signal, now: WEDNESDAY }
    const head = await probe.head({ path: '/work/api' }, context)
    expect((await probe.poll({ path: '/work/api' }, head, context)).facts).toEqual([])
    oid = 'b'.repeat(40)
    const { facts } = await probe.poll({ path: '/work/api' }, head, context)
    expect(facts.map(({ event }) => event)).toEqual(['commits_added'])
    expect(commands.every(([verb]) => verb === 'status')).toBe(true)
  })
})
