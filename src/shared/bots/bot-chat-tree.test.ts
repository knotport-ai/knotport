import { describe, expect, it } from 'vitest'
import { botOwnChatTree, type BotChatTreeChat, type BotChatTreeRead } from './bot-chat-tree'
import { chatTaskCounts, type ChatRequest, type ChatTask } from './bot-chat-tasks'
import { buildBotSidebarTree } from './bot-sidebar-tree'

function makeChat(overrides: Partial<BotChatTreeChat> & { chatId: string }): BotChatTreeChat {
  return {
    title: overrides.chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 100,
    unread: false,
    closed: false,
    tab: true,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

describe('botOwnChatTree', () => {
  it('merges open tasks and requests from bot-group-member rooms into Home Chat without dropping them', () => {
    const homeTask: ChatTask = {
      uid: 'item-home-waiting',
      number: 50,
      title: 'Waiting on build',
      state: { kind: 'waiting', on: 'CI' },
      workerKeys: []
    }
    const dmWorkingTask: ChatTask = {
      uid: 'item-dm-handoff',
      number: 63,
      title: 'Handoff from fish: summarize release notes',
      state: { kind: 'working', with: [] },
      workerKeys: ['worker-dm-1']
    }
    const groupNeedsYouTask: ChatTask = {
      uid: 'item-group-approval',
      number: 64,
      title: 'Approve staging deploy',
      state: { kind: 'needs-you', questions: 1 },
      workerKeys: []
    }
    const duplicateWorkingTask: ChatTask = {
      uid: 'item-dm-handoff',
      number: 63,
      title: 'Handoff from fish: summarize release notes',
      state: { kind: 'working', with: [] },
      workerKeys: ['worker-dm-2']
    }
    const roomRequest: ChatRequest = {
      messageId: 'msg-req-1',
      from: { kind: 'bot', botId: 'bot-peer', name: 'fish bot' },
      purpose: 'handoff',
      subject: 'Check release status'
    }

    const tree: BotChatTreeRead = {
      chats: [
        makeChat({
          chatId: 'home-session',
          title: 'Home Chat',
          origin: 'home',
          tasks: [homeTask]
        }),
        makeChat({
          chatId: 'bot-group-member-dm-1',
          tasks: [dmWorkingTask],
          requests: [roomRequest],
          running: [
            {
              key: 'worker-dm-1',
              title: 'Draft release summary',
              state: 'running',
              startedAt: 200
            }
          ],
          runningTotal: 1
        }),
        makeChat({
          chatId: 'bot-group-member-group-2-confined-abcdef012345',
          tasks: [groupNeedsYouTask, duplicateWorkingTask],
          requests: [roomRequest]
        })
      ],
      workspaceChats: { 'ws-room': 'bot-group-member-dm-1' }
    }

    const own = botOwnChatTree(tree)
    expect(own.chats).toHaveLength(1)
    const home = own.chats[0]!
    expect(home.chatId).toBe('home-session')
    // Deterministic priority: needs-you -> working -> waiting, deduplicated by uid with merged workerKeys.
    expect(home.tasks?.map((task) => [task.uid, task.state.kind, task.workerKeys])).toEqual([
      ['item-group-approval', 'needs-you', []],
      ['item-dm-handoff', 'working', ['worker-dm-1', 'worker-dm-2']],
      ['item-home-waiting', 'waiting', []]
    ])
    // Requests are preserved and deduplicated by messageId.
    expect(home.requests).toEqual([roomRequest])
    expect(own.workspaceChats['ws-room']).toBe('home-session')

    // Sidebar counts and task views reflect the merged room items under Home Chat.
    expect(chatTaskCounts(home)).toEqual({
      needsYou: 1,
      working: 1,
      waiting: 1,
      running: 0
    })
    const sidebar = buildBotSidebarTree({
      chats: own.chats,
      workspaces: [],
      workspaceChats: own.workspaceChats,
      foldOf: () => 'folded',
      stepsOf: () => 0,
      activeLineId: null
    })
    expect(sidebar.chats[0]!.tasks.map((view) => view.task.uid)).toEqual([
      'item-group-approval',
      'item-dm-handoff',
      'item-home-waiting'
    ])
    expect(sidebar.chats[0]!.trailing).toEqual({
      kind: 'tasks',
      counts: { needsYou: 1, working: 1, waiting: 1, running: 0 }
    })
  })

  it('surfaces room tasks on Home Chat even when Home Chat had no tasks of its own', () => {
    const dmTask: ChatTask = {
      uid: 'item-only-dm',
      number: 71,
      title: 'Check peer handoff',
      state: { kind: 'working', with: [] },
      workerKeys: []
    }
    const own = botOwnChatTree({
      chats: [
        makeChat({ chatId: 'home-session', title: 'Home Chat', origin: 'home' }),
        makeChat({ chatId: 'bot-group-member-dm-2', tasks: [dmTask] })
      ],
      workspaceChats: {}
    })
    expect(own.chats).toHaveLength(1)
    expect(own.chats[0]!.tasks).toEqual([dmTask])
  })
})
