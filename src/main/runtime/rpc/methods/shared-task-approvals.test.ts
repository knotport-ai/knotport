import { createHarness } from './shared-task-approvals.test-fixture'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../../shared/agent-session/agent-session-attachments'
import { botItemEventId } from '../../../../shared/bots/bot-items'
import { extractBotItemReferenceNumbers } from '../../../../shared/bots/bot-item-references'
import { BOT_ITEM_MAIL_SENDER } from '../../../../shared/bots/bot-item-mail-sender'
import {
  dismissBotItemQuestionNotice,
  notifyBotItemQuestion
} from '../../../bots/bot-item-question-notice'
import { ContextApprovalQueue } from '../../../context-adapters/context-approval-queue'
import { ContextAdapterRegistry } from '../../../context-adapters/context-adapter-registry'
import { ContextIndexDb } from '../../../context-adapters/context-index-db'
import {
  isOrdinaryOwnerHome,
  isVerifiedLocalOwnerExecution
} from '../../../security/ordinary-owner-authority'
import type { RpcContext } from '../core'
import { BOT_ITEM_OWNER_COMMENT_METHOD } from './bots-items-owner-comment'
import {
  BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION,
  BOT_ITEMS_OWNER_RESOLVE_LINKS,
  BOT_ITEMS_OWNER_SHARED_REQUESTS
} from './shared-task-approvals'

it.each(['done', 'canceled'] as const)(
  'keeps the handoff in chat until a verified sender item is known, then isolates %s',
  async (to) => {
    const h = createHarness()
    try {
      const actor = {
        kind: 'bot',
        botId: h.coordinator.id,
        chatId: h.coordinator.chatSessionId!
      } as const
      const specialist = {
        kind: 'bot',
        botId: h.specialist.id,
        chatId: h.specialist.chatSessionId!
      } as const
      for (let i = 1; i < 66; i++) {
        h.store.close(h.addCoordinatorTask().uid, 'done', 'Previous release', actor)
      }
      const first = h.addCoordinatorTask()
      h.store.close(h.addCoordinatorTask().uid, 'done', 'Unrelated', actor)
      const second = h.addCoordinatorTask()
      const third = h.addCoordinatorTask()
      const { uid } = h.store.add(
        {
          ownerBotId: specialist.botId,
          chatId: specialist.chatId,
          title: 'Record previews',
          source: { kind: 'home', title: null },
          status: 'working',
          links: []
        },
        specialist
      )
      expect([first.number, second.number, third.number, h.store.get(uid)?.number]).toEqual([
        66, 68, 69, 70
      ])
      h.recordHandoff(uid)
      h.store.comment(uid, '[Details](item:66) [Reading](item:68) [Motion](item:69)', specialist)
      h.store.set(
        first.uid,
        {
          status: 'needs_you',
          ask: {
            context: 'Review the recording',
            questions: [
              {
                prompt: 'Proceed?',
                options: [{ label: 'Proceed' }, { label: 'Stop' }]
              }
            ]
          }
        },
        actor
      )
      h.store.answerSharedQuestion(
        first.uid,
        {
          expectedBotId: actor.botId,
          event: h.store.get(first.uid)!.questionEvent!,
          line: 0,
          option: 0
        },
        { kind: 'owner' }
      )
      const read = async () =>
        (await BOT_ITEMS_OWNER_SHARED_REQUESTS.handler({}, h.ownerContext())).tasks
      const pairs = async () =>
        (await read()).map((view) => [view.origin.number, view.mirror.number]).sort()
      expect(await pairs()).toEqual([
        [66, 70],
        [70, 0]
      ])
      expect((await read()).find((view) => view.origin.uid === first.uid)?.question?.waiting).toBe(
        false
      )
      h.store.comment(third.uid, 'Latest activity', actor)
      expect(await pairs()).toEqual([
        [66, 70],
        [70, 0]
      ])
      const target = (id: string) =>
        h.orchDb
          .prepare("UPDATE bot_requests SET record=json_set(record, '$.senderItem', ?)")
          .run(id)
      target(uid)
      expect(await pairs()).toEqual([
        [66, 70],
        [70, 0]
      ])
      target(first.uid)
      expect(await pairs()).toEqual([
        [66, 70],
        [70, 66]
      ])
      const closeOrigin = to === 'done'
      h.store.close(closeOrigin ? uid : first.uid, to, 'Reviewed', closeOrigin ? specialist : actor)
      expect(h.store.get(closeOrigin ? first.uid : uid)?.status).toBe('working')
      expect(await pairs()).toEqual(closeOrigin ? [] : [[70, 0]])
    } finally {
      h.cleanup()
    }
  }
)

describe('extractBotItemReferenceNumbers', () => {
  it('extracts inline markdown task links and ignores code blocks, code spans, and escaped brackets', () => {
    const text = [
      'Check [Push branch](item:18) and [Review](<item:42>).',
      'Skip `[Fake](item:99)` and ![img](item:77) and \\[escaped](item:66).',
      '```md\n[Inside fence](item:55)\n```'
    ].join('\n')
    expect(extractBotItemReferenceNumbers(text)).toEqual([18, 42])
  })
})

describe('cross-bot task links (bots.items.owner.resolveLinks)', () => {
  it('resolves same-owner cross-bot links and degrades unknown, deleted, and other-user tasks to null', async () => {
    const h = createHarness()
    try {
      const { item: specialistTask } = h.addSpecialistQuestion()
      const coordTask = h.addCoordinatorTask()
      const remoteTask = h.store.add(
        {
          ownerBotId: h.otherUserBot.id,
          chatId: 'remote-chat',
          source: { kind: 'home', title: null },
          title: 'Other user secret',
          status: 'working',
          links: [],
          actsForAccounts: null
        },
        { kind: 'bot', botId: h.otherUserBot.id, chatId: 'remote-chat' }
      )
      const shareViewerTask = h.store.add(
        {
          ownerBotId: h.sharedViewerBot.id,
          chatId: 'viewer-chat',
          source: { kind: 'home', title: null },
          title: 'Shared viewer task',
          status: 'working',
          links: [],
          actsForAccounts: null
        },
        { kind: 'bot', botId: h.sharedViewerBot.id, chatId: 'viewer-chat' }
      )
      const remoteRow = h.store.get(remoteTask.uid)!
      const viewerRow = h.store.get(shareViewerTask.uid)!

      const response = await BOT_ITEMS_OWNER_RESOLVE_LINKS.handler(
        {
          botId: h.coordinator.id,
          numbers: [
            specialistTask.number,
            coordTask.number,
            remoteRow.number,
            viewerRow.number,
            9999
          ]
        },
        h.ownerContext()
      )

      expect(response.links[String(specialistTask.number)]).toEqual({
        uid: specialistTask.uid,
        number: specialistTask.number,
        title: 'Push cover branch',
        status: 'needs_you',
        ownerBotId: h.specialist.id,
        ownerBotName: 'Specialist'
      })
      expect(response.links[String(coordTask.number)]?.ownerBotId).toBe(h.coordinator.id)
      // Other-user bots and unknown tasks degrade cleanly to null (plain text).
      expect(response.links[String(remoteRow.number)]).toBeNull()
      expect(response.links[String(viewerRow.number)]).toBeNull()
      expect(response.links['9999']).toBeNull()

      // Deleting the bot causes its task links to degrade to null.
      h.store.deleteBot(h.specialist.id)
      const afterDelete = await BOT_ITEMS_OWNER_RESOLVE_LINKS.handler(
        { botId: h.coordinator.id, numbers: [specialistTask.number] },
        h.ownerContext()
      )
      expect(afterDelete.links[String(specialistTask.number)]).toBeNull()
    } finally {
      h.cleanup()
    }
  })

  it('scopes teammate link resolution strictly to their shared bot and own account items', async () => {
    const h = createHarness()
    try {
      const { item: ownerPrivate } = h.addSpecialistQuestion()
      const { item: teammateItem } = h.addSpecialistQuestion({
        title: 'Teammate task',
        actsForAccounts: ['acct-teammate']
      })
      const coordTask = h.addCoordinatorTask()

      const teammateCtx = h.ownerContext({
        callerScope: {
          kind: 'bot-share',
          accountId: 'acct-teammate',
          botId: h.specialist.id
        }
      })

      const response = await BOT_ITEMS_OWNER_RESOLVE_LINKS.handler(
        {
          botId: h.specialist.id,
          numbers: [ownerPrivate.number, teammateItem.number, coordTask.number]
        },
        teammateCtx
      )
      expect(response.links[String(teammateItem.number)]?.uid).toBe(teammateItem.uid)
      expect(response.links[String(ownerPrivate.number)]).toBeNull()
      expect(response.links[String(coordTask.number)]).toBeNull()
    } finally {
      h.cleanup()
    }
  })
})

describe('mirrored cross-bot requests and single-identity answers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('mirrors specialist requests across handoff, task link, and coordinator chat, and wakes specialist ONCE directly', async () => {
    const h = createHarness()
    try {
      const { item: specialistTask, questionEventId } = h.addSpecialistQuestion()
      const coordTask = h.addCoordinatorTask({
        botComment: `Waiting on owner decision in [Push cover branch](item:${specialistTask.number}).`
      })
      h.recordHandoff(specialistTask.uid)

      // 1. Coordinator task + chat both see the SAME canonical request identity.
      const listed = await BOT_ITEMS_OWNER_SHARED_REQUESTS.handler(
        {
          sessionId: h.coordinator.chatSessionId!,
          referencedNumbers: [specialistTask.number]
        },
        h.ownerContext()
      )
      const taskMirror = listed.tasks.find(
        (view) => view.origin.uid === specialistTask.uid && view.mirror.uid === coordTask.uid
      )
      expect(taskMirror).toBeDefined()
      expect(taskMirror?.question?.waiting).toBe(true)
      expect(taskMirror?.question?.event).toBe(questionEventId)
      expect(taskMirror?.question?.lines[0]?.options.map((o) => o.label)).toEqual([
        'Approve push',
        'Decline'
      ])

      // Track a live desktop/mobile notification for this question so we verify dismissal on answer.
      const notices: { signal?: AbortSignal }[] = []
      notifyBotItemQuestion(
        { notify: (notice) => void notices.push(notice) },
        h.specialist,
        {
          ...makeTestBotItem(specialistTask.number),
          uid: specialistTask.uid,
          title: specialistTask.title,
          owner: { botId: h.specialist.id, name: h.specialist.name },
          status: 'needs_you',
          chat: { id: h.specialist.chatSessionId!, kind: 'home', title: null },
          question: {
            eventId: botItemEventId(questionEventId),
            text: 'Approve pushing cover-fix?'
          },
          links: [],
          version: 1,
          lastEventId: botItemEventId(questionEventId),
          othersLastEventId: botItemEventId(questionEventId),
          lastActivityAt: Date.now(),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          closedAt: null
        },
        [
          {
            id: questionEventId + 1,
            itemUid: specialistTask.uid,
            kind: 'status',
            actor: { kind: 'bot', botId: h.specialist.id, chatId: h.specialist.chatSessionId! },
            data: { from: 'working', to: 'needs_you' },
            createdAt: Date.now()
          }
        ]
      )
      expect(notices).toHaveLength(1)
      expect(notices[0]?.signal?.aborted).toBe(false)

      // 2. Owner answers from coordinator side via canonical identity.
      const firstAnswer = await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        {
          itemUid: specialistTask.uid,
          event: questionEventId,
          line: 0,
          option: 0
        },
        h.ownerContext()
      )
      expect(firstAnswer.status).toBe('answered')
      await vi.waitFor(() => expect(h.mailedWakes).toHaveLength(1))

      // Specialist is woken directly by Knotport item mail (zero relay through coordinator).
      expect(h.mailedWakes).toEqual([
        {
          to: `knotport_session_id:${h.specialist.chatSessionId}`,
          from: BOT_ITEM_MAIL_SENDER,
          body: 'Approve push',
          itemUid: specialistTask.uid
        }
      ])
      // Both origin and mirroring coordinator tasks received change notifications for instant sync.
      expect(h.changedCalls.at(-1)).toEqual(
        expect.arrayContaining([
          { uid: specialistTask.uid, ownerBotId: h.specialist.id },
          { uid: coordTask.uid, ownerBotId: h.coordinator.id }
        ])
      )
      // Active desktop/mobile notification was dismissed immediately.
      expect(notices[0]?.signal?.aborted).toBe(true)
      expect(h.dismissedMobileIds).toHaveLength(1)

      // 3. Mirrored view immediately reflects answered state across every surface.
      const afterAnswer = await BOT_ITEMS_OWNER_SHARED_REQUESTS.handler(
        { sessionId: h.coordinator.chatSessionId! },
        h.ownerContext()
      )
      const updatedMirror = afterAnswer.tasks.find(
        (view) => view.origin.uid === specialistTask.uid && view.mirror.uid === coordTask.uid
      )
      expect(updatedMirror?.question?.waiting).toBe(false)
      expect(updatedMirror?.question?.lines[0]?.answered).toBe(true)
      expect(updatedMirror?.question?.lines[0]?.answerText).toBe('Approve push')
      expect(h.store.get(specialistTask.uid)?.status).toBe('working')

      // 4. Duplicate/second answer is safe and idempotent (zero extra comments, zero extra wakes).
      const duplicateAnswer = await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        {
          itemUid: specialistTask.uid,
          event: questionEventId,
          line: 0,
          option: 0
        },
        h.ownerContext()
      )
      expect(duplicateAnswer.status).toBe('already_answered')
      expect(h.mailedWakes).toHaveLength(1)
    } finally {
      h.cleanup()
    }
  })

  it('handles concurrent answers safely so only the first succeeds and wakes specialist once', async () => {
    const h = createHarness()
    try {
      const { item: specialistTask, questionEventId } = h.addSpecialistQuestion()
      h.addCoordinatorTask({
        botComment: `See [Push cover branch](item:${specialistTask.number})`
      })

      const [a, b] = await Promise.all([
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          { itemUid: specialistTask.uid, event: questionEventId, line: 0, option: 0 },
          h.ownerContext()
        ),
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          { itemUid: specialistTask.uid, event: questionEventId, line: 0, option: 1 },
          h.ownerContext()
        )
      ])
      expect([a.status, b.status].sort()).toEqual(['already_answered', 'answered'])
      await vi.waitFor(() => expect(h.mailedWakes).toHaveLength(1))
      const ownerComments = h.store
        .events(specialistTask.uid, 0, 50)
        .filter((event) => event.kind === 'commented' && event.actor.kind === 'owner')
      expect(ownerComments).toHaveLength(1)
    } finally {
      h.cleanup()
    }
  })

  it('rejects stale, replaced, and closed requests cleanly with zero writes or wakes', async () => {
    const h = createHarness()
    try {
      const { item: specialistTask, questionEventId: oldEvent } = h.addSpecialistQuestion()
      // Specialist replaces the question with a newer ask.
      const newer = h.store.set(
        specialistTask.uid,
        {
          status: 'needs_you',
          ask: {
            context: 'Updated commit hash.',
            intent: 'decision',
            questions: [
              {
                prompt: 'Approve pushing updated commit?',
                options: [{ label: 'Approve new commit' }, { label: 'Decline' }]
              }
            ]
          }
        },
        { kind: 'bot', botId: h.specialist.id, chatId: h.specialist.chatSessionId! }
      )
      const newerQuestionEvent = h.store.get(specialistTask.uid)!.questionEvent!
      // Old question event is rejected cleanly.
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          { itemUid: specialistTask.uid, event: oldEvent, line: 0, option: 0 },
          h.ownerContext()
        )
      ).rejects.toThrow(/no longer waiting/i)
      expect(h.mailedWakes).toHaveLength(0)

      // Closing the task rejects answering even the newer question.
      h.store.close(specialistTask.uid, 'canceled', 'No longer needed', {
        kind: 'bot',
        botId: h.specialist.id,
        chatId: h.specialist.chatSessionId!
      })
      expect(newer.eventId).not.toBeNull()
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          { itemUid: specialistTask.uid, event: newerQuestionEvent, line: 0, option: 0 },
          h.ownerContext()
        )
      ).rejects.toThrow(/closed/i)
      expect(h.mailedWakes).toHaveLength(0)
    } finally {
      h.cleanup()
    }
  })

  it('supports plain Needs you questions and made_by handoffs as well as multi-line asks', async () => {
    const h = createHarness()
    try {
      const plain = h.addSpecialistQuestion({ plainOnly: true, madeByCoordinator: true })
      const multi = h.addSpecialistQuestion({ multiLine: true, madeByCoordinator: true })
      h.addCoordinatorTask()

      const res = await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        { itemUid: plain.item.uid, event: plain.questionEventId, line: 0, text: 'Yes, push it' },
        h.ownerContext()
      )
      expect(res.status).toBe('answered')

      const line1 = await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        { itemUid: multi.item.uid, event: multi.questionEventId, line: 0, option: 0 },
        h.ownerContext()
      )
      const line2 = await BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
        { itemUid: multi.item.uid, event: multi.questionEventId, line: 1, option: 1 },
        h.ownerContext()
      )
      expect(line1.status).toBe('answered')
      expect(line2.status).toBe('answered')
      await vi.waitFor(() => expect(h.mailedWakes.length).toBeGreaterThanOrEqual(3))
    } finally {
      h.cleanup()
    }
  })
})

describe('strict security boundaries and refusals', () => {
  it('blocks agents, other users bots, teammates, paired devices, plugins, and attachment smuggling', async () => {
    const h = createHarness()
    try {
      const { item: specialistTask, questionEventId } = h.addSpecialistQuestion()
      const payload = {
        itemUid: specialistTask.uid,
        event: questionEventId,
        line: 0,
        option: 0
      }

      // Agent/bot callers (both local-cli and agent-session) cannot read or answer shared requests.
      const cliCtx = h.ownerContext({ caller: { kind: 'local-cli' } })
      await expect(BOT_ITEMS_OWNER_SHARED_REQUESTS.handler({}, cliCtx)).rejects.toThrow(
        /local host owner/i
      )
      await expect(BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(payload, cliCtx)).rejects.toThrow(
        /local host owner/i
      )
      const agentSessionCtx = h.ownerContext({
        caller: {
          kind: 'agent-session',
          principalKind: 'bot',
          botId: h.coordinator.id,
          sessionId: 'sess-coordinator',
          actsFor: 'owner',
          tainted: false
        }
      })
      await expect(BOT_ITEMS_OWNER_SHARED_REQUESTS.handler({}, agentSessionCtx)).rejects.toThrow(
        /local host owner/i
      )
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(payload, agentSessionCtx)
      ).rejects.toThrow(/local host owner/i)

      // Agent broker / principal caller refused.
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          payload,
          h.ownerContext({ agentBrokerChannel: true })
        )
      ).rejects.toThrow(/local host owner/i)

      // Teammate on a shared bot refused.
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          payload,
          h.ownerContext({
            callerScope: {
              kind: 'bot-share',
              accountId: 'acct-teammate',
              botId: h.specialist.id
            }
          })
        )
      ).rejects.toThrow(/local host owner/i)

      // Paired device and plugin callers refused.
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          payload,
          h.ownerContext({ pairedDeviceId: 'dev-1' })
        )
      ).rejects.toThrow(/local host owner/i)
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          payload,
          h.ownerContext({
            // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal plugin descriptor to exercise the non-owner plugin guard.
            plugin: { id: 'third-party' } as unknown as RpcContext['plugin']
          })
        )
      ).rejects.toThrow(/local host owner/i)

      // Attachment-dir smuggling via custom text refused.
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          {
            itemUid: specialistTask.uid,
            event: questionEventId,
            line: 0,
            text: `see ${AGENT_SESSION_ATTACHMENTS_DIR_NAME}/secret.png`
          },
          h.ownerContext()
        )
      ).rejects.toThrow(/Attach files in the original task/i)

      // Another user's bot task cannot be answered even by local owner RPC.
      const remoteAdded = h.store.add(
        {
          ownerBotId: h.otherUserBot.id,
          chatId: 'remote-chat',
          source: { kind: 'home', title: null },
          title: 'Remote bot task',
          status: 'working',
          links: [],
          actsForAccounts: null
        },
        { kind: 'bot', botId: h.otherUserBot.id, chatId: 'remote-chat' }
      )
      h.store.set(
        remoteAdded.uid,
        {
          status: 'needs_you',
          ask: {
            questions: [{ prompt: 'Remote question?', options: [{ label: 'Yes' }] }]
          }
        },
        { kind: 'bot', botId: h.otherUserBot.id, chatId: 'remote-chat' }
      )
      const remoteQuestionEvent = h.store.get(remoteAdded.uid)!.questionEvent!
      await expect(
        BOT_ITEMS_OWNER_ANSWER_SHARED_QUESTION.handler(
          { itemUid: remoteAdded.uid, event: remoteQuestionEvent, line: 0, option: 0 },
          h.ownerContext()
        )
      ).rejects.toThrow(/not available/i)

      // Non-owner handoff (asked by another person) is never mirrored.
      h.recordHandoff(specialistTask.uid, [
        { kind: 'person', source: 'slack', userId: 'U999', workspaceId: 'T1', role: 'member' }
      ])
      const coordTask = h.addCoordinatorTask()
      // Owner/quoted text in a comment on coordinator task NEVER creates a mirror or answers specialist.
      await BOT_ITEM_OWNER_COMMENT_METHOD.handler(
        {
          botId: h.coordinator.id,
          item: coordTask.uid,
          text: `> Approve pushing cover-fix? [Push cover branch](item:${specialistTask.number})\nApprove push`
        },
        h.ownerContext()
      )
      const views = await BOT_ITEMS_OWNER_SHARED_REQUESTS.handler({}, h.ownerContext())
      expect(views.tasks).toEqual([])
      expect(h.store.get(specialistTask.uid)?.status).toBe('needs_you')
      expect(h.mailedWakes.filter((m) => m.itemUid === specialistTask.uid)).toHaveLength(0)
    } finally {
      h.cleanup()
    }
  })

  it('enforces version checks, idempotency, and owner-only rules on ask_on_write connector approvals', async () => {
    const db = new ContextIndexDb(':memory:')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ContextAdapterRegistry does not touch vault during register/get in this test.
    const registry = new ContextAdapterRegistry(db, {} as never)
    const executeWrite = vi.fn(async () => ({ ok: true, data: { merged: true } }))
    registry.register(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal adapter stub implementing the fields ContextApprovalQueue calls.
      {
        id: 'github',
        sync: async () => ({ synced: 0, deleted: 0 }),
        executeWrite
      } as unknown as Parameters<ContextAdapterRegistry['register']>[0]
    )
    const queue = new ContextApprovalQueue({ indexDb: db, registry })
    try {
      const req = queue.enqueue({
        botId: 'bot-specialist',
        connectorId: 'github',
        accountId: 'acct-owner',
        action: 'merge_pr',
        payload: { repo: 'org/repo', pr: 70 },
        summary: 'Merge PR #70 on org/repo',
        createdAt: 1_700_000_000_000,
        expiresAt: 1_800_000_000_000
      })

      // Wrong version (stale/replaced) is rejected without executing.
      const wrongVersion = await queue.approveWriteRequest({
        requestId: req.id,
        version: req.createdAt - 1,
        caller: { isOwner: true },
        now: 1_700_000_001_000
      })
      expect(wrongVersion.status).toBe('already_resolved')
      expect(executeWrite).not.toHaveBeenCalled()

      // Non-owner and group callers are denied.
      const nonOwner = await queue.approveWriteRequest({
        requestId: req.id,
        version: req.createdAt,
        caller: { isOwner: false },
        now: 1_700_000_001_000
      })
      expect(nonOwner.status).toBe('unauthorized')
      expect(executeWrite).not.toHaveBeenCalled()

      // Concurrent owner approvals execute exactly ONCE.
      const [r1, r2] = await Promise.all([
        queue.approveWriteRequest({
          requestId: req.id,
          version: req.createdAt,
          caller: { isOwner: true },
          now: 1_700_000_002_000
        }),
        queue.approveWriteRequest({
          requestId: req.id,
          version: req.createdAt,
          caller: { isOwner: true },
          now: 1_700_000_002_000
        })
      ])
      expect([r1.status, r2.status].sort()).toEqual(['already_resolved', 'executed'])
      expect(executeWrite).toHaveBeenCalledTimes(1)
    } finally {
      db.close()
    }
  })

  it('preserves PR #77 Full access execution: verified local owner bots & workers run natively with ZERO approval prompts', async () => {
    const h = createHarness()
    try {
      expect(isOrdinaryOwnerHome(h.coordinator)).toBe(true)
      expect(isOrdinaryOwnerHome(h.specialist)).toBe(true)
      expect(isOrdinaryOwnerHome(h.otherUserBot)).toBe(false)
      expect(isOrdinaryOwnerHome(h.sharedViewerBot)).toBe(false)

      // Verified local owner coordinator, specialist, and trusted worker execute natively without approvals.
      expect(
        isVerifiedLocalOwnerExecution({
          actsFor: 'owner',
          sessionId: h.coordinator.chatSessionId!,
          workspaceSandboxEnabled: false
        })
      ).toBe(true)
      expect(
        isVerifiedLocalOwnerExecution({
          actsFor: 'owner',
          sessionId: h.specialist.chatSessionId!,
          workspaceSandboxEnabled: false
        })
      ).toBe(true)

      // Routine handoff with no explicit Needs you question creates zero pending approval requests.
      const coordTask = h.addCoordinatorTask()
      const specialistWork = h.store.add(
        {
          ownerBotId: h.specialist.id,
          chatId: h.specialist.chatSessionId!,
          source: { kind: 'home', title: null },
          title: 'Run routine gh pr view and tests',
          status: 'working',
          links: [],
          madeBy: { botId: h.coordinator.id, chatId: h.coordinator.chatSessionId! },
          actsForAccounts: null
        },
        { kind: 'bot', botId: h.specialist.id, chatId: h.specialist.chatSessionId! }
      )
      h.recordHandoff(specialistWork.uid)

      const shared = await BOT_ITEMS_OWNER_SHARED_REQUESTS.handler(
        { sessionId: h.coordinator.chatSessionId! },
        h.ownerContext()
      )
      const view = shared.tasks.find(
        (entry) => entry.origin.uid === specialistWork.uid && entry.mirror.uid === coordTask.uid
      )
      expect(view?.question).toBeUndefined()
      expect(shared.approvals).toEqual([])
      dismissBotItemQuestionNotice(specialistWork.uid)
    } finally {
      h.cleanup()
    }
  })
})
