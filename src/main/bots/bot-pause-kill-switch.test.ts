import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { freezePausedBot } from './bot-paused-mail'
import { updateBot } from '../runtime/rpc/methods/bots-update'

function makeBot(id: string, folderWorkspaceId: string, chatSessionId: string | null): Bot {
  return {
    id,
    name: id,
    hostId: 'local',
    folder: id,
    folderWorkspaceId,
    agent: 'claude',
    avatar: null,
    paused: false,
    permissionMode: 'full-access',
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('atomic kill switch on bot.paused = true (P2-2)', () => {
  it('cancels all active structured chat sessions and stops all active child workers of the paused bot only', async () => {
    const botA = makeBot('bot-a', 'fw-a', 'sess-a-home')
    const botB = makeBot('bot-b', 'fw-b', 'sess-b-home')
    const listDispatchesCreatedByAny = vi.fn(
      (creators: { knotportSessionIds: readonly string[]; paneKeys: readonly string[] }) => {
        expect(creators.knotportSessionIds).toEqual(
          expect.arrayContaining(['sess-a-home', 'sess-a-thread-1'])
        )
        expect(creators.knotportSessionIds).not.toContain('sess-b-home')
        return [
          {
            id: 'dispatch-worker-1',
            creatorKnotportSessionId: 'sess-a-home',
            creatorPaneKey: null
          },
          {
            id: 'dispatch-worker-2',
            creatorKnotportSessionId: 'sess-a-thread-1',
            creatorPaneKey: null
          }
        ]
      }
    )
    const cancelSession = vi.fn(async () => {})
    const stopWorker = vi.fn(async () => {})

    const result = await freezePausedBot(
      {
        bots: { list: () => [botA, botB] },
        getOrchestrationDb: () => ({ listDispatchesCreatedByAny }) as never
      },
      botA,
      {
        listRecords: () => [
          { sessionId: 'sess-a-home', location: { workspaceId: folderWorkspaceKey('fw-a') } },
          { sessionId: 'sess-a-thread-1', location: { workspaceId: folderWorkspaceKey('fw-a') } },
          { sessionId: 'sess-b-home', location: { workspaceId: folderWorkspaceKey('fw-b') } }
        ],
        cancelSession,
        stopWorker
      }
    )

    expect(result.cancelledSessions.sort()).toEqual(['sess-a-home', 'sess-a-thread-1'])
    expect(result.stoppedWorkers.sort()).toEqual(['dispatch-worker-1', 'dispatch-worker-2'])
    expect(cancelSession).toHaveBeenCalledTimes(2)
    expect(stopWorker).toHaveBeenCalledTimes(2)
  })

  it('continues freezing remaining sessions and workers even if one cancel or stop rejects', async () => {
    const botA = makeBot('bot-a', 'fw-a', 'sess-a-home')
    const cancelSession = vi.fn(async (sessionId: string) => {
      if (sessionId === 'sess-a-home') {
        throw new Error('session already closed')
      }
    })
    const stopWorker = vi.fn(async (dispatchId: string) => {
      if (dispatchId === 'dispatch-1') {
        throw new Error('worker already exited')
      }
    })

    const result = await freezePausedBot(
      {
        bots: { list: () => [botA] },
        getOrchestrationDb: () =>
          ({
            listDispatchesCreatedByAny: () => [
              { id: 'dispatch-1', creatorKnotportSessionId: 'sess-a-home', creatorPaneKey: null },
              { id: 'dispatch-2', creatorKnotportSessionId: 'sess-a-2', creatorPaneKey: null }
            ]
          }) as never
      },
      botA,
      {
        listRecords: () => [
          { sessionId: 'sess-a-home', location: { workspaceId: folderWorkspaceKey('fw-a') } },
          { sessionId: 'sess-a-2', location: { workspaceId: folderWorkspaceKey('fw-a') } }
        ],
        cancelSession,
        stopWorker
      }
    )

    expect(result.cancelledSessions).toEqual(['sess-a-2'])
    expect(result.stoppedWorkers).toEqual(['dispatch-2'])
  })

  it('invokes freeze on updateBot when paused is switched to true', async () => {
    const botA = makeBot('bot-a', 'fw-a', 'sess-a-home')
    const pausedBot = { ...botA, paused: true }
    const listDispatchesCreatedByAny = vi.fn(() => [])
    const runtime = {
      bots: {
        list: () => [pausedBot],
        update: vi.fn(async () => pausedBot)
      },
      getOrchestrationDb: () =>
        ({
          listUnreadBotRequests: () => [],
          listDispatchesCreatedByAny
        }) as never,
      listRepos: () => []
    }

    const response = await updateBot({ botId: 'bot-a', updates: { paused: true } }, {
      runtime,
      caller: { kind: 'desktop-ui' }
    } as never)

    expect(response.bot.paused).toBe(true)
    expect(listDispatchesCreatedByAny).toHaveBeenCalledWith(
      { knotportSessionIds: ['sess-a-home'], paneKeys: [] },
      0
    )
  })
})
