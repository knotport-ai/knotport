// What the window receives for a dropped item and for a published version: plain data the
// Drop-Anything preview, the Lens and the Inspector read. The main process builds it.
import type { ArtifactEnvelope, ArtifactRiskFacts, ArtifactRiskTier } from './artifact-envelope'

export type ArtifactPreflightFindingView = {
  readonly category: 'secret' | 'local_path' | 'unsafe_html' | 'archive' | 'size' | 'format'
  readonly rule: string
  readonly file: string
  readonly line?: number
  readonly message: string
  readonly severity: 'block' | 'warn'
}

export type ArtifactPreviewView = {
  readonly envelope: ArtifactEnvelope
  readonly digest: string
  readonly canonical: string
  readonly risk: {
    readonly tier: ArtifactRiskTier
    readonly facts: ArtifactRiskFacts
    readonly executable: boolean
  }
  readonly analysis: {
    readonly formats: readonly string[]
    readonly inputs: readonly string[]
    readonly outputs: readonly string[]
    readonly contents: readonly { path: string; sha256: string; byteLength: number }[]
    readonly packed: 'skill_archive' | 'bundle' | null
    readonly omitted: readonly string[]
  }
  readonly preflight: {
    readonly ok: boolean
    readonly findings: readonly ArtifactPreflightFindingView[]
    readonly scannedFiles: number
    readonly scannedBytes: number
  }
}

export type ArtifactPublishOutcomeView = ArtifactPreviewView &
  (
    | { readonly status: 'dry_run' }
    | {
        readonly status: 'published'
        readonly resourceId: string
        readonly created: boolean
      }
    | {
        readonly status: 'registry_unavailable'
        readonly resourceId: string
        readonly message: string
      }
  )
