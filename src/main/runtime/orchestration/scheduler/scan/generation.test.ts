import { afterEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { SUPERAGENT_DEFAULT_ID } from '../../../../../shared/bots/default-bots'
import type { ProviderRateLimits } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { createEmptyRateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { BotAutomationSessions } from '../../../../automations/bot-automation-launch'
import { UnsettledBotSessions } from '../../../../bots/bot-unsettled-sessions'
import {
  isQuadrantSession,
  botBackgroundPolicy,
  quadrantSessionPrefix
} from '../../../../bots/quadrant-session'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { Store } from '../../../../persistence/loading-store/store'
import { OrchestrationDb } from '../../db/orchestration-db'
import { readScheduleSource, saveProposal } from '../../db/schedule-source'
import { ScheduleScanner } from './scanner'
import { generateScan } from './generation'
import { batchSize } from './contract'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'

const transport = vi.hoisted(() => ({
  start: vi.fn<BotAutomationSessions['startConversation']>(),
  home: vi.fn(),
  stop: vi.fn(async () => ({ outcome: 'accepted' })),
  release: vi.fn(async () => {}),
  watch: vi.fn(),
  signedIn: vi.fn(async (_agent: string) => true),
  dispose: vi.fn()
}))
vi.mock('../../../../bots/bot-automation-sessions', () => ({
  botTurns: { running: () => false, stop: transport.stop },
  runtimeBotAutomationSessions: (_runtime: unknown, options: unknown) => {
    expect(options).toEqual({ refuseDuringShutdown: true, explicitAgent: true })
    return {
      startConversation: transport.start,
      sendToChat: transport.home,
      sendToSession: transport.home,
      release: transport.release
    }
  }
}))
vi.mock('../../../../bots/bot-background-run-power', () => ({
  systemBackgroundRunPower: () => ({
    settled: () => true,
    checkFullWake: async () => true,
    epoch: () => 0,
    suspends: () => 0,
    holdAwake: () => () => {},
    wallNow: Date.now,
    awakeNow: Date.now
  })
}))
vi.mock('../../../../bots/listening-provider', () => ({
  chatSignedIn: (_: unknown, agent: string) => transport.signedIn(agent),
  chatSetup: (agent: string, model: string) => ({ agent, launch: { model } })
}))
vi.mock('../../../../bots/bot-structured-host', () => ({
  requireStructuredHostUnlessShuttingDown: async () => ({})
}))
vi.mock('../../../../bots/bot-run-turn-watch', () => ({
  watchBotTurnEnds: () => ({ next: transport.watch, dispose: transport.dispose })
}))
const profiles = vi.hoisted(() => ({
  scanProfile: vi.fn((_agent: string, _model: string): HarnessProfile => 'guided')
}))
vi.mock('./profile', () => ({ scanProfile: profiles.scanProfile }))
vi.mock('../../../../bots/bot-own-skills', () => ({
  readBotOwnSkills: async () => ({ skills: [{ name: 'reports', description: 'Report standards' }] })
}))
vi.mock('../../../../bots/bot-home', () => ({ botHomeFolder: () => '' }))
vi.mock('../../../../bots/bot-skill-projects', () => ({ linkedSkillListing: async () => [] }))
vi.mock('../../../../bots/bot-project-runtime-env', () => ({
  mergeBotEffectiveSkillRepoIds: () => ['project']
}))

const bot: Bot = {
  id: 'chief',
  defaultPresetId: SUPERAGENT_DEFAULT_ID,
  name: 'Superagent',
  hostId: 'local',
  folder: 'chief',
  folderWorkspaceId: 'workspace',
  agent: 'claude',
  launch: { model: 'sonnet' },
  chatSessionId: 'home',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  createdAt: 0,
  updatedAt: 0
}
const windowAt = (usedPercent: number) => ({
  usedPercent,
  windowMinutes: 300,
  resetsAt: null,
  resetDescription: null
})
function reading(provider: ProviderRateLimits['provider'], weekly = 20): ProviderRateLimits {
  return {
    provider,
    session: windowAt(10),
    weekly: windowAt(weekly),
    status: 'ok',
    updatedAt: Date.now(),
    error: null
  }
}
function rig() {
  const state = createEmptyRateLimitState({
    claude: reading('claude', 100),
    codex: reading('codex')
  })
  const getState = vi.fn(async () => state)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- Only the provider state and local bot registry cross the scripted transport.
  const runtime = {
    bots: { enabled: () => true, list: () => [bot] },
    getUsageRateLimits: () => ({ getState }),
    unsettledBotSessions: new UnsettledBotSessions()
  } as unknown as KnotportRuntimeService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- The scan reads settings and project names only.
  const store = {
    getSettings: () => ({}),
    getRepos: () => [{ id: 'project', displayName: 'Reports' }]
  } as unknown as Store
  transport.start.mockImplementation(async (_bot, input) => {
    await input.beforeFirstMessage?.()
    expect(input.beforeDelivery?.()).toBe(true)
    return { sessionId: input.sessionId!, clientMessageId: 'opening', fingerprint: 'prompt' }
  })
  transport.watch.mockResolvedValue({ outcome: 'success', message: '[]' })
  return {
    state,
    getState,
    generate: (
      prompt: string,
      signal: AbortSignal,
      promptFor?: (profile: HarnessProfile) => string
    ) => generateScan(runtime, store, prompt, signal, promptFor),
    run: (signal = new AbortController().signal) =>
      generateScan(runtime, store, 'Organize work', signal)
  }
}

afterEach(() => vi.clearAllMocks())

it('reuses a cached answer for an unchanged task set without starting a quadrant-scan session', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  try {
    const { generate } = rig()
    const run = db.createRun({
      objective: 'Release',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    db.createTask({ runId: run.id, spec: 'Draft notes' })
    db.createTask({ runId: run.id, spec: 'Review notes' })
    const gate = Promise.withResolvers<void>()
    transport.watch.mockImplementation(async () => {
      await gate.promise
      const prompt = transport.start.mock.calls.at(-1)![1].text
      const inputs: unknown[] = JSON.parse(prompt.split('\n').at(-1)!)
      return {
        outcome: 'success',
        message: JSON.stringify(
          inputs.map((_, index) => ({
            index,
            quadrant: 3,
            x: 0.7,
            y: 0.2,
            minutes: 12,
            tier: 'L1',
            modules: [],
            after: [],
            rationale: 'Quick win.'
          }))
        )
      }
    })
    new ScheduleScanner(db, generate, 10)
    await vi.advanceTimersByTimeAsync(50)
    const sessions = () =>
      transport.start.mock.calls.filter(([, input]) =>
        input.sessionId?.startsWith(quadrantSessionPrefix)
      ).length
    expect(sessions()).toBe(1)
    // An edit that reverts while the scan runs discards its answer; the identical rewalk reuses it.
    const objective = db.db.prepare('UPDATE runs SET objective=? WHERE id=?')
    objective.run('Interim', run.id)
    objective.run('Release', run.id)
    gate.resolve()
    await vi.advanceTimersByTimeAsync(200)
    expect(sessions()).toBe(1)
    expect(transport.start).toHaveBeenCalledTimes(1)
    expect(readScheduleSource(db).scans.size).toBe(2)
  } finally {
    db.close()
    vi.useRealTimers()
  }
})

it('builds the scan prompt for the harness profile of the model it launches', async () => {
  const { generate } = rig()
  profiles.scanProfile.mockReturnValueOnce('frontier-native')
  const promptFor = (profile: HarnessProfile) => `prompt for ${profile}`
  expect(await generate('guided text', new AbortController().signal, promptFor)).toEqual({
    model: 'codex/gpt-5.6-luna',
    raw: '[]'
  })
  expect(profiles.scanProfile).toHaveBeenCalledWith('codex', 'gpt-5.6-luna')
  const text = transport.start.mock.calls[0][1].text
  expect(text.split('\n').at(-1)).toBe('prompt for frontier-native')
  // Without a builder the supplied prompt is sent unchanged.
  await generate('guided text', new AbortController().signal)
  expect(transport.start.mock.calls[1][1].text.split('\n').at(-1)).toBe('guided text')
})

it('dispatches the default Superagent in a dedicated background session with quota fallback and no Home Chat traffic', async () => {
  const { run, state } = rig()
  expect(await run()).toEqual({ model: 'codex/gpt-5.6-luna', raw: '[]' })
  const [launch, input] = transport.start.mock.calls[0]
  expect(launch).toMatchObject({
    agent: 'codex',
    id: bot.id,
    folderWorkspaceId: bot.folderWorkspaceId
  })
  expect(isQuadrantSession(input.sessionId!)).toBe(true)
  expect(input.sessionId).not.toBe(bot.chatSessionId)
  const policy = botBackgroundPolicy({
    botOfLook: () => null,
    botOfTidyUp: () => null,
    lookTurnIsQuiet: () => false
  })
  expect(policy.readOnlySession(input.sessionId!)).toBe('reply-only')
  expect(policy.quietTurnEnd(input.sessionId!, 'failure')).toBe(true)
  expect(policy.readOnlySession(bot.chatSessionId!)).toBeNull()
  expect(input.text).toContain('Report standards')
  expect(input.text).toContain('Reports')
  expect(transport.release).toHaveBeenCalledWith(input.sessionId)
  state.claude = reading('claude', 51)
  expect(await run()).toMatchObject({ model: 'claude/sonnet' })
  transport.signedIn.mockResolvedValueOnce(false)
  expect(await run()).toMatchObject({ model: 'codex/gpt-5.6-luna' })
  expect(transport.home).not.toHaveBeenCalled()
  expect(bot.agent).toBe('claude')
  expect(bot.chatSessionId).toBe('home')
})

it('defers without dispatch when no signed-in agent has verified quota', async () => {
  const { state, run } = rig()
  state.codex = reading('codex', 100)
  expect(await run()).toBeNull()
  expect(transport.signedIn).not.toHaveBeenCalled()
  state.codex = reading('codex')
  transport.signedIn.mockResolvedValueOnce(false)
  expect(await run()).toBeNull()
  expect(transport.start).not.toHaveBeenCalled()
})

it('falls back to the next provider when a turn fails and reports failure only when all fail', async () => {
  const { run, state } = rig()
  state.claude = reading('claude', 51)
  transport.watch.mockResolvedValueOnce({ outcome: 'failure', message: '' })
  expect(await run()).toEqual({ model: 'codex/gpt-5.6-luna', raw: '[]' })
  expect(transport.start.mock.calls.map(([launch]) => launch.agent)).toEqual(['claude', 'codex'])
  expect(transport.release).toHaveBeenCalledTimes(2)
  transport.start.mockClear()
  transport.watch.mockResolvedValue({ outcome: 'failure', message: '' })
  await expect(run()).rejects.toThrow('Background turn did not complete')
  expect(transport.start).toHaveBeenCalledTimes(2)
})

it('stops only the dedicated session when shutting down mid-turn', async () => {
  const { run } = rig()
  const controller = new AbortController()
  const turn = Promise.withResolvers<void>()
  transport.watch.mockImplementationOnce(async () => {
    controller.abort()
    await turn.promise
    return { outcome: 'success', message: '[]' }
  })
  const pending = run(controller.signal)
  await vi.waitFor(() => expect(transport.stop).toHaveBeenCalled())
  turn.resolve()
  await expect(pending).rejects.toThrow()
  expect(transport.stop).toHaveBeenCalledWith(transport.start.mock.calls[0][1].sessionId)
  expect(transport.home).not.toHaveBeenCalled()
})

it('feeds attributed Superagent replies into real SQLite in bounded batches without writing to Home', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  try {
    const { generate } = rig()
    const run = db.createRun({
      objective: 'Release',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    const tasks = Array.from({ length: 13 }, (_, i) =>
      db.createTask({ runId: run.id, spec: `Item ${i}` })
    )
    const key = `task:${tasks[0].id}`
    transport.watch.mockImplementation(async () => {
      if (transport.start.mock.calls.length === 1) {
        saveProposal(db, {
          verb: 'propose',
          revision: 0,
          key,
          preference: { priority: 10, preferredLane: 4, pin: { x: 0.1, y: 0.1 } }
        })
      }
      const prompt = transport.start.mock.calls.at(-1)![1].text
      const inputs: unknown[] = JSON.parse(prompt.split('\n').at(-1)!)
      return {
        outcome: 'success',
        message: JSON.stringify(
          inputs.map((_, index) => ({
            index,
            quadrant: 1,
            x: 0.7,
            y: 0.9,
            minutes: 12,
            tier: 'L1',
            modules: [],
            after: [],
            rationale: 'Ready.'
          }))
        )
      }
    })
    new ScheduleScanner(db, generate, 10)
    await vi.advanceTimersByTimeAsync(100)
    expect(transport.start).toHaveBeenCalledTimes(Math.ceil(tasks.length / batchSize))
    expect(transport.release).toHaveBeenCalledTimes(Math.ceil(tasks.length / batchSize))
    expect(transport.home).not.toHaveBeenCalled()
    const source = readScheduleSource(db)
    expect(source.scans.size).toBe(13)
    expect(source.preferences.get(key)?.preferredLane).toBe(4)
    expect(source.scans.get(key)?.placement.preference.preferredLane).toBe(1)
  } finally {
    db.close()
    vi.useRealTimers()
  }
})

it('honors one coalesced refresh during a pre-delivery quota deferral', async () => {
  vi.useFakeTimers()
  const db = new OrchestrationDb(':memory:')
  try {
    const { getState, state, generate } = rig()
    const run = db.createRun({
      objective: 'Review',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    db.createTask({ runId: run.id, spec: 'One' })
    const scanner = new ScheduleScanner(db, generate, 10)
    getState.mockResolvedValueOnce(state).mockImplementationOnce(async () => {
      scanner.quotaChanged()
      scanner.quotaChanged()
      return createEmptyRateLimitState()
    })
    // Keep the second attempt deferred so any additional wakes are observable.
    getState.mockResolvedValue(createEmptyRateLimitState())
    await vi.advanceTimersByTimeAsync(1000)
    expect(getState).toHaveBeenCalledTimes(3)
    expect(transport.start).toHaveBeenCalledTimes(1)
    expect(transport.watch).not.toHaveBeenCalled()
    expect(transport.release).toHaveBeenCalledTimes(1)
    expect(scanner.status).toBe('deferred')
  } finally {
    db.close()
    vi.useRealTimers()
  }
})
