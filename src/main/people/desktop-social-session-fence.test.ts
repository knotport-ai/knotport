import { expect, it } from 'vitest'
import { scopePeopleAuth, withDesktopSocialSession } from './desktop-social-session-fence'
import type { WithSyncAuth } from './people-account-ops'

it('drops a delayed A window reply across A to B to A and keeps the other window readable', async () => {
  let left = { account: 'A' }
  const right = { account: 'B' }
  let leftOpen = true
  const response = Promise.withResolvers<string>()

  const fromFormerA = withDesktopSocialSession(
    () => left,
    () => leftOpen,
    () => response.promise
  )
  left = { account: 'B' }
  left = { account: 'A' }
  response.resolve('private reply from the previous A session')
  await expect(fromFormerA).rejects.toThrow('The People session changed.')
  await expect(
    withDesktopSocialSession(
      () => right,
      () => true,
      () => 'current B reply'
    )
  ).resolves.toBe('current B reply')

  const nextResponse = Promise.withResolvers<string>()
  const fromClosedWindow = withDesktopSocialSession(
    () => left,
    () => leftOpen,
    () => nextResponse.promise
  )
  leftOpen = false
  nextResponse.resolve('private reply for a closed window')
  await expect(fromClosedWindow).rejects.toThrow('The People session changed.')
})

it('keeps an outgoing message out of B when credentials resolve after A is withdrawn', async () => {
  const credential = Promise.withResolvers<string>()
  const withAuth: WithSyncAuth = async (call) => ({
    status: 'ok',
    value: await call({ baseUrl: 'https://example.invalid', accessToken: await credential.promise })
  })
  const posts: { credential: string; body: string }[] = []
  let current = true
  const withA = scopePeopleAuth(withAuth, () => current)
  const sendA = withA(async ({ accessToken }) => {
    posts.push({ credential: accessToken, body: 'outgoing A message' })
    return 'A reply'
  })
  current = false

  const withB = scopePeopleAuth(withAuth, () => true)
  const sendB = withB(async ({ accessToken }) => {
    posts.push({ credential: accessToken, body: 'outgoing B message' })
    return 'B reply'
  })
  credential.resolve('synthetic B credential')
  await expect(sendA).resolves.toEqual({ status: 'off' })
  await expect(sendB).resolves.toEqual({ status: 'ok', value: 'B reply' })
  expect(posts).toEqual([{ credential: 'synthetic B credential', body: 'outgoing B message' }])
})
