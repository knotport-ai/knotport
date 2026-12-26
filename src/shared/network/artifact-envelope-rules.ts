// The registry's envelope rules beyond field shapes, so a manifest fails on this side before any
// byte uploads: one schema per role, module and skill blobs of the right type, unique capability
// and operation ids, operations bound only to schemas the envelope carries, and bindings that name
// known operations.
import type { ArtifactBlobRole, ArtifactEnvelope } from './artifact-envelope'

function schemaDigest(
  envelope: ArtifactEnvelope,
  role: ArtifactBlobRole
): string | null | undefined {
  const matches = envelope.blobs.filter((blob) => blob.role === role)
  return matches.length > 1 ? null : matches[0]?.sha256
}

export function artifactEnvelopeProblems(envelope: ArtifactEnvelope): string[] {
  const problems: string[] = []
  const paths = new Set<string>()
  for (const blob of envelope.blobs) {
    if (paths.has(blob.logical_path)) {
      problems.push(`Two blobs share the path ${blob.logical_path}`)
    }
    paths.add(blob.logical_path)
    const schemaRole = blob.role === 'input_schema' || blob.role === 'output_schema'
    if (schemaRole && blob.media_type !== 'application/schema+json') {
      problems.push('Schema blobs must be application/schema+json')
    }
    if (blob.role === 'module' && blob.media_type !== 'application/wasm') {
      problems.push('Module blobs must be application/wasm')
    }
  }
  const input = schemaDigest(envelope, 'input_schema')
  const output = schemaDigest(envelope, 'output_schema')
  if (input === null || output === null) {
    problems.push('Each schema role may appear at most once')
  }
  const kinds = new Set(envelope.artifact_kinds)
  if (kinds.has('wasm') && !envelope.blobs.some((blob) => blob.role === 'module')) {
    problems.push('A WASM artifact needs a module blob')
  }
  const archive = envelope.blobs.some(
    (blob) =>
      blob.role === 'skill_archive' &&
      (blob.media_type === 'application/zip' || blob.media_type === 'application/x-tar')
  )
  if (kinds.has('skill') && !archive) {
    problems.push('A skill artifact needs a ZIP or TAR skill archive')
  }
  const capabilityIds = new Set<string>()
  const operationIds = new Set<string>()
  for (const capability of envelope.capabilities) {
    if (capabilityIds.has(capability.id)) {
      problems.push(`The capability ${capability.id} appears twice`)
    }
    capabilityIds.add(capability.id)
    for (const operation of capability.operations) {
      if (operationIds.has(operation.id)) {
        problems.push(`The operation ${operation.id} appears twice`)
      }
      operationIds.add(operation.id)
      const wrongInput = operation.input_schema_hash && operation.input_schema_hash !== input
      const wrongOutput = operation.output_schema_hash && operation.output_schema_hash !== output
      if (wrongInput || wrongOutput) {
        problems.push(`The operation ${operation.id} names a schema the envelope does not carry`)
      }
    }
  }
  for (const binding of envelope.bindings) {
    if (!binding.operations.every((id) => operationIds.has(id))) {
      problems.push(`A ${binding.transport} binding names an operation no capability declares`)
    }
  }
  return problems
}

export class ArtifactEnvelopeRuleError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`The envelope breaks registry rules: ${problems.join('; ')}`)
    this.name = 'ArtifactEnvelopeRuleError'
  }
}

export function assertArtifactEnvelopeRules(envelope: ArtifactEnvelope): void {
  const problems = artifactEnvelopeProblems(envelope)
  if (problems.length > 0) {
    throw new ArtifactEnvelopeRuleError(problems)
  }
}
