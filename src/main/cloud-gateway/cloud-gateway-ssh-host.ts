import { validGatewayTarget } from '../../shared/gateway/cloud-gateway-install'
import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type {
  CloudGatewayInstallFailure,
  CloudGatewayInstallResult,
  CloudGatewayInstallStep
} from '../../shared/gateway/cloud-gateway-install'
import {
  assertSshConnectsNotFenced,
  runSshTestConnectionProbe
} from '../ipc/ssh/ssh-connect-attempt-registry'
import { connectionManager } from '../ipc/ssh/ssh-ipc-context'
import {
  classifySshConnectFailure,
  type SshConnectFailureKind
} from '../ssh/connection/ssh-connect-failure-next-step'
import { isHostKeyVerificationError } from '../ssh/host-keys/ssh-host-key-decision'
import { resolveWithSshG } from '../ssh/config/ssh-g-config-resolution'
import type { SshTarget } from '../../shared/remote-runtime/ssh/ssh-types'
import { clearSshCredentialDeclined } from '../ssh/authentication/ssh-credential-decline'
import { getSshTargetRegistryStore } from '../ssh/targets/ssh-target-registry'
import {
  CloudGatewayInstallError,
  cloudGatewayInstallFailure,
  installCloudGateway
} from './cloud-gateway-install'

let running = false

/** Installs over a saved SSH host's own sign-in, without turning the host into a workspace. */
export async function installCloudGatewayOnSshHost(args: {
  targetId: string
  publicHost?: string
  password?: string
  sudoPassword?: string
  progress: (step: CloudGatewayInstallStep) => void
  link: (code: string) => Promise<{ ok: boolean; message?: string }>
}): Promise<CloudGatewayInstallResult> {
  if (running) {
    return { ok: false, reason: 'busy' }
  }
  running = true
  try {
    const manager = connectionManager
    const target = getSshTargetRegistryStore()?.getTarget(args.targetId)
    if (!manager || !target || target.owner !== undefined || !validGatewayTarget(target)) {
      throw new CloudGatewayInstallError('ssh')
    }
    return await runSshTestConnectionProbe(args.targetId, async () => {
      args.progress('connecting')
      const open = manager.getConnection(target.id)
      const live = open?.getState().status === 'connected' ? open : undefined
      clearSshCredentialDeclined(target.id)
      assertSshConnectsNotFenced()
      const connection =
        live ??
        (await manager.connectForGateway(target, args.password).catch((error: unknown) => {
          throw signInFailure(error)
        }))
      try {
        const done = await installCloudGateway({
          connection,
          sshHost: await reachedHost(target),
          ...(args.publicHost ? { publicHost: args.publicHost } : {}),
          // Most accounts use the same password for sudo.
          sudoPassword: args.sudoPassword || args.password,
          resources: cloudGatewayResources(),
          ...(!getAppEnvironment().isPackaged()
            ? {
                scriptPath: join(
                  getAppEnvironment().getAppPath(),
                  'config/scripts/knotportd-distribution/cloud-gateway/cloud-gateway-remote-install.sh'
                )
              }
            : {}),
          progress: args.progress,
          link: args.link
        })
        return { ok: true as const, ...done }
      } finally {
        // A host the owner already had connected stays connected.
        if (!live) {
          await connection.disconnect({ quiet: true })
        }
      }
    })
  } catch (error) {
    return cloudGatewayInstallFailure(error)
  } finally {
    running = false
  }
}

const SIGN_IN_FAILURES: Record<SshConnectFailureKind, CloudGatewayInstallFailure> = {
  auth: 'ssh-auth',
  passphrase: 'ssh-auth',
  refused: 'ssh-refused',
  'host-name': 'ssh-host-name',
  unreachable: 'ssh-unreachable',
  timeout: 'ssh-unreachable',
  'host-key': 'ssh-host-key'
}

function signInFailure(error: unknown): CloudGatewayInstallError {
  if (!(error instanceof Error)) {
    return new CloudGatewayInstallError('ssh')
  }
  const kind = isHostKeyVerificationError(error) ? 'host-key' : classifySshConnectFailure(error)
  const reason = kind
    ? SIGN_IN_FAILURES[kind]
    : /cancel|declined/i.test(error.message)
      ? 'ssh-cancelled'
      : 'ssh'
  return new CloudGatewayInstallError(reason)
}

/** A saved alias says nothing about the network; ssh's own configuration names the real host. */
async function reachedHost(target: SshTarget): Promise<string> {
  if (target.host.includes('.') || !target.configHost) {
    return target.host
  }
  const resolved = await resolveWithSshG(target.configHost).catch(() => null)
  return resolved?.hostname || target.host
}

function cloudGatewayResources(): string {
  return getAppEnvironment().isPackaged()
    ? join(process.resourcesPath, 'cloud-gateway')
    : join(getAppEnvironment().getAppPath(), 'out', 'cloud-gateway')
}
