import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { makeTestBotItem } from '../../../shared/bots/bot-item.test-fixture'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type * as BotHome from '../../bots/bot-home'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { readListeningBotContext, watchListeningContext } from './bot-context'
import { listeningPrompt } from './evaluation'

const fixture = vi.hoisted(() => ({
  home: '',
  record: vi.fn(),
  chats: vi.fn(),
  audience: 'owner'
}))
vi.mock(
  '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage',
  () => ({
    readAgentSessionRecordStore: () => ({ getRecord: fixture.record })
  })
)
vi.mock('../../bots/bot-home', async (actual) => ({
  ...(await actual<typeof BotHome>()),
  sandboxBotHome: async () => fixture.home
}))
vi.mock('../../bots/bot-recent-chats', () => ({ readBotRecentChats: fixture.chats }))
vi.mock('../../skills/discovery/skill-native-discovery', () => ({
  discoverSkills: async () => ({ skills: [], sources: [] })
}))
vi.mock('../../mcp-servers/mcp-host-list-folder', () => ({
  mcpHostListFolder: () => join(fixture.home, 'host')
}))
const bot = makeTestBot({ name: 'Superagent', allowedMcpServers: ['allowed'] })
const list = vi.fn(async ({ statuses }: { statuses: string[] }) => ({
  items: [
    makeTestBotItem(1, { title: 'Review rollout' }),
    makeTestBotItem(2, { status: 'needs_you', title: 'Pick venue' }),
    makeTestBotItem(3, { status: 'waiting', title: 'Confirm dates' })
  ].filter((item) => statuses.includes(item.status)),
  counts: {}
}))
function hostRuntime() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the read-only Bot snapshot surfaces below are used.
  return {
    bots: { list: () => [bot] },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    getOrchestrationDb: () => ({
      listBotConversationActsFor: () =>
        new Map([['chat', { actsFor: [{ kind: fixture.audience }] }]])
    }),
    requireStore: () => ({
      getFolderWorkspace: () => ({ folderPath: fixture.home }),
      getRepos: () => []
    }),
    resolveSkillDiscoveryProviderRoots: async () => ({}),
    botItems: { store: () => ({ list }), views: async (items: unknown) => items },
    botWork: {
      listActive: async () => [
        { dispatchId: 'demo', title: 'Test mobile', state: 'working', pr: null }
      ]
    }
  } as unknown as KnotportRuntimeService
}

beforeEach(async () => {
  vi.clearAllMocks()
  fixture.home = await realpath(await mkdtemp(join(tmpdir(), 'listening-bot-')))
  fixture.audience = 'owner'
  fixture.record.mockReturnValue({
    provider: bot.agent,
    location: {
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      executionHostId: 'local',
      wslDistro: null
    }
  })
  fixture.chats.mockResolvedValue({ text: 'Other chat: agreed on Thursday', key: 'recent' })
})
afterEach(async () => {
  await rm(fixture.home, { recursive: true, force: true })
})

it('preloads native Bot identity, skills, allowed tool names, owner work and chats for the very first evaluation', async () => {
  const home = fixture.home
  for (const dir of ['memory', 'skills/release', '.knotport', 'host/.knotport']) {
    await mkdir(join(home, dir), { recursive: true })
  }
  await writeFile(join(home, 'SOUL.md'), 'Lead with the answer.')
  await writeFile(join(home, 'MEMORY.md'), 'Always use metric units.')
  await writeFile(join(home, 'memory/rollout.md'), 'Use the blue cohort.')
  await writeFile(join(home, 'memory/private.md'), 'An unrelated note.')
  await writeFile(join(home, 'outside.md'), 'Never include this rollout note.')
  await symlink(join(home, 'outside.md'), join(home, 'memory/unsafe.md'))
  await writeFile(
    join(home, 'skills/release/SKILL.md'),
    '---\nname: release\ndescription: Check release readiness\n---\nBody excluded.'
  )
  const tool = (name: string) => ({
    name,
    command: 'excluded-executable',
    args: [],
    env: { PRIVATE: 'excluded-value' }
  })
  await writeFile(
    join(home, '.knotport/bot-tools.json'),
    JSON.stringify({ servers: [tool('calendar')] })
  )
  await writeFile(
    join(home, 'host/.knotport/bot-tools.json'),
    JSON.stringify({ servers: [tool('allowed'), tool('forbidden')] })
  )
  const runtime = hostRuntime()
  const host = await readListeningBotContext(runtime, 'chat')
  expect(fixture.chats).toHaveBeenCalledWith(runtime, bot.id, 'chat')
  expect(list).toHaveBeenCalledWith(
    expect.objectContaining({ botId: bot.id, actsForAccounts: null })
  )
  await writeFile(join(home, 'MEMORY.md'), 'Changed after start.')
  const prompt = listeningPrompt(host, {
    transcript: [{ text: 'Review rollout', source: 'remote', timestamp: 1 }],
    newCount: 1,
    suggestions: [],
    userMessages: [],
    canCreate: true
  })
  for (const value of [
    'Superagent',
    'Lead with the answer.',
    'Always use metric units.',
    'Use the blue cohort.',
    'Check release readiness',
    'calendar',
    '"allowed"',
    'in progress: "Review rollout"',
    'needs you: "Pick venue"',
    'waiting: "Confirm dates"',
    'working: "Test mobile"',
    'agreed on Thursday',
    'name: listening-copilot',
    'Action Gate',
    '"action":"ignore"',
    '"action":"refine"',
    '"action":"propose"'
  ]) {
    expect(prompt).toContain(value)
  }
  expect(prompt).not.toMatch(
    /unrelated note|Never include|Changed after|Body excluded|excluded-value|excluded-executable|"forbidden"/
  )
  expect(prompt).not.toContain(home)
})

it('refuses foreign workspaces and non-owner chats before reading live work', async () => {
  fixture.audience = 'unknown'
  await expect(readListeningBotContext(hostRuntime(), 'chat')).rejects.toThrow('local owner')
  fixture.record.mockReturnValueOnce({ location: { workspaceId: 'other' } })
  await expect(readListeningBotContext(hostRuntime(), 'chat')).rejects.toThrow('local owner')
  expect(list).not.toHaveBeenCalled()
  expect(fixture.chats).not.toHaveBeenCalled()
})

it('refreshes changed notes and work without crossing a provider change', async () => {
  const runtime = hostRuntime()
  const off = vi.fn()
  const events = vi.fn<KnotportRuntimeService['onClientEvent']>().mockReturnValue(off)
  runtime.onClientEvent = events
  await writeFile(join(fixture.home, 'SOUL.md'), 'Lead with the answer.')
  await writeFile(join(fixture.home, 'MEMORY.md'), 'Initial')
  const host = await readListeningBotContext(runtime, 'chat')
  const revoke = vi.fn()
  const watcher = watchListeningContext(runtime, 'chat', host, vi.fn(), revoke)
  const notify = () =>
    events.mock.calls[0]![0]({ type: 'botsChanged', kinds: ['items'], botIds: [bot.id] })
  await writeFile(join(fixture.home, 'MEMORY.md'), 'Revised priorities')
  list.mockClear()
  list.mockResolvedValueOnce({
    items: [makeTestBotItem(10, { status: 'needs_you', title: 'New decision' })],
    counts: {}
  })
  notify()
  await watcher.refresh()
  expect(host.brief).toContain('Revised priorities')
  expect(host.brief).toContain('New decision')
  expect(list).toHaveBeenCalled()
  fixture.record.mockReturnValueOnce({ ...fixture.record(), provider: 'changed' })
  notify()
  expect(revoke).toHaveBeenCalledOnce()
  watcher.dispose()
  expect(off).toHaveBeenCalledOnce()
})
