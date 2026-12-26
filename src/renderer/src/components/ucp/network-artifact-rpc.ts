// Renderer calls for machine artifacts: preview a dropped item, publish it, and read or deprecate
// a resource's versions. Everything runs in the local app, which reads the files.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botHostTarget } from '@/lib/bot-hosts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type {
  ArtifactPreviewView,
  ArtifactPublishOutcomeView
} from '../../../../shared/network/artifact-preview-view'
import type {
  ArtifactVersion,
  ArtifactVersionList
} from '../../../../shared/network/artifact-registry-wire'
import type { VisibilityLevel } from '../../../../shared/ucp/ucp-wire'

/** One dropped item: a path, an https:// address, pasted text, or a manifest alone. */
export type ArtifactSourceInput =
  | { path: string }
  | { url: string }
  | { text: string; name?: string }
  | { manifest: Record<string, unknown> }

export type ArtifactProse = {
  title?: string
  summary?: string
  versionLabel?: string
}

const local = () => botHostTarget(LOCAL_EXECUTION_HOST_ID)

export const networkArtifactRpc = {
  extract: (source: ArtifactSourceInput, prose: ArtifactProse = {}): Promise<ArtifactPreviewView> =>
    callRuntimeRpc<ArtifactPreviewView>(local(), 'network.envelope.extract', {
      ...source,
      ...prose
    }),

  publish: (
    source: ArtifactSourceInput,
    options: ArtifactProse & { visibility?: VisibilityLevel; resourceId?: string; dryRun?: boolean }
  ): Promise<ArtifactPublishOutcomeView> =>
    callRuntimeRpc<ArtifactPublishOutcomeView>(local(), 'network.artifacts.publish', {
      ...source,
      ...options
    }),

  listVersions: (resourceId: string): Promise<ArtifactVersionList> =>
    callRuntimeRpc<ArtifactVersionList>(local(), 'network.versions.list', { resourceId }),

  getVersion: (resourceId: string, versionRef: string): Promise<ArtifactVersion> =>
    callRuntimeRpc<ArtifactVersion>(local(), 'network.versions.get', { resourceId, versionRef }),

  deprecateVersion: (resourceId: string, versionId: string): Promise<ArtifactVersion> =>
    callRuntimeRpc<ArtifactVersion>(local(), 'network.versions.deprecate', {
      resourceId,
      versionId
    })
}
