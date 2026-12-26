// A manifest the publisher supplies (`--manifest`, or a pasted envelope) names the artifact and may
// add kinds, capabilities and bindings. It never replaces what extraction measured: blobs always
// come from the bytes, and declared risk facts can only add to the extracted ones.
import type { ArtifactEnvelope } from '../../../shared/network/artifact-envelope'
import { mergeArtifactRiskFacts } from '../../../shared/network/artifact-risk'

export function mergeManifestIntoEnvelope(
  extracted: ArtifactEnvelope | null,
  manifest: ArtifactEnvelope
): ArtifactEnvelope {
  if (!extracted) {
    // An envelope alone, such as a remote service: its declarations stand as written.
    return manifest
  }
  // Capabilities and bindings travel together, since bindings name capability operations.
  const useExtracted = extracted.capabilities.length > 0 || manifest.capabilities.length === 0
  return {
    ...extracted,
    artifact_id: manifest.artifact_id,
    version_label: manifest.version_label,
    artifact_kinds: [...new Set([...extracted.artifact_kinds, ...manifest.artifact_kinds])],
    capabilities: useExtracted ? extracted.capabilities : manifest.capabilities,
    bindings: useExtracted ? extracted.bindings : manifest.bindings,
    risk_facts: mergeArtifactRiskFacts([extracted.risk_facts, manifest.risk_facts]),
    ...(manifest.dry_run_proof ? { dry_run_proof: manifest.dry_run_proof } : {}),
    ...(manifest.lens ? { lens: manifest.lens } : {})
  }
}
