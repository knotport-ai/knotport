import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { ContextIndexDb } from '../context-adapters/context-index-db'
import type { ExternalClient } from './external-client-store'
import { appleSourceAuthorized, runHubApple, type HubAppleRoute } from './hub-apple'

let db: ContextIndexDb
let client: ExternalClient
const route = vi.fn<HubAppleRoute>()

const WRITE = {
  action: 'createReminder',
  calendarId: 'list-1',
  title: 'Water the plants',
  timeZone: 'Europe/London'
}

beforeEach(() => {
  db = new ContextIndexDb(':memory:')
  client = db.externalClients.create({
    agent: 'claude',
    label: 'Claude Code',
    transport: 'stdio'
  }).client
  db.grants.put(externalClientPrincipalKey(client.id), 'apple-reminders', {
    mode: 'ask_on_write',
    principalType: 'external_client'
  })
  route.mockReset().mockResolvedValue([])
})
afterEach(() => db.close())

describe('an Apple operation of an attached agent', () => {
  it('reads as that agent, without claiming an approval', async () => {
    await runHubApple(route, db, client, { action: 'listReminderLists' }).catch(() => undefined)
    const [job] = route.mock.calls[0]
    expect(job).toMatchObject({
      botId: externalClientPrincipalKey(client.id),
      botName: 'Claude Code',
      source: 'apple-reminders'
    })
    expect(job.ownerApproved).toBeUndefined()
  })

  it('writes only with the approval it runs under, keyed by it', async () => {
    await expect(runHubApple(route, db, client, WRITE)).rejects.toThrow()
    expect(route).not.toHaveBeenCalled()
    const id = '3f0c2f0e-6b57-4c39-9b54-0a5b3f7a1c11'
    await runHubApple(route, db, client, WRITE, id).catch(() => undefined)
    expect(route.mock.calls[0][0]).toMatchObject({
      ownerApproved: true,
      operation: { idempotencyKey: id, title: 'Water the plants' }
    })
  })

  it('stops while running once the agent is detached or its grant is off', async () => {
    route.mockImplementation(async (_job, validate) => {
      await validate()
      return []
    })
    db.grants.put(externalClientPrincipalKey(client.id), 'apple-reminders', {
      mode: 'off',
      principalType: 'external_client'
    })
    await expect(runHubApple(route, db, client, { action: 'listReminderLists' })).rejects.toThrow(
      'may no longer use'
    )
  })

  it('needs a Mac window', async () => {
    await expect(
      runHubApple(undefined, db, client, { action: 'listReminderLists' })
    ).rejects.toThrow('Knotport open on a Mac')
  })
})

it('counts a source only when macOS already allows all of it', async () => {
  route.mockResolvedValue({ authorization: 'fullAccess', granted: false })
  expect(await appleSourceAuthorized(route, 'apple-calendar')).toBe(true)
  expect(route.mock.calls[0][0].operation).toBeUndefined()
  route.mockResolvedValue({ authorization: 'notDetermined', granted: false })
  expect(await appleSourceAuthorized(route, 'apple-calendar')).toBe(false)
  route.mockRejectedValue(new Error('busy'))
  expect(await appleSourceAuthorized(route, 'apple-calendar')).toBe(false)
  expect(await appleSourceAuthorized(undefined, 'apple-calendar')).toBe(false)
})
