import { expect, test } from '@playwright/test'

test('bot replies keep literal provider names without a runtime header', async ({ page }) => {
  test.setTimeout(90_000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()
  )
  await page.goto('/fixtures.html?id=native-chat/NativeChatRuntimeLabel:switchedBotChat', {
    waitUntil: 'domcontentloaded'
  })

  const chat = page.locator('[data-fixture-transcript]')
  await expect(chat).toBeVisible({ timeout: 30_000 })
  const replies = chat.locator(
    '[data-native-chat-message-author="agent"]:not([data-native-chat-row-key])'
  )
  const stored = replies.filter({ hasText: 'READY — Tomorrow is running on Codex.' })
  const storedBody = stored.locator('[data-native-chat-find-entry]')
  const streamed = replies.filter({
    hasText: 'Tomorrow is READY for the final packaging smoke test.'
  })
  const streamedBody = streamed.locator('[data-native-chat-find-entry]')
  const settled = chat
    .locator('[data-native-chat-turn-status="settled"]')
    .filter({ hasText: 'Worked for 3s' })

  await expect(
    storedBody.getByText('READY — Tomorrow is running on Codex.', { exact: true })
  ).toBeVisible()
  await expect(stored.getByText('Codex', { exact: true })).toHaveCount(0)
  expect((await storedBody.boundingBox())?.y).toBe((await stored.boundingBox())?.y)
  await expect(settled.getByRole('img', { name: 'Tomorrow' })).toHaveCount(1)
  await expect(chat.getByRole('separator', { name: 'Switched from Codex to Claude' })).toBeVisible()

  await chat.dispatchEvent('fixture-stream-reply')
  await expect(chat.locator('[data-native-chat-turn-status="active"]')).toBeVisible()
  await expect(
    streamedBody.getByText('Tomorrow is READY for the final packaging smoke test.', { exact: true })
  ).toBeVisible()
  await expect(streamedBody.getByText('Claude', { exact: true })).toBeVisible()
  await expect(streamed.getByText('Claude', { exact: true })).toHaveCount(1)

  await chat.dispatchEvent('fixture-finish-turn')
  await expect(settled.getByRole('img', { name: 'Tomorrow' })).toHaveCount(2)
  await expect(
    streamedBody.getByText('Tomorrow is READY for the final packaging smoke test.', { exact: true })
  ).toBeVisible()
  await expect(streamed.getByText('Claude', { exact: true })).toHaveCount(1)
})
