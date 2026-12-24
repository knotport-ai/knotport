import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { KNOTPORT_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { parseArgs } from '../../cli/arguments/args'
import { dispatch, type HandlerContext } from '../../cli/dispatch/dispatch'
import { BOT_COMMAND_SPECS } from '../../cli/specs/bot'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { ChatTopics } from '../../shared/bots/bot-chat-topics'
import { BOT_CHAT_TOPIC_METHODS } from '../runtime/rpc/methods/bots-chat-topics'
import { chatTopicStore } from './bot-chat-topic-store'
import type { RpcContext } from '../runtime/rpc/core'
import { createChatKnotportSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { workerFileNames } from '../runtime/rpc/methods/orchestration/worker/session-worker-projection'

const mock = vi.hoisted(() => ({
  directory: '',
  send: vi.fn(),
  notify: vi.fn(),
  start: vi.fn(
    async (_runtime: unknown, _bot: unknown, { sessionId }: { sessionId: string }) => sessionId
  )
}))
vi.mock('../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => mock.directory
}))
vi.mock('../knotport-profiles/profile-index-store', () => ({
  readExistingActiveKnotportProfile: async () => ({ profile: { id: 'local' } })
}))
vi.mock('./bot-chat-session', () => ({
  runtimeBotChats: () => ({ sendToChat: mock.send }),
  startBotSession: mock.start
}))
vi.mock('./bot-session-tabs', () => ({
  botOfSession: (_catalog: unknown, session: string) => (session === bot.chatSessionId ? bot : null)
}))
vi.mock('./bot-chat-tree-host', () => ({
  readSharedBotChatTreeParts: async () => ({
    tree: {
      chats: [
        { chatId: root, origin: 'side' },
        { chatId: 'b', origin: 'side' },
        { chatId: 'c', origin: 'side' },
        { chatId: 'closed', origin: 'side', closed: true },
        { chatId: 'home', origin: 'home' }
      ]
    },
    rootOf: createChatKnotportSessionIdResolver({
      latestClearedFrom: (id) => (id === end ? middle : id === middle ? root : null),
      listRecords: () => []
    })
  })
}))
const root = '89e247cc-e50a-4373-9cd8-8c823b64e880'
const middle = '89e247cc-e50a-4373-9cd8-8c823b64e881'
const end = '89e247cc-e50a-4373-9cd8-8c823b64e882'
const bot = makeTestBot({ chatSessionId: 'home-session' })
const methods = BOT_CHAT_TOPIC_METHODS
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers only need the bot catalog and notification sink with the isolated host readers above.
const context = {
  runtime: { bots: { assertEnabled: () => {}, list: () => [bot] }, notifyBotsChanged: mock.notify }
} as unknown as RpcContext
const write = methods.find((m) => m.name === 'bots.chats.group.write')!
const manual = (change: unknown) =>
  write.handler(write.params.parse({ botId: bot.id, manual: true, change }), context)
const start = methods.find((m) => m.name === 'bots.chats.group.start')!
const startInGroup = (topicGroupId: string | null) =>
  start.handler(start.params.parse({ botId: bot.id, topicGroupId }), context)
async function cli(...args: string[]): Promise<ChatTopics> {
  const parsed = parseArgs(
    [
      'bot',
      'chats',
      'group',
      ...args,
      ...(process.env[KNOTPORT_AGENT_SESSION_ID_ENV] ? [] : ['--bot', bot.name])
    ],
    BOT_COMMAND_SPECS.map((s) => s.path),
    BOT_COMMAND_SPECS
  )
  let result: ChatTopics | undefined
  const call = async (name: string, params: unknown) => {
    if (name === 'bots.list') {
      return { ok: true, result: { bots: [bot] } }
    }
    const method = methods.find((m) => m.name === name)
    if (method?.name === 'bots.chats.group.list') {
      result = await method.handler(method.params.parse(params), context)
    } else if (method?.name === 'bots.chats.group.write') {
      result = await method.handler(method.params.parse(params), context)
    } else {
      throw new Error('Unknown method')
    }
    return { ok: true, result }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: dispatch uses only call on this local RPC adapter.
  const client = { call } as unknown as HandlerContext['client']
  await dispatch(parsed.commandPath, {
    client,
    flags: parsed.flags,
    json: true,
    cwd: mock.directory
  })
  if (!result) {
    throw new Error('No group response')
  }
  return result
}
beforeEach(() => {
  vi.stubEnv(KNOTPORT_AGENT_SESSION_ID_ENV, undefined)
  mock.directory = mkdtempSync(join(tmpdir(), 'chat-topics-'))
  vi.spyOn(console, 'log').mockImplementation(() => {})
  mock.notify.mockClear()
  mock.start.mockClear()
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(mock.directory, { recursive: true, force: true })
})
it('dispatches every group command through the RPC schemas and persists by clear root', async () => {
  expect((await cli('list')).groups).toEqual([])
  const a = (await cli('create', '--name', 'Drafts')).groups[0].id
  const b = (await cli('create', '--name', 'Meetings')).groups[1].id
  expect((await cli('rename', '--group', b, '--name', 'Planning')).groups[1].name).toBe('Planning')
  expect((await cli('reorder', '--ids', `${b},${a}`)).groups.map((g) => g.id)).toEqual([b, a])
  const assigned = await cli('assign', '--group', a, '--chat', `chat:${end}`)
  expect(assigned.assignments).toEqual({
    [root]: expect.objectContaining({ groupId: a, source: 'agent' })
  })
  expect((await cli('ungroup', '--chat', root)).assignments[root].groupId).toBeNull()
  await cli('apply', '--plan', JSON.stringify({ assignments: [{ chatId: middle, groupId: b }] }))
  expect((await cli('delete', '--group', b)).assignments[root].groupId).toBeNull()
  await cli('undo')
  expect((await cli('list')).assignments[root].groupId).toBe(b)
  expect(mock.notify).toHaveBeenCalledTimes(9)
  expect(mock.notify).toHaveBeenLastCalledWith({ botIds: [bot.id], kinds: ['groups'] })
})
it('protects manual names and placements and selectively undoes a forced batch', async () => {
  const group = (await manual({ action: 'create', name: 'Keep' })).groups[0]
  expect(group.nameLocked).toBe(true)
  await manual({ action: 'ungroup', chatId: root })
  await manual({ action: 'assign', chatId: 'b', groupId: group.id })
  const plan = JSON.stringify({
    groups: [
      { id: group.id, name: 'Changed' },
      { id: 'new', name: 'Archive' }
    ],
    assignments: [root, 'b', 'c'].map((chatId) => ({ chatId, groupId: 'new' }))
  })
  const first = await cli('apply', '--plan', plan)
  expect(first.groups[0].name).toBe('Keep')
  expect(first.assignments[root]).toMatchObject({ locked: true, groupId: null })
  expect((await cli('assign', '--group', 'new', '--chat', 'b')).assignments.b.groupId).toBe(
    group.id
  )
  await cli('undo')
  const forced = await cli('apply', '--plan', plan, '--force')
  expect(forced.assignments[root].groupId).toBe('new')
  await manual({ action: 'rename', id: group.id, name: 'Final' })
  await manual({ action: 'ungroup', chatId: 'b' })
  await manual({ action: 'collapse', id: group.id, collapsed: true })
  await manual({ action: 'view', mode: 'topic' })
  const restored = await cli('undo')
  expect(restored).toMatchObject({
    canUndo: false,
    viewMode: 'topic',
    groups: [{ name: 'Final', nameLocked: true, collapsed: true }]
  })
  expect(restored.assignments).toEqual({
    [root]: expect.objectContaining({ locked: true, groupId: null }),
    b: expect.objectContaining({ locked: true, groupId: null })
  })
})
it('rejects invalid or duplicate roots without leaving a partial batch', async () => {
  for (const chatId of ['home', 'closed', 'elsewhere', end]) {
    await expect(
      cli(
        'apply',
        '--plan',
        JSON.stringify({
          groups: [{ id: 'x', name: 'X' }],
          assignments: [root, chatId].map((id) => ({ chatId: id, groupId: 'x' }))
        })
      )
    ).rejects.toThrow()
  }
  expect((await cli('list')).groups).toEqual([])
  expect(mock.notify).not.toHaveBeenCalled()
})
it('keeps every viewer, host and bot separate across store reopens', async () => {
  const scope = { viewer: 'a', host: 'local', bot: 'writer' }
  const store = chatTopicStore(mock.directory, scope)
  await store.write(
    { action: 'create', name: 'Grant' },
    { manual: true, force: false, root: (id) => id }
  )
  for (const field of Object.keys(scope)) {
    expect(
      (await chatTopicStore(mock.directory, { ...scope, [field]: 'other' }).list()).groups
    ).toEqual([])
  }
  expect((await chatTopicStore(mock.directory, scope).list()).groups[0].name).toBe('Grant')
})
it('sends one ordinary Home Chat turn requesting the same CLI batch', async () => {
  mock.send.mockResolvedValue({ outcome: { kind: 'accepted' } })
  const organize = methods.find((m) => m.name === 'bots.chats.group.organize')!
  await organize.handler({ botId: bot.id }, context)
  expect(mock.send).toHaveBeenCalledExactlyOnceWith(
    bot.id,
    'owner',
    expect.stringContaining('knotport bot chats group apply')
  )
  expect(mock.send.mock.calls[0][2]).toContain('knotport bot chats group list')
  expect(mock.notify).not.toHaveBeenCalled()
})
it('exposes only file names from worker reports', () => {
  expect(
    workerFileNames(
      JSON.stringify({
        provenance: 'worker_report',
        reportPath: 'output/final.pdf',
        filesModified: ['output/final.pdf', 'notes.md']
      })
    )
  ).toEqual({ files: ['final.pdf', 'notes.md'] })
  expect(workerFileNames('plain summary')).toEqual({})
})

it('uses the Home session as the default CLI target and shares manual protection with the desktop', async () => {
  const owner = await manual({ action: 'create', name: 'Manual' })
  const id = owner.groups[0].id
  await manual({ action: 'assign', chatId: root, groupId: id })
  vi.stubEnv(KNOTPORT_AGENT_SESSION_ID_ENV, 'home-session')
  expect((await cli('list')).groups[0].id).toBe(id)
  expect((await cli('rename', '--group', id, '--name', 'Auto')).groups[0].name).toBe('Manual')
  expect((await cli('delete', '--group', id)).groups).toHaveLength(1)
  expect((await cli('ungroup', '--chat', root)).assignments[root].groupId).toBe(id)
  expect((await cli('ungroup', '--chat', root, '--force')).assignments[root].groupId).toBeNull()
  const restored = await cli('undo')
  expect(restored.assignments[root]).toMatchObject({ locked: true, groupId: id })
})
it('never restores a dangling assignment if a deleted group name has been manually reused', async () => {
  const id = (await cli('create', '--name', 'Review')).groups[0].id
  await cli('assign', '--group', id, '--chat', root)
  await cli('delete', '--group', id)
  await manual({ action: 'create', name: 'Review' })
  const value = await cli('undo')
  expect(value.groups).toHaveLength(1)
  expect(value.groups[0].id).not.toBe(id)
  expect(value.assignments[root].groupId).toBeNull()
})

it('serializes independent handles without losing writes or poisoning the queue on failure', async () => {
  const scope = { viewer: 'a', host: 'local', bot: 'writer' }
  const create = (name: string) =>
    chatTopicStore(mock.directory, scope).write(
      { action: 'create', name },
      { manual: true, force: false, root: (id) => id }
    )
  const results = await Promise.allSettled([create('Papers'), create('Papers'), create('Grants')])
  expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
  const state = await chatTopicStore(mock.directory, scope).list()
  expect(state.groups.map((g) => g.name)).toEqual(['Papers', 'Grants'])
  expect(state.revision).toBe(2)
})

it('persists a locked assignment and expansion before starting a chat in a named group', async () => {
  const {
    groups: [group]
  } = await manual({ action: 'create', name: 'Knotport' })
  await manual({ action: 'assign', chatId: root, groupId: group.id })
  await manual({ action: 'collapse', id: group.id, collapsed: true })
  mock.notify.mockClear()
  const directory = join(mock.directory, 'chat-topics')
  const launched = Promise.withResolvers<string>()
  const finishLaunch = Promise.withResolvers<void>()
  mock.start.mockImplementationOnce(async (_runtime, _bot, { sessionId }) => {
    launched.resolve(sessionId)
    await finishLaunch.promise
    return sessionId
  })
  const pending = startInGroup(group.id)
  const sessionId = await launched.promise
  const file = readdirSync(directory)[0]
  expect(JSON.parse(readFileSync(join(directory, file), 'utf8'))).toMatchObject({
    groups: [{ id: group.id, collapsed: false }],
    assignments: {
      [root]: { groupId: group.id },
      [sessionId]: { groupId: group.id, locked: true, source: 'manual' }
    }
  })
  expect(mock.notify).not.toHaveBeenCalled()
  finishLaunch.resolve()
  expect(await pending).toEqual({ sessionId })
  expect(mock.notify).toHaveBeenCalledExactlyOnceWith({ botIds: [bot.id], kinds: ['groups'] })
})

it('starts in an empty group and keeps an explicitly ungrouped chat ungrouped', async () => {
  const {
    groups: [group]
  } = await manual({ action: 'create', name: 'Timneh' })
  const emptyGroup = await startInGroup(group.id)
  const ungrouped = await startInGroup(null)
  expect(ungrouped.sessionId).not.toBe(emptyGroup.sessionId)
  expect((await cli('list')).assignments).toMatchObject({
    [emptyGroup.sessionId]: { groupId: group.id, locked: true },
    [ungrouped.sessionId]: { groupId: null, locked: true }
  })
})

it('rolls back placement and expansion when the launch fails, then permits a retry', async () => {
  const {
    groups: [group]
  } = await manual({ action: 'create', name: 'Planning' })
  await manual({ action: 'collapse', id: group.id, collapsed: true })
  mock.notify.mockClear()
  mock.start.mockRejectedValueOnce(new Error('Chat launch failed.'))
  await expect(startInGroup(group.id)).rejects.toThrow('Chat launch failed.')
  const restored = await cli('list')
  expect(restored.groups).toMatchObject([{ id: group.id, collapsed: true }])
  expect(restored.assignments).toEqual({})
  expect(mock.notify).not.toHaveBeenCalled()
  const { sessionId } = await startInGroup(group.id)
  expect((await cli('list')).assignments).toEqual({
    [sessionId]: expect.objectContaining({ groupId: group.id })
  })
})

it('never starts a chat if its placement cannot be saved', async () => {
  writeFileSync(join(mock.directory, 'chat-topics'), '')
  await expect(startInGroup(null)).rejects.toThrow()
  expect(mock.start).not.toHaveBeenCalled()
  expect(mock.notify).not.toHaveBeenCalled()
})

it('refuses to start a chat in archived or missing groups', async () => {
  const {
    groups: [group]
  } = await manual({ action: 'create', name: 'Archived' })
  await manual({ action: 'archiveGroup', id: group.id, chatIds: [], keep: [] })
  await expect(startInGroup(group.id)).rejects.toThrow(
    'Restore this chat group before starting a new chat.'
  )
  await expect(startInGroup('missing')).rejects.toThrow('This chat group no longer exists.')
  expect(mock.start).not.toHaveBeenCalled()
  expect((await cli('list')).groups[0].archivedAt).toBeDefined()
})

it('keeps the owner’s mute on this computer and refuses it from an agent', async () => {
  expect((await manual({ action: 'mute', muted: true })).muted).toBe(true)
  expect((await cli('list')).muted).toBe(true)
  expect(mock.notify).toHaveBeenLastCalledWith({ botIds: [bot.id], kinds: ['groups'] })
  await expect(
    Promise.resolve().then(() =>
      write.handler(
        write.params.parse({
          botId: bot.id,
          callerSessionId: bot.chatSessionId,
          change: { action: 'mute', muted: false }
        }),
        context
      )
    )
  ).rejects.toThrow('Only the owner mutes a bot')
  expect((await manual({ action: 'mute', muted: false })).muted).toBe(false)
})
