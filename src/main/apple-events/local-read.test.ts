import { execFileSync } from 'node:child_process'
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import {
  AppleAccess,
  AppleOperation,
  appleResult,
  type AppleAuthorization,
  type AppleJob
} from '../../shared/bots/apple-events'
import { APPLE_TEXT_LIMIT, AppleFolderId } from '../../shared/bots/apple-local-read'
import { AppleBroker } from './apple-broker'
import { SelectedFolders } from './selected-folders'

const foreground = () => true
const validate = async () => {}
const contacts = { botId: 'owner-bot', source: 'apple-contacts' } as const
const folders = { botId: 'owner-bot', source: 'selected-folders' } as const
const result = {
  displayName: 'Maya Chen',
  organization: 'Example Studio',
  jobTitle: 'Producer',
  emails: ['maya@example.test'],
  phones: ['+1 202 555 0100']
}
const lookup = AppleOperation.parse({
  action: 'searchContacts',
  by: 'name',
  query: 'Maya',
  limit: 25
})
const lookupJob: AppleJob = { ...contacts, botName: 'Tomorrow', operation: lookup }
const sources = new URL('../../../native/local-read-macos/local-read.m', import.meta.url)
const entitlements = new URL('../../../resources/build/entitlements.mac.plist', import.meta.url)

function desktop(
  initial: AppleAuthorization,
  local?: { folders: SelectedFolders; pickFolder: () => Promise<string> }
) {
  const state = { authorization: initial }
  const native = {
    getAuthorizationStatus: vi.fn(async () => state.authorization),
    requestFullAccess: vi.fn(async () => state.authorization),
    perform: vi.fn(async (): Promise<unknown> => [result])
  }
  const broker = new AppleBroker({
    ...local,
    native,
    receipts: '',
    review: vi.fn(async () => true),
    settings: vi.fn(async () => {})
  })
  return { broker, state, native }
}

it.each(['denied', 'restricted', 'notDetermined'] as const)(
  'fails closed for Contacts in %s without prompting during lookup',
  async (state) => {
    const { broker, native } = desktop(state)
    await expect(broker.run(lookupJob, validate)).rejects.toThrow()
    expect(native.requestFullAccess).not.toHaveBeenCalled()
    expect((await broker.access({ ...contacts, action: 'connect' }, foreground)).granted).toBe(
      false
    )
    expect(native.requestFullAccess).toHaveBeenCalledTimes(state === 'notDetermined' ? 1 : 0)
    expect(native.perform).not.toHaveBeenCalled()
  }
)

it('requires explicit macOS consent and discards Contacts results after disconnect', async () => {
  const { broker, state, native } = desktop('notDetermined')
  const request = { ...contacts, action: 'connect' } as const
  await expect(broker.access(request, () => false)).rejects.toThrow()
  expect(native.requestFullAccess).not.toHaveBeenCalled()
  native.requestFullAccess.mockImplementationOnce(async () => {
    state.authorization = 'fullAccess'
    return state.authorization
  })
  await broker.access(request, foreground)
  expect(native.requestFullAccess).toHaveBeenCalledExactlyOnceWith('contacts')
  await expect(broker.run({ ...lookupJob, botId: 'other-bot' }, validate)).rejects.toThrow()
  await expect(broker.run(lookupJob, validate)).resolves.toEqual([result])
  native.perform.mockImplementationOnce(async () => {
    await broker.access({ ...contacts, action: 'disconnect' }, foreground)
    return [result]
  })
  await expect(broker.run(lookupJob, validate)).rejects.toThrow()
  expect(await broker.status(contacts)).toEqual({ authorization: 'fullAccess', granted: false })
  expect((await desktop('fullAccess').broker.status(contacts)).granted).toBe(false)
})

it('enforces the Contacts cap and only accepts the selected contact fields', async () => {
  expect(AppleOperation.safeParse({ ...lookup, limit: 26 }).success).toBe(false)
  expect(AppleOperation.safeParse({ ...lookup, query: '  ' }).success).toBe(false)
  expect(AppleOperation.safeParse({ action: 'listContacts' }).success).toBe(false)
  expect(
    appleResult(
      lookup,
      Array.from({ length: 25 }, () => ({ ...result }))
    )
  ).toHaveLength(25)
  expect(() =>
    appleResult(
      lookup,
      Array.from({ length: 26 }, () => ({ ...result }))
    )
  ).toThrow()
  expect(() => appleResult(lookup, [{ ...result, note: 'Private note' }])).toThrow()
  const [source, plist] = await Promise.all([
    readFile(sources, 'utf8'),
    readFile(entitlements, 'utf8')
  ])
  expect(source).not.toMatch(/CNContactNoteKey|contact\.note\b/)
  expect(source).toContain('requestedLimit.integerValue > 25')
  expect(plist).toContain('com.apple.security.personal-information.addressbook')
  expect(plist).not.toContain('com.apple.developer.contacts.notes')
})

it('accepts only bounded relative paths and only picker actions from the owner-side contract', () => {
  const folderId = 'dbf073dc-7937-449d-bfae-ab852019a262'
  for (const path of [
    '../private.txt',
    '/private.txt',
    'nested/../../private.txt',
    'nested//file',
    'nested\\file',
    'x\0y'
  ]) {
    expect(AppleOperation.safeParse({ action: 'readFolderText', folderId, path }).success).toBe(
      false
    )
  }
  expect(
    AppleOperation.safeParse({ action: 'listFolderEntries', folderId, depth: 5 }).success
  ).toBe(false)
  expect(
    AppleOperation.safeParse({ action: 'listFolderEntries', folderId, limit: 101 }).success
  ).toBe(false)
  expect(
    AppleAccess.safeParse({ ...folders, action: 'addFolder', path: '/unapproved' }).success
  ).toBe(false)
})

describe.skipIf(process.platform !== 'darwin')('macOS selected-folder native read boundary', () => {
  let work: string
  let root: string
  let other: string
  let readNativeFolder: (request: object) => Promise<unknown>

  beforeAll(async () => {
    work = await realpath(await mkdtemp(join(tmpdir(), 'selected-folders-test-')))
    root = join(work, 'selected')
    other = join(work, 'outside')
    await Promise.all([mkdir(root), mkdir(other)])
    const require = createRequire(import.meta.url)
    const packager: unknown = require('../../../config/scripts/desktop-distribution/macos/eventkit-addon.cjs')
    if (
      !packager ||
      typeof packager !== 'object' ||
      !('buildLocalReadAddon' in packager) ||
      typeof packager.buildLocalReadAddon !== 'function'
    ) {
      throw new Error('Missing native addon build hook.')
    }
    packager.buildLocalReadAddon(work, process.arch === 'arm64' ? 3 : 1)
    execFileSync('/usr/bin/lipo', [
      join(work, 'knotport_local_read.node'),
      '-verify_arch',
      process.arch === 'arm64' ? 'arm64' : 'x86_64'
    ])
    const native: unknown = require(join(work, 'knotport_local_read.node'))
    if (
      !native ||
      typeof native !== 'object' ||
      !('perform' in native) ||
      typeof native.perform !== 'function'
    ) {
      throw new Error('Missing native addon entry point.')
    }
    const perform = native.perform
    readNativeFolder = async (request) => {
      const reply = z
        .string()
        .parse(await perform(JSON.stringify({ entity: 'folders', ...request })))
      return z.object({ value: z.unknown().optional() }).parse(JSON.parse(reply)).value
    }
  }, 30_000)

  afterAll(async () => {
    if (work) {
      await rm(work, { recursive: true, force: true })
    }
  })

  it('bounds listing and text, refuses traversal and symlinks, and revokes immediately', async () => {
    const secret = 'Outside the selected folder'
    await mkdir(join(root, 'nested'))
    await Promise.all([
      writeFile(join(other, 'private.txt'), secret),
      writeFile(
        join(root, 'nested', 'large.txt'),
        `${'x'.repeat(APPLE_TEXT_LIMIT - 1)}🍐 and more`
      ),
      symlink(join(other, 'private.txt'), join(root, 'link')),
      symlink(other, join(root, 'nested', 'external'))
    ])
    const pickFolder = vi.fn(async () => root)
    const { broker } = desktop('fullAccess', {
      folders: new SelectedFolders(work, readNativeFolder),
      pickFolder
    })
    await broker.access({ ...folders, action: 'addFolder' }, foreground)
    const job = { ...folders, botName: 'Tomorrow' }
    const list = { ...job, operation: { action: 'listFolders' } } as const
    await expect(broker.run(list, validate)).rejects.toThrow()
    const state = await broker.access({ ...folders, action: 'connect' }, foreground)
    const folderId = AppleFolderId.parse(state.folders?.[0]?.id)
    await expect(broker.run(list, validate)).resolves.toEqual([{ id: folderId, name: 'selected' }])
    await expect(broker.run({ ...list, botId: 'other-bot' }, validate)).rejects.toThrow()
    const run = async (input: Record<string, unknown>) => {
      const operation = AppleOperation.parse({ ...input, folderId })
      return broker.run({ ...job, operation }, validate)
    }
    const pin = await readNativeFolder({ kind: 'inspect', root })
    expect(pin).toBeTypeOf('string')
    await expect(
      readNativeFolder({
        kind: 'operation',
        root,
        pin,
        operation: { action: 'readFolderText', path: '../outside/private.txt' }
      })
    ).resolves.toBeUndefined()
    await expect(
      run({ action: 'readFolderText', path: '../outside/private.txt' })
    ).rejects.toThrow()
    await expect(run({ action: 'readFolderText', path: 'link' })).rejects.toThrow()
    await expect(
      run({ action: 'readFolderText', path: 'nested/external/private.txt' })
    ).rejects.toThrow()
    await expect(run({ action: 'listFolderEntries', depth: 1 })).resolves.toEqual({
      entries: [{ kind: 'directory', path: 'nested' }],
      truncated: false
    })
    await expect(run({ action: 'listFolderEntries', depth: 2, limit: 1 })).resolves.toMatchObject({
      entries: [{ kind: 'directory', path: 'nested' }],
      truncated: true
    })
    await expect(
      run({ action: 'readFolderMetadata', path: 'nested/large.txt' })
    ).resolves.toMatchObject({
      kind: 'file',
      bytes: Buffer.byteLength(`${'x'.repeat(APPLE_TEXT_LIMIT - 1)}🍐 and more`)
    })
    await expect(run({ action: 'readFolderText', path: 'nested/large.txt' })).resolves.toEqual({
      text: 'x'.repeat(APPLE_TEXT_LIMIT - 1),
      truncated: true
    })
    pickFolder.mockResolvedValueOnce(other)
    const expanded = await broker.access({ ...folders, action: 'addFolder' }, foreground)
    const otherId = AppleFolderId.parse(
      expanded.folders?.find((folder) => folder.name === 'outside')?.id
    )
    await broker.access({ ...folders, action: 'removeFolder', folderId }, foreground)
    await expect(run({ action: 'readFolderText', path: 'nested/large.txt' })).rejects.toThrow()
    await expect(broker.run(list, validate)).resolves.toEqual([{ id: otherId, name: 'outside' }])
    await broker.access({ ...folders, action: 'removeFolder', folderId: otherId }, foreground)
    expect(await broker.status(folders)).toMatchObject({ folders: [], granted: false })
  })

  it('rejects home and treats a replaced folder as missing until the owner picks it again', async () => {
    const selected = new SelectedFolders(work, readNativeFolder)
    await expect(selected.add(folders.botId, work, foreground)).rejects.toThrow(
      'Choose a specific folder'
    )
    await selected.add(folders.botId, other, foreground)
    const [prior] = await selected.status(folders.botId)
    await rename(other, join(work, 'original'))
    await mkdir(other)
    expect(await selected.status(folders.botId)).toEqual([{ ...prior, available: false }])
    await selected.add(folders.botId, other, foreground)
    expect(await selected.status(folders.botId)).toEqual([
      { id: expect.not.stringMatching(prior.id), name: prior.name, available: true }
    ])
  })
})
