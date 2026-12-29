import type { GatewaySnapshot } from '../../../shared/gateway/gateway-v1'
import { hostBadgeCount } from '../../../shared/unread/unread-contract'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import type { CloudSessionNeed } from '../../knotport-profiles/cloud-session/profile-cloud-session-rotation'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { readBotChatSidebarFor } from '../rpc/methods/bots-chat-sidebar'
import { GatewayAccountClient, GatewayAccountError } from './gateway-account-client'
import { getGatewayShadow } from './gateway-shadow-runtime'
import { gatewayNetworkEnabled } from './gateway-switches'
import { HostBadgeReporter, setHostBadgeReporter } from './host-badge-reporter'

/** The decisions the phone lists under Needs you. */
export function openDecisionCount({ records }: Pick<GatewaySnapshot, 'records'>): number {
  return records.filter(
    (record) =>
      record.kind === 'attention' &&
      record.attention.kind === 'decision' &&
      record.attention.status === 'open'
  ).length
}

/** Unread replies of the owner's own bots here, each as its phone row counts it; a muted one adds none. */
async function ownerBotUnread(runtime: KnotportRuntimeService): Promise<number> {
  if (!runtime.bots.enabled()) {
    return 0
  }
  const sidebars = await Promise.all(
    runtime.bots.list().map((bot) => readBotChatSidebarFor({ botId: bot.id }, { runtime }))
  )
  return sidebars.reduce((sum, sidebar) => sum + sidebar.unreadReplies, 0)
}

/** Reports from the moment this host serves; the gateway's own reads wake it after every change. */
export function startHostBadgeReports(runtime: KnotportRuntimeService): void {
  const auth = getKnotportCloudAuthConfig()
  if (!auth.configured || !gatewayNetworkEnabled() || isHostShuttingDown()) {
    return
  }
  const callWithAccount = connectorAccountCloudCall(auth.config, getProfileUserDataPath())
  const account = (): string | null => runtime.getConnectorCloud()?.signedInAccount() ?? null
  const call = async (
    owner: string | null,
    work: (client: GatewayAccountClient) => Promise<void>,
    need?: CloudSessionNeed
  ): Promise<void> => {
    const result = await callWithAccount((token, origin, session) => {
      // Never one account's number on another's phone.
      if (!owner || (session.identity && session.identity.userId !== owner)) {
        throw new Error('The signed-in account changed.')
      }
      return work(new GatewayAccountClient(origin, token))
    }, need)
    if (result.status !== 'ok') {
      throw new Error('Signed out.')
    }
  }
  const reporter = new HostBadgeReporter({
    account,
    count: async () => {
      const shadow = getGatewayShadow(runtime)
      if (!shadow) {
        return null
      }
      const [botUnread, needsYou] = await Promise.all([
        ownerBotUnread(runtime),
        shadow.snapshot().then(openDecisionCount)
      ])
      return hostBadgeCount({ botUnread, needsYou })
    },
    send: async (count) => {
      try {
        const owner = account()
        await call(owner, (client) => {
          if (account() !== owner) {
            throw new Error('The signed-in account changed.')
          }
          return client.reportHostBadge(count)
        })
        return 'sent'
      } catch (error) {
        if (error instanceof GatewayAccountError && [404, 405].includes(error.status)) {
          return 'unsupported'
        }
        throw error
      }
    },
    withdraw: (owner) => call(owner, (client) => client.withdrawHostBadge(), { partOf: 'sign-out' })
  })
  setHostBadgeReporter(runtime, reporter)
}
