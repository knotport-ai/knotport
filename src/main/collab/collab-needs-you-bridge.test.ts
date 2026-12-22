import { afterEach, describe, expect, it, vi } from 'vitest'
import { collabTestHost, PROJECT, type CollabTestHost } from './testing/collab-host.test-fixture'

let host: CollabTestHost
afterEach(() => host.dispose())

const only = () => host.service.consensus.read(PROJECT.id).entries[0]!

/** Two agents disagree about how long a host id is, and one of them reports it. */
function raise(propose?: string): string {
  const signal = (name: string, assumes: string) =>
    host.service.setSignal(host.caller(name), {
      intent: 'Work on host ids',
      touching: [],
      assumes: [assumes],
      state: 'editing'
    }).signal
  signal('a', 'It is 22 long')
  const other = signal('b', 'It is 16 long')
  return host.service.challenge(host.caller('a'), {
    target: { signal: other.id },
    because: 'It is 22 long',
    propose
  }).id
}

async function raiseCard(propose?: string): Promise<string> {
  raise(propose)
  await vi.waitFor(() =>
    expect(host.itemStore.get(only().needsYou?.itemUid ?? '')?.status).toBe('needs_you')
  )
  return only().needsYou!.itemUid
}

describe('the decision item of a conflict', () => {
  it('makes none without a local bot, and the sidebar answer still settles it', async () => {
    host = collabTestHost({ botId: null })
    const id = raise()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(only()).toMatchObject({ state: 'conflicting', needsYou: null })
    host.service.resolve(PROJECT.id, id, 'side_a')
    expect(only()).toMatchObject({ state: 'active', claim: 'It is 22 long' })
  })

  it('takes the words the owner typed as the conclusion', async () => {
    host = collabTestHost()
    const uid = await raiseCard()
    host.reply(uid, 'Accept both 16 and 22 until March')
    await vi.waitFor(() => expect(host.itemStore.get(uid)?.status).toBe('done'))
    expect(only()).toMatchObject({ state: 'active', claim: 'Accept both 16 and 22 until March' })
  })

  it('records a known divergence that names both ways', async () => {
    host = collabTestHost()
    host.reply(await raiseCard(), 'Continue separately (known divergence)')
    await vi.waitFor(() => expect(only().state).toBe('active'))
    expect(only().resolution).toBe('divergence')
    expect(only().claim).toContain('It is 22 long')
    expect(only().claim).toContain('It is 16 long')
  })

  it('offers the proposal the challenger made', async () => {
    host = collabTestHost()
    host.reply(
      await raiseCard('Read the length from the header'),
      'Adopt the proposal: Read the length from the header'
    )
    await vi.waitFor(() =>
      expect(only()).toMatchObject({ state: 'active', claim: 'Read the length from the header' })
    )
  })

  it('closes the card when the owner decides in the sidebar', async () => {
    host = collabTestHost()
    const uid = await raiseCard()
    host.service.resolve(PROJECT.id, only().id, 'not_conflict')
    await vi.waitFor(() => expect(host.itemStore.get(uid)?.status).toBe('done'))
    expect(only().state).toBe('withdrawn')
  })

  it('closes a dismissed card and leaves the conflict to the sidebar', async () => {
    host = collabTestHost()
    const uid = await raiseCard()
    host.dismiss(uid)
    await vi.waitFor(() => expect(host.itemStore.get(uid)?.status).toBe('done'))
    expect(only()).toMatchObject({ state: 'conflicting', needsYou: null })
  })

  it('takes an answer given while Knotport was closed', async () => {
    host = collabTestHost()
    const uid = await raiseCard()
    host.service.dispose()
    host.itemStore.ownerComment(uid, 'Not a conflict', { kind: 'owner' })
    const restarted = host.startService()
    restarted.start()
    await vi.waitFor(() =>
      expect(restarted.consensus.read(PROJECT.id).entries[0]?.state).toBe('withdrawn')
    )
    restarted.dispose()
  })
})
