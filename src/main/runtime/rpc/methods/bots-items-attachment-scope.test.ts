import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { afterEach, beforeEach, it, expect } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { BotItemEvent } from '../../../../shared/bots/bot-items'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { AgentSessionAttachmentStore } from '../../../native-chat/agent-session-attachments/agent-session-attachment-store'
import { admitBotItemCommentAttachments } from '../../../bots/bot-item-comment-attachments'
import {
  getAgentSessionAttachmentStore,
  setAgentSessionAttachmentStore
} from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { ensureSessionAttachmentScopeDir } from '../../../security/session-attachment-scope'
import type { RpcContext } from '../core'
import { scopeItemAttachments } from './bots-items-attachment-scope'

let state: string, scope: string, image: string, page: string, context: RpcContext
const item = { ownerBotId: 'author', actsForAccounts: null, chatId: 'home' } as BotItemRecord
const id = '12345678-1234-1234-1234-123456789abc'
function event(): BotItemEvent {
  return {
    id: 'e1',
    kind: 'commented',
    at: 0,
    actor: { kind: 'bot', botId: 'author', chatId: 'home' },
    data: {
      images: [{ path: image, name: 'cover.png', bytes: 5 }],
      text: `@${page}`,
      admittedFiles: [page],
      ask: { context: `@${page}` }
    }
  }
}
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), 'item-files-'))
  const root = join(state, 'agent-session-attachments')
  scope = ensureSessionAttachmentScopeDir(state, 'reader-session')!
  image = join(root, id, 'cover.png')
  page = join(root, id, 'preview.html')
  mkdirSync(dirname(image), { recursive: true })
  writeFileSync(image, 'cover')
  writeFileSync(page, 'preview')
  setAgentSessionAttachmentStore(new AgentSessionAttachmentStore(root, { hasSession: () => true }))
  context = {
    agentPrincipal: {
      sessionId: 'reader-session',
      principalKind: 'bot',
      actsFor: 'owner',
      botId: 'reader',
      tainted: false
    },
    runtime: {
      bots: {
        list: () =>
          ['reader', 'author'].map((botId) => ({ id: botId, hostId: LOCAL_EXECUTION_HOST_ID }))
      }
    }
  } as unknown as RpcContext
})
afterEach(() => {
  setAgentSessionAttachmentStore(null)
  rmSync(state, { recursive: true, force: true })
})

it('exposes only the named task uploads inside the verified caller scope without mutating history', async () => {
  const original = event()
  const [shown] = await scopeItemAttachments(context, item, [original])
  const scoped = join(scope, id, 'preview.html')
  expect(shown?.data).toMatchObject({
    images: [{ path: join(scope, id, 'cover.png') }],
    text: `@${scoped}`,
    ask: { context: `@${scoped}` }
  })
  expect(readFileSync(scoped, 'utf8')).toBe('preview')
  expect(readFileSync(join(scope, id, 'cover.png'), 'utf8')).toBe('cover')
  expect(original).toEqual(event())
})
it('denies peers, shared or foreign tasks, non-owner principals and wrong authors', async () => {
  const original = event()
  for (const caller of [
    { actsFor: 'non_owner' },
    { tainted: true },
    { sessionToolsOnly: true },
    { botId: 'unknown' },
    { principalKind: 'worker' }
  ]) {
    await scopeItemAttachments(
      { ...context, agentPrincipal: { ...context.agentPrincipal, ...caller } } as RpcContext,
      item,
      [original]
    )
  }
  await scopeItemAttachments({ ...context, pairedDeviceId: 'paired' }, item, [original])
  await scopeItemAttachments(context, { ...item, actsForAccounts: ['foreign'] }, [original])
  await scopeItemAttachments(context, { ...item, ownerBotId: 'reader' }, [original])
  expect(existsSync(join(scope, id))).toBe(false)
})
it('does not promote a path typed into a comment, or follow a redirected upload directory', async () => {
  const quoted = event()
  quoted.data = { text: `@${page}` }
  await scopeItemAttachments(context, item, [quoted])
  expect(existsSync(join(scope, id))).toBe(false)
  rmSync(dirname(image), { recursive: true })
  const other = join(state, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'cover.png'), 'private')
  symlinkSync(other, dirname(image), 'dir')
  await scopeItemAttachments(context, item, [event()])
  expect(existsSync(join(scope, id))).toBe(false)
})

it('can reattach a projected file without permitting its raw store path', async () => {
  const store = getAgentSessionAttachmentStore()
  const input = {
    store,
    local: true,
    claim: async () => {},
    chat: async () => ({ sessionId: 'reader-session', title: null }),
    access: { readScope: { kind: 'roots' as const, roots: [scope], denied: [] } }
  }
  await expect(admitBotItemCommentAttachments(input, 'Example', [], [page])).rejects.toThrow()
  await scopeItemAttachments(context, item, [event()])
  const posted = await admitBotItemCommentAttachments(
    input,
    'Example',
    [],
    [join(scope, id, 'preview.html')]
  )
  expect(posted.admittedFiles).toHaveLength(1)
  expect(posted.admittedFiles![0]).not.toBe(page)
  expect(readFileSync(posted.admittedFiles![0]!, 'utf8')).toBe('preview')
})

it('leaves redirected destination uploads untouched', async () => {
  const other = join(state, 'other')
  mkdirSync(other)
  symlinkSync(other, join(scope, id), 'dir')
  expect(await scopeItemAttachments(context, item, [event()])).toEqual([event()])
  expect(existsSync(join(other, 'preview.html'))).toBe(false)
  expect(existsSync(join(other, 'cover.png'))).toBe(false)
})
