import type { SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import type { WslKnotportdHostTarget } from '../../wsl/knotportd/wsl-knotportd-host-target'
import type { RemoteInstallTransport } from './remote-install-transport'
import type { KnotportdLaunchDetach } from './knotportd-remote-launch'

/** Host target for in-place local Linux knotportd management without SSH or WSL. */
export type LocalKnotportdHostTarget = {
  readonly kind: 'local'
  readonly id: string
  readonly label: string
}

/** Only id/label have the same meaning across host kinds. */
export type KnotportdHostTarget = SshTarget | WslKnotportdHostTarget | LocalKnotportdHostTarget

export function isWslKnotportdHostTarget(
  target: KnotportdHostTarget
): target is WslKnotportdHostTarget {
  return 'kind' in target && target.kind === 'wsl'
}

export function isLocalKnotportdHostTarget(
  target: KnotportdHostTarget
): target is LocalKnotportdHostTarget {
  return 'kind' in target && target.kind === 'local'
}

export type KnotportdHostTransport = RemoteInstallTransport & {
  readonly cleanupTransport?: KnotportdHostTransport
  getTarget(): KnotportdHostTarget
  /** Absent on SSH, which detaches with nohup. */
  readonly knotportdLaunchDetach?: KnotportdLaunchDetach
  /** Pass client-only host facts at launch; SSH adds none. */
  readonly knotportdLaunchEnv?: (
    launch: KnotportdLaunchEnvRequest
  ) => Promise<readonly KnotportdLaunchEnvEntry[]>
  /** The same host with `signal` also cancelling every command; its cleanup transport stays uncancelled. */
  readonly withOperationSignal?: (signal: AbortSignal) => KnotportdHostTransport
  /** POSIX transport whose every host command first runs the fence statement. */
  readonly withCommandFence?: (fence: string) => KnotportdHostTransport
}

/** The slot being launched; entries only its own build understands must check the version. */
export type KnotportdLaunchEnvRequest = { readonly fullVersion: string }

/** `keep-existing` applies the value only when the launching shell has none, so a user's own setting wins. */
export type KnotportdLaunchEnvEntry = readonly [name: string, value: string, mode?: 'keep-existing']
