import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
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
import { LOOK_AROUND_DEFAULTS } from '../../shared/bots/bot-look-around'
import { createBotSidebarSearchIndex } from '../../shared/bots/bot-sidebar-search'
import { getBotSidebarEntries } from '../../shared/bots/bot-sidebar-entries'
import {
  DEFAULT_CHIEF_OF_STAFF_CONFIG,
  isBotPinnedAtTop,
  isBotSingleSession
} from '../../shared/bots/chief-of-staff-policy'
import {
  BOT_HEARTBEAT_FILE,
  CHIEF_OF_STAFF_HEARTBEAT_MD,
  CHIEF_OF_STAFF_DELEGATE_ALL_SOUL_MD,
  CHIEF_OF_STAFF_PREVIOUS_HEARTBEAT_MD,
  CHIEF_OF_STAFF_PREVIOUS_SOUL_MD,
  CHIEF_OF_STAFF_TEMPLATE_ID
} from '../../shared/bots/chief-of-staff-template'
import { proposalCreateParams, templateProposal } from '../../shared/bots/bot-proposal'
import { botTemplate } from '../../shared/bots/bot-templates'
import { botTemplateGroups, botTemplateMatches } from '../../shared/bots/bot-template-view'
import { CONTEXT_CONNECTOR_IDS } from '../../shared/context-adapters/types'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { setMainUiLanguage, translateMain } from '../i18n/main-i18n'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { BotController } from './bot-controller'
import { botsRootFolder, localBotHomeFilesystem } from './bot-home'
import type { DefaultBotPlan } from './default-bot-creation'
import {
  ASK_ANYTHING,
  REMEMBER_ANYTHING,
  REMEMBER_V010_SOUL
} from './default-bot-legacy.test-fixture'
import { ensureDefaultBots } from './default-bots'
import { createBotFromTemplate } from './bot-template-create'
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
const deleteBotAutomations = vi.fn(async (_botId: string) => {})
const leaveBotGroups = vi.fn(async (_botId: string) => {})
const teardownFolderWorkspacePtys = vi.fn(async (_worktreeId: string) => {})
const removeHome = vi.fn(localBotHomeFilesystem.removeTree)
let setDefaultConnectorReadPermissions: ReturnType<
  typeof vi.fn<(botId: string, connectorIds: readonly string[]) => void>
>

beforeEach(() => {
  testState.dir = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-default-bots-profile-')))
  osHome.dir = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-default-bots-home-')))
  store = createStore()
  deleteBotAutomations.mockClear()
  leaveBotGroups.mockClear()
  teardownFolderWorkspacePtys.mockClear()
  removeHome.mockClear()
  setDefaultConnectorReadPermissions =
    vi.fn<(botId: string, connectorIds: readonly string[]) => void>()
  // A temporary profile keeps bot homes in its own folder, never the shared ~/.knotport/bots.
  expect(botsRootFolder()).toBe(join(realpathSync(testState.dir), 'bots'))
  const projectGroups = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys,
    acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  })
  bots = new BotController({
    getStore: () => store,
    notifyBotsWritten: vi.fn(),
    createFolderWorkspace: async (input) =>
      (await projectGroups.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: (id) =>
      projectGroups.deleteFolderWorkspace(id, {
        allowBotHome: true,
        discardUnsavedDrafts: true
      }),
    deleteBotAutomations,
    leaveBotGroups,
    botsRoot: () => botsRootFolder(),
    slackIconsRoot: () => join(testState.dir, 'bot-slack-icons'),
    filesystem: { ...localBotHomeFilesystem, removeTree: removeHome },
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

const superagent: DefaultBotPlan = { bot: DEFAULT_BOTS[0]!, agent: 'codex' }
const legacyPrimary: DefaultBotPlan = {
  agent: 'codex',
  bot: {
    ...superagent.bot,
    name: 'Tomorrow',
    soul: CHIEF_OF_STAFF_PREVIOUS_SOUL_MD,
    heartbeat: CHIEF_OF_STAFF_PREVIOUS_HEARTBEAT_MD
  }
}

const retired = [ASK_ANYTHING, REMEMBER_ANYTHING] as const

async function oldDemoBot(preset: (typeof retired)[number], soul: string = preset.soul) {
  const made = await bots.create({ name: preset.name, agent: 'codex' })
  const { firstRun: _notSetOnSeeds, ...bot } = made
  store.saveBot({ ...bot, lookAround: { ...LOOK_AROUND_DEFAULTS, on: false } })
  writeFileSync(join(botsRootFolder(), bot.folder, 'SOUL.md'), soul)
  store.markDefaultBotSeeded(preset.id)
  return bot
}

function runtimeForDefaults(): KnotportRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the agent menu is mocked, and only these runtime operations are called.
  return {
    requireStore: () => store,
    bots,
    notifyBotsChanged: vi.fn()
  } as unknown as KnotportRuntimeService
}

async function reopenProfile(): Promise<void> {
  await store.flushAsync()
  await closeTestStores()
  store = createStore()
}

async function seedLegacyPrimary() {
  await bots.defaults.ensure(legacyPrimary)
  const { defaultPresetId: _newField, ...old } = store.getBots()[0]!
  store.saveBot(old)
  return old
}

it('seeds only Superagent once and honors the original seed tombstone after deletion and reopen', async () => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  const runtime = runtimeForDefaults()
  await Promise.all([ensureDefaultBots(runtime), ensureDefaultBots(runtime)])
  const [made] = store.getBots()
  expect(store.getBots()).toHaveLength(1)
  expect(made).toMatchObject({
    name: 'Superagent',
    defaultPresetId: 'tomorrow',
    templateId: CHIEF_OF_STAFF_TEMPLATE_ID,
    chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
  })
  expect(made?.firstRun).toBeUndefined()
  expect(isBotPinnedAtTop(made)).toBe(true)
  expect(readFileSync(join(botsRootFolder(), made!.folder, 'SOUL.md'), 'utf8')).toBe(
    superagent.bot.soul
  )
  expect(readFileSync(join(botsRootFolder(), made!.folder, BOT_HEARTBEAT_FILE), 'utf8')).toBe(
    CHIEF_OF_STAFF_HEARTBEAT_MD
  )
  expect(setDefaultConnectorReadPermissions).toHaveBeenCalledExactlyOnceWith(
    made!.id,
    CONTEXT_CONNECTOR_IDS
  )
  await reopenProfile()
  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.id)).toEqual([made!.id])
  await bots.delete({ botId: made!.id, deleteFolder: false })
  await reopenProfile()
  await ensureDefaultBots(runtime)
  expect(store.getBots()).toEqual([])
  expect(store.getDefaultBotsSeeded()).toEqual(['tomorrow'])
})

it.each([
  { version: 'Next', soul: REMEMBER_ANYTHING.soul },
  { version: 'v0.1.0', soul: REMEMBER_V010_SOUL }
])(
  'deletes untagged $version demo bots that were used and leaves one Superagent after repeat and reopen',
  async ({ soul }) => {
    const primary = await seedLegacyPrimary()
    const ask = await oldDemoBot(ASK_ANYTHING)
    const remember = await oldDemoBot(REMEMBER_ANYTHING, soul)
    await bots.update(ask.id, { name: 'Quick answers' })
    const renamed = store.getBots().find(({ id }) => id === ask.id)!
    // Remember has only a Home Chat. Ask also has saved memory.
    store.saveBot({ ...renamed, chatSessionId: 'synthetic-ask-home' })
    store.saveBot({
      ...store.getBots().find(({ id }) => id === remember.id)!,
      chatSessionId: 'synthetic-remember-home'
    })
    writeFileSync(join(botsRootFolder(), ask.folder, 'MEMORY.md'), '# Synthetic used memory\n')
    store.saveBot({ ...primary, chatSessionId: 'synthetic-superagent-home', permissionMode: 'ask' })
    const other = await bots.create({ name: 'Release helper' })
    writeFileSync(join(botsRootFolder(), other.folder, 'MEMORY.md'), '# Keep unrelated memory\n')
    await reopenProfile()
    const runtime = runtimeForDefaults()
    await Promise.all([ensureDefaultBots(runtime), ensureDefaultBots(runtime)])
    await reopenProfile()
    await ensureDefaultBots(runtime)

    expect(store.getBots().map(({ id }) => id)).toEqual([primary.id, other.id])
    expect(store.getBots()[0]).toEqual({
      ...primary,
      defaultPresetId: 'tomorrow',
      name: 'Superagent',
      permissionMode: 'ask',
      chatSessionId: 'synthetic-superagent-home'
    })
    expect(store.getBots()[1]).toEqual(other)
    expect(readFileSync(join(botsRootFolder(), other.folder, 'MEMORY.md'), 'utf8')).toBe(
      '# Keep unrelated memory\n'
    )
    expect(readFileSync(join(botsRootFolder(), primary.folder, 'SOUL.md'), 'utf8')).toBe(
      superagent.bot.soul
    )
    for (const removed of [ask, remember]) {
      expect(existsSync(join(botsRootFolder(), removed.folder))).toBe(false)
      expect(store.getFolderWorkspaces().some(({ id }) => id === removed.folderWorkspaceId)).toBe(
        false
      )
      expect(deleteBotAutomations).toHaveBeenCalledWith(removed.id)
      expect(leaveBotGroups).toHaveBeenCalledWith(removed.id)
      expect(teardownFolderWorkspacePtys).toHaveBeenCalledWith(
        `folder:${removed.folderWorkspaceId}`,
        null
      )
    }
    expect(deleteBotAutomations).toHaveBeenCalledTimes(2)
    expect(store.getDefaultBotsSeeded()).toEqual(['tomorrow', 'ask-anything', 'remember-anything'])
    const entries = getBotSidebarEntries(store.getBots(), [], store.getFolderWorkspaces())
    const search = createBotSidebarSearchIndex({
      shown: entries,
      all: entries,
      purposeOf: () => null
    })
    expect(search('Quick answers').matches).toEqual([])
    expect(search('Remember anything').matches).toEqual([])
    expect(search('Release helper').matches.map(({ entry }) => entry.id)).toEqual([other.id])
    expect(search('Superagent').matches.map(({ entry }) => entry.id)).toEqual([primary.id])
  }
)

it.each([
  { what: 'the stock rules', edit: (soul: string) => soul, moves: true },
  {
    what: 'a renamed heading',
    edit: (soul: string) => soul.replace('# Superagent', '# Atlas'),
    moves: true
  },
  {
    what: "the owner's edits",
    edit: (soul: string) => `${soul}\n- Always answer in French.\n`,
    moves: false
  }
])('on reopen, handles a Superagent SOUL.md with $what', async ({ edit, moves }) => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  const runtime = runtimeForDefaults()
  await ensureDefaultBots(runtime)
  const path = join(botsRootFolder(), store.getBots()[0]!.folder, 'SOUL.md')
  const before = edit(CHIEF_OF_STAFF_DELEGATE_ALL_SOUL_MD)
  writeFileSync(path, before)

  await reopenProfile()
  await ensureDefaultBots(runtime)

  const after = readFileSync(path, 'utf8')
  expect(after).toBe(moves ? edit(superagent.bot.soul) : before)
  if (moves) {
    expect(after).toContain("yourself in your owner's existing checkout")
    expect(after).not.toContain('instead of editing code directly')
  }
})

it('removes both stored seed and template identities, including used copies with changed names and rules', async () => {
  const ask = await bots.create({ name: 'Retired tagged bot' })
  const remember = await bots.create({ name: 'Retired template copy' })
  store.saveBot({
    ...ask,
    defaultPresetId: ASK_ANYTHING.id,
    chatSessionId: 'synthetic-tagged-home'
  })
  store.saveBot({
    ...remember,
    templateId: REMEMBER_ANYTHING.id,
    chatSessionId: 'synthetic-template-home'
  })
  await reopenProfile()
  expect(store.getBots()[0]?.defaultPresetId).toBe(ASK_ANYTHING.id)
  await ensureDefaultBots(runtimeForDefaults())
  expect(store.getBots()).toEqual([])
  expect(deleteBotAutomations.mock.calls).toEqual([[ask.id], [remember.id]])
  for (const removed of [ask, remember]) {
    expect(existsSync(join(botsRootFolder(), removed.folder))).toBe(false)
  }
})

it('retries a verified deletion after the workspace was removed but the home was left behind', async () => {
  const bot = await oldDemoBot(REMEMBER_ANYTHING)
  const runtime = runtimeForDefaults()
  removeHome.mockRejectedValueOnce(new Error('Synthetic disk failure'))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await ensureDefaultBots(runtime)
    expect(store.getBots()[0]?.defaultPresetId).toBe(REMEMBER_ANYTHING.id)
    expect(store.getFolderWorkspaces()).toEqual([])
    expect(existsSync(join(botsRootFolder(), bot.folder))).toBe(true)
    await reopenProfile()
    await ensureDefaultBots(runtime)
  } finally {
    warning.mockRestore()
  }
  expect(store.getBots()).toEqual([])
  expect(existsSync(join(botsRootFolder(), bot.folder))).toBe(false)
  expect(teardownFolderWorkspacePtys).toHaveBeenCalledTimes(1)
})

it('preserves custom namesakes even when seed flags and first-run completion are present', async () => {
  for (const preset of retired) {
    const made = await bots.create({ name: preset.name })
    const { firstRun: _completed, ...bot } = made
    store.saveBot({ ...bot, lookAround: { ...LOOK_AROUND_DEFAULTS, on: false } })
    store.markDefaultBotSeeded(preset.id)
  }
  const original = store.getBots()
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  await ensureDefaultBots(runtimeForDefaults())
  await reopenProfile()
  await ensureDefaultBots(runtimeForDefaults())
  expect(store.getBots().slice(0, 2)).toEqual(original)
  expect(store.getBots()[2]?.name).toBe('Superagent')
  expect(deleteBotAutomations).not.toHaveBeenCalled()
})

it('leaves a renamed customized Superagent and its files intact', async () => {
  const primary = await seedLegacyPrimary()
  await bots.update(primary.id, { name: 'My Coordinator' })
  const home = join(botsRootFolder(), primary.folder)
  writeFileSync(join(home, 'SOUL.md'), '# My Coordinator\n\nMy rules.\n')
  writeFileSync(join(home, BOT_HEARTBEAT_FILE), '# My heartbeat\n')
  await ensureDefaultBots(runtimeForDefaults())
  expect(store.getBots()[0]).toMatchObject({
    id: primary.id,
    name: 'My Coordinator',
    defaultPresetId: 'tomorrow'
  })
  expect(readFileSync(join(home, 'SOUL.md'), 'utf8')).toBe('# My Coordinator\n\nMy rules.\n')
  expect(readFileSync(join(home, BOT_HEARTBEAT_FILE), 'utf8')).toBe('# My heartbeat\n')
})

it('keeps the brand name in English under another interface language', async () => {
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  await setMainUiLanguage('zh')
  try {
    expect(translateMain('bots.section.newBot', 'New bot')).not.toBe('New bot')
    await ensureDefaultBots(runtimeForDefaults())
  } finally {
    await setMainUiLanguage('en')
  }
  expect(Object.fromEntries(store.getBots().map((bot) => [bot.name, bot.folder]))).toEqual({
    Superagent: 'superagent'
  })
})

it('removes both templates from search and refuses stale template requests while keeping unrelated templates usable', async () => {
  const deps = {
    bots,
    filesystem: localBotHomeFilesystem,
    botsRoot: botsRootFolder,
    createPausedSchedule: vi.fn(async () => {})
  }
  for (const preset of retired) {
    expect(botTemplate(preset.id)).toBeNull()
    expect(
      botTemplateGroups((template) =>
        botTemplateMatches(template, preset.name, () => 'Personal')
      ).flatMap(({ templates }) => templates)
    ).toEqual([])
    await expect(
      createBotFromTemplate(deps, {
        name: preset.name,
        fromTemplate: { id: preset.id, skills: [] }
      })
    ).rejects.toThrow('This bot template is no longer available.')
    await expect(
      bots.create({
        name: preset.name,
        seed: { templateId: preset.id, purpose: 'Cached template' }
      })
    ).rejects.toThrow('This bot template is no longer available.')
  }
  expect(store.getBots()).toEqual([])
  const control = botTemplate('followup')!
  const params = proposalCreateParams(templateProposal(control), 'codex', {
    templatePackages: true
  })
  const made = await createBotFromTemplate(deps, { ...params, fromTemplate: params.fromTemplate! })
  expect(made).toMatchObject({ name: control.name, templateId: control.id })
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
  expect(notifyBotsChanged).toHaveBeenLastCalledWith({ kinds: ['bot'] })
  expect(store.getBots()).toEqual([])

  detection.detectedIds = ['codex']
  await ensureDefaultBots(runtime)
  expect(bots.defaults.status()).toBe('none')
  expect(store.getBots()).toHaveLength(1)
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
    notifyBotsChanged: vi.fn(),
    getUsageRateLimits: () => ({ getState: async () => rateLimits })
  } as unknown as KnotportRuntimeService

  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual(['antigravity'])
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
    notifyBotsChanged: vi.fn(),
    getUsageRateLimits: () => ({ getState: async () => rateLimits })
  } as unknown as KnotportRuntimeService

  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual(['claude'])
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

it('makes Superagent on a local agent, never OpenAI Dots, while this host’s chats are not ready yet', async () => {
  // Preview 001: the first launch's menu had no chat rows yet, and Dots, offered without a key, won.
  store.updateOnboarding({ closedAt: 1_700_000_000_000 })
  detection.chatAgents = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ensureDefaultBots reads only requireStore and bots; hostBotAgentMenu is mocked above.
  const runtime = {
    requireStore: () => store,
    bots,
    notifyBotsChanged: vi.fn()
  } as unknown as KnotportRuntimeService
  await ensureDefaultBots(runtime)
  expect(store.getBots().map((bot) => bot.agent)).toEqual(['claude'])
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
  const runtime = {
    requireStore: () => store,
    bots,
    notifyBotsChanged: vi.fn()
  } as unknown as KnotportRuntimeService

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
