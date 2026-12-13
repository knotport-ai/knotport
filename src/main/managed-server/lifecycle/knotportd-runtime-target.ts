import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { resolveKnotportdDeploymentTargetFacts } from '../install/knotportd-deployment-target'
import { KnotportdHostUnsupportedError } from '../../knotportd/diagnostics/knotportd-host-unavailable'
import type { KnotportdHostTransport } from '../install/knotportd-host-transport'
import { pinnedRuntimeTargetForHost } from '../install/pinned-runtime-host-target'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

/** Lets a caller that knows the host kind add its own fix; the message is the one SSH shows. */
export class KnotportdHostGlibcUnsupportedError extends KnotportdHostUnsupportedError {
  constructor(target: string, glibc: string) {
    super(`No Knotport runtime supports ${target} with glibc ${glibc}.`)
  }
}

export async function resolveKnotportdRuntimeTarget(options: {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  signal?: AbortSignal
  exec?: (command: string) => Promise<string>
}): Promise<NodeRuntimeTarget> {
  const facts = await resolveKnotportdDeploymentTargetFacts(options)
  const target = pinnedRuntimeTargetForHost(facts)
  if (!target) {
    const glibc = facts.glibc ? `${facts.glibc.major}.${facts.glibc.minor}` : 'unknown'
    throw new KnotportdHostGlibcUnsupportedError(facts.target, glibc)
  }
  return target
}
