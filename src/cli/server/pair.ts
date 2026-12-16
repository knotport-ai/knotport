import { readApiKeyFromStdin } from '../arguments/stdin-api-key'
import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeClient } from '../runtime/client'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { PAIRING_OFFER_CREATOR_RUNTIME_CAPABILITY } from '../../shared/remote-runtime/pairing/pairing-offer-creator-capability'
import {
  PAIRING_CREATE_OFFER_METHOD,
  type PairingCreateOfferParams,
  type PairingCreateOfferResult
} from '../../shared/remote-runtime/pairing/pairing-create-offer-contract'
import {
  PAIRING_LIST_DEVICES_METHOD,
  PAIRING_REVOKE_DEVICE_METHOD,
  type PairingListDevicesResult,
  type PairingRevokeDeviceResult
} from '../../shared/remote-runtime/pairing/pairing-device-admin-contract'
import { GATEWAY_SCHEMA_VERSION } from '../../shared/gateway/gateway-v1'
import type { GatewayLinkStatus } from '../../shared/gateway/gateway-link-v1'
import { escapeTerminalControlCharacters } from '../../shared/terminal/output/terminal-control-character-escape'

/** The terminal this runs in, so a link minted from a paired client's terminal goes when that client is revoked. */
async function callerTerminal(
  client: RuntimeClient
): Promise<Pick<PairingCreateOfferParams, 'callerTerminalHandle'>> {
  const handle = process.env.KNOTPORT_TERMINAL_HANDLE
  if (!handle) {
    return {}
  }
  const status = await client.call<RuntimeStatus>('status.get')
  return status.result.capabilities?.includes(PAIRING_OFFER_CREATOR_RUNTIME_CAPABILITY)
    ? { callerTerminalHandle: handle }
    : {}
}

export function formatPairingOffer(offer: PairingCreateOfferResult): string {
  if (!offer.available) {
    return `Pairing is unavailable (${offer.reason}). ${offer.guidance}`
  }
  const lines: string[] = []
  if (offer.scope === 'mobile') {
    if (offer.qr) {
      lines.push(offer.qr.trimEnd(), '')
    }
    lines.push('Scan with Knotport Mobile (Pair), or paste this link:', offer.pairingUrl)
  } else {
    lines.push(
      'Paste this link in Knotport: Settings → Remote Knotport Servers → Add Server.',
      offer.pairingUrl
    )
    if (offer.webClientUrl) {
      lines.push('', 'Or open it in a browser:', offer.webClientUrl)
    }
  }
  if (offer.endpoint) {
    lines.push('', `The client will connect to ${offer.endpoint}.`)
  }
  lines.push('Treat the link like a password: it grants access to this Knotport.')
  return lines.join('\n')
}

function formatPairingDevices({ devices }: PairingListDevicesResult): string {
  if (devices.length === 0) {
    return 'No paired devices or access links.'
  }
  return devices
    .map(({ deviceId, name, scope, pairedAt, lastSeenAt }) => {
      const kind = scope === 'mobile' ? 'Mobile' : 'Remote Knotport'
      const label = escapeTerminalControlCharacters(name, true)
      const id = escapeTerminalControlCharacters(deviceId, true)
      const created = new Date(pairedAt).toJSON() ?? 'Unknown'
      const seen = lastSeenAt === null ? 'Never' : (new Date(lastSeenAt).toJSON() ?? 'Unknown')
      return `${id}  ${label} (${kind})  ${lastSeenAt === null ? 'Created' : 'Paired'} ${created}  Last seen ${seen}`
    })
    .join('\n')
}

function formatGatewayLink(status: GatewayLinkStatus): string {
  const clean = (value: string): string => escapeTerminalControlCharacters(value, true)
  if (status.role === 'relay') {
    const carried =
      status.links.length === 0
        ? 'No computer is linked to this gateway. Create a code with: knotport pair gateway --offer --address <wss://host>'
        : status.links
            .map(
              ({ linkId, displayLabel, connected, phones }) =>
                `${linkId}  ${clean(displayLabel)}  ${connected ? `Connected, ${phones} phone${phones === 1 ? '' : 's'} through it` : 'Not connected'}`
            )
            .join('\n')
    const upstream = status.upstream
    return upstream
      ? [
          'Upstream: ' +
            clean(upstream.label) +
            (upstream.connected ? ' (connected)' : ' (disconnected)'),
          carried
        ].join('\n')
      : carried
  }
  const link = status.link
  if (!link) {
    return status.publicAccess
      ? `Internet access is on. Connecting to ${clean(status.publicUrl ?? 'the gateway')}…`
      : 'This computer is not linked to a cloud gateway, and internet access is off.'
  }
  const state = link.connected
    ? `Connected, ${link.phones} phone${link.phones === 1 ? '' : 's'} through it`
    : `Not connected${link.lastError ? `: ${clean(link.lastError)}` : ''}`
  return `${link.open ? 'Internet access is on through the gateway' : `Linked to ${clean(link.relayLabel)}`} at ${clean(link.url)}\n${state}`
}

function requirePairingOwner(client: RuntimeClient): void {
  if (client.isRemote) {
    throw new RuntimeClientError(
      'forbidden',
      'Run this command in a shell on the server as the user running Knotport. An SSH shell works. Use --environment local on the server to override a paired selection.'
    )
  }
}

export const PAIR_HANDLERS: Record<string, CommandHandler> = {
  pair: async ({ client, flags, json }) => {
    const mobile = flags.get('mobile') === true
    if (flags.get('relay') === true && !mobile) {
      throw new RuntimeClientError('invalid_argument', '--relay applies only with --mobile')
    }
    if (flags.get('grant-desktop-control') === true && mobile) {
      throw new RuntimeClientError(
        'invalid_argument',
        '--grant-desktop-control applies only to an access link, not --mobile'
      )
    }
    const params: PairingCreateOfferParams = {
      scope: mobile ? 'mobile' : 'runtime',
      address: getOptionalStringFlag(flags, 'address'),
      relay: flags.get('relay') === true,
      grantDesktopControl: flags.get('grant-desktop-control') === true,
      rotate: flags.get('rotate') === true,
      ...(await callerTerminal(client))
    }
    const response = await client.call<PairingCreateOfferResult>(
      PAIRING_CREATE_OFFER_METHOD,
      params
    )
    printResult(response, json, formatPairingOffer)
    if (!response.result.available) {
      process.exitCode = 1
    }
  },
  'pair devices': async ({ client, json }) => {
    requirePairingOwner(client)
    const response = await client.call<PairingListDevicesResult>(PAIRING_LIST_DEVICES_METHOD)
    printResult(response, json, formatPairingDevices)
  },
  'pair gateway': async ({ client, flags, json }) => {
    requirePairingOwner(client)
    const base = { schemaVersion: GATEWAY_SCHEMA_VERSION }
    const supplied = getOptionalStringFlag(flags, 'code')
    const code =
      supplied === '-'
        ? await readApiKeyFromStdin({
            name: 'a gateway link code',
            pipeExample: 'cat code.txt | knotport pair gateway --code -',
            maxLength: 4096
          })
        : supplied
    const address = getOptionalStringFlag(flags, 'address')
    if (flags.get('offer') === true) {
      if (!address) {
        throw new RuntimeClientError(
          'invalid_argument',
          'Usage: knotport pair gateway --offer --address <wss://host[:port]>'
        )
      }
      const offer = await client.call<{ code: string; url: string; expiresAt: number }>(
        'gateway.admin.linkOffer',
        { ...base, address }
      )
      printResult(offer, json, ({ code: issued, url, expiresAt }) =>
        [
          `Link code for this gateway at ${escapeTerminalControlCharacters(url, true)}:`,
          '',
          issued,
          '',
          `On your computer run: knotport pair gateway '<code>'`,
          `The code works once and expires ${new Date(expiresAt).toJSON()}.`
        ].join('\n')
      )
      return
    }
    const internet = getOptionalStringFlag(flags, 'internet')
    if (internet !== undefined) {
      if (internet !== 'on' && internet !== 'off') {
        throw new RuntimeClientError(
          'invalid_argument',
          'Usage: knotport pair gateway --internet <on|off> [--address <wss://host[:port]>]'
        )
      }
      const changed = await client.call<GatewayLinkStatus>('gateway.admin.linkPublic', {
        ...base,
        enabled: internet === 'on',
        ...(address ? { address } : {})
      })
      printResult(changed, json, formatGatewayLink)
      return
    }
    if (flags.get('off') === true) {
      const linkId = getOptionalStringFlag(flags, 'link')
      const upstream = flags.get('upstream') === true
      const left = await client.call<unknown>('gateway.admin.linkLeave', {
        ...base,
        ...(linkId ? { linkId } : {}),
        ...(upstream ? { upstream } : {})
      })
      printResult(left, json, () => 'The gateway link is off.')
      return
    }
    const response = await client.call<GatewayLinkStatus>(
      code ? 'gateway.admin.linkJoin' : 'gateway.admin.linkStatus',
      code ? { ...base, code } : base
    )
    printResult(response, json, formatGatewayLink)
  },
  'pair tasks': async ({ client, flags, json }) => {
    const deviceId = getOptionalStringFlag(flags, 'device-id')
    if (!deviceId) {
      throw new RuntimeClientError('invalid_argument', 'Usage: knotport pair tasks <id> [--off]')
    }
    requirePairingOwner(client)
    const off = flags.get('off') === true
    const response = await client.call<unknown>(
      off ? 'gateway.admin.revoke' : 'gateway.admin.grant',
      { schemaVersion: GATEWAY_SCHEMA_VERSION, deviceId }
    )
    const id = escapeTerminalControlCharacters(deviceId, true)
    printResult(response, json, () =>
      off ? `${id} can no longer reach tasks here.` : `${id} can now see and act on tasks here.`
    )
  },
  'pair revoke': async ({ client, flags, json }) => {
    const deviceId = getOptionalStringFlag(flags, 'device-id')
    if (!deviceId) {
      throw new RuntimeClientError('invalid_argument', 'Usage: knotport pair revoke <id>')
    }
    requirePairingOwner(client)
    const response = await client.call<PairingRevokeDeviceResult>(PAIRING_REVOKE_DEVICE_METHOD, {
      deviceId
    })
    if (response.result.status === 'not_found') {
      throw new RuntimeClientError(
        'device_not_found',
        'No device or access link has that ID. Run `knotport pair devices` to list IDs.'
      )
    }
    if (response.result.status === 'cleanup_failed') {
      throw new RuntimeClientError(
        'device_revoke_failed',
        'Could not finish revoking access. Retry the command.'
      )
    }
    printResult(
      response,
      json,
      () => `Revoked access for ${escapeTerminalControlCharacters(deviceId, true)}.`
    )
  }
}
