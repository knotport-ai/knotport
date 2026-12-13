// Stage pinned Node and a content-addressed host script so Windows operations share verified bytes without replacing running clients' code.
import { join } from 'node:path'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { NodeRuntimeTarget } from '../../../shared/node-runtime/node-runtime-pin'
import { ensureRemoteKnotportdNodeRuntime } from '../install/knotportd-remote-node-runtime'
import {
  installKnotportdWindowsHostScript,
  knotportdRemoteBaseDir
} from '../install/knotportd-remote-windows-node'
import { materializeNodeRuntimeArchive } from '../../node-runtime/pinned-runtime-materializer'
import type { KnotportdHostTransport } from '../install/knotportd-host-transport'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

export async function prepareWindowsKnotportdHost(options: {
  conn: KnotportdHostTransport
  host: RemoteHostPlatform
  remoteHome: string
  serverTarget: NodeRuntimeTarget
  signal?: AbortSignal
}): Promise<void> {
  const baseDir = knotportdRemoteBaseDir(options.host, options.remoteHome)
  await ensureRemoteKnotportdNodeRuntime({
    conn: options.conn,
    host: options.host,
    // The runtime store is a sibling of slots; only this synthetic slot's parent is used.
    slotDir: joinRemotePath(options.host, baseDir, 'knotportd-host'),
    target: options.serverTarget,
    archivePath: () =>
      materializeNodeRuntimeArchive(
        options.serverTarget,
        join(getAppEnvironment().getPath('userData'), 'knotportd-artifacts'),
        { signal: options.signal }
      ),
    signal: options.signal
  })
  await installKnotportdWindowsHostScript(options, baseDir)
}
