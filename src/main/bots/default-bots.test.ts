import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  closeTestStores,
  createStore,
  readPersistedState,
  testState,
  writeDataFile
} from '../persistence/persistence-test-harness'
import type { Store } from '../persistence/loading-store/store'
import { DEFAULT_BOTS } from '../../shared/bots/default-bots'
import {
  DEFAULT_CHIEF_OF_STAFF_CONFIG,
  isBotPinnedAtTop,
  isBotSingleSession
} from '../../shared/bots/chief-of-staff-policy'
import {
  BOT_HEARTBEAT_FILE,
  CHIEF_OF_STAFF_HEARTBEAT_MD,
  CHIEF_OF_STAFF_TEMPLATE_ID
} from '../../shared/bots/chief-of-staff-template'
import { CONTEXT_CONNECTOR_IDS } from '../../shared/context-adapters/types'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { setMainUiLanguage, translateMain } from '../i18n/main-i18n'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from './bot-controller'
import { botsRootFolder, localBotHomeFilesystem } from './bot-home'
import type { DefaultBotPlan } from './default-bot-creation'
import { ensureDefaultBots } from './default-bots'
import { moveUnconnectedCloudBots, unconnectedCloudBotNotice } from './unconnected-cloud-bots'

const osHome = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  homedir: () => osHome.dir
}))
vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({
  loadUserSshConfig: vi.fn(() => []),
  sshConfigHostsToTargets: vi.fn(() => [])
}))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
// This host's agents: Codex, whose chat can start; null while detection fails.
const detection = vi.hoisted((): { detectedIds: string[] | null; chatAgents?: string[] } => ({
  detectedIds: ['codex']
}))
vi.mock('../runtime/rpc/methods/bots-agent-choices', () => ({
  hostBotAgentMenu: async () => ({
    state: 'settled',
    rows: (detection.chatAgents ?? ['codex']).map((agent) => ({ kind: 'chat', agent })),
    detection: { detectedIds: detection.detectedIds }
  })
}))

// The Home chat a moved bot switches in place, and what it records there.
const homeChat = vi.hoisted(() => ({
  switches: [] as { sessionId: string; agent: string }[],
  notes: [] as { sessionId: string; text: string }[]
}))
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getRecord: (sessionId: string) =>
          sessionId === 'home-chat'
            ? { provider: 'openai-dots', lease: { runtimeFence: 1 } }
            : undefined
      }
    }
  })
}))
vi.mock(
  '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request',
  () => ({
    requestStructuredAgentSessionSwitch: async (
      _runtime: unknown,
      _host: unknown,
      _caller: unknown,
      fields: { agent: string; envelope: { sessionId: string } }
    ) => {
      homeChat.switches.push({ sessionId: fields.envelope.sessionId, agent: fields.agent })
      return { ok: true, value: { agent: fields.agent, applied: 'immediate', options: {} } }
    }
  })
)
vi.mock('../native-chat/agent-session-wire/structured-agent-session-knotport-note', () => ({
  writeStructuredAgentSessionKnotportNote: async (
    _host: unknown,
    sessionId: string,
    _noteId: string,
    note: { text: string }
  ) => {
    homeChat.notes.push({ sessionId, text: note.text })
  }
}))

let store: Store
let bots: BotController
let setDefaultConnectorReadPermissions: ReturnType<
  typeof vi.fn<(botId: string, connectorIds: readonly string[]) => void>
>

beforeEach(() => {
  testState.dir = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-default-bots-profile-')))
  osHome.dir = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-default-bots-home-')))
  store = createStore()
  setDefaultConnectorReadPermissions =
    vi.fn<(botId: string, connectorIds: readonly string[]) => void>()
  // A temporary profile keeps bot homes in its own folder, never the shared ~/.knotport/bots.
  expect(botsRootFolder()).toBe(join(realpathSync(testState.dir), 'bots'))
  const projectGroups = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys: vi.fn(async () => undefined),
    acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  })
  bots = new BotController({
    getStore: () => store,
    notifyBotsWritten: vi.fn(),
    createFolderWorkspace: async (input) =>
      (await projectGroups.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: vi.fn(async () => undefined),
    deleteBotAutomations: vi.fn(async () => undefined),
    leaveBotGroups: vi.fn(async () => {}),
    botsRoot: () => botsRootFolder(),
    slackIconsRoot: () => join(testState.dir, 'bot-slack-icons'),
    filesystem: localBotHomeFilesystem,
    forgetBot: vi.fn(),
    setDefaultConnectorReadPermissions
  })
})

afterEach(async () => {
  detection.detectedIds = ['codex']
  detection.chatAgents = undefined
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
  rmSync(osHome.dir, { recursive: true, force: true })
})

const plans: DefaultBotPlan[] = DEFAULT_BOTS.map((bot) => ({ bot, agent: 'codex' }))
const [tomorrowPlan, askAnything, rememberAnything] = plans

it('makes each default bot once per profile, including Tomorrow as Chief of Staff, and a deleted one stays gone after a reopen', async () => {
  const results = await Promise.all([...plans, ...plans].map((plan) => bots.defaults.ensure(plan)))
  expect(results.toSorted()).toEqual(['made', 'made', 'made', 'seen', 'seen', 'seen'])
  expect(store.getBots().map((bot) => bot.name)).toEqual([
    'Tomorrow',
    'Ask me anything',
    'Remember anything'
  ])

  const tomorrow = store.getBots().find((bot) => bot.name === 'Tomorrow')
  expect(tomorrow?.chiefOfStaff).toEqual(DEFAULT_CHIEF_OF_STAFF_CONFIG)
  expect(tomorrow?.chiefOfStaff?.enabled).toBe(true)
  expect(tomorrow?.chiefOfStaff?.pinnedAtTop).toBe(true)
  expect(tomorrow?.chiefOfStaff?.singleSession).toBe(false)
  expect(isBotPinnedAtTop(tomorrow)).toBe(true)
  expect(isBotSingleSession(tomorrow)).toBe(false)
  expect(tomorrow?.templateId).toBe(CHIEF_OF_STAFF_TEMPLATE_ID)
  expect(tomorrow?.firstRun).toBeUndefined()
  expect(readFileSync(join(botsRootFolder(), tomorrow!.folder, 'SOUL.md'), 'utf8')).toBe(
    tomorrowPlan.bot.soul
  )
  expect(readFileSync(join(botsRootFolder(), tomorrow!.folder, BOT_HEARTBEAT_FILE), 'utf8')).toBe(
    CHIEF_OF_STAFF_HEARTBEAT_MD
  )
  expect(setDefaultConnectorReadPermissions).toHaveBeenCalledTimes(1)
  expect(setDefaultConnectorReadPermissions).toHaveBeenCalledWith(
    tomorrow!.id,
    CONTEXT_CONNECTOR_IDS
  )

  const ask = store.getBots().find((bot) => bot.name === 'Ask me anything')
  await bots.delete({ botId: ask!.id, deleteFolder: true })
  await closeTestStores()
  store = createStore()
  for (const plan of plans) {
    await bots.defaults.ensure(plan)
  }

  expect(store.getBots().map((bot) => bot.name)).toEqual(['Tomorrow', 'Remember anything'])
  expect(store.getDefaultBotsSeeded().toSorted()).toEqual([
    'ask-anything',
    'remember-anything',
    'tomorrow'
  ])
  const remember = store.getBots().find((bot) => bot.name === 'Remember anything')!
  expect(remember.firstRun).toBeUndefined()
  expect(remember.agent).toBe('codex')
  expect(remember.permissionMode).toBe('full-access')
  expect(remember.lookAround?.on).toBe(false)
  expect(readFileSync(join(botsRootFolder(), remember.folder, 'SOUL.md'), 'utf8')).toBe(
    rememberAnything.bot.soul
  )
})

it('seeds Tomorrow once for an existing profile that already had Ask me anything and Remember anything', async () => {
  await bots.defaults.ensure(askAnything)
  await bots.defaults.ensure(rememberAnything)
  expect(store.getDefaultBotsSeeded().toSorted()).toEqual(['ask-anything', 'remember-anything'])

  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads only requireStore and bots; hostBotAgentMenu is mocked above.
  const runtime = { requireStore: () => store, bots } as unknown as KnotportRuntimeService
  await ensureDefaultBots(runtime)

  expect(store.getBots().map((bot) => bot.name)).toEqual([
    'Ask me anything',
    'Remember anything',
    'Tomorrow'
  ])
  expect(store.getDefaultBotsSeeded().toSorted()).toEqual([
    'ask-anything',
    'remember-anything',
    'tomorrow'
  ])
  // Running again is a no-op.
  await ensureDefaultBots(runtime)
  expect(store.getBots()).toHaveLength(3)
})

it('keeps a bot the owner already has by that name instead of making a second', async () => {
  await bots.create({ name: 'ask me anything' })
  await bots.create({ name: 'tomorrow' })
  expect(await bots.defaults.ensure(tomorrowPlan)).toBe('name-taken')
  expect(await bots.defaults.ensure(askAnything)).toBe('name-taken')
  await bots.defaults.ensure(rememberAnything)

  expect(store.getBots().map((bot) => bot.name)).toEqual([
    'ask me anything',
    'tomorrow',
    'Remember anything'
  ])
  expect(store.getDefaultBotsSeeded().toSorted()).toEqual([
    'ask-anything',
    'remember-anything',
    'tomorrow'
  ])
})

it('skips seeding Tomorrow when the profile already has a renamed Chief of Staff bot', async () => {
  await bots.create({
    name: 'My Chief',
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  })
  expect(await bots.defaults.ensure(tomorrowPlan)).toBe('name-taken')
  expect(store.getBots().map((bot) => bot.name)).toEqual(['My Chief'])
  expect(store.getDefaultBotsSeeded()).toEqual(['tomorrow'])
})

it('names the bots in English under another interface language', async () => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  await setMainUiLanguage('zh')
  try {
    expect(translateMain('bots.section.newBot', 'New bot')).not.toBe('New bot')
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads only requireStore and bots; hostBotAgentMenu, which reads the rest, is mocked above.
    const runtime = { requireStore: () => store, bots } as unknown as KnotportRuntimeService
    await ensureDefaultBots(runtime)
  } finally {
    await setMainUiLanguage('en')
  }

  expect(Object.fromEntries(store.getBots().map((bot) => [bot.name, bot.folder]))).toEqual({
    Tomorrow: 'tomorrow',
    'Ask me anything': 'ask-me-anything',
    'Remember anything': 'remember-anything'
  })
  expect(readFileSync(join(botsRootFolder(), 'remember-anything', 'SOUL.md'), 'utf8')).toContain(
    'I send it to Ask me anything,'
  )
})

it('keeps an empty list waiting only while the default bots are on the way', async () => {
  const notifyBotsChanged = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads only requireStore, bots and notifyBotsChanged; hostBotAgentMenu, which reads the rest, is mocked above.
  const runtime = {
    requireStore: () => store,
    bots,
    notifyBotsChanged
  } as unknown as KnotportRuntimeService
  await ensureDefaultBots(runtime)
  expect(bots.defaults.status()).toBe('pending')

  // The onboarding close starts a try at once, so the list never stops waiting in between.
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  detection.detectedIds = null
  const gaveUp = ensureDefaultBots(runtime)
  expect(bots.defaults.status()).toBe('pending')
  await gaveUp
  expect(bots.defaults.status()).toBe('stalled')
  expect(notifyBotsChanged).toHaveBeenCalledTimes(1)
  expect(store.getBots()).toEqual([])

  detection.detectedIds = ['codex']
  await ensureDefaultBots(runtime)
  expect(bots.defaults.status()).toBe('none')
  expect(store.getBots()).toHaveLength(3)
})

it('avoids seeding starter bots on an exhausted provider when another healthy provider is available', async () => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  detection.detectedIds = ['claude', 'antigravity']
  detection.chatAgents = ['claude', 'antigravity']
  const future = Date.now() + 60 * 60 * 1000
  const rateLimits = {
    ...createEmptyRateLimitState(),
    claude: {
      provider: 'claude' as const,
      session: null,
      weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future, resetDescription: null },
      updatedAt: Date.now(),
      error: null,
      status: 'ok' as const
    },
    antigravity: {
      provider: 'antigravity' as const,
      session: null,
      weekly: null,
      buckets: [
        {
          id: 'gemini-weekly',
          name: 'Gemini',
          group: 'Gemini',
          usedPercent: 10,
          windowMinutes: 10080,
          resetsAt: future,
          resetDescription: null
        }
      ],
      updatedAt: Date.now(),
      error: null,
      status: 'ok' as const
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads requireStore, bots, and getUsageRateLimits.
  const runtime = {
    requireStore: () => store,
    bots,
    getUsageRateLimits: () => ({ getState: async () => rateLimits })
  } as unknown as KnotportRuntimeService

  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual([
    'antigravity',
    'antigravity',
    'antigravity'
  ])
})

it('keeps the primary provider for starter bots when autoSwitchProviderOnLimit is turned off', async () => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  store.updateSettings({ autoSwitchProviderOnLimit: false })
  detection.detectedIds = ['claude', 'antigravity']
  detection.chatAgents = ['claude', 'antigravity']
  const future = Date.now() + 60 * 60 * 1000
  const rateLimits = {
    ...createEmptyRateLimitState(),
    claude: {
      provider: 'claude' as const,
      session: null,
      weekly: { usedPercent: 100, windowMinutes: 10080, resetsAt: future, resetDescription: null },
      updatedAt: Date.now(),
      error: null,
      status: 'ok' as const
    },
    antigravity: {
      provider: 'antigravity' as const,
      session: null,
      weekly: null,
      buckets: [
        {
          id: 'gemini-weekly',
          name: 'Gemini',
          group: 'Gemini',
          usedPercent: 10,
          windowMinutes: 10080,
          resetsAt: future,
          resetDescription: null
        }
      ],
      updatedAt: Date.now(),
      error: null,
      status: 'ok' as const
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads requireStore, bots, and getUsageRateLimits.
  const runtime = {
    requireStore: () => store,
    bots,
    getUsageRateLimits: () => ({ getState: async () => rateLimits })
  } as unknown as KnotportRuntimeService

  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual(['claude', 'claude', 'claude'])
})

it('migrates legacy persisted Tomorrow records with singleSession: true to multi-chat on profile reload', async () => {
  await closeTestStores()
  writeDataFile({
    schemaVersion: 1,
    repos: [],
    worktreeMeta: {},
    settings: {},
    ui: {},
    githubCache: { pr: {}, issue: {} },
    workspaceSession: {},
    bots: [
      {
        id: 'bot-tomorrow-legacy',
        name: 'Tomorrow',
        hostId: 'local',
        folder: 'tomorrow',
        folderWorkspaceId: 'fw-tomorrow',
        agent: 'claude',
        avatar: null,
        paused: false,
        notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
        members: [],
        slack: null,
        linear: null,
        github: null,
        chatSessionId: 'session-home',
        chiefOfStaff: {
          ...DEFAULT_CHIEF_OF_STAFF_CONFIG,
          singleSession: true
        },
        templateId: CHIEF_OF_STAFF_TEMPLATE_ID,
        createdAt: 1_000,
        updatedAt: 1_000
      }
    ]
  })

  store = createStore()
  const reloaded = store.getBots().find((bot) => bot.id === 'bot-tomorrow-legacy')
  expect(reloaded?.chiefOfStaff?.enabled).toBe(true)
  expect(reloaded?.chiefOfStaff?.pinnedAtTop).toBe(true)
  expect(reloaded?.chiefOfStaff?.singleSession).toBe(false)
  expect(isBotSingleSession(reloaded)).toBe(false)

  await store.flushAsync()
  await closeTestStores()
  const persisted = readPersistedState().bots?.find((bot) => bot.id === 'bot-tomorrow-legacy')
  expect(persisted?.chiefOfStaff?.singleSession).toBe(false)
})

it('makes Tomorrow on a local agent, never OpenAI Dots, while this host’s chats are not ready yet', async () => {
  // Preview 001: the first launch's menu had no chat rows yet, and Dots, offered without a key, won.
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  detection.chatAgents = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads only requireStore and bots; hostBotAgentMenu is mocked above.
  const runtime = { requireStore: () => store, bots } as unknown as KnotportRuntimeService
  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual(['claude', 'claude', 'claude'])
})

it('moves a bot left on OpenAI Dots without a key to the default agent, keeping its Home chat', async () => {
  vi.stubEnv('OPENAI_API_KEY', '')
  detection.detectedIds = ['codex']
  homeChat.switches.length = 0
  homeChat.notes.length = 0
  const made = await bots.create({ name: 'Tomorrow', agent: 'openai-dots' })
  store.saveBot({
    ...store.getBots().find((bot) => bot.id === made.id)!,
    chatSessionId: 'home-chat'
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the move reads requireStore and bots; the agent menu and Home chat host are mocked above.
  const runtime = { requireStore: () => store, bots } as unknown as KnotportRuntimeService

  await moveUnconnectedCloudBots(runtime)
  const moved = store.getBots().find((bot) => bot.id === made.id)!
  expect(moved.agent).toBe('codex')
  expect(moved.chatSessionId).toBe('home-chat')
  expect(homeChat.switches).toEqual([{ sessionId: 'home-chat', agent: 'codex' }])
  expect(homeChat.notes).toEqual([
    { sessionId: 'home-chat', text: unconnectedCloudBotNotice('openai-dots', 'codex') }
  ])

  // With a key on this computer, a bot on Dots stays.
  vi.stubEnv('OPENAI_API_KEY', 'sk-test-key')
  await bots.update(made.id, { agent: 'openai-dots' })
  await moveUnconnectedCloudBots(runtime)
  expect(store.getBots().find((bot) => bot.id === made.id)?.agent).toBe('openai-dots')
  vi.unstubAllEnvs()
})
