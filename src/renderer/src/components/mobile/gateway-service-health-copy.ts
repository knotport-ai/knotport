import type { Translate } from '@/i18n/use-translate'
import type { GatewayServiceHealth, GatewayServiceHealthKind } from './use-gateway-service-health'

export function gatewayServiceName(official: boolean, t: Translate): string {
  return official
    ? t('components.mobile.gateways.service.knotportName', 'Knotport Gateway')
    : t('components.mobile.gateways.service.name', 'Gateway service')
}

export function gatewayHealthTone({
  kind,
  slowed
}: GatewayServiceHealth): 'success' | 'warning' | 'neutral' {
  switch (kind) {
    case 'connected':
    case 'ready':
      return slowed ? 'warning' : 'success'
    case 'sign-in':
    case 'device-unconfirmed':
    case 'key-rejected':
    case 'rate-limited':
    case 'unreachable':
    case 'suspended':
    case 'computer-limit':
    case 'connecting':
      return 'warning'
    case 'off':
    case 'blocked':
    case 'not-available':
    case 'offline':
    case 'forbidden':
    case 'checking':
      return 'neutral'
  }
}

export function gatewayHealthLabel({ kind, slowed }: GatewayServiceHealth, t: Translate): string {
  switch (kind) {
    case 'connected':
      return slowed
        ? t('components.mobile.gateways.service.health.connectedSlowed', 'Connected · Slowed')
        : t('components.mobile.gateways.service.health.connected', 'Connected')
    case 'ready':
      return slowed
        ? t('components.mobile.gateways.service.health.readySlowed', 'Ready · Slowed')
        : t('components.mobile.gateways.service.health.ready', 'Ready')
    case 'connecting':
      return t('components.mobile.gateways.service.health.connecting', 'Connecting…')
    case 'sign-in':
      return t('components.mobile.gateways.service.health.signIn', 'Sign in to use')
    case 'blocked':
      return t('components.mobile.gateways.service.health.blocked', 'Turned off by your team')
    case 'not-available':
      return t('components.mobile.gateways.service.health.notAvailable', 'Not available yet')
    case 'offline':
      return t('components.mobile.gateways.service.health.offline', 'Offline')
    case 'unreachable':
      return t('components.mobile.gateways.service.health.unreachable', 'Can’t connect right now')
    case 'device-unconfirmed':
      return t(
        'components.mobile.gateways.service.health.deviceUnconfirmed',
        'Confirm this computer'
      )
    case 'forbidden':
      return t(
        'components.mobile.gateways.service.health.forbidden',
        'Not included with this account'
      )
    case 'rate-limited':
      return t(
        'components.mobile.gateways.service.health.rateLimited',
        'Busy. Try again in a minute'
      )
    case 'key-rejected':
      return t('components.mobile.gateways.service.health.keyRejected', 'Gateway key rejected')
    case 'suspended':
      return t('components.mobile.gateways.service.health.suspended', 'Paused')
    case 'computer-limit':
      return t('components.mobile.gateways.service.health.computerLimit', 'Plan limit reached')
    case 'off':
    case 'checking':
      return t('components.mobile.gateways.service.health.checking', 'Checking…')
  }
}

/** What a state that stands in the way means and, where there is one, the way out of it. */
export function gatewayHealthDetail(
  kind: GatewayServiceHealthKind,
  gateway: string,
  t: Translate
): string | null {
  switch (kind) {
    case 'sign-in':
      return t(
        'components.mobile.gateways.service.planSignIn',
        'Sign in to your Knotport account to use the gateway and see your plan.'
      )
    case 'blocked':
      return t('components.mobile.route.serviceBlocked', 'Your team turned the gateway off.')
    case 'not-available':
      return t(
        'components.mobile.gateways.service.health.notAvailableDetail',
        'Knotport Gateway isn’t available yet. Your phone still works on the same network as this computer.'
      )
    case 'offline':
      return t(
        'components.mobile.gateways.service.health.offlineDetail',
        'This computer can’t reach Knotport. Check its internet connection.'
      )
    case 'unreachable':
      return t(
        'components.mobile.gateways.service.health.unreachableDetail',
        '{{gateway}} isn’t responding. This usually clears up in a few minutes.',
        { gateway }
      )
    case 'device-unconfirmed':
      return t(
        'components.mobile.gateways.service.planDeviceUnconfirmed',
        'Confirm this computer’s sign-in on your Knotport account before using the gateway.'
      )
    case 'forbidden':
      return t(
        'components.mobile.gateways.service.planForbidden',
        'This account isn’t allowed to use the gateway.'
      )
    case 'rate-limited':
      return t(
        'components.mobile.gateways.service.planRateLimited',
        'The gateway is busy right now. Try again in a minute.'
      )
    case 'key-rejected':
      return t(
        'components.mobile.gateways.service.planGatewayUnauthorized',
        'The gateway rejected this computer’s credentials. Check the gateway key from your operator.'
      )
    case 'suspended':
      return t(
        'components.mobile.gateways.service.suspended',
        'This account is paused on the gateway. Contact support to restore it.'
      )
    case 'off':
    case 'computer-limit':
    case 'connecting':
    case 'ready':
    case 'connected':
    case 'checking':
      return null
  }
}
