import type { GatewayLinkFailureReason } from '../../../../shared/gateway/gateway-link-v1'
import type { Translate } from '@/i18n/use-translate'
import type { GatewayService } from './use-gateway-service'

export type View =
  | { kind: 'list' | 'add' | 'server' | 'code' | 'service' }
  | { kind: 'address'; editing: boolean }
  | { kind: 'remove'; id: string; name: string }

export function gatewayServiceDescription(t: Translate, service: GatewayService): string {
  if (service.host === null) {
    return t(
      'components.mobile.gateways.service.hint',
      'A gateway run for you by Knotport, ready with your Knotport account.'
    )
  }
  return service.official
    ? t(
        'components.mobile.gateways.service.onHint',
        'Phones you pair from now on reach this computer through Knotport Gateway when away. Earlier phones stay on the same network until paired again.'
      )
    : service.host
}

export function cloudGatewayCopy(
  t: Translate,
  view: View,
  activateNew: boolean,
  activeId: string | undefined
) {
  const remove = t('components.mobile.gateways.former.remove', 'Remove')
  const settleFailure = t(
    'components.mobile.gateways.former.settleFailed',
    'Could not update that gateway. Try again.'
  )
  const add = t('components.mobile.gateways.management.add', 'Add gateway')
  const connecting = t('components.mobile.gateways.connecting', 'Connecting…')
  const editAddress = t('components.mobile.gateways.management.editAddress', 'Edit address')
  const addressLabel = t('components.mobile.gateways.address', 'Gateway address')
  const addressMethod = t('components.mobile.gateways.design.addressMethod', 'Connect by address')
  const addHint = activateNew
    ? t('components.mobile.gateways.design.firstAdd', 'The gateway connects as soon as you add it.')
    : t(
        'components.mobile.gateways.design.nextAdd',
        'New gateways are saved so you can switch when you’re ready.'
      )
  const addedNote = t('components.mobile.gateways.design.added', 'Gateway added.')
  const addressFailed = t(
    'components.mobile.gateways.design.addressFailed',
    'Couldn’t connect. Check the address and that the gateway accepts connections without a link code.'
  )

  const reasonMessages: Partial<Record<GatewayLinkFailureReason, string>> = {
    invalid_code: t(
      'components.mobile.gateways.failure.invalidCode',
      'That is not a valid gateway link code. Copy the whole code the cloud gateway printed.'
    ),
    expired_code: t(
      'components.mobile.gateways.failure.expiredCode',
      'That link code has expired or was already used. Ask the cloud gateway for a new one.'
    ),
    self_link: t(
      'components.mobile.gateways.failure.selfLink',
      'A gateway cannot be linked to itself.'
    ),
    wrong_gateway: t(
      'components.mobile.gateways.failure.wrongGateway',
      'The cloud gateway that answered does not match this link.'
    ),
    insecure_address: t(
      'components.mobile.gateways.failure.insecureAddress',
      'Use a secure (wss://) address for public gateways.'
    ),
    address_required: t(
      'components.mobile.gateways.failure.addressRequired',
      'Enter the address of a gateway first.'
    ),
    requires_code: t(
      'components.mobile.gateways.failure.requiresCode',
      'That gateway requires a link code. Choose Use a link code instead.'
    ),
    relay_full: t(
      'components.mobile.gateways.failure.relayFull',
      'That gateway is carrying as many computers as it allows.'
    ),
    unknown_link: t(
      'components.mobile.gateways.failure.unknownLink',
      'The cloud gateway no longer recognizes this link. Add it again with a new code.'
    ),
    not_saved: t(
      'components.mobile.gateways.failure.notSaved',
      'That gateway is no longer saved on this computer.'
    )
  }

  const codeMethod = t('components.mobile.gateways.setup.existing', 'Use a link code')
  const installMethod = t('components.mobile.gateways.design.install', 'Install on a server')
  const title =
    view.kind === 'remove'
      ? t('components.mobile.gateways.management.removeTitle', 'Remove “{{name}}”?', {
          name: view.name
        })
      : view.kind === 'code'
        ? codeMethod
        : view.kind === 'server'
          ? installMethod
          : view.kind === 'address'
            ? view.editing
              ? editAddress
              : addressMethod
            : view.kind === 'add'
              ? add
              : t('components.mobile.gateways.management.title', 'Cloud gateways')
  const description =
    view.kind === 'remove'
      ? activeId === view.id
        ? t(
            'components.mobile.gateways.design.removeActive',
            'This computer will disconnect from the gateway and remove it from its list. Other devices can keep using it.'
          )
        : t(
            'components.mobile.gateways.management.removeSaved',
            'This computer will forget the gateway. Other devices can keep using it.'
          )
      : view.kind === 'code'
        ? t(
            'components.mobile.gateways.design.codeHint',
            'Paste a code from an existing Knotport cloud gateway. Codes expire after 10 minutes.'
          )
        : view.kind === 'server'
          ? t(
              'components.mobile.gateways.design.installHint',
              'Knotport connects to your Linux server over SSH and prepares the gateway.'
            )
          : view.kind === 'address'
            ? t(
                'components.mobile.gateways.design.addressHint',
                'Enter a domain or IP address for a gateway that allows connections without a code.'
              )
            : view.kind === 'add'
              ? addHint
              : t(
                  'components.mobile.gateways.design.manageHint',
                  'Choose the gateway this computer uses when your phone cannot connect directly.'
                )

  return {
    remove,
    settleFailure,
    add,
    connecting,
    addressLabel,
    addressMethod,
    addedNote,
    addressFailed,
    reasonMessages,
    codeMethod,
    installMethod,
    title,
    description
  }
}
