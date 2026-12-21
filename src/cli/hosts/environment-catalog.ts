import type { CommandHandler } from '../dispatch/dispatch'
import { getRequiredStringFlag } from '../arguments/flags'
import { quoteCliCommandArgument } from '../arguments/shell-command-quote'
import { printResult } from '../output/command-result-output'
import { getDefaultUserDataPath } from '../runtime/profile/metadata'
import { RuntimeClientError } from '../runtime/connection/types'
import { removeEnvironment } from '../runtime/pairing/environments'
import {
  redactRuntimeEnvironment,
  type KnownRuntimeEnvironment,
  type PublicKnownRuntimeEnvironment
} from '../../shared/remote-runtime/host-catalog/runtime-environments'
import { listEnvironments } from '../../shared/remote-runtime/host-store/runtime-environment-store'
import { escapeTerminalControlCharacters } from '../../shared/terminal/output/terminal-control-character-escape'
import { readDefaultHost } from './environment-default-host'
import {
  describeEnvironmentTransport,
  formatEnvironmentList,
  type EnvironmentListResult
} from './environment-format'
import { probeEnvironments } from './environment-status-probe'
import { localSuccess, rejectLocalPairingStoreRetargeting } from './local-pairing-store-flags'

export type EnvironmentRemoveResult = {
  removed: PublicKnownRuntimeEnvironment
  /** Whether this server was the default host for new projects, when a running Knotport could say. */
  wasDefaultHost: boolean
  /** Whether Knotport was running here to close the connection and clear cached state right away. */
  appRunning: boolean
  /** This computer's access on that server, which only that server can revoke. */
  serverAccess?: { deviceId: string; revokeCommand: string }
}

export const ENVIRONMENT_CATALOG_HANDLERS: Record<string, CommandHandler> = {
  'environment list': async ({ flags, json }) => {
    rejectLocalPairingStoreRetargeting(
      flags,
      '`knotport environment list`. Paired servers are stored on this machine, so there is no other host to ask.',
      'Run `knotport environment list` on that machine to see the servers paired with it.'
    )
    const userDataPath = getDefaultUserDataPath()
    const environments = await listEnvironments(userDataPath)
    const [defaultHost, reachability] = await Promise.all([
      readDefaultHost(userDataPath),
      flags.get('check') === true
        ? probeEnvironments(
            userDataPath,
            environments.map((environment) => environment.id)
          )
        : null
    ])
    const result: EnvironmentListResult = {
      environments: environments.map((environment) => ({
        ...redactRuntimeEnvironment(environment),
        transport: describeEnvironmentTransport(environment),
        ...(defaultHost.known ? { isDefault: defaultHost.environmentId === environment.id } : {}),
        ...(reachability ? { reachability: reachability.get(environment.id) } : {})
      })),
      defaultHostKnown: defaultHost.known,
      defaultEnvironmentId: defaultHost.known ? defaultHost.environmentId : null
    }
    printResult(localSuccess(result), json, formatEnvironmentList)
  },
  'environment rm': async ({ flags, json }) => {
    const selector = getRequiredStringFlag(flags, 'environment')
    const userDataPath = getDefaultUserDataPath()
    const environment = selectSavedEnvironment(await listEnvironments(userDataPath), selector)
    const defaultHost = await readDefaultHost(userDataPath)
    const isDefault = defaultHost.known && defaultHost.environmentId === environment.id
    const force = flags.get('force') === true
    const yes = flags.get('yes') === true
    const label = `${escapeTerminalControlCharacters(environment.name, true)} (${environment.id})`
    const rerun = `knotport environment rm --environment ${quoteCliCommandArgument(environment.id)}${isDefault ? ' --force' : ''} --yes`
    if (isDefault && !force) {
      throw new RuntimeClientError(
        'default_host',
        `${label} is the default host for new projects, so it was not removed.`,
        {
          environment: { id: environment.id, name: environment.name },
          nextSteps: [
            'Choose another default host in Settings > Remote Knotport Servers, then remove this one.',
            `Or remove it anyway and make this computer the default: \`${rerun}\`.`
          ]
        }
      )
    }
    if (!yes) {
      throw new RuntimeClientError(
        'confirmation_required',
        `Removing ${label} closes its connection here and deletes its saved pairing from this computer; reaching it again needs a new access link. Nothing was removed.`,
        {
          environment: { id: environment.id, name: environment.name },
          nextSteps: [`Confirm with \`${rerun}\`.`]
        }
      )
    }
    // By id: the name was already resolved, and a rename in between must not pick another server.
    const removed = redactRuntimeEnvironment(await removeEnvironment(userDataPath, environment.id))
    const result: EnvironmentRemoveResult = {
      removed,
      wasDefaultHost: isDefault,
      appRunning: defaultHost.known,
      ...(environment.pairedDeviceId
        ? {
            serverAccess: {
              deviceId: environment.pairedDeviceId,
              revokeCommand: `knotport pair revoke ${quoteCliCommandArgument(environment.pairedDeviceId)} --yes`
            }
          }
        : {})
    }
    printResult(localSuccess(result), json, formatEnvironmentRemoval)
  }
}

/** Exact id first, then a name only one saved server has; a shared name is refused with every id. */
export function selectSavedEnvironment(
  environments: readonly KnownRuntimeEnvironment[],
  selector: string
): KnownRuntimeEnvironment {
  const byId = environments.find((environment) => environment.id === selector)
  if (byId) {
    return byId
  }
  const matches = environments.filter((environment) => environment.name === selector)
  if (matches.length === 1) {
    return matches[0]!
  }
  const shown = escapeTerminalControlCharacters(selector, true)
  if (matches.length > 1) {
    throw new RuntimeClientError(
      'ambiguous_environment',
      `${matches.length} saved environments are named "${shown}". Pass the id of the one you mean:\n${matches
        .map(
          (environment) =>
            `  ${environment.id}  ${describeEnvironmentTransport(environment)}  ${redactRuntimeEnvironment(environment).endpoints[0]?.endpoint ?? 'no-endpoint'}`
        )
        .join('\n')}`,
      { matches: matches.map(redactRuntimeEnvironment) }
    )
  }
  throw new RuntimeClientError(
    'environment_not_found',
    `No saved environment has the id or name "${shown}".`,
    { nextSteps: ['Run `knotport environment list` to see saved environments and their ids.'] }
  )
}

export function formatEnvironmentRemoval(result: EnvironmentRemoveResult): string {
  const name = escapeTerminalControlCharacters(result.removed.name, true)
  const lines = [`Removed environment ${name} (${result.removed.id}).`]
  lines.push(
    result.appRunning
      ? 'Knotport is closing its connection and clearing its cached state.'
      : 'Knotport is not running here; it clears this server\u2019s cached state the next time it starts.'
  )
  if (result.wasDefaultHost) {
    lines.push('It was the default host for new projects; the default is now this computer.')
  }
  if (result.serverAccess) {
    lines.push(
      `That server still lists this computer\u2019s access. To revoke it, run there: ${result.serverAccess.revokeCommand}`
    )
  }
  return lines.join('\n')
}
