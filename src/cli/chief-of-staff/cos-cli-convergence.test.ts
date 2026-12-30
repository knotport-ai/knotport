import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentConversationRow } from '../../shared/agent-conversations/agent-conversation-contracts'
import type { BotItem, BotItemStatus } from '../../shared/bots/bot-items'
import type {
  ChiefOfStaffActivityEvent,
  ChiefOfStaffApprovalDigest,
  ChiefOfStaffAutomationFailureDigest,
  ChiefOfStaffItemDigest,
  ChiefOfStaffOverview,
  ChiefOfStaffSessionDigest
} from '../../shared/bots/chief-of-staff-types'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { AGENT_CONVERSATION_HANDLERS } from '../agents/agent-conversations'
import { botItemStatusFromCli } from '../bots/bot-item-cli-status'
import { BOT_ITEM_HANDLERS } from '../bots/bot-items'
import type { HandlerContext } from '../dispatch/dispatch'
import { ORCHESTRATION_INBOX_HANDLERS } from '../orchestration/messages/message-inbox-handlers'
import { ORCHESTRATION_WORKER_TERMINAL_HANDLERS } from '../orchestration/workers/worker-terminal-handlers'
import { RuntimeClientError } from '../runtime/connection/types'
import { COS_HANDLERS, normalizeCosItemStatusFlag } from './cos'

type RpcCallRecord = { method: string; params: unknown }

function captureCliJson<TResult>(
  handler: HandlerContext['flags'] extends unknown ? (ctx: HandlerContext) => Promise<void> : never,
  flags: Map<string, string | boolean>,
  responses: Record<string, unknown>
): Promise<{ parsed: { ok: boolean; result: TResult }; calls: RpcCallRecord[] }> {
  const calls: RpcCallRecord[] = []
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: CLI handlers in this test use only cwd, flags, json, and client.call.
  const ctx = {
    cwd: '/tmp/knotport-cos-test',
    flags,
    json: true,
    client: {
      call: async (method: string, params: unknown) => {
        calls.push({ method, params })
        if (!(method in responses)) {
          throw new Error(`Unexpected RPC method in test: ${method}`)
        }
        return {
          id: `req_${calls.length}`,
          ok: true,
          result: responses[method],
          _meta: { runtimeId: 'rt_test' }
        }
      }
    }
  } as unknown as HandlerContext

  return handler(ctx)
    .then(() => {
      const raw = String(logSpy.mock.calls[0]?.[0] ?? '')
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: JSON.parse returns unknown and tests assert the exact CLI response structure below.
      const parsed = JSON.parse(raw) as { ok: boolean; result: TResult }
      return { parsed, calls }
    })
    .finally(() => {
      logSpy.mockRestore()
    })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CLI convergence: knotport cos read views vs SSOT primitives', () => {
  it('aligns `cos items --json` fields and `--status` flag vocabulary with `bot item list --json`', async () => {
    const ssotItems: BotItem[] = [
      {
        uid: 'item-uid-1',
        number: 12,
        owner: { botId: 'bot-dev', name: 'DevBot' },
        title: 'Ship release candidate',
        description: null,
        doneMeans: 'Checks green and owner approves',
        status: 'needs_you',
        chat: { id: 'chat-dev', kind: 'home', title: 'Home Chat' },
        madeBy: null,
        question: {
          eventId: 'e5',
          text: 'Ship release candidate to production?',
          gist: 'Ship release candidate to production?',
          intent: 'decision',
          decisions: [
            {
              question: 'Ship release candidate to production?',
              replies: [
                { label: 'Ship now', recommended: true },
                { label: 'Hold until tomorrow', recommended: false }
              ]
            }
          ]
        },
        closeNote: null,
        wait: null,
        links: [],
        version: 3,
        lastEventId: 'e5',
        othersLastEventId: 'e5',
        snoozedUntil: null,
        lastActivityAt: 9_500,
        createdAt: 9_000,
        updatedAt: 9_500,
        closedAt: null
      },
      {
        uid: 'item-uid-2',
        number: 13,
        owner: { botId: 'bot-dev', name: 'DevBot' },
        title: 'Refactor auth middleware',
        description: null,
        doneMeans: null,
        status: 'working',
        chat: { id: 'chat-dev', kind: 'home', title: 'Home Chat' },
        madeBy: null,
        question: null,
        closeNote: null,
        wait: null,
        links: [],
        version: 1,
        lastEventId: 'e2',
        othersLastEventId: 'e2',
        snoozedUntil: null,
        lastActivityAt: 9_400,
        createdAt: 9_100,
        updatedAt: 9_400,
        closedAt: null
      },
      {
        uid: 'item-uid-3',
        number: 14,
        owner: { botId: 'bot-dev', name: 'DevBot' },
        title: 'Wait on CI runner',
        description: null,
        doneMeans: null,
        status: 'waiting',
        chat: { id: 'chat-dev', kind: 'home', title: 'Home Chat' },
        madeBy: null,
        question: null,
        closeNote: null,
        wait: { text: 'GitHub Actions build', at: 9_300 },
        links: [],
        version: 1,
        lastEventId: 'e1',
        othersLastEventId: 'e1',
        snoozedUntil: null,
        lastActivityAt: 9_300,
        createdAt: 9_200,
        updatedAt: 9_300,
        closedAt: null
      }
    ]

    const cosDigestItems: ChiefOfStaffItemDigest[] = ssotItems.map((item) => ({
      uid: item.uid,
      number: item.number,
      botId: item.owner.botId,
      botName: item.owner.name ?? item.owner.botId,
      title: item.title,
      status: item.status,
      chatId: item.chat.id,
      waitingOn: item.wait?.text ?? null,
      updatedAt: item.lastActivityAt,
      questions: (item.question?.decisions ?? []).map((decision) => {
        const recommendedIndex = decision.replies.findIndex((reply) => reply.recommended)
        return {
          prompt: decision.question,
          options: decision.replies.map((reply) => reply.label),
          ...(recommendedIndex !== -1 ? { recommended: recommendedIndex } : {})
        }
      }),
      eventKey: `item:${item.uid}:${item.status}:${item.lastActivityAt}`
    }))

    const ssotOut = await captureCliJson<{
      botId: string
      botName: string
      items: (Omit<BotItem, 'status'> & { status: string })[]
      counts: Record<string, number>
    }>(BOT_ITEM_HANDLERS['bot item list']!, new Map(), {
      'bots.items.list': {
        botId: 'bot-dev',
        botName: 'DevBot',
        items: ssotItems,
        counts: { needs_you: 1, working: 1, waiting: 1 }
      }
    })

    const cosOut = await captureCliJson<{
      items: ChiefOfStaffItemDigest[]
      total: number
    }>(COS_HANDLERS['cos items']!, new Map(), {
      'cos.items': {
        items: cosDigestItems,
        total: cosDigestItems.length
      }
    })

    expect(ssotOut.parsed.ok).toBe(true)
    expect(cosOut.parsed.ok).toBe(true)
    expect(cosOut.parsed.result.total).toBe(ssotOut.parsed.result.items.length)

    for (const [index, cosRow] of cosOut.parsed.result.items.entries()) {
      const ssotRow = ssotOut.parsed.result.items[index]!
      expect(cosRow.uid).toBe(ssotRow.uid)
      expect(cosRow.number).toBe(ssotRow.number)
      expect(cosRow.botId).toBe(ssotRow.owner.botId)
      expect(cosRow.botName).toBe(ssotRow.owner.name)
      expect(cosRow.title).toBe(ssotRow.title)
      expect(cosRow.chatId).toBe(ssotRow.chat.id)
      expect(cosRow.waitingOn).toBe(ssotRow.wait?.text ?? null)
      expect(cosRow.updatedAt).toBe(ssotRow.lastActivityAt)
      // Both represent the same underlying BotItemStatus (`bot item list --json` prints `in_progress` for `working`).
      expect(botItemStatusFromCli(ssotRow.status)).toBe(cosRow.status)
      expect(cosRow.questions).toEqual(
        (ssotRow.question?.decisions ?? []).map((decision) => {
          const recommendedIndex = decision.replies.findIndex((reply) => reply.recommended)
          return {
            prompt: decision.question,
            options: decision.replies.map((reply) => reply.label),
            ...(recommendedIndex !== -1 ? { recommended: recommendedIndex } : {})
          }
        })
      )
      expect(cosRow.eventKey).toBe(`item:${ssotRow.uid}:${cosRow.status}:${ssotRow.lastActivityAt}`)
    }

    // `--status` accepts both `bot item list` CLI words and legacy stored names.
    const statusPairs: readonly [string, BotItemStatus][] = [
      ['planned', 'planned'],
      ['in-progress', 'working'],
      ['in_progress', 'working'],
      ['working', 'working'],
      ['waiting', 'waiting'],
      ['needs-you', 'needs_you'],
      ['needs_you', 'needs_you'],
      ['done', 'done'],
      ['canceled', 'canceled']
    ]
    for (const [input, expected] of statusPairs) {
      expect(normalizeCosItemStatusFlag(input)).toBe(expected)
      const filtered = await captureCliJson<{ items: ChiefOfStaffItemDigest[]; total: number }>(
        COS_HANDLERS['cos items']!,
        new Map([['status', input]]),
        { 'cos.items': { items: [], total: 0 } }
      )
      expect(filtered.calls[0]?.params).toEqual(expect.objectContaining({ status: expected }))
    }

    expect(() => normalizeCosItemStatusFlag('not-a-status')).toThrowError(RuntimeClientError)
  })

  it('aligns `cos sessions --json` fields with `agent list --json`', async () => {
    const ssotAgentRow: AgentConversationRow = {
      knotportSessionId: 'sess-dev-home-1',
      kind: 'chat',
      agent: 'claude',
      state: 'done',
      worktreeId: 'folder:fw-bot-dev',
      workspace: 'DevBot',
      paneKey: 'chat:sess-dev-home-1',
      title: 'Release prep',
      lastAssistantMessage: 'All checks passed.',
      updatedAt: 10_250
    }

    const cosSessionRow: ChiefOfStaffSessionDigest = {
      sessionId: ssotAgentRow.knotportSessionId!,
      title: ssotAgentRow.title!,
      sourceKind: 'bot',
      sourceName: 'DevBot',
      botId: 'bot-dev',
      agent: ssotAgentRow.agent,
      lastAsked: 'How did the checks look?',
      lastReply: ssotAgentRow.lastAssistantMessage,
      updatedAt: ssotAgentRow.updatedAt,
      eventKey: `session:${ssotAgentRow.knotportSessionId}:${ssotAgentRow.updatedAt}`
    }

    const agentOut = await captureCliJson<{
      agents: AgentConversationRow[]
      truncated: boolean
    }>(AGENT_CONVERSATION_HANDLERS['agent list']!, new Map(), {
      'agent.list': {
        agents: [ssotAgentRow],
        truncated: false,
        hostScope: { omittedHostIds: [] }
      }
    })

    const cosOut = await captureCliJson<{
      sessions: ChiefOfStaffSessionDigest[]
      total: number
    }>(COS_HANDLERS['cos sessions']!, new Map(), {
      'cos.sessions': {
        sessions: [cosSessionRow],
        total: 1
      }
    })

    expect(agentOut.parsed.ok).toBe(true)
    expect(cosOut.parsed.ok).toBe(true)
    expect(cosOut.parsed.result.total).toBe(1)

    const [agentRow] = agentOut.parsed.result.agents
    const [cosRow] = cosOut.parsed.result.sessions
    expect(cosRow!.sessionId).toBe(agentRow!.knotportSessionId)
    expect(cosRow!.title).toBe(agentRow!.title)
    expect(cosRow!.agent).toBe(agentRow!.agent)
    expect(cosRow!.lastReply).toBe(agentRow!.lastAssistantMessage)
    expect(cosRow!.updatedAt).toBe(agentRow!.updatedAt)
    expect(cosRow!.eventKey).toBe(`session:${agentRow!.knotportSessionId}:${agentRow!.updatedAt}`)
  })

  it('aligns `cos activity --json` and `cos overview --json` worker/activity shapes with `orchestration` CLI JSON envelopes', async () => {
    const events: ChiefOfStaffActivityEvent[] = [
      {
        id: 'run:run-42',
        kind: 'automation_failure',
        title: 'Nightly sync',
        summary: 'Rate limit exceeded',
        source: 'DevBot',
        createdAt: 10_500,
        eventKey: 'activity:run:run-42:10500'
      }
    ]
    const pendingApprovals: ChiefOfStaffApprovalDigest[] = [
      {
        id: 'appr-1',
        botId: 'bot-dev',
        botName: 'DevBot',
        connectorId: 'gmail',
        action: 'send_email',
        summary: 'Send weekly status note',
        createdAt: 10_600,
        eventKey: 'approval:appr-1:pending'
      }
    ]
    const failedAutomations: ChiefOfStaffAutomationFailureDigest[] = [
      {
        runId: 'run-42',
        automationId: 'auto-7',
        automationName: 'Nightly sync',
        botName: 'DevBot',
        error: 'Rate limit exceeded',
        failedAt: 10_500,
        eventKey: 'automation_failure:run-42:10500'
      }
    ]

    const activityOut = await captureCliJson<{
      events: ChiefOfStaffActivityEvent[]
      pendingApprovals: ChiefOfStaffApprovalDigest[]
      failedAutomations: ChiefOfStaffAutomationFailureDigest[]
    }>(COS_HANDLERS['cos activity']!, new Map(), {
      'cos.activity': { events, pendingApprovals, failedAutomations }
    })

    const workerListOut = await captureCliJson<{
      workers: { dispatchId: string; taskId: string; state: string; workspace?: string }[]
    }>(
      ORCHESTRATION_WORKER_TERMINAL_HANDLERS['orchestration worker-list']!,
      new Map([['run', 'run_1']]),
      {
        'orchestration.workerList': {
          workers: [
            {
              dispatchId: 'ctx_worker_1',
              taskId: 'task_1',
              workerState: 'working',
              dispatchStatus: 'running',
              projection: {
                runId: 'run_1',
                host: { id: 'local' },
                workspace: { id: 'repo-1::/tmp/wt-1' },
                liveness: { verdict: 'live' },
                stage: { activity: 'working' },
                nextAction: { argv: [] }
              }
            }
          ],
          counts: { active: 1 }
        }
      }
    )

    const inboxOut = await captureCliJson<{
      messages: { id: string; type: string; from: string; subject?: string }[]
    }>(ORCHESTRATION_INBOX_HANDLERS['orchestration inbox']!, new Map(), {
      'orchestration.inbox': {
        messages: [
          {
            id: 'msg_1',
            run_id: 'run_1',
            type: 'worker_done',
            from_handle: 'dispatch:ctx_worker_1',
            to_handle: 'run:run_1',
            subject: 'Finished check',
            body: 'All green',
            read: 0
          }
        ],
        count: 1
      }
    })

    const overviewOut = await captureCliJson<ChiefOfStaffOverview>(
      COS_HANDLERS['cos overview']!,
      new Map(),
      {
        'cos.overview': {
          window: {
            since: null,
            watermarkAt: null,
            generatedAt: 11_000,
            hasNewUpdates: true,
            newEventKeys: ['worker:ctx_worker_1:active:10900']
          },
          bots: [],
          items: {
            needsYou: [],
            inProgress: [],
            waiting: [],
            recentlyCompleted: [],
            activeWorkers: [
              {
                dispatchId: 'ctx_worker_1',
                botId: 'bot-dev',
                botName: 'DevBot',
                title: 'Run checks',
                status: 'active',
                updatedAt: 10_900,
                worktreeId: 'repo-1::/tmp/wt-1',
                eventKey: 'worker:ctx_worker_1:active:10900'
              }
            ],
            failedWorkers: []
          },
          sessions: [],
          activity: { events, pendingApprovals, failedAutomations },
          connectors: { providers: [], updates: [], syncedProviders: [], readOnly: true },
          delegations: [],
          scopeAccess: {
            bots: true,
            sessions: true,
            activity: true,
            connectors: true,
            delegate: true
          }
        }
      }
    )

    // All commands share the `{ ok: true, result }` JSON envelope.
    expect(activityOut.parsed.ok).toBe(true)
    expect(workerListOut.parsed.ok).toBe(true)
    expect(inboxOut.parsed.ok).toBe(true)
    expect(overviewOut.parsed.ok).toBe(true)

    // `cos activity` matches the activity sub-object of `cos overview` identically.
    expect(activityOut.parsed.result).toEqual(overviewOut.parsed.result.activity)
    // Automation failure runId corresponds directly to the activity event's `run:<runId>` id.
    expect(activityOut.parsed.result.events[0]!.id).toBe(
      `run:${activityOut.parsed.result.failedAutomations[0]!.runId}`
    )
    expect(activityOut.parsed.result.events[0]!.createdAt).toBe(
      activityOut.parsed.result.failedAutomations[0]!.failedAt
    )

    // Worker identifiers in `cos overview` match `orchestration worker-list` and `orchestration inbox`.
    const cosWorker = overviewOut.parsed.result.items.activeWorkers[0]!
    const orchWorker = workerListOut.parsed.result.workers[0]!
    expect(cosWorker.dispatchId).toBe(orchWorker.dispatchId)
    expect(cosWorker.worktreeId).toBe(orchWorker.workspace)
    expect(inboxOut.parsed.result.messages[0]!.from).toBe(cosWorker.dispatchId)
  })
})

describe('knotport cos proposals', () => {
  const plan = { planId: 'pl-1', actions: [], snoozeUntil: 0 }

  it('reads what waits, as the briefing cards hold it', async () => {
    const proposals = [{ id: 'gp-1', botName: 'Docs', title: 'Update the setup guide' }]
    const { parsed, calls } = await captureCliJson(
      COS_HANDLERS['cos proposals']!,
      new Map([['cos-bot', 'Maple']]),
      { 'cos.proposals': { proposals, total: 1 } }
    )
    expect(parsed.result).toEqual({ proposals, total: 1 })
    expect(calls).toEqual([
      { method: 'cos.proposals', params: expect.objectContaining({ botId: 'Maple' }) }
    ])
  })

  it('asks for a card, by id, and never answers a proposal itself', async () => {
    const { calls } = await captureCliJson(
      COS_HANDLERS['cos proposals plan']!,
      new Map([
        ['accept', ['gp-1', 'gp-2,gp-3'].join(REPEATED_FLAG_SEPARATOR)],
        ['not-now', 'gp-4'],
        ['snooze', 'gp-5'],
        ['until', '2026-08-03T09:00:00Z']
      ]),
      { 'cos.proposals.plan': plan }
    )
    expect(calls).toEqual([
      {
        method: 'cos.proposals.plan',
        params: expect.objectContaining({
          accept: ['gp-1', 'gp-2', 'gp-3'],
          notNow: ['gp-4'],
          snooze: ['gp-5'],
          snoozeUntil: Date.parse('2026-08-03T09:00:00Z')
        })
      }
    ])
  })

  it('refuses a time it cannot read before calling anything', async () => {
    await expect(
      captureCliJson(
        COS_HANDLERS['cos proposals plan']!,
        new Map([
          ['snooze', 'gp-5'],
          ['until', 'soon']
        ]),
        {}
      )
    ).rejects.toThrow('--until takes an ISO date and time')
  })
})

describe('Skill guide convergence: canonical shell-quoting and CoS view docs', () => {
  const root = process.cwd()
  const readRepoFile = (relativePath: string) => readFileSync(join(root, relativePath), 'utf8')

  it('keeps shell-quoting and heredoc warnings in skill-stubs/_shared/cli-resolution.md without duplicating them in main guides', () => {
    const shared = readRepoFile('skill-stubs/_shared/cli-resolution.md')
    const cliStub = readRepoFile('skills/knotport-cli/SKILL.md')
    const orchStub = readRepoFile('skills/knotport-orchestration/SKILL.md')
    const cliGuide = readRepoFile('skill-guides/knotport-cli.md')
    const orchGuide = readRepoFile('skill-guides/knotport-orchestration.md')

    expect(shared).toContain('<!-- block: shell-quoting -->')
    expect(shared).toContain('Never use heredocs (`<<`) or here-strings (`<<<`)')
    expect(cliStub).toContain('## Shell quoting and multiline input')
    expect(orchStub).toContain('## Shell quoting and multiline input')

    expect(cliGuide).not.toContain('Never use heredocs')
    expect(cliGuide).not.toContain('here-strings')
    expect(orchGuide).not.toContain('Never use heredocs')
    expect(orchGuide).not.toContain('here-strings')
  })

  it('documents knotport cos read verbs cleanly as views over SSOT primitives in bots.md', () => {
    const botsRef = readRepoFile('skill-guides/knotport-cli/references/bots.md')
    expect(botsRef).toContain('## Chief of Staff views')
    expect(botsRef).toContain('KNOTPORT cos items')
    expect(botsRef).toContain('KNOTPORT cos sessions')
    expect(botsRef).toContain('KNOTPORT cos activity')
    expect(botsRef).toContain('KNOTPORT bot item list')
    expect(botsRef).toContain('KNOTPORT agent list')
    expect(botsRef).toContain('KNOTPORT orchestration worker-list')
  })
})
