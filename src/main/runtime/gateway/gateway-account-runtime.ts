import { join } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { GatewayAccountLeaseRequestSchema } from '../../../shared/gateway/gateway-account-v1'
import {
  GatewayCloudChallengeSchema,
  GatewayCloudEnrollmentSchema,
  type GatewayCloudDescriptor
} from '../../../shared/gateway/gateway-cloud-v1'
import type { GatewayHeldEnvelope } from '../../../shared/gateway/gateway-network-v1'
import { sanitizeDeviceLabel } from '../../../shared/remote-runtime/pairing/device-key-proof'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import type { KnotportRuntimeService } from '../knotport-runtime'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { GatewayAccountClient } from './gateway-account-client'
import { gatewayAlertSource, onGatewayAlertAvailable } from './gateway-alert-source'
import { GatewayCloudDelivery } from './gateway-cloud-delivery'
import { GatewayCloudEnrollment } from './gateway-cloud-enrollment'
import { SealedGatewayCloudState } from './gateway-cloud-store'
import { GatewayNetworkRefusal } from './gateway-network-error'
import {
  gatewayAccountDeliveryEnabled,
  gatewayAlertsEnabled,
  gatewayParallelEnabled
} from './gateway-switches'
import type { GatewayNetworkHost } from './gateway-network-host'

type AccountHost = {
  runtime: KnotportRuntimeService
  key: E2EEKeypair
  userDataPath: string
  standalone: boolean
  serving: () => boolean
  route: () => string | null
  host: GatewayNetworkHost
  changed: () => void
}

const activate = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      enrollment: GatewayCloudEnrollmentSchema,
      pinnedOwnerKey: z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
    })
    .strict()
)

const approve = lazyZodSchema(() =>
  z.object({ schemaVersion: z.literal(1), challenge: GatewayCloudChallengeSchema }).strict()
)
const accountRoutes = new WeakMap<KnotportRuntimeService, GatewayAccountRuntime>()

export function startGatewayAccountRuntime(binding: AccountHost): void {
  if (!gatewayAccountDeliveryEnabled() || accountRoutes.has(binding.runtime)) {
    return
  }
  const auth = getKnotportCloudAuthConfig()
  if (auth.configured) {
    void binding.host
      .advertisement()
      .then((route) => {
        if (binding.serving() && !accountRoutes.has(binding.runtime)) {
          const service = new GatewayAccountRuntime(binding, auth.config, {
            ...route,
            displayLabel: sanitizeDeviceLabel(binding.runtime.readMachineName(), 'Knotport gateway')
          })
          accountRoutes.set(binding.runtime, service)
          service.start()
        }
      })
      .catch(() => {})
  }
}

export function gatewayAccountRuntime(
  runtime: KnotportRuntimeService
): GatewayAccountRuntime | undefined {
  return accountRoutes.get(runtime)
}

export function stopGatewayAccountRuntime(runtime: KnotportRuntimeService): void {
  accountRoutes.get(runtime)?.close()
  accountRoutes.delete(runtime)
}

class GatewayAccountRuntime {
  private readonly enrollment: GatewayCloudEnrollment
  private readonly delivery: GatewayCloudDelivery
  private readonly ownerCall
  private removeAlertListener: (() => void) | undefined

  constructor(
    private readonly binding: AccountHost,
    config: Parameters<typeof connectorAccountCloudCall>[0],
    private readonly descriptor: GatewayCloudDescriptor
  ) {
    const { runtime, userDataPath, key } = binding
    const callWithAccount = connectorAccountCloudCall(config, userDataPath)
    this.ownerCall = async <T>(
      call: (client: GatewayAccountClient, account: string) => Promise<T>
    ): Promise<T> => {
      const before = runtime.getConnectorCloud()?.signedInAccount()
      const result = await callWithAccount((token, origin, session) => {
        if (
          !before ||
          runtime.getConnectorCloud()?.signedInAccount() !== before ||
          (session.identity && session.identity.userId !== before)
        ) {
          throw new GatewayNetworkRefusal(
            'gateway_forbidden',
            'Sign in as this gateway’s owner first.'
          )
        }
        return call(new GatewayAccountClient(origin, token), before)
      })
      if (result.status !== 'ok') {
        throw new GatewayNetworkRefusal(
          'gateway_forbidden',
          'Sign in as this gateway’s owner first.'
        )
      }
      return result.value
    }
    this.enrollment = new GatewayCloudEnrollment({
      store: new SealedGatewayCloudState(
        join(userDataPath, 'gateway-shadow', 'account-delivery.json')
      ),
      key,
      descriptor: async () => this.descriptor,
      ownerCall: this.ownerCall,
      now: Date.now,
      changed: () => {
        this.delivery.wake()
        binding.changed()
      }
    })
    this.delivery = new GatewayCloudDelivery({
      enrollment: this.enrollment,
      key,
      now: Date.now,
      client: (credential) => new GatewayAccountClient(config.apiBaseUrl, credential),
      current: (state) =>
        binding.serving() &&
        state.gatewayId === this.descriptor.gatewayId &&
        this.account() === state.accountId,
      route: () => {
        const parsed = GatewayAccountLeaseRequestSchema.safeParse({ routeId: binding.route() })
        return parsed.success ? parsed.data.routeId : null
      },
      release: async (envelope, admit) => {
        try {
          return await binding.host.releaseHeld(envelope, undefined, admit)
        } catch (error) {
          if (error instanceof GatewayNetworkRefusal && error.code !== 'gateway_unavailable') {
            return { status: 'refused' }
          }
          throw error
        }
      },
      alerts: () => (gatewayAlertsEnabled() ? (gatewayAlertSource(runtime) ?? null) : null),
      allowAlert: (item) => {
        const settings = runtime.requireStore().getSettings().notifications
        return (
          settings?.enabled !== false &&
          (item.intent.alertClass === 'decision'
            ? settings?.agentNeedsInput !== false
            : settings?.agentTaskComplete !== false)
        )
      },
      parallel: gatewayParallelEnabled
    })
  }

  start(): void {
    this.removeAlertListener = onGatewayAlertAvailable(this.binding.runtime, () =>
      this.delivery.wake()
    )
    void this.enrollment
      .ready()
      .then(() => this.binding.changed())
      .catch(() => {})
    this.delivery.start()
  }

  close(): void {
    this.removeAlertListener?.()
    this.delivery.close()
  }

  account(): string | null {
    const signedIn = this.binding.runtime.getConnectorCloud()?.signedInAccount() ?? null
    const state = this.enrollment.state
    return signedIn ?? (state?.role === 'cloud' && !state.revoked ? state.accountId : null)
  }

  usesAccountTransport(): boolean {
    const state = this.enrollment.state
    return (
      !!state &&
      !state.revoked &&
      state.gatewayId === this.descriptor.gatewayId &&
      this.account() === state.accountId
    )
  }

  kind(): 'mac' | 'cloud' | undefined {
    return this.enrollment.state?.role
  }

  offlineAlertsEnrolled(): boolean {
    const state = this.enrollment.state
    return (
      gatewayAlertsEnabled() &&
      gatewayParallelEnabled() &&
      this.usesAccountTransport() &&
      state?.role === 'mac' &&
      !!state.pin
    )
  }

  forwardingGatewayId(): string | undefined {
    const state = this.enrollment.state
    return state?.role === 'cloud' && gatewayParallelEnabled() && this.usesAccountTransport()
      ? state.pin?.peer.gatewayId
      : undefined
  }

  servingCloud(): boolean {
    const state = this.enrollment.state
    return state?.role !== 'cloud' || this.usesAccountTransport()
  }

  async admin(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'gateway.admin.accountRegister':
        if (!this.binding.standalone) {
          return this.enrollment.registerMac()
        }
        break
      case 'gateway.admin.accountDirectory':
        return this.ownerCall((client) => client.directory())
      case 'gateway.admin.cloudChallenge':
        if (gatewayParallelEnabled() && this.binding.standalone) {
          return this.enrollment.newChallenge()
        }
        break
      case 'gateway.admin.cloudApprove': {
        const input = approve.safeParse(params)
        if (gatewayParallelEnabled() && !this.binding.standalone && input.success) {
          return this.enrollment.approveCloud(input.data.challenge)
        }
        break
      }
      case 'gateway.admin.cloudActivate': {
        const input = activate.safeParse(params)
        if (gatewayParallelEnabled() && this.binding.standalone && input.success) {
          const { enrollment, pinnedOwnerKey } = input.data
          return this.enrollment.activateCloud(
            enrollment.gatewayId,
            enrollment.ciphertext,
            pinnedOwnerKey
          )
        }
        break
      }
      case 'gateway.admin.cloudDisable':
        return this.enrollment
          .disablePeer(false, (state) => this.delivery.sendPeerRevocation(state).catch(() => {}))
          .then(() => ({ disabled: true }))
      case 'gateway.admin.cloudRevoke':
        if (!this.binding.standalone) {
          return this.enrollment.disablePeer(true).then(() => ({ revoked: true }))
        }
        break
    }
    throw new GatewayNetworkRefusal(
      'gateway_invalid_request',
      'This gateway cannot perform the administration request.'
    )
  }

  forward(envelope: GatewayHeldEnvelope, admit: () => boolean) {
    return this.delivery.forward(envelope, admit)
  }
}
