// Preflight for publishing a local site, folder, file or pasted text as a hosted listing (the
// `ucp.resources.publish` path). Its title, summary and tags go to the cloud, so they are scanned
// like any upload; its files stay on this machine and are served by it, so credentials and private
// paths in them still block while script and markup findings only warn. A database or DSN is left
// alone: its rows are read through the store adapter, never served as files.
import { collectExtractorFiles, readFileText } from './extractors/extractor-files'
import {
  looksLikeText,
  PREFLIGHT_LIMITS,
  scanPreflightMetadata,
  scanPreflightText,
  type PreflightFinding,
  type PreflightReport
} from './preflight-scanner'

const DSN = /^[a-z][a-z0-9+.-]*:\/\//i
const DATABASE_FILE = /\.(?:sqlite3?|db)$/i

/** This machine serves these files itself, so markup findings are shown, not enforced. */
function servedLocally(findings: readonly PreflightFinding[]): PreflightFinding[] {
  return findings.map((finding) =>
    finding.category === 'unsafe_html' ? { ...finding, severity: 'warn' } : finding
  )
}

async function fileFindings(path: string): Promise<{
  findings: PreflightFinding[]
  scannedFiles: number
  scannedBytes: number
}> {
  let set: Awaited<ReturnType<typeof collectExtractorFiles>>
  try {
    set = await collectExtractorFiles(path)
  } catch {
    // A missing path fails the publish itself with its own message.
    return { findings: [], scannedFiles: 0, scannedBytes: 0 }
  }
  const findings: PreflightFinding[] = []
  let scannedFiles = 0
  let scannedBytes = 0
  for (const file of set.files) {
    if (!looksLikeText(file.head) || file.byteLength > PREFLIGHT_LIMITS.maxScannedTextBytes) {
      continue
    }
    const text = await readFileText(file, PREFLIGHT_LIMITS.maxScannedTextBytes)
    if (text === null) {
      continue
    }
    scannedFiles += 1
    scannedBytes += file.byteLength
    findings.push(...servedLocally(scanPreflightText(text, file.logicalPath)))
    if (findings.length >= PREFLIGHT_LIMITS.maxFindings) {
      break
    }
  }
  return { findings, scannedFiles, scannedBytes }
}

export async function scanLocalPublishPreflight(input: {
  readonly title?: string | null
  readonly summary?: string | null
  readonly tags?: readonly string[] | null
  readonly localPathOrDsn?: string | null
  /** Pasted content, scanned before it is staged as a file. */
  readonly inlineContent?: string | null
}): Promise<PreflightReport> {
  const metadata = scanPreflightMetadata({
    title: input.title,
    summary: input.summary,
    tags: input.tags ? [...input.tags] : []
  })
  const path = input.localPathOrDsn?.trim()
  const files =
    path && !DSN.test(path) && !DATABASE_FILE.test(path)
      ? await fileFindings(path)
      : { findings: [], scannedFiles: 0, scannedBytes: 0 }
  const inline = input.inlineContent
    ? servedLocally(scanPreflightText(input.inlineContent, 'content.md'))
    : []
  const findings = [...metadata, ...inline, ...files.findings].slice(
    0,
    PREFLIGHT_LIMITS.maxFindings
  )
  return {
    ok: findings.every((finding) => finding.severity !== 'block'),
    findings,
    scannedFiles: files.scannedFiles,
    scannedBytes: files.scannedBytes
  }
}
