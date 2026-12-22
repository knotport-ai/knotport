import { GATEWAY_LINK_CODE_PREFIX } from '../../../../shared/gateway/gateway-link-offer'
import type { GatewayLinkFailureReason } from '../../../../shared/gateway/gateway-link-v1'
import type { Translate } from '@/i18n/use-translate'
import { gatewayServiceName } from './gateway-service-health-copy'
import type { GatewayService } from './use-gateway-service'

export type View =
  | { kind: 'list' | 'add' | 'server' | 'code' | 'service' }
  | { kind: 'service-key'; editing?: boolean }
  | { kind: 'address'; editing: boolean; url?: string }
  | { kind: 'remove'; id: string; name: string }
  | { kind: 'remove-address'; address: string; active: boolean }

export function gatewayServiceDescription(t: Translate, service: GatewayService): string {
  return service.host !== null && !service.official
    ? service.host
    : t(
        'components.mobile.gateways.service.hint',
        'Encrypted relay run by Knotport for reaching this computer away from home.'
      )
}

/** Why a gateway refused, in the person's words; the caller supplies its own for anything else. */
export function gatewayFailureMessage(
  reason: GatewayLinkFailureReason | undefined,
  t: Translate
): string | null {
  switch (reason) {
    case 'invalid_code':
      return t(
        'components.mobile.gateways.failure.invalidCode',
        'That isn’t a complete link code. Copy the whole line that starts with {{prefix}}',
        { prefix: GATEWAY_LINK_CODE_PREFIX }
      )
    case 'expired_code':
      return t(
        'components.mobile.gateways.failure.expiredCode',
        'That code has expired or was already used. Run the command again for a new one.'
      )
    case 'self_link':
      return t(
        'components.mobile.gateways.failure.selfLink',
        'A gateway cannot be linked to itself.'
      )
    case 'wrong_gateway':
      return t(
        'components.mobile.gateways.failure.wrongGateway',
        'The gateway that answered does not match this link.'
      )
    case 'insecure_address':
      return t(
        'components.mobile.gateways.failure.insecureAddress',
        'Use a secure (wss://) address for public gateways.'
      )
    case 'address_required':
      return t(
        'components.mobile.gateways.failure.addressRequired',
        'Enter the address of a gateway first.'
      )
    case 'requires_code':
      return t('components.mobile.gateways.failure.requiresCode', 'This gateway needs a link code.')
    case 'relay_full':
      return t(
        'components.mobile.gateways.failure.relayFull',
        'That gateway is carrying as many computers as it allows.'
      )
    case 'unknown_link':
      return t(
        'components.mobile.gateways.failure.unknownLink',
        'The gateway no longer recognizes this link. Add it again with a new code.'
      )
    case 'not_saved':
      return t(
        'components.mobile.gateways.failure.notSaved',
        'That gateway is no longer saved on this computer.'
      )
    default:
      return null
  }
}

export function gatewaySettleFailure(t: Translate): string {
  return t(
    'components.mobile.gateways.former.settleFailed',
    'Could not update that gateway. Try again.'
  )
}

export function gatewayAddressFailure(t: Translate): string {
  return t(
    'components.mobile.gateways.design.addressFailed',
    'Couldn’t connect. Check the address, and that the gateway is running.'
  )
}

export function gatewayViewTitle(t: Translate, view: View, service: GatewayService): string {
  switch (view.kind) {
    case 'list':
      return t('components.mobile.gateways.management.title', 'Gateways')
    case 'add':
      return t('components.mobile.gateways.management.addTitle', 'Add a gateway')
    case 'server':
      return t('components.mobile.gateways.design.install', 'Install on a server')
    case 'code':
      return t('components.mobile.gateways.setup.existing', 'Use a link code')
    case 'service':
      return gatewayServiceName(service.host === null || service.official, t)
    case 'service-key':
      return gatewayServiceName(false, t)
    case 'address':
      return view.editing
        ? t('components.mobile.gateways.management.editAddress', 'Edit address')
        : t('components.mobile.gateways.design.addressMethod', 'Connect by address')
    case 'remove':
      return t('components.mobile.gateways.management.removeTitle', 'Remove “{{name}}”?', {
        name: view.name
      })
    case 'remove-address':
      return t('components.mobile.gateways.management.removeAddressTitle', 'Remove this address?')
  }
}

export function gatewayViewDescription(
  t: Translate,
  view: View,
  service: GatewayService,
  { activateNew, activeId }: { activateNew: boolean; activeId: string | undefined }
): string {
  switch (view.kind) {
    case 'list':
      return t(
        'components.mobile.gateways.design.manageHint',
        'Routes your phone can take when it’s away from this computer’s network. Choose a phone’s route in Pair phone.'
      )
    case 'add':
      return activateNew
        ? t(
            'components.mobile.gateways.design.firstAdd',
            'The gateway connects as soon as you add it.'
          )
        : t(
            'components.mobile.gateways.design.nextAdd',
            'New gateways are saved so you can switch when you’re ready.'
          )
    case 'server':
      return t(
        'components.mobile.gateways.design.installHint',
        'Knotport connects to your Linux server over SSH and prepares the gateway.'
      )
    case 'code':
      return t(
        'components.mobile.gateways.design.codeHint',
        'Link a gateway that’s already running on your server.'
      )
    case 'service':
      return gatewayServiceDescription(t, service)
    case 'service-key':
      return t(
        'components.mobile.gateways.service.keyChoice',
        'For a self-hosted gateway service and its kgk_ key.'
      )
    case 'address':
      return t(
        'components.mobile.gateways.design.addressHint',
        'Works only with a gateway started with KNOTPORT_GATEWAY_PUBLIC_LINKS=1, which lets computers link without a code. Most gateways need a link code instead.'
      )
    case 'remove':
      return activeId === view.id
        ? t(
            'components.mobile.gateways.design.removeActive',
            'This computer will disconnect from the gateway and remove it from its list. Other devices can keep using it.'
          )
        : t(
            'components.mobile.gateways.management.removeSaved',
            'This computer will forget the gateway. Other devices can keep using it.'
          )
    case 'remove-address':
      return view.active
        ? t(
            'components.mobile.gateways.management.removeAddress',
            'This computer will disconnect from {{address}} and forget it.',
            { address: view.address }
          )
        : t(
            'components.mobile.gateways.management.removeSavedAddress',
            'This computer will forget {{address}}.',
            { address: view.address }
          )
  }
}
