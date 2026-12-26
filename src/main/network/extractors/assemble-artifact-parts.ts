// Merges extractor parts into the envelope's machine fields: kinds, capabilities with registry-safe
// operation ids, bindings, and blobs with their roles and the bytes each one uploads from.
import {
  ARTIFACT_LIMITS,
  isSafeLogicalPath,
  type ArtifactBinding,
  type ArtifactBlob,
  type ArtifactBlobRole,
  type ArtifactCapability,
  type ArtifactKind
} from '../../../shared/network/artifact-envelope'
import { sha256Hex } from '../../../shared/network/artifact-canonical-json'
import type { ArchiveEntry } from './archive-listing'
import { packDeterministicTar } from './deterministic-tar'
import { hashExtractorFile, type ExtractorFile, type ExtractorFileSet } from './extractor-files'
import { mediaTypeForPath, type ExtractedArtifactPart } from './extractor-types'

export type ArtifactBlobSource =
  | { readonly kind: 'file'; readonly file: ExtractorFile }
  | { readonly kind: 'bytes'; readonly bytes: Uint8Array }

export type AssembledBlobs = {
  readonly blobs: ArtifactBlob[]
  readonly sources: Map<string, ArtifactBlobSource>
  readonly packed: 'skill_archive' | 'bundle' | null
  readonly contents: readonly ArchiveEntry[]
  readonly omitted: readonly string[]
}

/** An operation id the registry accepts, unique within the envelope. */
export function toOperationId(name: string, taken: Set<string>): string {
  const base =
    name
      .replace(/[^A-Za-z0-9._-]+/g, '.')
      .replace(/\.{2,}/g, '.')
      .replace(/^[^A-Za-z0-9]+/, '')
      .slice(0, 112)
      .replace(/[._-]+$/, '') || 'operation'
  let id = base
  for (let suffix = 2; taken.has(id); suffix += 1) {
    id = `${base}-${suffix}`
  }
  taken.add(id)
  return id
}

export function assembleKinds(
  parts: readonly ExtractedArtifactPart[],
  set: ExtractorFileSet
): ArtifactKind[] {
  const primary = parts.filter((part) => !part.supporting && part.kinds.length > 0)
  const leading = primary.length > 0 ? primary : parts
  const kinds = [...new Set(leading.flatMap((part) => part.kinds))]
  if (kinds.length > 0) {
    return kinds
  }
  return [set.files.length > 1 ? 'bundle' : 'binary']
}

export function assembleCapabilities(parts: readonly ExtractedArtifactPart[]): {
  capabilities: ArtifactCapability[]
  bindings: ArtifactBinding[]
} {
  const taken = new Set<string>()
  const byId = new Map<string, ArtifactCapability>()
  const bindings: ArtifactBinding[] = []
  for (const part of parts) {
    const ops = (part.capability?.operations ?? [])
      .slice(0, 256)
      .map((name) => toOperationId(name, taken))
    if (part.capability) {
      const existing = byId.get(part.capability.id)
      const version = part.capability.version?.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 120)
      byId.set(part.capability.id, {
        id: part.capability.id,
        ...(existing?.version || version ? { version: existing?.version ?? version } : {}),
        operations: [...(existing?.operations ?? []), ...ops.map((id) => ({ id }))]
      })
    }
    const binding = part.binding
    const duplicate = bindings.some(
      (b) => b.transport === binding?.transport && b.endpoint === binding?.endpoint
    )
    if (binding && !duplicate && bindings.length < ARTIFACT_LIMITS.maxBindings) {
      bindings.push({
        transport: binding.transport,
        ...(binding.endpoint ? { endpoint: binding.endpoint } : {}),
        operations: ops
      })
    }
  }
  return { capabilities: [...byId.values()].slice(0, ARTIFACT_LIMITS.maxCapabilities), bindings }
}

function rolesOf(parts: readonly ExtractedArtifactPart[]): Map<string, ArtifactBlobRole> {
  const roles = new Map<string, ArtifactBlobRole>()
  for (const [path, role] of parts.flatMap((part) => Object.entries(part.blobRoles ?? {}))) {
    if (!roles.has(path) || roles.get(path) === 'doc') {
      roles.set(path, role)
    }
  }
  return roles
}

export async function assembleBlobs(
  parts: readonly ExtractedArtifactPart[],
  set: ExtractorFileSet,
  artifactId: string
): Promise<AssembledBlobs> {
  const omitted: string[] = []
  const eligible = set.files.filter((file) => {
    const ok = file.byteLength > 0 && isSafeLogicalPath(file.logicalPath)
    if (!ok) {
      omitted.push(file.logicalPath)
    }
    return ok
  })
  const packAs =
    parts.find((part) => part.packAs)?.packAs ??
    (eligible.length > ARTIFACT_LIMITS.maxBlobs ? 'bundle' : null)
  const sources = new Map<string, ArtifactBlobSource>()
  if (packAs && eligible.length > 0) {
    const packed = await packDeterministicTar(eligible)
    const logicalPath = `${artifactId}.tar`
    sources.set(logicalPath, { kind: 'bytes', bytes: packed.bytes })
    return {
      blobs: [
        {
          role: packAs,
          logical_path: logicalPath,
          sha256: await sha256Hex(packed.bytes),
          media_type: 'application/x-tar',
          byte_length: packed.bytes.byteLength
        }
      ],
      sources,
      packed: packAs,
      contents: packed.entries,
      omitted
    }
  }
  const roles = rolesOf(parts)
  const blobs: ArtifactBlob[] = []
  for (const file of [...eligible].sort((a, b) => (a.logicalPath < b.logicalPath ? -1 : 1))) {
    blobs.push({
      role: roles.get(file.logicalPath) ?? 'doc',
      logical_path: file.logicalPath,
      sha256: await hashExtractorFile(file),
      media_type: mediaTypeForPath(file.logicalPath),
      byte_length: file.byteLength
    })
    sources.set(file.logicalPath, { kind: 'file', file })
  }
  return {
    blobs,
    sources,
    packed: null,
    contents: parts.flatMap((part) => part.contents ?? []).slice(0, 1000),
    omitted
  }
}

/** Binds the single schema pair to the single operation, the one binding the registry can check. */
export function bindSchemas(
  capabilities: ArtifactCapability[],
  blobs: readonly ArtifactBlob[]
): ArtifactCapability[] {
  const operations = capabilities.flatMap((cap) => cap.operations)
  const input = blobs.find((blob) => blob.role === 'input_schema')?.sha256
  const output = blobs.find((blob) => blob.role === 'output_schema')?.sha256
  if (operations.length !== 1 || (!input && !output)) {
    return capabilities
  }
  return capabilities.map((cap) => ({
    ...cap,
    operations: cap.operations.map((op) => ({
      ...op,
      ...(input ? { input_schema_hash: input } : {}),
      ...(output ? { output_schema_hash: output } : {})
    }))
  }))
}
