import type { CommandHandler } from '../dispatch/dispatch'
import { getOptionalStringFlag } from '../arguments/flags'
import { quoteCliCommandArgument } from '../arguments/shell-command-quote'
import { printResult } from '../output/command-result-output'
import { formatTextTable } from '../output/text-table'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  PAIRING_LIST_DEVICES_METHOD,
  PAIRING_REVOKE_DEVICE_METHOD,
  type PairingDeviceSummary,
  type PairingListDevicesResult,
  type PairingRevokeDeviceResult
} from '../../shared/remote-runtime/pairing/pairing-device-admin-contract'
import { escapeTerminalControlCharacters } from '../../shared/terminal/output/terminal-control-character-escape'
import { requirePairingOwner } from './pairing-owner'

const clean = (value: string): string => escapeTerminalControlCharacters(value, true)
const kindOf = (device: PairingDeviceSummary): string =>
  device.scope === 'mobile' ? 'mobile' : 'knotport'
const when = (at: number | null): string =>
  at === null ? 'never' : (new Date(at).toJSON() ?? 'unknown')
// Servers that predate the field cannot say, which is not the same as offline.
const statusOf = (device: PairingDeviceSummary): string =>
  device.connected === undefined ? 'unknown' : device.connected ? 'online' : 'offline'

export function formatPairingDevices({ devices }: PairingListDevicesResult): string {
  if (devices.length === 0) {
    return 'No paired devices or access links.'
  }
  return formatTextTable(
    ['ID', 'NAME', 'KIND', 'STATUS', 'TRANSPORT', 'PAIRED', 'LAST SEEN'],
    devices.map((device) => [
      clean(device.deviceId),
      clean(device.name),
      kindOf(device),
      statusOf(device),
      device.transport ?? '-',
      when(device.pairedAt),
      when(device.lastSeenAt)
    ])
  )
}

export type PairingRevokeTarget =
  | { kind: 'listed'; device: PairingDeviceSummary }
  /** An id the listing does not show, such as a link minted from a paired terminal; the server decides. */
  | { kind: 'unlisted'; deviceId: string }

/** Exact id first, then a name only one device has; a shared name is refused with every id. */
export function selectPairedDevice(
  devices: readonly PairingDeviceSummary[],
  selector: string
): PairingRevokeTarget {
  const byId = devices.find((device) => device.deviceId === selector)
  if (byId) {
    return { kind: 'listed', device: byId }
  }
  const matches = devices.filter((device) => device.name === selector)
  if (matches.length === 1) {
    return { kind: 'listed', device: matches[0]! }
  }
  if (matches.length > 1) {
    throw new RuntimeClientError(
      'ambiguous_device',
      `${matches.length} paired devices are named "${clean(selector)}". Pass the ID of the one you mean:\n${matches
        .map(
          (device) =>
            `  ${clean(device.deviceId)}  ${kindOf(device)}  ${statusOf(device)}  last seen ${when(device.lastSeenAt)}`
        )
        .join('\n')}`,
      { matches }
    )
  }
  return { kind: 'unlisted', deviceId: selector }
}

function notFound(): RuntimeClientError {
  return new RuntimeClientError(
    'device_not_found',
    'No device or access link has that ID or name. Run `knotport pair devices` to list them.'
  )
}

export const PAIR_DEVICE_HANDLERS: Record<string, CommandHandler> = {
  'pair devices': async ({ client, json }) => {
    requirePairingOwner(client)
    const response = await client.call<PairingListDevicesResult>(PAIRING_LIST_DEVICES_METHOD)
    printResult(response, json, formatPairingDevices)
  },
  'pair revoke': async ({ client, flags, json }) => {
    const selector = getOptionalStringFlag(flags, 'device-id')
    if (!selector) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Usage: knotport pair revoke <id-or-name> --yes'
      )
    }
    requirePairingOwner(client)
    const listed = await client.call<PairingListDevicesResult>(PAIRING_LIST_DEVICES_METHOD)
    const target = selectPairedDevice(listed.result.devices, selector)
    const deviceId = target.kind === 'listed' ? target.device.deviceId : target.deviceId
    const label =
      target.kind === 'listed'
        ? `${clean(target.device.name)} (${clean(deviceId)})`
        : clean(deviceId)
    if (flags.get('yes') !== true) {
      // A name that matched nothing has nothing to confirm; say so before asking for --yes.
      if (target.kind === 'unlisted' && !looksLikeDeviceId(selector)) {
        throw notFound()
      }
      throw new RuntimeClientError(
        'confirmation_required',
        `Revoking ${label} disconnects it at once and ends its access to this Knotport, along with any links it created. Nothing was revoked.`,
        {
          ...(target.kind === 'listed' ? { device: target.device } : { deviceId }),
          nextSteps: [
            `Confirm with \`knotport pair revoke ${quoteCliCommandArgument(deviceId)} --yes\`.`
          ]
        }
      )
    }
    const response = await client.call<PairingRevokeDeviceResult>(PAIRING_REVOKE_DEVICE_METHOD, {
      deviceId
    })
    if (response.result.status === 'not_found') {
      throw notFound()
    }
    if (response.result.status === 'cleanup_failed') {
      throw new RuntimeClientError(
        'device_revoke_failed',
        'Could not finish revoking access. Retry the command.'
      )
    }
    const revoked =
      target.kind === 'listed'
        ? { deviceId, name: target.device.name, scope: target.device.scope }
        : { deviceId }
    printResult(
      { ...response, result: { ...response.result, revoked } },
      json,
      () => `Revoked access for ${label}.`
    )
  }
}

// Device ids are UUIDs; anything else that matched no name is a mistyped name, not a hidden id.
function looksLikeDeviceId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}
