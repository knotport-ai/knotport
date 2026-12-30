import { vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { OWNER_ACTS_FOR } from '../../../../shared/bots/bot-acts-for'
import { BOT_ITEM_MAIL_SENDER } from '../../../../shared/bots/bot-item-mail-sender'
import { BotItemsStore } from '../../../bots/bot-items-store'
import SyncDatabase from '../../../sqlite/sync-database'
import type { RpcContext } from '../core'

export function createHarness() {
  const store = BotItemsStore.open(':memory:')
  const orchDb = new SyncDatabase(':memory:')
  orchDb.exec(`
    CREATE TABLE messages (
      id TEXT PRIMARY KEY,
      from_handle TEXT NOT NULL,
      to_handle TEXT NOT NULL,
      type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      payload TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE bot_requests (
      message_id TEXT PRIMARY KEY,
      root_key TEXT NOT NULL,
      from_bot_id TEXT,
      from_account_id TEXT,
      to_bot_id TEXT,
      to_account_id TEXT,
      delegation_id TEXT,
      purpose TEXT NOT NULL,
      depth INTEGER NOT NULL,
      record TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)

  const coordinator = makeTestBot({
    id: 'bot-coordinator',
    name: 'Coordinator',
    hostId: 'local',
    chatSessionId: 'sess-coordinator'
  })
  const specialist = makeTestBot({
    id: 'bot-specialist',
    name: 'Specialist',
    hostId: 'local',
    chatSessionId: 'sess-specialist'
  })
  const otherUserBot = makeTestBot({
    id: 'bot-remote',
    name: 'Other User Bot',
    hostId: 'local',
    remoteBot: {
      provider: 'openai-dots',
      remoteAgentId: 'peer-bot-1'
    }
  })
  const sharedViewerBot = makeTestBot({
    id: 'bot-share-viewer',
    name: 'Shared Viewer Bot',
    hostId: 'local',
    shareViewer: {
      accountId: 'acct-teammate',
      ownerName: 'Someone Else',
      teammates: []
    }
  })

  const bots = [coordinator, specialist, otherUserBot, sharedViewerBot]
  const changedCalls: { uid: string; ownerBotId: string }[][] = []
  const mailedWakes: { to: string; from: string; body: string; itemUid: string }[] = []
  const dismissedMobileIds: string[] = []

  const remote = {
    get: async (uid: string) => store.get(uid),
    byNumber: async (number: number) => store.byNumber(number),
    resolveTaskLinks: async (...args: Parameters<BotItemsStore['resolveTaskLinks']>) =>
      store.resolveTaskLinks(...args),
    sharedTaskViews: async (...args: Parameters<BotItemsStore['sharedTaskViews']>) =>
      store.sharedTaskViews(...args),
    readSharedAnswer: async (...args: Parameters<BotItemsStore['readSharedAnswer']>) =>
      store.readSharedAnswer(...args),
    answerSharedQuestion: async (...args: Parameters<BotItemsStore['answerSharedQuestion']>) =>
      store.answerSharedQuestion(...args),
    ownerComment: async (...args: Parameters<BotItemsStore['ownerComment']>) =>
      store.ownerComment(...args),
    ownerCommentByRequest: async (...args: Parameters<BotItemsStore['ownerCommentByRequest']>) =>
      store.ownerCommentByRequest(...args)
  }

  const sendOwedMail = vi.fn(async () => {
    const page = store.owedMail(0)
    const sentEventIds: number[] = []
    for (const mail of page.mails) {
      const targetBot = bots.find((entry) => entry.id === mail.ownerBotId)
      const commentChange = mail.changes.find((change) => change.event.kind === 'commented')
      if (targetBot && commentChange) {
        mailedWakes.push({
          to: `knotport_session_id:${targetBot.chatSessionId ?? mail.chatId}`,
          from: BOT_ITEM_MAIL_SENDER,
          body: String(commentChange.event.data.text ?? ''),
          itemUid: commentChange.item.uid
        })
      }
      for (const change of mail.changes) {
        sentEventIds.push(change.event.id)
      }
    }
    if (sentEventIds.length > 0) {
      store.markMailSent(sentEventIds)
    }
  })

  const runtime = {
    bots: {
      list: () => bots,
      assertEnabled: () => undefined
    },
    botItems: {
      store: () => remote,
      openedStore: () => remote,
      existingStore: async () => remote,
      chatRootOf: (sessionId: string) => sessionId,
      changed: (items: { uid: string; ownerBotId: string }[]) => {
        changedCalls.push(items)
      },
      sendOwedMail
    },
    getOrchestrationDb: () => ({ db: orchDb }),
    dismissMobileNotification: (id: string) => {
      dismissedMobileIds.push(id)
    }
  }

  const ownerContext = (overrides: Partial<RpcContext> = {}): RpcContext => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test harness provides every runtime field the handlers read.
    return {
      runtime,
      caller: { kind: 'desktop' },
      ...overrides
    } as unknown as RpcContext
  }

  const addSpecialistQuestion = (options?: {
    title?: string
    madeByCoordinator?: boolean
    plainOnly?: boolean
    multiLine?: boolean
    actsForAccounts?: string[] | null
  }) => {
    const added = store.add(
      {
        ownerBotId: specialist.id,
        chatId: specialist.chatSessionId!,
        source: { kind: 'home', title: null },
        title: options?.title ?? 'Push cover branch',
        status: 'working',
        links: [],
        ...(options?.madeByCoordinator
          ? { madeBy: { botId: coordinator.id, chatId: coordinator.chatSessionId! } }
          : {}),
        actsForAccounts: options?.actsForAccounts ?? null
      },
      { kind: 'bot', botId: specialist.id, chatId: specialist.chatSessionId! }
    )
    store.set(
      added.uid,
      options?.plainOnly
        ? {
            status: 'needs_you',
            comment: 'Approve pushing cover-fix to origin?'
          }
        : {
            status: 'needs_you',
            ask: {
              context: 'Branch cover-fix is ready with 2 commits.',
              intent: 'decision',
              questions: options?.multiLine
                ? [
                    {
                      prompt: 'Approve pushing cover-fix?',
                      options: [{ label: 'Approve push' }, { label: 'Decline' }],
                      recommended: 0
                    },
                    {
                      prompt: 'Keep draft PR status?',
                      options: [{ label: 'Ready for review' }, { label: 'Keep draft' }]
                    }
                  ]
                : [
                    {
                      prompt: 'Approve pushing cover-fix?',
                      options: [
                        { label: 'Approve push', detail: 'Push fast-forward commit' },
                        { label: 'Decline', detail: 'Do not push' }
                      ],
                      recommended: 0
                    }
                  ]
            }
          },
      { kind: 'bot', botId: specialist.id, chatId: specialist.chatSessionId! }
    )
    const item = store.get(added.uid)!
    return { item, questionEventId: item.questionEvent! }
  }

  const addCoordinatorTask = (opts?: { description?: string; botComment?: string }) => {
    const added = store.add(
      {
        ownerBotId: coordinator.id,
        chatId: coordinator.chatSessionId!,
        source: { kind: 'home', title: null },
        title: 'Coordinate release',
        description: opts?.description,
        status: 'working',
        links: [],
        actsForAccounts: null
      },
      { kind: 'bot', botId: coordinator.id, chatId: coordinator.chatSessionId! }
    )
    if (opts?.botComment) {
      store.comment(added.uid, opts.botComment, {
        kind: 'bot',
        botId: coordinator.id,
        chatId: coordinator.chatSessionId!
      })
    }
    return store.get(added.uid)!
  }

  const recordHandoff = (originUid: string, askers: unknown = OWNER_ACTS_FOR) => {
    const msgId = `msg_${originUid}`
    orchDb
      .prepare(
        `INSERT INTO messages (id, from_handle, to_handle, type, subject, body)
         VALUES (?, ?, ?, 'handoff', 'Please push', 'Push branch')`
      )
      .run(
        msgId,
        `knotport_session_id:${coordinator.chatSessionId}`,
        `knotport_session_id:${specialist.chatSessionId}`
      )
    orchDb
      .prepare(
        `INSERT INTO bot_requests (message_id, root_key, from_bot_id, to_bot_id, purpose, depth, record)
         VALUES (?, 'root', ?, ?, 'handoff', 0, ?)`
      )
      .run(
        msgId,
        coordinator.id,
        specialist.id,
        JSON.stringify({
          fromBotId: coordinator.id,
          toBotId: specialist.id,
          routedItem: originUid,
          askers
        })
      )
  }

  const cleanup = () => {
    store.dispose()
    orchDb.close()
  }

  return {
    store,
    orchDb,
    coordinator,
    specialist,
    otherUserBot,
    sharedViewerBot,
    ownerContext,
    changedCalls,
    mailedWakes,
    dismissedMobileIds,
    sendOwedMail,
    addSpecialistQuestion,
    addCoordinatorTask,
    recordHandoff,
    cleanup
  }
}
