import { GATEWAY_GENERIC_ALERT } from '../../../shared/gateway/gateway-network-v1'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  allowsMobilePushDelivery,
  mapPushAgentState
} from '../../../shared/notifications/mobile-push-alert'
import type { HostNotificationSettings } from '../../../shared/notifications/notification-settings-types'
import type { GatewayPendingAlert } from '../gateway/gateway-alert-outbox'
import { gatewayAlertSigner } from '../gateway/gateway-alert-signature'
import { gatewayAlertSource, onGatewayAlertAvailable } from '../gateway/gateway-alert-source'
import { gatewayOwnerSession } from '../gateway/gateway-bot-chat-access'
import { currentGatewayPhone, gatewayOwnerPrincipal } from '../gateway/gateway-phone-grant'
import { gatewayAccountDeliveryEnabled, gatewayAlertsEnabled } from '../gateway/gateway-switches'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'
import type { MobileNotificationEvent } from './notifications/runtime-mobile-notification-controller'
import type { PushGatewayClient } from './push-gateway-client'
import { MAX_REGISTRATIONS_PER_SEND } from './push-dispatcher'
import { dropDeadPushRegistrations, livePushTargets, type PushTarget } from './push-target-registry'
import type { DesktopPushServiceOptions } from './desktop-push-service-options'
import type { MobilePushDeliveryMode } from './mobile-push-delivery-policy'

const RETRY_MS = 2_000

export function gatewayCoversPush(event: MobileNotificationEvent): boolean {
  if (
    event.type !== 'notification' ||
    event.executionHost ||
    (event.workspaceExecutionHostId && event.workspaceExecutionHostId !== LOCAL_EXECUTION_HOST_ID)
  ) {
    return false
  }
  if (event.source === 'plugin') {
    return event.gatewayTaskNotice === true
  }
  return (
    event.source === 'agent-task-complete' &&
    !!(event.structuredOrigin || (event.agentState === 'done' && event.notificationId)) &&
    mapPushAgentState(event.source, event.agentState) !== undefined
  )
}

/** The selected producer for this installation's task alert classes on gateway-enrolled phones. */
export class GatewayPushDelivery {
  private readonly signer
  private retry: ReturnType<typeof setTimeout> | undefined
  private flushing = false
  private requested = false
  private stopped = true
  private unsubscribe: (() => void) | undefined

  constructor(
    private readonly deps: {
      runtime: KnotportRuntimeService
      registry: DeviceRegistry
      keypair: E2EEKeypair
      client: Pick<PushGatewayClient, 'send'>
      enabled: () => boolean
      settings: () => HostNotificationSettings | undefined
    }
  ) {
    this.signer = gatewayAlertSigner(deps.keypair.secretKey)
  }

  static create(
    { runtime, runtimeRpc }: DesktopPushServiceOptions,
    registry: DeviceRegistry,
    client: PushGatewayClient,
    mode: MobilePushDeliveryMode
  ): GatewayPushDelivery | undefined {
    const keypair = runtimeRpc.getE2EEKeypair()
    return gatewayAlertsEnabled() && keypair
      ? new GatewayPushDelivery({
          runtime,
          registry,
          keypair,
          client,
          enabled: () => mode !== 'disabled',
          settings: () => runtime.requireStore().getSettings().notifications
        })
      : undefined
  }

  start(): void {
    this.stopped = false
    this.unsubscribe = onGatewayAlertAvailable(this.deps.runtime, () => this.wake())
    this.wake()
  }

  stop(): void {
    this.stopped = true
    this.unsubscribe?.()
    this.unsubscribe = undefined
    clearTimeout(this.retry)
    this.retry = undefined
  }

  suppressLegacy(event: MobileNotificationEvent, target: PushTarget): boolean {
    if (!this.active() || event.type !== 'notification' || !gatewayCoversPush(event)) {
      return false
    }
    if (
      event.structuredOrigin &&
      !gatewayOwnerSession(this.deps.runtime, event.structuredOrigin.sessionId)
    ) {
      return false
    }
    return this.devices().some(
      (row) =>
        row.deviceId === target.deviceId ||
        (target.registration.tokenDigest &&
          row.pushRegistration?.tokenDigest === target.registration.tokenDigest)
    )
  }

  private active(): boolean {
    return (
      !this.stopped &&
      gatewayAlertsEnabled() &&
      this.deps.enabled() &&
      gatewayAlertSource(this.deps.runtime) !== undefined
    )
  }

  private devices(installationId?: string) {
    const { registry } = this.deps
    return registry.listDevices().filter(({ deviceId, gatewayGrant }) => {
      if (!gatewayGrant || (installationId && gatewayGrant.gatewayId !== installationId)) {
        return false
      }
      return this.current(deviceId, gatewayGrant.gatewayId)
    })
  }

  private wake(): void {
    if (!this.active() || gatewayAccountDeliveryEnabled()) {
      return
    }
    if (this.flushing || this.retry) {
      this.requested = true
      return
    }
    const source = gatewayAlertSource(this.deps.runtime)
    if (!source) {
      return
    }
    this.flushing = true
    this.requested = false
    void (async () => {
      const gatewayId = this.devices()[0]?.gatewayGrant?.gatewayId
      const account = () => {
        const user = this.deps.runtime.getConnectorCloud()?.signedInAccount() ?? null
        return gatewayId ? gatewayOwnerPrincipal(gatewayId, user) : user
      }
      const audience = account()
      if (!audience) {
        return false
      }
      const pending = await source.pending(Date.now(), audience)
      for (const item of pending) {
        if (this.stopped) {
          return false
        }
        if (
          account() !== audience ||
          !(await this.send(item, audience)) ||
          account() !== audience
        ) {
          return true
        }
        await source.acknowledge(item.intent.eventId, audience)
      }
      return pending.length === 16
    })()
      .catch(() => true)
      .then((again) => {
        this.flushing = false
        if (again && this.active()) {
          this.retry = setTimeout(() => {
            this.retry = undefined
            this.wake()
          }, RETRY_MS).unref()
        } else if (this.requested) {
          this.wake()
        }
      })
  }

  private async send(
    { sequence, intent }: GatewayPendingAlert,
    audience: string
  ): Promise<boolean> {
    if (gatewayAccountDeliveryEnabled()) {
      return false
    }
    const needsInput = intent.alertClass === 'decision'
    const settings = this.deps.settings()
    if (
      settings?.enabled === false ||
      (needsInput ? settings?.agentNeedsInput === false : settings?.agentTaskComplete === false)
    ) {
      return true
    }
    const desktopAway = this.deps.runtime.mobileNotificationDesktopAway()
    const targets = livePushTargets(this.devices(intent.installationId), Date.now()).filter(
      ({ registration }) =>
        allowsMobilePushDelivery(registration.filter, {
          type: 'notification',
          source: 'agent-task-complete',
          desktopAway,
          agentState: needsInput ? 'needs-input' : 'done'
        })
    )
    const signed = this.signer.sign(intent)
    for (const sound of [true, false]) {
      const matching = targets.filter(
        ({ registration }) => (registration.filter.sound !== false) === sound
      )
      for (let start = 0; start < matching.length; start += MAX_REGISTRATIONS_PER_SEND) {
        if (intent.freshUntil <= Date.now()) {
          return true
        }
        if (
          this.stopped ||
          gatewayOwnerPrincipal(
            intent.installationId,
            this.deps.runtime.getConnectorCloud()?.signedInAccount() ?? null
          ) !== audience
        ) {
          return false
        }
        const batch = matching
          .slice(start, start + MAX_REGISTRATIONS_PER_SEND)
          .filter(({ deviceId }) => this.current(deviceId, intent.installationId))
        if (!batch.length) {
          continue
        }
        const registrationIds = batch.map(({ registration }) => registration.registrationId)
        const result = await this.deps.client.send({
          registrationIds,
          notification: {
            kind: 'alert',
            notificationId: intent.eventId,
            notificationSeq: sequence,
            notificationEpoch: `gateway:${intent.installationId}`,
            expiresAt: intent.freshUntil,
            collapseId: intent.collapseId,
            gatewayAlert: signed,
            title: 'Knotport',
            body: GATEWAY_GENERIC_ALERT,
            source: 'agent-task-complete',
            agentState: needsInput ? 'needs-input' : 'finished',
            sound
          }
        })
        if (!result.ok) {
          return false
        }
        dropDeadPushRegistrations(this.deps.registry, batch, result.results)
        if (
          !registrationIds.every((id) =>
            result.results.some(
              (entry) =>
                entry.registrationId === id &&
                (entry.status === 'queued' || entry.status === 'dead')
            )
          )
        ) {
          return false
        }
      }
    }
    return true
  }

  private current(deviceId: string, gatewayId: string): boolean {
    const { registry, keypair, runtime } = this.deps
    const principal = gatewayOwnerPrincipal(
      gatewayId,
      runtime.getConnectorCloud()?.signedInAccount() ?? null
    )
    return !!currentGatewayPhone(registry, deviceId, keypair.publicKeyB64, gatewayId, principal)
  }
}
