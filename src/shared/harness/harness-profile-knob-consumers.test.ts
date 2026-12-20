import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HARNESS_PROFILE_KNOBS, HARNESS_PROFILES } from './harness-profile'
import { renderMeterLine, meterChangeBucket, UNKNOWN_METER_INPUT } from './meter'
import { formatOrchestrationCheckText } from '../orchestration/mailbox/orchestration-check-output'
import { workerProtocol } from '../../main/runtime/orchestration/workers/launch/worker-protocol-text'
import { formatWorkerDispatchCriteria } from '../../main/runtime/orchestration/workers/launch/worker-dispatch-criteria'
import { resolveAdmittedNestedWorkerMaxDepth } from '../../main/runtime/rpc/methods/orchestration/worker/start/admission/worker-breadth-limit'
import {
  createHelperStartScope,
  resolveHelperStartMaxDepth
} from '../../main/runtime/rpc/methods/orchestration/worker/start/admission/helper-start-scope'
import { resolveTaskKindEffort } from '../../main/runtime/rpc/methods/orchestration/worker/start/launch/worker-launch-preferences'
import { formatWorkerRead } from '../../cli/orchestration/workers/worker-output'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SRC_ROOT = path.join(REPO_ROOT, 'src')
const TEST_FILE = /\.(?:test|spec)\.[mc]?tsx?$|\.test-fixture\.ts$/
const EXCLUDED_DECLARATION = 'src/shared/harness/harness-profile.ts'

function collectRuntimeSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return collectRuntimeSources(full)
    }
    if (!/\.(?:ts|tsx|mts)$/.test(entry.name) || TEST_FILE.test(entry.name)) {
      return []
    }
    const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/')
    return rel === EXCLUDED_DECLARATION ? [] : [full]
  })
}

describe('HarnessProfileKnobs runtime consumers', () => {
  it('wires every declared knob to at least one real non-test runtime consumer', () => {
    const files = collectRuntimeSources(SRC_ROOT).map((file) => ({
      rel: path.relative(REPO_ROOT, file).split(path.sep).join('/'),
      text: readFileSync(file, 'utf8')
    }))
    const keys = Object.keys(HARNESS_PROFILE_KNOBS['frontier-native'])
    expect(keys.toSorted()).toEqual(Object.keys(HARNESS_PROFILE_KNOBS.guided).toSorted())

    const missing: string[] = []
    for (const knob of keys) {
      const pattern = new RegExp(`\\.${knob}\\b`)
      const consumers = files.filter(({ text }) => pattern.test(text)).map(({ rel }) => rel)
      if (consumers.length === 0) {
        missing.push(knob)
      }
    }
    expect(missing).toEqual([])
  })

  it('applies each knob across worker protocol, admission, output capping, meter, effort and retries', () => {
    for (const profile of HARNESS_PROFILES) {
      const knobs = HARNESS_PROFILE_KNOBS[profile]
      expect(knobs.maxVerificationRetries).toBe(3)
      expect(knobs.effortByTaskKind).toEqual({
        investigation: 'high',
        implementation: 'medium',
        review: 'high',
        mechanical: 'low'
      })
    }
    expect(HARNESS_PROFILE_KNOBS['frontier-native'].defaultTimeBudgetMs).toBeNull()
    expect(HARNESS_PROFILE_KNOBS.guided.defaultTimeBudgetMs).toBe(2 * 60 * 60 * 1000)

    // inlineProcessGuidance
    expect(workerProtocol('guided')).toContain('task-update --note')
    expect(workerProtocol('frontier-native')).not.toContain('task-update --note')

    // nestedWorkerDepthDefault
    expect(resolveAdmittedNestedWorkerMaxDepth(4, 'frontier-native')).toBe(2)
    expect(resolveHelperStartMaxDepth(4, 'frontier-native')).toBe(2)
    expect(resolveAdmittedNestedWorkerMaxDepth(4, 'guided')).toBe(4)
    const helperScope = createHelperStartScope(
      {
        dispatch: () => undefined,
        taskDispatch: () => undefined,
        owned: () => undefined,
        cohort: () => []
      },
      {
        id: 'ctx_depth_2',
        run_id: 'run_1',
        creator_dispatch_id: 'ctx_depth_1',
        follow_up_of_dispatch_id: null,
        process_incarnation: null,
        host_scope: null,
        depth: 2,
        harness_profile: 'frontier-native'
      }
    )
    expect(helperScope({ task: undefined, params: {}, settingMaxDepth: 4 })).toMatchObject({
      kind: 'refused',
      error: { code: 'nested_worker_depth_exceeded' }
    })

    // toolOutputMaxChars with cursor trailer (check + worker-read)
    const longBody = `${'line\n'.repeat(6000)}`
    const guidedRead = formatWorkerRead(
      {
        dispatchId: 'ctx_1',
        source: 'terminal',
        sourceIdentity: 'term:1',
        cursor: 'cur_read_2',
        status: { worker: 'ready', terminal: 'running', liveness: 'live' },
        fallbackReason: null,
        warnings: [],
        terminal: {
          handle: 'term_1',
          status: 'running',
          tail: Array.from({ length: 6000 }, () => 'line'),
          truncated: false,
          nextCursor: 'cur_read_2'
        }
      },
      { harnessProfile: 'guided' }
    )
    expect(guidedRead).toContain('continue with --cursor cur_read_2')
    const guidedCheck = formatOrchestrationCheckText(
      {
        count: 1,
        messages: [{ id: 'msg_1', from_handle: 'term_w', subject: 'Large', body: longBody }]
      },
      'term_coord',
      { harnessProfile: 'guided', cursor: 'cur_next' }
    )
    expect(guidedCheck).toContain('continue with --cursor cur_next')
    const frontierCheck = formatOrchestrationCheckText(
      {
        count: 1,
        messages: [{ id: 'msg_1', from_handle: 'term_w', subject: 'Large', body: longBody }]
      },
      'term_coord',
      { harnessProfile: 'frontier-native', cursor: 'cur_next' }
    )
    expect(frontierCheck).not.toContain('continue with --cursor cur_next')

    // meterCadence
    const t1 = { ...UNKNOWN_METER_INPUT, elapsedMs: 10_000, turn: 1 }
    const t2 = { ...UNKNOWN_METER_INPUT, elapsedMs: 10_000, turn: 2 }
    expect(meterChangeBucket(t1, HARNESS_PROFILE_KNOBS['frontier-native'].meterCadence)).toBe(
      meterChangeBucket(t2, HARNESS_PROFILE_KNOBS['frontier-native'].meterCadence)
    )
    expect(meterChangeBucket(t1, HARNESS_PROFILE_KNOBS.guided.meterCadence)).not.toBe(
      meterChangeBucket(t2, HARNESS_PROFILE_KNOBS.guided.meterCadence)
    )

    // verificationMode
    expect(
      formatWorkerDispatchCriteria({ checks: ['pnpm test'], harnessProfile: 'guided' })
    ).toContain('report commands and exit codes')
    expect(
      formatWorkerDispatchCriteria({ checks: ['pnpm test'], harnessProfile: 'frontier-native' })
    ).not.toContain('report commands and exit codes')

    // defaultTimeBudgetMs + defaultPacing
    const meterLine = renderMeterLine({
      ...UNKNOWN_METER_INPUT,
      elapsedMs: 12_000,
      timeBudgetMs: HARNESS_PROFILE_KNOBS['frontier-native'].defaultTimeBudgetMs,
      pacing: HARNESS_PROFILE_KNOBS['frontier-native'].defaultPacing
    })
    expect(meterLine).toContain('elapsed 00:12 · no time limit')
    expect(meterLine).toContain('pacing thorough')

    // effortByTaskKind
    expect(resolveTaskKindEffort('frontier-native', 'investigation')?.effort).toBe('high')
    expect(resolveTaskKindEffort('frontier-native', 'implementation')?.effort).toBe('medium')
    expect(resolveTaskKindEffort('frontier-native', 'review')?.effort).toBe('high')
    expect(resolveTaskKindEffort('frontier-native', 'mechanical')?.effort).toBe('low')
  })
})
