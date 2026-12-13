import { expect, it, vi } from 'vitest'
import {
  CLAIM_LEGACY_JOURNAL_RETIREMENT,
  LEGACY_JOURNAL_RETIREMENT_AVAILABLE,
  LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY
} from '../../../shared/remote-runtime/protocol/legacy-journal-retirement-relay'
import { observeRemoteLegacyJournalRetirement } from '../../ipc/runtime-environments/subscriptions/remote-legacy-journal-retirement'
import { decodeRuntimeEnvironmentSubscriptionEvents } from '../../ipc/runtime-environments/subscriptions/runtime-environment-subscription-events'
import type { Store } from '../../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { CLIENT_EVENT_METHODS } from '../../runtime/rpc/methods/client-events/client-events'
import {
  _setStoreForTests,
  initTelemetry,
  persistBannerAcknowledgeWithoutEmitting,
  setOptIn,
  shutdownTelemetry
} from '../../telemetry/client'
import { LegacyJournalRetirementReporter } from './journal-legacy-retirement-outcome'
import {
  getLegacyJournalRetirementRelay,
  installLegacyJournalRetirementRelay
} from './journal-legacy-retirement-relay'

function initTestTelemetry(optedIn: boolean) {
  const settings = {
    telemetry: {
      installId: '',
      existedBeforeTelemetryRelease: true,
      optedIn
    }
  }
  const store = {
    getSettings: () => settings,
    updateSettings: (changes: Partial<typeof settings>) => Object.assign(settings, changes)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this flow only reads the desktop telemetry settings.
  initTelemetry(store as unknown as Store, (start) => start())
  return settings
}

it('declines headless retirement telemetry claims under zero telemetry', async () => {
  initTestTelemetry(false)
  const subscriptions = new Map<string, () => void>()
  const runtime = {
    getRuntimeId: () => 'host',
    onClientEvent: () => () => {},
    registerSubscriptionCleanup: (id: string, cleanup: () => void) =>
      subscriptions.set(id, cleanup),
    getClientSettings: () => ({})
  }
  const dispatcher = new RpcDispatcher({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the client-events dispatcher uses only the runtime identity, settings and subscription callbacks here.
    runtime: runtime as unknown as KnotportRuntimeService,
    methods: CLIENT_EVENT_METHODS
  })
  const stops: (() => void)[] = []
  let claims = 0
  let declines = 0
  let available = 0
  function pairDesktop(deviceId: string) {
    const context = {
      clientKind: 'runtime' as const,
      connectionId: deviceId,
      pairedDeviceId: deviceId,
      clientCapabilities: [LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY]
    }
    const observer = observeRemoteLegacyJournalRetirement(
      async (_runtimeId, params) => {
        if (params.notAccepting) {
          declines++
        } else if (!params.result) {
          claims++
        }
        const response = await dispatcher.dispatch(
          {
            id: 'claim',
            authToken: '',
            method: CLAIM_LEGACY_JOURNAL_RETIREMENT,
            params
          },
          context
        )
        if (!response.ok) {
          throw new Error(response.error.message)
        }
        return response.result
      },
      () => true
    )
    stops.push(observer.close)
    const decode = decodeRuntimeEnvironmentSubscriptionEvents(
      'runtime.clientEvents.subscribe',
      () => {},
      () => true,
      (runtimeId) => {
        available++
        observer.available(runtimeId)
      }
    )
    void dispatcher.dispatchStreaming(
      {
        id: 'subscribe',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: {}
      },
      (wire) => decode({ type: 'response', response: JSON.parse(wire) }),
      context
    )
  }

  const stopRelay = installLegacyJournalRetirementRelay()
  let saved: string | null = null
  const writer = {
    maintain: vi.fn(async ({ value }: { value: string }) => {
      saved = value
      return true
    })
  }
  try {
    const reporter = new LegacyJournalRetirementReporter(writer, '1.2.3', () => false)
    await reporter.report({ outcome: 'absent' })
    pairDesktop('first')
    pairDesktop('second')
    await reporter.report({ outcome: 'absent' })
    await persistBannerAcknowledgeWithoutEmitting()
    await setOptIn('settings', true)
    expect(available).toBe(2)
    expect(claims).toBe(0)
    expect(declines).toBe(2)
    expect(saved).toBeNull()
    expect(writer.maintain).not.toHaveBeenCalled()
  } finally {
    for (const stop of stops) {
      stop()
    }
    for (const cleanup of subscriptions.values()) {
      cleanup()
    }
    stopRelay()
    await shutdownTelemetry()
    _setStoreForTests(null)
  }
})

it('retains a lost reply for the claiming desktop and retries a failed write after acceptance', async () => {
  const stop = installLegacyJournalRetirementRelay()
  const relay = getLegacyJournalRetirementRelay()!
  let saved: string | undefined
  const writer = {
    maintain: vi
      .fn(async ({ value }: { value: string }) => {
        saved = value
        return true
      })
      .mockRejectedValueOnce(new Error('temporary storage failure'))
  }
  const reporter = new LegacyJournalRetirementReporter(writer, '1.2.3', () => false)
  try {
    await reporter.report({ outcome: 'proving' })
    const disconnect = relay.subscribe('desktop-one', () => {})
    relay.backOff('desktop-one')
    const replacementNotice = vi.fn()
    const closeReplacement = relay.subscribe('desktop-one', replacementNotice)
    disconnect()
    expect(replacementNotice).toHaveBeenCalledTimes(1)
    const lostReply = relay.claim('desktop-one', 'desktop-one')!
    closeReplacement()
    expect(lostReply.event.outcome).toBe('proving')
    expect(writer.maintain).not.toHaveBeenCalled()
    await reporter.report({ outcome: 'absent' })
    expect(relay.claim('desktop-two', 'desktop-two')).toBeNull()
    expect(relay.claim('desktop-one', 'desktop-one')).toEqual(lostReply)

    await reporter.report({ outcome: 'proving' })
    relay.settle('desktop-two', { receipt: lostReply.receipt, accepted: true })
    expect(writer.maintain).not.toHaveBeenCalled()
    relay.settle('desktop-one', { receipt: lostReply.receipt, accepted: false })
    const reoffered = relay.claim('desktop-two', 'desktop-two')!
    expect(reoffered.event.outcome).toBe('proving')
    expect(reoffered.receipt).not.toBe(lostReply.receipt)
    await reporter.report({ outcome: 'absent' })
    await relay.settle('desktop-two', { receipt: reoffered.receipt, accepted: true })
    expect(writer.maintain).toHaveBeenCalledTimes(1)
    expect(saved).toBeUndefined()
    expect(relay.claim('desktop-one', 'desktop-one')).toBeNull()

    await reporter.report({ outcome: 'proving' })
    await vi.waitFor(() => expect(saved).toContain('proving'))
    expect(relay.claim('desktop-two', 'desktop-two')).toBeNull()
    expect(writer.maintain).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})

it('publishes one availability notice when a timed admission refusal expires', async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
  const stop = installLegacyJournalRetirementRelay()
  const relay = getLegacyJournalRetirementRelay()!
  const notify = vi.fn()
  const disconnect = relay.subscribe('desktop', notify)
  try {
    const writer = { maintain: async () => true }
    const reporter = new LegacyJournalRetirementReporter(writer, '1.2.3', () => false)
    await reporter.report({ outcome: 'absent' })
    relay.backOff('desktop', 2_000)
    await reporter.report({ outcome: 'proving' })
    clock.mockReturnValue(2_099)
    await reporter.resendUnsent()
    expect(notify).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(2_100)
    await reporter.resendUnsent()
    await reporter.resendUnsent()
    expect(notify).toHaveBeenCalledTimes(2)
    expect(relay.claim('desktop', 'desktop')?.event.outcome).toBe('proving')
  } finally {
    disconnect()
    stop()
    clock.mockRestore()
  }
})

it('does not offer legacy-journal retirement to a bot-share teammate desktop', async () => {
  const subscriptions = new Map<string, () => void>()
  const runtime = {
    getRuntimeId: () => 'host',
    onClientEvent: () => () => {},
    registerSubscriptionCleanup: (id: string, cleanup: () => void) =>
      subscriptions.set(id, cleanup),
    getClientSettings: () => ({}),
    readAgentWorkspaceSet: async () => null,
    bots: { list: () => [] }
  }
  const dispatcher = new RpcDispatcher({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: client-events subscribe only reads runtime identity, settings, workspace set, bots list, and cleanup hooks here.
    runtime: runtime as unknown as KnotportRuntimeService,
    methods: CLIENT_EVENT_METHODS
  })
  const stopRelay = installLegacyJournalRetirementRelay()
  const teammateEvents: string[] = []
  const ownerEvents: string[] = []
  const collectType = (target: string[]) => (wire: string) => {
    const parsed: unknown = JSON.parse(wire)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'result' in parsed &&
      typeof parsed.result === 'object' &&
      parsed.result !== null &&
      'type' in parsed.result &&
      typeof parsed.result.type === 'string'
    ) {
      target.push(parsed.result.type)
    }
  }
  try {
    const reporter = new LegacyJournalRetirementReporter(
      { maintain: async () => true },
      '1.2.3',
      () => false
    )
    await reporter.report({ outcome: 'absent' })

    void dispatcher.dispatchStreaming(
      {
        id: 'teammate-sub',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: {}
      },
      collectType(teammateEvents),
      {
        clientKind: 'runtime',
        connectionId: 'teammate-conn',
        pairedDeviceId: 'teammate-desk',
        clientCapabilities: [LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY],
        callerScope: {
          kind: 'bot-share',
          botId: 'bot-1',
          accountId: 'acct-mate',
          workspaceTier: true
        }
      }
    )
    void dispatcher.dispatchStreaming(
      {
        id: 'owner-sub',
        authToken: '',
        method: 'runtime.clientEvents.subscribe',
        params: {}
      },
      collectType(ownerEvents),
      {
        clientKind: 'runtime',
        connectionId: 'owner-conn',
        pairedDeviceId: 'owner-desk',
        clientCapabilities: [LEGACY_JOURNAL_RETIREMENT_CLIENT_CAPABILITY]
      }
    )

    await vi.waitFor(() => {
      expect(teammateEvents).toContain('ready')
      expect(ownerEvents).toContain(LEGACY_JOURNAL_RETIREMENT_AVAILABLE)
    })
    await reporter.report({ outcome: 'absent' })
    expect(teammateEvents).not.toContain(LEGACY_JOURNAL_RETIREMENT_AVAILABLE)
  } finally {
    for (const cleanup of subscriptions.values()) {
      cleanup()
    }
    stopRelay()
  }
})
