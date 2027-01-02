import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DeepLinkState } from './deep-link-state'
import { keepReceivedInvite } from './keep-received-invite'
import { PendingInviteStore } from './pending-invite-store'

const FIRST = `p_${'Ab3_'.repeat(8)}`
const SECOND = `g_${'Cd4-'.repeat(8)}`
const DAY = 86_400_000

let folder: string
let file: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pending-invite-'))
  file = join(folder, 'pending-invite.json')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(folder, { recursive: true, force: true })
})

const open = (now?: () => number): PendingInviteStore => new PendingInviteStore(() => file, now)

it('keeps an invite through a restart until it is used or dismissed', async () => {
  const first = open()
  await first.save(FIRST)
  expect(await first.peek()).toEqual({ invite: FIRST, fresh: true })
  expect(await first.peek()).toEqual({ invite: FIRST, fresh: false })

  const restarted = open()
  expect(await restarted.peek()).toEqual({ invite: FIRST, fresh: false })
  await restarted.clear(FIRST)
  expect(await restarted.peek()).toBeNull()
  expect(await open().peek()).toBeNull()
  await expect(stat(file)).rejects.toThrow()
})

it.skipIf(process.platform === 'win32')('lets only the owner read the file', async () => {
  await open().save(FIRST)
  expect((await stat(file)).mode & 0o777).toBe(0o600)
})

it('keeps a newer invite when an older window closes', async () => {
  const store = open()
  await store.save(FIRST)
  await store.save(SECOND)
  await store.clear(FIRST)
  expect((await store.peek())?.invite).toBe(SECOND)
  expect(await readFile(file, 'utf8')).toContain(SECOND)
})

it('forgets an invite once it was accepted, however it is written, and only that one', async () => {
  const store = open()
  await store.save(`https://knotport.com/invite/${FIRST}`)
  expect(await store.accept(FIRST, async () => 'joined')).toBe('joined')
  expect(await open().peek()).toBeNull()

  await store.save(FIRST)
  await store.accept(FIRST, async () => {
    await store.save(SECOND)
  })
  expect((await open().peek())?.invite).toBe(SECOND)
})

it('offers an invite to nobody else while it is being accepted, and again when that failed', async () => {
  const store = open()
  await store.save(FIRST)
  let refuse = (_error: Error): void => {}
  const accepting = store.accept(
    FIRST,
    () =>
      new Promise((_resolve, reject) => {
        refuse = reject
      })
  )
  let offered: unknown = 'not yet'
  const peek = store.peek().then((pending) => {
    offered = pending?.invite
  })
  await new Promise((resolve) => setImmediate(resolve))
  expect(offered).toBe('not yet')
  refuse(new Error('offline'))
  await expect(accepting).rejects.toThrow('offline')
  await peek
  expect(offered).toBe(FIRST)
  expect((await open().peek())?.invite).toBe(FIRST)

  // Another link does not wait for it.
  void store.accept(FIRST, () => new Promise(() => {}))
  await store.save(SECOND)
  expect((await store.peek())?.invite).toBe(SECOND)
})

it('deletes an invite nobody opened for 30 days, also one from before this start', async () => {
  let now = 1_000
  await open(() => now).save(FIRST)
  now += 29 * DAY
  await open(() => now).forgetExpired()
  expect(await readFile(file, 'utf8')).toContain(FIRST)
  now += 2 * DAY
  await open(() => now).forgetExpired()
  await expect(stat(file)).rejects.toThrow()

  const store = open(() => now)
  await store.save(FIRST)
  now += 31 * DAY
  expect(await store.peek()).toBeNull()
  await expect(stat(file)).rejects.toThrow()
})

it.each(['{"invite":"notes","savedAt":1}', `{"invite":"${FIRST}"`])(
  'deletes a file it cannot read: %s',
  async (text) => {
    await writeFile(file, text)
    expect(await open().peek()).toBeNull()
    await expect(stat(file)).rejects.toThrow()
  }
)

it('never writes the link to a log, also when the disk refuses it', async () => {
  const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {})
  )
  const store = new PendingInviteStore(() => join(file, 'not', 'a', 'folder'))
  await writeFile(file, '')
  await store.save(FIRST)
  expect((await store.peek())?.invite).toBe(FIRST)
  const text = JSON.stringify(said.flatMap((spy) => spy.mock.calls))
  expect(text).toContain('[invites]')
  expect(text).not.toContain(FIRST)
})

it('tells the window only that an invite waits, never which one', async () => {
  const deepLinks = new DeepLinkState()
  const pendingInvite = open()
  const send = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these two members are used.
  const mainWindow = { isDestroyed: () => false, webContents: { send } } as never
  keepReceivedInvite({ deepLinks, pendingInvite, mainWindow })
  expect(send).not.toHaveBeenCalled()
  deepLinks.capture([`knotport://invite/${FIRST}`])
  keepReceivedInvite({ deepLinks, pendingInvite, mainWindow })
  expect(send.mock.calls).toEqual([['invites:pending']])
  expect(await pendingInvite.peek()).toEqual({ invite: `knotport://invite/${FIRST}`, fresh: true })
  // The write is still on its way, and the folder goes away with the test.
  await vi.waitFor(async () => expect(await readFile(file, 'utf8')).toContain(FIRST))
})

it.each([
  `https://knotport.com/invite/${SECOND}`,
  `https://allchat.knotport.com/claim/${FIRST}?from=mail`
])('keeps %s from a second instance, through a restart, for after signing in', async (url) => {
  const sidecar = new DeepLinkState()
  sidecar.capture(['knotport', url])
  const deepLinks = new DeepLinkState()
  deepLinks.capture(sidecar.drainArguments())
  const pendingInvite = open()
  keepReceivedInvite({ deepLinks, pendingInvite, mainWindow: null })
  expect(await pendingInvite.peek()).toEqual({ invite: url, fresh: true })
  await vi.waitFor(async () => expect(await readFile(file, 'utf8')).toContain(url))

  const restarted = open()
  expect(await restarted.peek()).toEqual({ invite: url, fresh: false })
  // However it is written, it is the same invite.
  await restarted.clear(url.includes(FIRST) ? FIRST : SECOND)
  await expect(stat(file)).rejects.toThrow()
})
