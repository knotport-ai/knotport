import { expect, it } from 'vitest'
import { preparePrivateCopilotDatabase } from './private-copilot-database-init'
import {
  ACCOUNT_A,
  ACCOUNT_B,
  createPrivateCopilotHarness,
  makeChatSnapshot
} from './private-copilot-test-harness'

it('ignores an account open that completes after switching accounts', async () => {
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const h = createPrivateCopilotHarness({
    prepareStore: (accountId, path) => {
      preparePrivateCopilotDatabase(path)
      return accountId === ACCOUNT_A ? first.promise : second.promise
    }
  })
  try {
    h.setAccount(ACCOUNT_B, makeChatSnapshot(ACCOUNT_B, []))
    first.resolve()
    await first.promise
    expect(h.service.snapshot()).toEqual({ status: 'off' })
    second.resolve()
    await second.promise
    expect(h.service.snapshot()).toMatchObject({ status: 'ready', accountId: ACCOUNT_B })
  } finally {
    h.cleanup()
  }
})
