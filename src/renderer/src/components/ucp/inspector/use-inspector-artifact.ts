// The Inspector's read of a resource's artifact versions: the history, and the newest published
// version's machine envelope for the Lens and the Contract. A listing without versions has none.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  RemoteArtifactEnvelopeWire,
  type ArtifactEnvelope
} from '../../../../../shared/network/artifact-envelope'
import type {
  ArtifactVersion,
  ArtifactVersionList,
  ArtifactVersionSummary
} from '../../../../../shared/network/artifact-registry-wire'
import { networkArtifactRpc } from '../network-artifact-rpc'

export type InspectorArtifactStatus = 'idle' | 'loading' | 'ready' | 'none' | 'error'

export type InspectorArtifact = {
  status: InspectorArtifactStatus
  versions: ArtifactVersionSummary[]
  latest: ArtifactVersion | null
  envelope: ArtifactEnvelope | null
  error: string | null
  reload: () => void
  replaceVersion: (version: ArtifactVersion) => void
}

export type InspectorArtifactReaders = {
  listVersions?: (resourceId: string) => Promise<ArtifactVersionList>
  getVersion?: (resourceId: string, versionRef: string) => Promise<ArtifactVersion>
}

function envelopeOf(version: ArtifactVersion | null): ArtifactEnvelope | null {
  const parsed = version ? RemoteArtifactEnvelopeWire.safeParse(version.envelope) : null
  return parsed?.success ? parsed.data : null
}

function summaryOf(version: ArtifactVersion): ArtifactVersionSummary {
  return {
    id: version.id,
    version_label: version.version_label,
    manifest_digest: version.manifest_digest,
    risk_tier: version.risk_tier,
    publication_state: version.publication_state,
    created_at: version.created_at,
    deprecated_at: version.deprecated_at
  }
}

export function useInspectorArtifact(
  open: boolean,
  resourceId: string | null,
  {
    listVersions = networkArtifactRpc.listVersions,
    getVersion = networkArtifactRpc.getVersion
  }: InspectorArtifactReaders = {}
): InspectorArtifact {
  const [status, setStatus] = useState<InspectorArtifactStatus>('idle')
  const [versions, setVersions] = useState<ArtifactVersionSummary[]>([])
  const [latest, setLatest] = useState<ArtifactVersion | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    if (!open || !resourceId) {
      return
    }
    const mine = ++seq.current
    setStatus('loading')
    setError(null)
    void (async () => {
      try {
        const list = await listVersions(resourceId)
        // The newest version still offered; a deprecated one only when nothing newer remains.
        const current =
          list.versions.find((version) => version.publication_state === 'published') ??
          list.versions.find((version) => version.publication_state !== 'revoked') ??
          null
        const detail = current ? await getVersion(resourceId, current.id) : null
        if (mine === seq.current) {
          setVersions(list.versions)
          setLatest(detail)
          setStatus(list.versions.length > 0 ? 'ready' : 'none')
        }
      } catch (err) {
        if (mine === seq.current) {
          setVersions([])
          setLatest(null)
          setError(err instanceof Error ? err.message : String(err))
          setStatus('error')
        }
      }
    })()
  }, [attempt, getVersion, listVersions, open, resourceId])

  const reload = useCallback(() => setAttempt((count) => count + 1), [])
  const replaceVersion = useCallback((version: ArtifactVersion) => {
    setVersions((prev) =>
      prev.map((entry) => (entry.id === version.id ? summaryOf(version) : entry))
    )
    setLatest((prev) => (prev?.id === version.id ? version : prev))
  }, [])

  const envelope = useMemo(() => envelopeOf(latest), [latest])
  return { status, versions, latest, envelope, error, reload, replaceVersion }
}
