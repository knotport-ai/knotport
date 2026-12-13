import { expect, it } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { withBotChatActivity } from './bot-chat-activity-host'
import { BotItemsStore } from './bot-items-store'
import { makeTestBot } from './bot.test-fixture'

it('only projects orphaned local room items into Home activity', async () => {
  const bot = makeTestBot({ chatSessionId: 'fixture-home' })
  const localRoom = 'bot-group-member-fixture-local'
  const socialRoom = 'bot-group-member-fixture-people'
  const store = BotItemsStore.open(':memory:')
  const db = new OrchestrationDb(':memory:')
  try {
    for (const [chatId, title] of [
      [localRoom, 'Local room marker'],
      [socialRoom, 'Outgoing account marker']
    ] as const) {
      store.add(
        {
          ownerBotId: bot.id,
          chatId,
          source: { kind: 'chat', title: null },
          title,
          status: 'working',
          links: []
        },
        { kind: 'bot', botId: bot.id, chatId }
      )
    }
    const result = await withBotChatActivity(
      {
        bots: () => [bot],
        items: () => ({
          chatActivityItems: async (botId, now) => store.chatActivityItems(botId, now)
        }),
        db: () => db,
        groups: () => [
          {
            id: 'fixture-group',
            name: 'Fixture local group',
            hostId: 'local',
            revision: 1,
            folder: 'fixture-group',
            folderWorkspaceId: 'fixture-group-folder',
            createdAt: 1,
            members: [{ botId: bot.id, sessionId: localRoom }],
            speaking: 'when_mentioned'
          }
        ]
      },
      bot,
      {
        workspaceChats: {},
        chats: [
          {
            chatId: 'fixture-home',
            title: 'Home Chat',
            origin: 'home',
            live: 'idle',
            lastActiveAt: 1,
            unread: false,
            closed: false,
            running: [],
            runningTotal: 0,
            finished: [],
            finishedTotal: 0,
            failedTotal: 0
          }
        ]
      },
      { rootOf: (id) => id, hostChatIdOf: (id) => id, owner: true, viewerAccount: null }
    )
    expect(result.chats[0]?.tasks?.map((task) => task.title)).toEqual(['Local room marker'])
  } finally {
    store.dispose()
    db.close()
  }
})
