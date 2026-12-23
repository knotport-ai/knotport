import {
  agentSessionAttachmentReferences,
  agentSessionAttachmentStoreRoot
} from '../../../native-chat/agent-session-attachments/agent-session-attachment-references'
import {
  agentSessionSendBodyFingerprint,
  agentSessionSendFields,
  structuredAgentSessionSendBody
} from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { randomUUID } from 'node:crypto'
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  truncate,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOT_ATTACHMENT_READ_CHUNK } from '../../../../shared/rpc-contract/bot-attachment-download'
import { AgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store'
import { setAgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { MOBILE_RPC_METHOD_ALLOWLIST } from '../server/runtime-rpc-mobile-method-allowlist'
import { RpcDispatcher } from '../dispatcher'
import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import {
  BOT_ATTACHMENTS_OWNER_READ_CHUNK,
  projectChatAttachmentMessage,
  projectItemAttachmentEvents
} from './bots-attachments-owner'
import type { BotItemRecord } from '../../../bots/bot-items-records'
import { eventViewOf } from '../../../bots/bot-items-rows'
import {
  materializeSessionScopedAttachmentPath,
  scopeMessageAttachmentsForSession,
  SESSION_ATTACHMENTS_SCOPE_DIR_NAME
} from '../../../security/session-attachment-scope'
import { visibleThreadRows } from '../../gateway/gateway-visible-thread'

const mocks = vi.hoisted(() => ({ mayMessage: vi.fn(() => true), historyItem: vi.fn() }))
vi.mock('../../gateway/gateway-bot-chat-access', () => ({
  gatewayMayMessageBotChat: mocks.mayMessage
}))
vi.mock('../../../../shared/bots/bot-homes', () => ({ botOfHomeWorkspace: () => ({ id: 'bot' }) }))
vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: { store: { getConversation: () => ({ location: { workspaceId: 'bot-home' } }) } },
    historyItem: mocks.historyItem
  })
}))

let root: string
let store: AgentSessionAttachmentStore
const ITEM = 'item-delivery'
const CHAT = 'bot-chat'
const MESSAGE = 'message-files'
const COMMENT = 'e42'
const FILE_BYTES = 192 * 1024
const records = new Map<
  string,
  { uid: string; ownerBotId: string; actsForAccounts: string[] | null }
>()
let commentFiles: string[]
let commentText: string
let revoked: boolean
let events: ReturnType<typeof vi.fn>
const device = (): RpcDispatchStreamingOptions => ({
  clientKind: 'mobile',
  callerScope: { kind: 'mobile' },
  pairedDeviceId: 'fixture-device',
  pairedAttachmentGrant: () => (revoked ? 'revoked' : undefined)
})
let runtime: KnotportRuntimeService
let dispatcher: RpcDispatcher

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'paired-files-test-'))
  store = new AgentSessionAttachmentStore(agentSessionAttachmentStoreRoot(root), {
    hasSession: () => true
  })
  setAgentSessionAttachmentStore(store)
  records.clear()
  records.set(ITEM, { uid: ITEM, ownerBotId: 'bot', actsForAccounts: null })
  records.set('second-item', { uid: 'second-item', ownerBotId: 'bot', actsForAccounts: null })
  records.set('teammate-item', {
    uid: 'teammate-item',
    ownerBotId: 'bot',
    actsForAccounts: ['teammate']
  })
  commentFiles = []
  commentText = 'Delivery ready.'
  revoked = false
  mocks.mayMessage.mockReturnValue(true)
  events = vi.fn(async (itemUid: string, after: number) => (after === 41 ? [event(itemUid)] : []))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these runtime services are used by the attachment route.
  runtime = {
    getRuntimeId: () => 'fixture-runtime',
    bots: { enabled: () => true, list: () => [{ id: 'bot' }] },
    botItems: { store: () => ({ get: (uid: string) => records.get(uid) ?? null, events }) }
  } as unknown as KnotportRuntimeService
  dispatcher = new RpcDispatcher({ runtime, methods: [BOT_ATTACHMENTS_OWNER_READ_CHUNK] })
})

afterEach(async () => {
  setAgentSessionAttachmentStore(null)
  vi.resetAllMocks()
  await rm(root, { recursive: true, force: true })
})

function event(itemUid = ITEM) {
  return {
    id: 42,
    itemUid,
    kind: 'commented',
    actor: { kind: 'bot' as const, botId: 'bot', chatId: CHAT },
    createdAt: 1,
    data: { text: commentText, admittedFiles: commentFiles }
  }
}

async function attachments() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: projection only uses the fixture's item ID, bot and audience fields.
  const item = records.get(ITEM) as BotItemRecord
  const [comment] = await projectItemAttachmentEvents(
    { runtime, ...device(), caller: { kind: 'paired-device', deviceId: 'fixture-device' } },
    item,
    [eventViewOf(event())]
  )
  const data = comment!.data
  expect(data.text).toBe(commentText)
  return Array.isArray(data.mobileAttachments) ? data.mobileAttachments : []
}

const params = (attachmentId: string, offset = 0) => ({
  itemId: ITEM,
  commentId: COMMENT,
  attachmentId,
  offset
})

const request = (params: unknown, options = device()) =>
  dispatcher.dispatch(
    { id: 'read', authToken: '', method: BOT_ATTACHMENT_READ_CHUNK, params },
    options
  )

function refusal(response: Awaited<ReturnType<typeof request>>, code: string) {
  expect(response).toMatchObject({ ok: false, error: { code } })
  expect(JSON.stringify(response)).not.toContain(root)
}

describe('record-bound attachment downloads', () => {
  it.each(['pdf', 'zip', 'md', 'html', 'csv'])(
    'reassembles a %s across the chunk boundary',
    async (extension) => {
      const bytes = Buffer.alloc(FILE_BYTES + 17, 0x91)
      bytes[FILE_BYTES - 1] = 1
      bytes[FILE_BYTES] = 2
      commentFiles.push(await store.storeFile(`Delivery.${extension}`, bytes))
      const [file] = await attachments()
      expect(file).toEqual({
        id: expect.any(String),
        name: `Delivery.${extension}`,
        bytes: bytes.length
      })
      expect(MOBILE_RPC_METHOD_ALLOWLIST.has(BOT_ATTACHMENT_READ_CHUNK)).toBe(true)
      const first = await request(params(file.id))
      const tail = await request(params(file.id, FILE_BYTES))
      expect(first).toMatchObject({
        ok: true,
        result: {
          offset: 0,
          bytes: bytes.length,
          data: bytes.subarray(0, FILE_BYTES).toString('base64')
        }
      })
      expect(tail).toMatchObject({
        ok: true,
        result: {
          offset: FILE_BYTES,
          bytes: bytes.length,
          data: bytes.subarray(FILE_BYTES).toString('base64')
        }
      })
    }
  )

  it('projects a structured chat upload, including a file-only gateway row', async () => {
    const path = await store.storeFile('Delivery.csv', Buffer.from('a,b'))
    const uploadId = dirname(path).split('/').at(-1)!
    const body = {
      kind: 'message' as const,
      role: 'user' as const,
      blocks: [],
      fileUploads: [{ uploadId, name: 'Delivery.csv' }]
    }
    const projection = await projectChatAttachmentMessage(CHAT, MESSAGE, body)
    expect(
      visibleThreadRows([{ itemId: MESSAGE, body: { ...body, mobileAttachments: projection } }])
    ).toMatchObject([
      { id: MESSAGE, text: '', mobileAttachments: [{ name: 'Delivery.csv', bytes: 3 }] }
    ])
    mocks.historyItem.mockResolvedValue({ itemId: MESSAGE, body })
    const input = {
      conversationId: CHAT,
      messageId: MESSAGE,
      attachmentId: projection[0]!.id,
      offset: 1
    }
    expect(await request(input)).toMatchObject({
      ok: true,
      result: { offset: 1, bytes: 3, data: 'LGI=' }
    })
    refusal(await request({ ...input, conversationId: 'other-chat' }), 'not_found')
    refusal(await request({ ...input, messageId: 'other-message' }), 'not_found')
    mocks.mayMessage.mockReturnValue(false)
    refusal(await request(input), 'not_found')
  })

  it('binds structured upload receipts to the committed name and conversation', async () => {
    const { uploadId } = await store.startUpload({
      callerKey: 'fixture',
      sessionId: CHAT,
      name: 'Delivery.csv',
      byteLength: 3
    })
    await store.appendChunk({ callerKey: 'fixture', uploadId, offset: 0, contentBase64: 'YSxi' })
    const { path, name } = await store.commitUpload({ callerKey: 'fixture', uploadId })
    expect(store.matchesUpload(uploadId, name, CHAT)).toBe(true)
    expect(store.matchesUpload(uploadId, 'Other.csv', CHAT)).toBe(false)
    expect(store.matchesUpload(uploadId, name, 'other-chat')).toBe(false)

    const body = structuredAgentSessionSendBody('Delivery ready', [])
    const outgoing = { ...body, fileAttachments: [path] }
    const admitted = { ...outgoing, fileUploads: [{ uploadId, name }] }
    expect(agentSessionSendFields({ body: admitted })).toEqual(
      agentSessionSendFields({ body: outgoing })
    )
    expect(agentSessionSendFields({ body: outgoing })).not.toEqual(agentSessionSendFields({ body }))
    expect(agentSessionSendBodyFingerprint(CHAT, admitted)).toBe(
      agentSessionSendBodyFingerprint(CHAT, body)
    )
    expect(agentSessionAttachmentReferences(store.rootDir, admitted)).toEqual(new Set([uploadId]))
  })

  it('projects safe names within the byte cap and uses an octet-stream extension for unknown types', async () => {
    commentFiles.push(await store.storeFile('Script.sh', Buffer.from('echo fixture')))
    commentFiles.push(await store.storeFile(`${'é'.repeat(150)}.pdf`, Buffer.alloc(0)))
    const [unknown, long] = await attachments()
    expect(unknown.name).toBe('Script.bin')
    expect(long.name).toMatch(/\.pdf$/)
    expect(Buffer.byteLength(long.name)).toBeLessThanOrEqual(240)
  })

  it('accepts zero bytes, exact size limits, EOF and independent offsets', async () => {
    const empty = await store.storeFile('Empty.md', Buffer.alloc(0))
    const maximum = await store.storeFile('Maximum.zip', Buffer.alloc(0))
    await truncate(maximum, 64 * 1024 * 1024)
    const large = await store.storeFile('Large.zip', Buffer.alloc(0))
    await truncate(large, 64 * 1024 * 1024 + 1)
    commentFiles.push(empty, maximum, large)
    const [zero, max, oversized] = await attachments()
    expect(await request(params(zero.id))).toMatchObject({
      ok: true,
      result: { bytes: 0, data: '' }
    })
    const offset = max.bytes - 701
    expect(await request(params(max.id, offset))).toMatchObject({
      ok: true,
      result: { offset, bytes: max.bytes, data: Buffer.alloc(701).toString('base64') }
    })
    expect(await request(params(max.id, max.bytes))).toMatchObject({
      ok: true,
      result: { data: '' }
    })
    refusal(await request(params(oversized.id)), 'too_large')
    refusal(await request(params(zero.id, 1)), 'invalid_argument')
  })

  it('denies missing grants, revoked devices, other caller classes and shared records before reading', async () => {
    const input = params(randomUUID())
    refusal(
      await request(input, { clientKind: 'mobile', callerScope: { kind: 'mobile' } }),
      'unauthorized'
    )
    refusal(await request(input, { ...device(), pairedAttachmentGrant: undefined }), 'forbidden')
    refusal(
      await request(input, { ...device(), pairedAttachmentGrant: () => 'forbidden' }),
      'forbidden'
    )
    refusal(await request(input, { ...device(), caller: { kind: 'desktop' } }), 'forbidden')
    refusal(
      await request(input, {
        ...device(),
        caller: { kind: 'paired-device', deviceId: 'fixture-device', agent: true }
      }),
      'forbidden'
    )
    refusal(
      await request(input, {
        ...device(),
        callerScope: { kind: 'bot-share', botId: 'bot', accountId: 'teammate', workspaceTier: true }
      }),
      'forbidden'
    )
    revoked = true
    refusal(await request(input), 'revoked')
    expect(events).not.toHaveBeenCalled()
    revoked = false
    refusal(await request({ ...input, itemId: 'teammate-item' }), 'not_found')
  })

  it('rechecks revocation before sending an otherwise successful chunk', async () => {
    commentFiles.push(await store.storeFile('Review.md', Buffer.from('review')))
    const [file] = await attachments()
    const check = vi
      .fn<NonNullable<RpcDispatchStreamingOptions['pairedAttachmentGrant']>>()
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(undefined)
      .mockReturnValue('revoked')
    refusal(
      await request(params(file.id), { ...device(), pairedAttachmentGrant: check }),
      'revoked'
    )
    expect(check).toHaveBeenCalledTimes(3)
  })

  it('rejects forged IDs, record swaps, extra path input, traversal and malformed offsets', async () => {
    commentFiles.push(await store.storeFile('Review.md', Buffer.from('review')))
    const [file] = await attachments()
    refusal(await request(params(randomUUID())), 'not_found')
    refusal(await request({ ...params(file.id), itemId: 'second-item' }), 'not_found')
    refusal(await request({ ...params(file.id), commentId: 'e43' }), 'not_found')
    refusal(await request({ ...params(file.id), path: commentFiles[0] }), 'invalid_argument')
    refusal(await request({ ...params(file.id), attachmentId: '../Review.md' }), 'invalid_argument')
    refusal(await request(params(file.id, -1)), 'invalid_argument')
    refusal(await request(params(file.id, Number.MAX_SAFE_INTEGER + 1)), 'invalid_argument')
    commentFiles[0] = `${dirname(commentFiles[0]!)}/../${dirname(commentFiles[0]!).split('/').at(-1)}/Review.md`
    expect(await attachments()).toEqual([])
    refusal(await request(params(file.id)), 'not_found')
  })

  it('ignores references in prose and refuses removed, changed, linked and non-regular files', async () => {
    const path = await store.storeFile('Review.md', Buffer.from('review'))
    commentText = `Read @"${path}"`
    expect(await attachments()).toEqual([])
    commentFiles.push(path)
    const [file] = await attachments()
    await writeFile(path, 'edited')
    refusal(await request(params(file.id)), 'not_found')
    const [current] = await attachments()
    await rm(path)
    refusal(await request(params(current.id)), 'not_found')
    const outside = join(root, 'outside.md')
    await writeFile(outside, 'private')
    await symlink(outside, path)
    expect(await attachments()).toEqual([])
    refusal(await request(params(current.id)), 'not_found')
    await rm(path)
    await link(outside, path)
    expect(await attachments()).toEqual([])
    await rm(path)
    await mkdir(path)
    expect(await attachments()).toEqual([])
  })

  it('rejects an upload directory swapped for a symlink outside the store', async () => {
    const path = await store.storeFile('Review.md', Buffer.from('review'))
    commentFiles.push(path)
    const [file] = await attachments()
    const outside = join(root, randomUUID())
    await rename(dirname(path), outside)
    await symlink(outside, dirname(path), 'dir')
    expect(await attachments()).toEqual([])
    refusal(await request(params(file.id)), 'not_found')
  })

  describe('after a message is dispatched to its agent', () => {
    let path: string
    let uploadId: string
    const scopePath = (sessionId: string) =>
      join(root, SESSION_ATTACHMENTS_SCOPE_DIR_NAME, sessionId, uploadId, 'Photo.png')
    const dispatchTo = (sessionId: string) =>
      expect(materializeSessionScopedAttachmentPath(sessionId, path, root)).toBe(
        scopePath(sessionId)
      )
    const expectLinks = async (count: number) => expect((await lstat(path)).nlink).toBe(count)

    beforeEach(async () => {
      path = await store.storeFile('Photo.png', Buffer.from('pixels'))
      uploadId = dirname(path).split('/').at(-1)!
      commentFiles.push(path)
    })

    async function expectRefused(id: string) {
      expect(await attachments()).toEqual([])
      refusal(await request(params(id)), 'not_found')
    }

    it('keeps the ID and the bytes readable across session links', async () => {
      const before = await attachments()
      expect(before).toEqual([{ id: expect.any(String), name: 'Photo.png', bytes: 6 }])
      for (const [index, sessionId] of [CHAT, 'second-session'].entries()) {
        dispatchTo(sessionId)
        await expectLinks(index + 2)
        expect(await attachments()).toEqual(before)
        expect(await request(params(before[0].id))).toMatchObject({
          ok: true,
          result: { offset: 0, bytes: 6, data: Buffer.from('pixels').toString('base64') }
        })
      }
    })

    it('keeps every kind of file on an attachment-only message', async () => {
      const files = await Promise.all(
        [
          'Quarterly report.pdf',
          'Build.zip',
          'Notes.md',
          'Table.csv',
          'worker.ts',
          'Voice memo.m4a',
          'Recording.wav',
          'Clip.mp4',
          'Photo.png'
        ].map(async (name, index) => {
          const bytes = Buffer.alloc(index + 1, index)
          const stored = await store.storeFile(name, bytes)
          return { name, bytes, path: stored, uploadId: dirname(stored).split('/').at(-1)! }
        })
      )
      const body = {
        kind: 'message' as const,
        role: 'user' as const,
        blocks: [],
        fileUploads: files.map(({ uploadId, name }) => ({ uploadId, name }))
      }
      mocks.historyItem.mockResolvedValue({ itemId: MESSAGE, body })
      const rows = async () => {
        const mobileAttachments = await projectChatAttachmentMessage(CHAT, MESSAGE, body)
        return visibleThreadRows([{ itemId: MESSAGE, body: { ...body, mobileAttachments } }])
      }
      const before = await rows()
      expect(before).toHaveLength(1)
      const projected = before[0]!.mobileAttachments!
      expect(projected.map(({ bytes }) => bytes)).toEqual(files.map(({ bytes }) => bytes.length))

      // Providers receive the files as quoted references in the text.
      const text = files.map((file) => `@"${file.path}"`).join('\n')
      const outgoing = { ...body, blocks: [{ type: 'text' as const, text }] }
      scopeMessageAttachmentsForSession(CHAT, outgoing, root)
      for (const file of files) {
        expect((await lstat(file.path)).nlink).toBe(2)
      }

      expect(await rows()).toEqual(before)
      for (const [index, file] of files.entries()) {
        const input = { conversationId: CHAT, messageId: MESSAGE, offset: 0 }
        expect(await request({ ...input, attachmentId: projected[index]!.id })).toMatchObject({
          ok: true,
          result: { bytes: file.bytes.length, data: file.bytes.toString('base64') }
        })
      }
    })

    it('keeps an image-only gateway row', async () => {
      const body = {
        kind: 'message' as const,
        role: 'user' as const,
        blocks: [{ type: 'image-ref' as const, path }]
      }
      const rows = async () =>
        visibleThreadRows([
          {
            itemId: MESSAGE,
            body: {
              ...body,
              mobileAttachments: await projectChatAttachmentMessage(CHAT, MESSAGE, body)
            }
          }
        ])
      const before = await rows()
      expect(before).toMatchObject([
        { id: MESSAGE, text: '', mobileAttachments: [{ name: 'Photo.png', bytes: 6 }] }
      ])
      dispatchTo(CHAT)
      await expectLinks(2)
      expect(await rows()).toEqual(before)
    })

    it.each([
      ['outside the state directories', () => join(root, 'outside.png')],
      ['beside the upload', () => join(dirname(path), 'Other.png')],
      ['under another name in the scope', () => join(dirname(scopePath(CHAT)), 'Other.png')],
      [
        'under another upload in the scope',
        () => join(dirname(scopePath(CHAT)), '..', randomUUID(), 'Photo.png')
      ],
      ['at the scope root', () => join(root, SESSION_ATTACHMENTS_SCOPE_DIR_NAME, 'Photo.png')]
    ])('refuses a hard link %s, with or without a session link', async (_where, extraLink) => {
      const [file] = await attachments()
      const target = extraLink()
      await mkdir(dirname(target), { recursive: true })
      await link(path, target)
      await expectRefused(file.id)
      dispatchTo(CHAT)
      await expectLinks(3)
      await expectRefused(file.id)
      await rm(target)
      expect(await attachments()).toEqual([file])
    })

    it.each([
      ['session', () => dirname(dirname(scopePath(CHAT))), () => join(root, 'moved')],
      ['upload', () => dirname(scopePath(CHAT)), () => join(root, 'moved')],
      ['file', () => scopePath(CHAT), () => join(root, 'moved.png')],
      [
        'scope root',
        () => join(root, SESSION_ATTACHMENTS_SCOPE_DIR_NAME),
        () => join(root, 'moved')
      ]
    ])('refuses a session link reached through a symlinked %s', async (_part, from, to) => {
      const [file] = await attachments()
      dispatchTo(CHAT)
      await rename(from(), to())
      await symlink(to(), from())
      await expectLinks(2)
      await expectRefused(file.id)
    })

    it('does not count one session link twice through a symlinked session', async () => {
      const [file] = await attachments()
      dispatchTo(CHAT)
      await symlink(dirname(dirname(scopePath(CHAT))), dirname(dirname(scopePath('alias'))))
      expect(await attachments()).toEqual([file])
      await link(path, join(root, 'outside.png'))
      await expectRefused(file.id)
    })

    it('refuses the old ID once the upload is another inode or a symlink', async () => {
      const [file] = await attachments()
      dispatchTo(CHAT)
      await rm(path)
      await writeFile(path, 'pixels')
      refusal(await request(params(file.id)), 'not_found')
      await rm(path)
      await symlink(scopePath(CHAT), path)
      await expectRefused(file.id)
    })
  })
})
