// The registry quarantines JSON it would not serve: documents over 1 MiB, JSON that does not parse,
// schema files that are not an object or boolean, and `$ref`s that leave the document. The same
// checks run here first, so the publisher hears why before anything is uploaded.
import type { PreflightFinding } from './preflight-scanner'

export const PREFLIGHT_MAX_JSON_BYTES = 1024 * 1024
const REF_KEYS = new Set(['$ref', '$dynamicRef', '$recursiveRef'])

function hasExternalRef(value: unknown, depth = 0): boolean {
  if (depth > 128 || value === null || typeof value !== 'object') {
    return false
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasExternalRef(item, depth + 1))
  }
  return Object.entries(value).some(([key, inner]) =>
    REF_KEYS.has(key)
      ? !(typeof inner === 'string' && inner.startsWith('#'))
      : hasExternalRef(inner, depth + 1)
  )
}

const finding = (file: string, rule: string, message: string): PreflightFinding => ({
  category: 'format',
  rule,
  file,
  message,
  severity: 'block'
})

/** Findings for one JSON or JSON Lines file, by its media type. */
export function scanPreflightJson(
  text: string,
  byteLength: number,
  file: string,
  mediaType: string
): PreflightFinding[] {
  const lines = mediaType === 'application/jsonl' || mediaType === 'application/x-ndjson'
  if (!lines && byteLength > PREFLIGHT_MAX_JSON_BYTES) {
    return [finding(file, 'json-too-large', 'JSON files must be 1 MB or smaller.')]
  }
  const documents = lines ? text.split('\n').filter((line) => line.trim()) : [text]
  for (const document of documents) {
    let parsed: unknown
    try {
      parsed = JSON.parse(document)
    } catch {
      return [finding(file, 'invalid-json', 'This file is not valid JSON.')]
    }
    if (
      mediaType === 'application/schema+json' &&
      (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) &&
      typeof parsed !== 'boolean'
    ) {
      return [finding(file, 'invalid-schema', 'A JSON Schema must be an object or a boolean.')]
    }
    if (hasExternalRef(parsed)) {
      return [
        finding(
          file,
          'external-ref',
          'A $ref points outside this file; inline it or use a "#/..." reference.'
        )
      ]
    }
  }
  return []
}
