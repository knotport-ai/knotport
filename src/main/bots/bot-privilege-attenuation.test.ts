import { prepareBotSessionGuardrails } from './bot-session-confinement-prep'
import { makeTestBot } from './bot.test-fixture'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { actsForOwner, localOwnerOrigin } from '../../shared/bots/bot-acts-for'
import { describe, expect, it, vi } from 'vitest'
import {
  PRIVILEGE_LEVELS,
  botRequestRefusal,
  minPrivilegeLevel,
  privilegeRank,
  resolveEffectivePrivilegeCeiling
} from './bot-request-policy'
import { resolveBotSessionPermissionMode } from './bot-session-permission-mode'
import {
  MAX_ACTIVE_WORKERS_DEFAULT,
  assertActiveWorkerBreadthLimit
} from '../runtime/rpc/methods/orchestration/worker/worker-start-method'
import { resolveTerminalWorkerLaunchPreferences } from '../runtime/rpc/methods/orchestration/worker/start/placement/worker-placement-topology'
import { WebhookCallRuns } from '../webhooks/webhook-call-runs'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import { webhookRuleId } from '../../shared/connector-webhook-contract'
import {
  prepareAutomationInput,
  clearSessionTaint,
  getSessionTaintState,
  createSessionTaintTracker,
  shouldRequireOwnerApprovalForSink
} from '../security/taint-policy'

describe('monotonic privilege attenuation across bot handoffs (P1-2)', () => {
  it('distinguishes a local stamp from cloud messaging rights, missing and mixed evidence', () => {
    const cloud = {
      kind: 'person',
      source: 'slack',
      userId: 'sender',
      role: 'owner',
      workspaceId: 'room'
    } as const
    expect(actsForOwner([cloud])).toBe(true)
    expect(localOwnerOrigin([cloud])).toBe('restricted')
    expect(localOwnerOrigin([{ kind: 'owner' }, cloud])).toBe('restricted')
    expect(localOwnerOrigin([])).toBe('restricted')
    expect(localOwnerOrigin(undefined)).toBe('legacy')
    expect(localOwnerOrigin([{ kind: 'owner' }])).toBe('owner')
  })

  it('enforces strict privilege ordering confined < read-only < ask < accept-edits < auto < full-access', () => {
    expect(PRIVILEGE_LEVELS).toEqual([
      'confined',
      'read-only',
      'ask',
      'accept-edits',
      'auto',
      'full-access'
    ])
    for (let i = 0; i < PRIVILEGE_LEVELS.length - 1; i += 1) {
      expect(privilegeRank(PRIVILEGE_LEVELS[i])).toBeLessThan(
        privilegeRank(PRIVILEGE_LEVELS[i + 1])
      )
      expect(minPrivilegeLevel(PRIVILEGE_LEVELS[i], PRIVILEGE_LEVELS[i + 1])).toBe(
        PRIVILEGE_LEVELS[i]
      )
    }
  })

  it('refuses unattenuated escalation from restricted, confined, or tainted bots to a YOLO bot', () => {
    const yoloTarget = { id: 'bot-b', name: 'Chief', paused: false }

    const askHandoff = botRequestRefusal({
      enabled: true,
      target: yoloTarget,
      senderBotId: 'bot-a',
      toOtherChat: true,
      type: 'handoff',
      callerCeiling: { level: 'ask' },
      canAttenuate: false
    })
    expect(askHandoff?.code).toBe('bot_privilege_escalation')

    const confinedQuestion = botRequestRefusal({
      enabled: true,
      target: yoloTarget,
      senderBotId: 'bot-a',
      toOtherChat: true,
      type: 'question',
      callerCeiling: { level: 'confined', confined: true, tainted: true },
      canAttenuate: false
    })
    expect(confinedQuestion?.code).toBe('bot_privilege_escalation')

    // Allowing --chat new (canAttenuate: true) succeeds because the new session clamps to callerCeiling.
    const attenuated = botRequestRefusal({
      enabled: true,
      target: yoloTarget,
      senderBotId: 'bot-a',
      toOtherChat: true,
      type: 'handoff',
      callerCeiling: { level: 'ask', tainted: true },
      canAttenuate: true
    })
    expect(attenuated).toBeNull()
  })

  it('clamps receiving bot sessions to min(callerCeiling, receiverConfiguredPermission)', () => {
    const ceiling = resolveEffectivePrivilegeCeiling({ level: 'ask', tainted: true }, 'full-access')
    expect(ceiling).toEqual({ level: 'ask', tainted: true })
    expect(
      resolveBotSessionPermissionMode('claude', 'full-access', { permissionCeiling: ceiling })
    ).toBe('ask')

    const confinedCeiling = resolveEffectivePrivilegeCeiling(
      { level: 'confined', confined: true },
      'full-access'
    )
    expect(confinedCeiling.confined).toBe(true)
    expect(confinedCeiling.tainted).toBe(true)
    expect(
      resolveBotSessionPermissionMode('codex', 'full-access', {
        permissionCeiling: confinedCeiling
      })
    ).toBe('ask')
  })
})

describe('worker permission parity & concurrent worker breadth cap (P1-5)', () => {
  it('propagates parentPermission to terminal workers without allowing escalation', () => {
    const clamped = resolveTerminalWorkerLaunchPreferences(
      'claude',
      { agent: 'claude', mode: 'ask' },
      { mode: 'full-access', model: 'sonnet' }
    )
    expect(clamped?.mode).toBe('ask')
    expect(clamped?.model).toBe('sonnet')

    // Cross-agent 'own' parent fails closed to 'ask'.
    const crossAgent = resolveTerminalWorkerLaunchPreferences(
      'codex',
      { agent: 'claude', mode: 'own' },
      undefined
    )
    expect(crossAgent?.mode).toBe('ask')
  })

  it('enforces default concurrent active worker cap (MAX_ACTIVE_WORKERS_DEFAULT = 8)', () => {
    expect(MAX_ACTIVE_WORKERS_DEFAULT).toBe(8)
    expect(() =>
      assertActiveWorkerBreadthLimit({ countActiveDispatchesForRun: () => 7 }, 'run-1')
    ).not.toThrow()
    expect(() =>
      assertActiveWorkerBreadthLimit({ countActiveDispatchesForRun: () => 8 }, 'run-1')
    ).toThrow(/already has 8 active workers \(limit: 8\)/)
  })
})

describe('webhook tainting & taint sink policy (P1-4 & P1-3)', () => {
  it('marks webhook-triggered automation events as tainted and defaults allowAutonomousWrites to false', async () => {
    const hookId = 'wh_0123456789abcdef'
    const ruleId = webhookRuleId(hookId)
    const capturedEvents: AutomationRunEvent[] = []
    const stored = new Map<string, Record<string, unknown>>()
    const runs = new WebhookCallRuns({
      ledger: {
        call: (id: string) => stored.get(id),
        calls: () => [...stored.values()],
        hook: () => ({ hookId, epoch: 1, called: false }),
        receive: (entry: Record<string, unknown>) => {
          stored.set(String(entry.callId), { ...entry, state: 'received' })
          return true
        },
        bind: () => {},
        bindRun: () => {},
        update: () => {},
        forget: () => {}
      } as never,
      cloud: {
        envelope: async () => ({
          ok: true,
          value: {
            callId: 'call-1',
            method: 'POST',
            headers: {},
            query: {},
            body: '{"issue":"prompt injection"}',
            receivedAt: 100
          }
        }),
        start: async () => ({ ok: true, value: { started: true } })
      } as never,
      automations: () => [
        {
          id: 'auto-1',
          name: 'Webhook triage',
          on: [{ id: ruleId, source: 'webhook', event: 'call', rev: 1 }]
        } as never
      ],
      runs: () => [],
      botFolder: () => null,
      runForEvent: vi.fn(async (_id, event, gate) => {
        capturedEvents.push(event)
        await gate.reserve()
        return { id: 'run-1', status: 'running' } as never
      })
    })

    const received = runs.receive(
      {
        kind: 'trigger',
        deliveryId: 'del-1',
        automationId: 'auto-1',
        triggerId: ruleId,
        event: {
          source: 'webhook',
          event: 'call',
          key: 'call-1',
          occurredAt: 100,
          webhook: { callId: 'call-1', epoch: 1 }
        }
      } as never,
      {
        triggerId: ruleId,
        source: 'webhook',
        event: 'call',
        key: 'call-1',
        occurredAt: 100
      }
    )
    expect(received).toBe(true)

    // Allow microtasks for async offer/start
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(capturedEvents).toHaveLength(1)
    expect(capturedEvents[0]?.tainted).toBe(true)
    expect(capturedEvents[0]?.allowAutonomousWrites).toBe(false)
  })

  it('requires owner approval for write/exec sinks when session is tainted', () => {
    const tracker = createSessionTaintTracker(() => 1_700_000_000_000)
    expect(tracker.isTainted()).toBe(false)
    expect(shouldRequireOwnerApprovalForSink('shell_exec', false)).toBe(false)

    tracker.markTainted('untrusted_webhook')
    expect(tracker.isTainted()).toBe(true)
    expect(tracker.getState().reasons).toEqual(['untrusted_webhook'])
    expect(tracker.shouldRequireOwnerApprovalForSink('shell_exec')).toBe(true)
    expect(tracker.shouldRequireOwnerApprovalForSink('file_write')).toBe(true)
    expect(tracker.shouldRequireOwnerApprovalForSink('network_publish')).toBe(true)
    expect(tracker.shouldRequireOwnerApprovalForSink('external_write')).toBe(true)
    expect(tracker.shouldRequireOwnerApprovalForSink('file_read')).toBe(false)
    expect(tracker.shouldRequireOwnerApprovalForSink('chat_read')).toBe(false)
  })
})

it('does not resurrect a released preflight when overlapping admissions finish out of order', () => {
  const id = 'overlap'
  const a = prepareAutomationInput(id, 'external_connector')
  const b = prepareAutomationInput(id, 'untrusted_webhook')
  expect(getSessionTaintState(id).reasons).toEqual(['external_connector', 'untrusted_webhook'])
  a()
  a()
  expect(getSessionTaintState(id).reasons).toEqual(['untrusted_webhook'])
  b()
  expect(getSessionTaintState(id).tainted).toBe(false)
})

it('always marks a tainted launch even when legacy reasons are empty', async () => {
  const session = 'tainted-launch'
  try {
    await prepareBotSessionGuardrails(
      new KnotportRuntimeService(),
      makeTestBot({ agent: 'codex' }),
      session,
      {
        background: true,
        permissionCeiling: { level: 'ask', tainted: true, taintReasons: [] }
      }
    )
    expect(getSessionTaintState(session)).toMatchObject({ tainted: true, reasons: ['bot_handoff'] })
  } finally {
    clearSessionTaint(session)
  }
})
