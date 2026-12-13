import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { ExternalAutomationManager } from '../../../shared/automations/external/external-automation'
import type { PersistedState } from '../../../shared/knotport-profiles/persisted-state-types'
import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { ExternalAutomationManagerCache } from '../../automations/external-managers/external-automation-manager-cache'
import { ExternalAutomationProbeScheduler } from '../../automations/external-managers/external-automation-probe-scheduler'
import { listLocalManager } from '../../automations/external-managers/external-manager-discovery'
import { createScopedExternalAutomations } from '../../automations/external-managers/scoped-external-automations'
import { listAutomationsForScope } from './automation-owner-projection'
import {
  listAutomationRuns,
  listAutomationRunsByAutomation,
  listAutomationRunsPage
} from './automation-run-operations'

vi.mock('../../automations/external-managers/external-manager-discovery', () => ({
  listLocalManager: vi.fn()
}))
vi.mock('../../automations/external-managers/external-manager-mutations', () => ({
  runExternalAutomationAction: vi.fn(async () => undefined)
}))

function makeAutomation(id: string, overrides: Partial<Automation> = {}): Automation {
  return {
    id,
    name: `Automation ${id}`,
    prompt: 'Check status',
    precheck: null,
    agentId: 'claude',
    projectId: 'repo-1',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    setupDecision: undefined,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: 1_700_000_000_000,
    enabled: true,
    nextRunAt: 1_700_000_000_000,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

function makeRun(id: string, automationId: string, runNumber: number): AutomationRun {
  return {
    id,
    automationId,
    runNumber,
    runContext: null,
    sourceContext: null,
    title: `Run ${runNumber}`,
    scheduledFor: 1_700_000_000_000 + runNumber * 60_000,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: null,
    workspaceDisplayName: null,
    sessionKind: 'terminal',
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: {
      format: 'plain_text',
      content: 'x'.repeat(2_048),
      truncated: false,
      capturedAt: 1_700_000_000_000 + runNumber * 60_000
    },
    precheckResult: null,
    usage: {
      status: 'known',
      provider: 'claude',
      model: 'claude-sonnet',
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningOutputTokens: 0,
      totalTokens: 150,
      estimatedCostUsd: 0.01,
      estimatedCostSource: 'api_equivalent',
      providerSessionId: null,
      attribution: null,
      collectedAt: 1_700_000_000_000 + runNumber * 60_000,
      unavailableReason: null,
      unavailableMessage: null
    },
    error: null,
    startedAt: 1_700_000_000_000 + runNumber * 60_000,
    dispatchedAt: 1_700_000_000_000 + runNumber * 60_000,
    createdAt: 1_700_000_000_000 + runNumber * 60_000
  }
}

function makeSshTarget(index: number): SshTarget {
  return {
    id: `ssh-${index}`,
    label: `host-${index}`,
    host: `host-${index}.example.test`,
    port: 22,
    username: 'dev',
    generation: index
  } as SshTarget
}

// Perf contract for Automations slow load: cache hits must avoid rebuilding automation lists,
// run lookups must stay indexed across per-automation queries, and unserved SSH external probes
// must not occupy probe scheduler slots ahead of local discovery.
describe('automation main-process list, run-index, and external probe performance contracts', () => {
  it('invokes the automations getter once across repeated scoped and unscoped projection cache hits', () => {
    const sshTargets = Array.from({ length: 18 }, (_, i) => makeSshTarget(i + 1))
    const automations = [
      makeAutomation('local-1'),
      makeAutomation('ssh-3-auto', {
        executionTargetType: 'ssh',
        executionTargetId: 'ssh-3',
        executionTargetGeneration: 3
      })
    ]
    const state = {
      automations,
      automationRuns: [makeRun('run-1', 'local-1', 1)],
      repos: [{ id: 'repo-1', path: '/tmp/repo-1', displayName: 'Repo 1' }],
      sshTargets,
      folderWorkspaces: [],
      projectGroups: []
    } as unknown as PersistedState

    let listCalls = 0
    const getAutomations = () => {
      listCalls += 1
      return automations
    }

    let cache = listAutomationsForScope({
      state,
      storageAuthority: 'desktop',
      automations: getAutomations,
      params: {},
      cache: null
    }).cache

    const selfResult = listAutomationsForScope({
      state,
      storageAuthority: 'desktop',
      automations: getAutomations,
      params: { selector: { kind: 'self' } },
      cache
    })
    cache = selfResult.cache
    expect(selfResult.result.automations.map((entry) => entry.id)).toEqual(['local-1'])

    for (const target of sshTargets) {
      const scoped = listAutomationsForScope({
        state,
        storageAuthority: 'desktop',
        automations: getAutomations,
        params: {
          selector: {
            kind: 'ssh',
            targetId: target.id,
            expectedTargetGeneration: target.generation!
          }
        },
        cache
      })
      cache = scoped.cache
      if (target.id === 'ssh-3') {
        expect(scoped.result.automations.map((entry) => entry.id)).toEqual(['ssh-3-auto'])
      } else {
        expect(scoped.result.automations).toEqual([])
      }
    }

    expect(listCalls).toBe(1)
  })

  it('serves indexed per-automation run queries and reflects array replacement immediately', () => {
    const runs: AutomationRun[] = []
    for (let autoIndex = 0; autoIndex < 50; autoIndex += 1) {
      for (let runIndex = 1; runIndex <= 10; runIndex += 1) {
        runs.push(makeRun(`run-${autoIndex}-${runIndex}`, `auto-${autoIndex}`, runIndex))
      }
    }
    const state = { automationRuns: runs } as unknown as PersistedState

    const first = listAutomationRuns(state, 'auto-7')
    expect(first).toHaveLength(10)
    expect(first[0]?.id).toBe('run-7-10')
    expect(first[9]?.id).toBe('run-7-1')
    // Repeated reads against the same immutable array share the cached indexed slice.
    expect(listAutomationRuns(state, 'auto-7')).toBe(first)

    const grouped = listAutomationRunsByAutomation(state, ['auto-7', 'auto-12', 'missing'])
    expect(grouped.get('auto-7')).toBe(first)
    expect(grouped.get('auto-12')?.[0]?.id).toBe('run-12-10')
    expect(grouped.has('missing')).toBe(false)

    const page = listAutomationRunsPage(state, 'auto-7', 3)
    expect(page.runs.map((entry) => entry.id)).toEqual(['run-7-10', 'run-7-9', 'run-7-8'])
    expect(page.nextCursor).not.toBeNull()

    // Replacing state.automationRuns immediately refreshes the index.
    const nextRun = makeRun('run-7-11', 'auto-7', 11)
    state.automationRuns = [...runs, nextRun]
    const updated = listAutomationRuns(state, 'auto-7')
    expect(updated).toHaveLength(11)
    expect(updated[0]?.id).toBe('run-7-11')
  })

  it('short-circuits unserved SSH external manager probes without queueing scheduler slots', async () => {
    const sshTargets = Array.from({ length: 18 }, (_, i) => makeSshTarget(i + 1))
    const scheduler = new ExternalAutomationProbeScheduler({ concurrency: 1 })
    const localManager: ExternalAutomationManager = {
      id: 'openclaw:local',
      provider: 'openclaw',
      label: 'OpenClaw on this computer',
      targetLabel: 'this computer',
      target: { type: 'local' },
      status: 'available',
      error: null,
      canManage: true,
      jobs: []
    }
    let observedQueuedDuringLocal = -1
    vi.mocked(listLocalManager).mockImplementation(async () => {
      observedQueuedDuringLocal = scheduler.queued
      return localManager
    })

    const scopedExternal = createScopedExternalAutomations({
      registry: { getSshTargets: () => sshTargets },
      scheduler,
      cache: new ExternalAutomationManagerCache()
    })

    const results = await Promise.all([
      ...sshTargets.map((target) =>
        scopedExternal.listManager({
          owner: {
            authority: { kind: 'desktop' },
            selector: { kind: 'ssh', targetId: target.id, targetGeneration: target.generation! }
          },
          provider: 'openclaw'
        })
      ),
      scopedExternal.listManager({
        owner: { authority: { kind: 'desktop' }, selector: { kind: 'self' } },
        provider: 'openclaw'
      })
    ])

    expect(observedQueuedDuringLocal).toBe(0)
    expect(
      results.slice(0, 18).every((entry) => entry.manager === null && Boolean(entry.error))
    ).toBe(true)
    expect(results[18]?.manager?.id).toBe('openclaw:local')
    expect(results[18]?.error).toBeNull()
  })
})
