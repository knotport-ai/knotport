// Pasted text has no file name, so its shape picks one the extractors claim: an OpenAPI document
// becomes `openapi.json`, an MCP config `mcp.json`, and so on. A pasted envelope is a manifest.
import { ARTIFACT_ENVELOPE_SCHEMA } from '../../../shared/network/artifact-envelope'
import { asRecord, parseJsonOrNull } from './extractor-types'

export const MAX_INLINE_BYTES = 2 * 1024 * 1024

export type InlineArtifactText =
  | { readonly kind: 'manifest'; readonly manifest: Record<string, unknown> }
  | { readonly kind: 'file'; readonly name: string }

function nameForJson(value: unknown): string {
  if (Array.isArray(value)) {
    return value.every((item) => typeof asRecord(item)?.name === 'string')
      ? 'tools.json'
      : 'data.json'
  }
  const doc = asRecord(value) ?? {}
  if (typeof doc.openapi === 'string' || typeof doc.swagger === 'string') {
    return 'openapi.json'
  }
  if (asRecord(doc.mcpServers)) {
    return 'mcp.json'
  }
  if (Array.isArray(doc.tools)) {
    return 'tools.json'
  }
  if (asRecord(doc.ucp)) {
    return 'ucp.json'
  }
  if (Array.isArray(doc.skills) && (typeof doc.url === 'string' || typeof doc.name === 'string')) {
    return 'agent-card.json'
  }
  if (Array.isArray(doc.nodes) || Array.isArray(doc.steps)) {
    return 'workflow.json'
  }
  if (typeof doc.$schema === 'string' || (doc.type === 'object' && asRecord(doc.properties))) {
    return 'input.schema.json'
  }
  return 'document.json'
}

/** What pasted text is: an envelope to use as is, or a file to extract under a chosen name. */
export function classifyInlineArtifactText(text: string, name?: string): InlineArtifactText {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseJsonOrNull(trimmed)
    const doc = asRecord(parsed)
    if (doc?.schema === ARTIFACT_ENVELOPE_SCHEMA) {
      return { kind: 'manifest', manifest: doc }
    }
    if (parsed !== null) {
      return { kind: 'file', name: name ?? nameForJson(parsed) }
    }
  }
  if (name) {
    return { kind: 'file', name }
  }
  if (/^(?:openapi|swagger):/m.test(trimmed)) {
    return { kind: 'file', name: 'openapi.yaml' }
  }
  if (/^<(?:!doctype|html|head|body|div|main|section)\b/i.test(trimmed)) {
    return { kind: 'file', name: 'index.html' }
  }
  return { kind: 'file', name: 'document.md' }
}
