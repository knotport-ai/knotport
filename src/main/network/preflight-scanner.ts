// Preflight for every publish path (Desktop dialog, CLI, Bot Tool, MCP Hub): credentials and private
// paths in any text file or in the envelope's own strings, script content in static HTML, unsafe
// archive entries, and size bounds. Reads are async and bounded; findings name file and line only,
// never the matched text, so a report can be shown or logged without leaking what it found.
import { ARTIFACT_LIMITS, type ArtifactEnvelope } from '../../shared/network/artifact-envelope'
import type { ArchiveListing } from './extractors/archive-listing'
import { readFileText, type ExtractorFileSet } from './extractors/extractor-files'
import { mediaTypeForPath } from './extractors/extractor-types'
import { PREFLIGHT_MAX_JSON_BYTES, scanPreflightJson } from './preflight-json'
import { PREFLIGHT_TEXT_RULES, type PreflightCategory } from './preflight-rules'

export const PREFLIGHT_LIMITS = {
  maxBlobBytes: ARTIFACT_LIMITS.maxBlobBytes,
  maxTotalBytes: 200 * 1024 * 1024,
  maxScannedTextBytes: 2 * 1024 * 1024,
  maxFindings: 200
} as const

export type PreflightFinding = {
  readonly category: PreflightCategory
  readonly rule: string
  readonly file: string
  readonly line?: number
  readonly message: string
  /** `block` stops a publish; `warn` is shown and allowed. */
  readonly severity: 'block' | 'warn'
}

export type PreflightReport = {
  readonly ok: boolean
  readonly findings: readonly PreflightFinding[]
  readonly scannedFiles: number
  readonly scannedBytes: number
}

const JSON_MEDIA = new Set([
  'application/json',
  'application/schema+json',
  'application/jsonl',
  'application/x-ndjson'
])

/** The registry scans `text/*` and JSON blobs for script and markup; this mirrors that. */
function isServedAsText(file: string): boolean {
  const mediaType = mediaTypeForPath(file)
  return mediaType.startsWith('text/') || JSON_MEDIA.has(mediaType)
}

/** Text by content, not by name: no NUL byte and valid UTF-8 in the first bytes. Source code,
 *  YAML and shell scripts map to `application/octet-stream` on the wire but still get scanned. */
export function looksLikeText(head: Uint8Array): boolean {
  if (head.includes(0)) {
    return false
  }
  // Why: the head may end inside a multi-byte character, so the last three bytes are not judged.
  const judged = head.byteLength > 3 ? head.subarray(0, head.byteLength - 3) : head
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(judged)
    return true
  } catch {
    return false
  }
}

/** Rule hits in one text, one finding per rule and line. */
export function scanPreflightText(
  text: string,
  file: string,
  options: { readonly html?: boolean; readonly markup?: boolean } = {}
): PreflightFinding[] {
  const html = options.html ?? /\.(?:html?|svg)$/i.test(file)
  const markup = options.markup ?? (html || (options.html === undefined && isServedAsText(file)))
  const applies = (scope: 'markup' | 'html' | undefined): boolean =>
    scope === undefined || (scope === 'markup' ? markup : html)
  const findings: PreflightFinding[] = []
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    for (const rule of PREFLIGHT_TEXT_RULES) {
      if (applies(rule.scope) && rule.pattern.test(line)) {
        findings.push({
          category: rule.category,
          rule: rule.rule,
          file,
          line: index + 1,
          message: rule.message,
          severity: 'block'
        })
      }
    }
  }
  return findings
}

/** Publish metadata (title, summary, tags) passes the same rules as file text. */
export function scanPreflightMetadata(fields: {
  readonly title?: string | null
  readonly summary?: string | null
  readonly tags?: readonly string[] | null
}): PreflightFinding[] {
  return [
    ...(fields.title ? scanPreflightText(fields.title, 'metadata:title', { html: false }) : []),
    ...(fields.summary
      ? scanPreflightText(fields.summary, 'metadata:summary', { html: false })
      : []),
    ...(fields.tags?.length
      ? scanPreflightText(fields.tags.join('\n'), 'metadata:tags', { html: false })
      : [])
  ]
}

function envelopeStrings(envelope: ArtifactEnvelope): string {
  const lens = envelope.lens ?? {}
  return [
    lens.title,
    lens.summary,
    ...envelope.bindings.map((binding) => binding.endpoint),
    ...envelope.capabilities.flatMap((cap) => [cap.id, ...cap.operations.map((op) => op.id)]),
    ...envelope.blobs.map((blob) => blob.logical_path)
  ]
    .filter((value): value is string => typeof value === 'string')
    .join('\n')
}

const ARCHIVE_RULES = {
  path: ['archive-path-traversal', 'An archive entry escapes its folder or uses an absolute path.'],
  link: ['archive-link', 'An archive entry is a symlink or hard link.'],
  special: ['archive-special-file', 'An archive entry is a device, pipe or other special file.'],
  encrypted: ['archive-encrypted', 'An archive entry is encrypted and cannot be checked.'],
  size: ['archive-entry-size', 'An archive entry is too large or inflates past its declared size.']
} as const

function archiveFindings(path: string, listing: ArchiveListing): PreflightFinding[] {
  const findings: PreflightFinding[] = listing.unsafe.map((entry) => ({
    category: 'archive',
    rule: ARCHIVE_RULES[entry.reason][0],
    file: `${path}!${entry.path}`,
    message: ARCHIVE_RULES[entry.reason][1],
    severity: 'block'
  }))
  if (listing.truncated) {
    findings.push({
      category: 'archive',
      rule: 'archive-listing-incomplete',
      file: path,
      message: 'Only part of this archive could be listed, so the rest is unchecked.',
      severity: 'block'
    })
  }
  return findings
}

function sizeFindings(set: ExtractorFileSet): PreflightFinding[] {
  const findings: PreflightFinding[] = []
  if (set.files.length === 0) {
    return findings
  }
  if (set.files.every((file) => file.byteLength === 0)) {
    findings.push({
      category: 'size',
      rule: 'empty-artifact',
      file: set.rootName,
      message: 'Every file is empty.',
      severity: 'block'
    })
  }
  if (set.truncated) {
    findings.push({
      category: 'size',
      rule: 'too-many-files',
      file: set.rootName,
      message: 'The folder holds more files than one artifact can.',
      severity: 'block'
    })
  }
  for (const file of set.files) {
    if (file.byteLength > PREFLIGHT_LIMITS.maxBlobBytes) {
      findings.push({
        category: 'size',
        rule: 'blob-too-large',
        file: file.logicalPath,
        message: 'This file is larger than 25 MB.',
        severity: 'block'
      })
    }
  }
  const total = set.files.reduce((sum, file) => sum + file.byteLength, 0)
  if (total > PREFLIGHT_LIMITS.maxTotalBytes) {
    findings.push({
      category: 'size',
      rule: 'artifact-too-large',
      file: set.rootName,
      message: 'The files add up to more than 200 MB.',
      severity: 'block'
    })
  }
  return findings
}

/** Scans what one extraction will publish. */
export async function scanArtifactPreflight(input: {
  readonly envelope: ArtifactEnvelope
  readonly fileSet: ExtractorFileSet
  readonly archives?: Readonly<Record<string, ArchiveListing>>
  readonly metadata?: Parameters<typeof scanPreflightMetadata>[0]
  /** Files extraction left out (empty, or outside the folder), shown so nothing vanishes silently. */
  readonly omitted?: readonly string[]
}): Promise<PreflightReport> {
  const findings: PreflightFinding[] = [
    ...sizeFindings(input.fileSet),
    ...(input.omitted ?? []).slice(0, 20).map((file): PreflightFinding => ({
      category: 'size',
      rule: 'file-left-out',
      file,
      message: 'This file is empty or has an unsafe name, so it is left out.',
      severity: 'warn'
    })),
    ...scanPreflightText(envelopeStrings(input.envelope), 'manifest', { html: false }),
    ...(input.metadata ? scanPreflightMetadata(input.metadata) : [])
  ]
  let scannedFiles = 0
  let scannedBytes = 0
  for (const file of input.fileSet.files) {
    const archive = input.archives?.[file.logicalPath]
    if (archive) {
      findings.push(...archiveFindings(file.logicalPath, archive))
      continue
    }
    const mediaType = mediaTypeForPath(file.logicalPath)
    if (
      (mediaType === 'application/json' || mediaType === 'application/schema+json') &&
      file.byteLength > PREFLIGHT_MAX_JSON_BYTES
    ) {
      findings.push(...scanPreflightJson('', file.byteLength, file.logicalPath, mediaType))
      continue
    }
    if (!looksLikeText(file.head) || file.byteLength > PREFLIGHT_LIMITS.maxScannedTextBytes) {
      continue
    }
    const text = await readFileText(file, PREFLIGHT_LIMITS.maxScannedTextBytes)
    if (text !== null) {
      scannedFiles += 1
      scannedBytes += file.byteLength
      findings.push(...scanPreflightText(text, file.logicalPath))
      if (JSON_MEDIA.has(mediaType)) {
        findings.push(...scanPreflightJson(text, file.byteLength, file.logicalPath, mediaType))
      }
    }
    if (findings.length >= PREFLIGHT_LIMITS.maxFindings) {
      break
    }
  }
  const capped = findings.slice(0, PREFLIGHT_LIMITS.maxFindings)
  return {
    ok: capped.every((finding) => finding.severity !== 'block'),
    findings: capped,
    scannedFiles,
    scannedBytes
  }
}

export function formatPreflightFindings(findings: readonly PreflightFinding[]): string {
  return findings
    .map((finding) => {
      const where = finding.line ? `${finding.file}:${finding.line}` : finding.file
      return `  - [${finding.category}/${finding.rule}] ${where}: ${finding.message}`
    })
    .join('\n')
}
