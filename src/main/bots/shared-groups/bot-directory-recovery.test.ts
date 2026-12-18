import { expect, it, vi } from 'vitest'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { installBotDirectoryRecovery } from './bot-directory-recovery'

const accountId = AccountIdSchema.parse('acct_recovery')

function ready(reachable: boolean): ChatSnapshot {
  return {
    status: 'ready',
    accountId,
    reachable,
    realtimeConnected: reachable,
    conversationsByPeer: {},
    groups: [],
    revision: 1
  }
}

it('re-registers on the offline-to-online edge and on OS resume, until disposed', () => {
  const recover = vi.fn(async () => {})
  let resume: (() => void) | undefined
  const stop = vi.fn()
  const recovery = installBotDirectoryRecovery(
    { recover },
    {
      onSystemResume: (listener) => {
        resume = listener
        return stop
      }
    }
  )
  // Coming online for the first time is the sign-in pass's job.
  recovery.observeChat({ status: 'off' })
  recovery.observeChat(ready(true))
  expect(recover).not.toHaveBeenCalled()
  // A repeated reading is not an edge; only the flip back online triggers a pass.
  recovery.observeChat(ready(false))
  recovery.observeChat(ready(false))
  recovery.observeChat(ready(true))
  recovery.observeChat(ready(true))
  expect(recover).toHaveBeenCalledTimes(1)
  // Sign-out followed by sign-in is covered by onSignedIn, not by recovery.
  recovery.observeChat({ status: 'off' })
  recovery.observeChat(ready(true))
  expect(recover).toHaveBeenCalledTimes(1)
  resume?.()
  expect(recover).toHaveBeenCalledTimes(2)
  recovery.dispose()
  expect(stop).toHaveBeenCalledOnce()
})

it('swallows a recover rejection so a listener never throws into the power or chat loop', async () => {
  const recover = vi.fn(async () => {
    throw new Error('closed')
  })
  const recovery = installBotDirectoryRecovery({ recover }, { onSystemResume: () => () => {} })
  recovery.observeChat(ready(false))
  expect(() => recovery.observeChat(ready(true))).not.toThrow()
  await Promise.resolve()
  expect(recover).toHaveBeenCalledOnce()
})
