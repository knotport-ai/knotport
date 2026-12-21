import { expect, it, vi } from 'vitest'
import type { ChatSnapshot } from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { installBotDirectoryRecovery } from './bot-directory-recovery'

const accountId = AccountIdSchema.parse('acct_recovery')

function ready(reachable: boolean, realtimeConnected = reachable): ChatSnapshot {
  return {
    status: 'ready',
    accountId,
    reachable,
    realtimeConnected,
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

it('recovers when realtime reconnects after an OS wake that raced ahead of Wi-Fi association', () => {
  const recover = vi.fn(async () => {})
  let resume: (() => void) | undefined
  const recovery = installBotDirectoryRecovery(
    { recover },
    {
      onSystemResume: (listener) => {
        resume = listener
        return () => {}
      }
    }
  )
  recovery.observeChat(ready(true, true))
  expect(recover).not.toHaveBeenCalled()

  // Lid opens before Wi-Fi associates: immediate wake pass runs, then stale pre-sleep socket drops.
  resume?.()
  expect(recover).toHaveBeenCalledTimes(1)
  recovery.observeChat(ready(true, false))
  expect(recover).toHaveBeenCalledTimes(1)

  // Wi-Fi finishes associating and realtime reconnects while HTTP reachability never flipped to false.
  recovery.observeChat(ready(true, true))
  expect(recover).toHaveBeenCalledTimes(2)
  recovery.dispose()
})
