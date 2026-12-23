import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotItemBotActor } from '../../../../../../bots/bot-items-input'
import { BotItemsStore } from '../../../../../../bots/bot-items-store'
import type { RpcContext } from '../../../../core'
import { coordinatorPaneKey } from '../release/worker-release.test-fixture'
import { createRetryStartFixture } from './worker-retry-start.test-fixture'

vi.mock('../../../bots-items-caller', () => ({
  itemsAccess: () => ({ kind: 'everyone' }),
  itemsWriter: (sessionId: string | undefined) => {
    if (!sessionId?.startsWith('bot-')) {
      throw new Error('Not a bot chat')
    }
    return {
      bot: { id: sessionId },
      actor: { kind: 'bot', botId: sessionId, chatId: 'home' },
      source: { kind: 'home' },
      actsForAccounts: null
    }
  }
}))

const BOT: BotItemBotActor = { kind: 'bot', botId: 'bot-1', chatId: 'home' }

describe('worker-start --retry-of at the verification retry limit', () => {
  const closers: (() => void)[] = []
  afterEach(() => {
    closers.splice(0).forEach((close) => close())
    vi.restoreAllMocks()
  })

  /** A Task out of retries, whose failed worker is linked to one of the bot's items. */
  async function atLimit() {
    const { db, runtime, callStart, startFailedAttempt } = createRetryStartFixture()
    const store = BotItemsStore.open(':memory:')
    closers.push(
      () => db.close(),
      () => store.dispose()
    )
    const failed = await startFailedAttempt({ agent: 'codex' })
    db.db.prepare('UPDATE tasks SET attempts = 2 WHERE id = ?').run(failed.taskId)
    const { uid } = store.add(
      {
        ownerBotId: BOT.botId,
        chatId: BOT.chatId,
        source: { kind: 'home', title: null },
        title: 'Fix the login page',
        status: 'working',
        links: [{ kind: 'dispatch', ref: failed.dispatchId }]
      },
      BOT
    )
    const changed = vi.fn()
    Object.defineProperty(runtime, 'botItems', {
      value: {
        changed,
        existingStore: async () => ({
          get: async (id: string) => store.get(id),
          set: async (...args: Parameters<BotItemsStore['set']>) => store.set(...args),
          itemsLinking: async (...args: Parameters<BotItemsStore['itemsLinking']>) =>
            store.itemsLinking(...args)
        })
      }
    })
    const retry = (sessionId?: string) => {
      const context = {
        runtime,
        ...(sessionId
          ? {
              orchestrationCaller: {
                sessionId,
                workspaceId: 'repo::worktree',
                address: 'term_coord',
                terminalHandle: 'term_coord',
                paneKey: coordinatorPaneKey,
                knotportSessionId: null
              }
            }
          : {})
      }
      return callStart(
        { task: failed.taskId, from: 'term_coord', retryOf: failed.dispatchId },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a refused start reads only the caller.
        context as unknown as RpcContext
      )
    }
    return { store, uid, failed, changed, retry, callStart }
  }

  it('puts the linked item in Needs you and still refuses the start', async () => {
    const { store, uid, changed, retry } = await atLimit()
    await expect(retry('bot-1')).rejects.toMatchObject({
      code: 'retry_limit_reached',
      data: { attempts: 2, maxRetries: 2, itemEscalated: true }
    })
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: { intent: 'decision', context: expect.stringContaining('attempt failed') }
    })
    expect(changed).toHaveBeenCalledWith([{ uid, ownerBotId: 'bot-1' }])

    // Refused again: one question is enough.
    const refusal = await retry('bot-1').catch((error: unknown) => error)
    expect(refusal).toMatchObject({ code: 'retry_limit_reached' })
    expect(refusal).not.toHaveProperty('data.itemEscalated')
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it.each([['bot-2'], [undefined]])('leaves the item alone for caller %s', async (sessionId) => {
    const { store, uid, changed, retry } = await atLimit()
    await expect(retry(sessionId)).rejects.toMatchObject({ code: 'retry_limit_reached' })
    expect(store.getStatus(uid)).toBe('working')
    expect(changed).not.toHaveBeenCalled()
  })

  it('leaves the item alone when a start fails for another reason', async () => {
    const { store, uid, failed, callStart } = await atLimit()
    await expect(
      callStart({ task: 'task_missing', from: 'term_coord', retryOf: failed.dispatchId })
    ).rejects.not.toMatchObject({ code: 'retry_limit_reached' })
    expect(store.getStatus(uid)).toBe('working')
  })
})
