import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ALLOWED_EXTENSION_MIME, SCAN_RULES } from './preflight-rules.js'
import type { PreflightFinding, PreflightSnapshotResult } from './types.js'

export { ALLOWED_EXTENSION_MIME } from './preflight-rules.js'

export const DEFAULT_MAX_SNAPSHOT_BYTES = 1024 * 1024

export function detectAllowedMimeType(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase()
  return ALLOWED_EXTENSION_MIME[ext] ?? null
}

export function scanTextContent(
  text: string,
  fileLabel: string,
  options: { contentType?: string } = {}
): PreflightFinding[] {
  const findings: PreflightFinding[] = []
  const isHtml = options.contentType === 'text/html' || /\.(?:html|htm)$/i.test(fileLabel)

  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    for (const rule of SCAN_RULES) {
      if (rule.htmlOnly && !isHtml) {
        continue
      }
      if (rule.pattern.test(line)) {
        findings.push({
          category: rule.category,
          rule: rule.rule,
          file: fileLabel,
          line: i + 1,
          message: rule.message,
          remediation: rule.remediation
        })
      }
    }
  }
  return findings
}

export function scanMetadataForRisks(fields: {
  title?: string
  summary?: string
  tags?: string[]
}): PreflightFinding[] {
  const findings: PreflightFinding[] = []
  if (fields.title) {
    findings.push(...scanTextContent(fields.title, 'metadata:title'))
  }
  if (fields.summary) {
    findings.push(...scanTextContent(fields.summary, 'metadata:summary'))
  }
  if (fields.tags && fields.tags.length > 0) {
    findings.push(...scanTextContent(fields.tags.join('\n'), 'metadata:tags'))
  }
  return findings
}

function collectFilesRecursively(dirPath: string): string[] {
  const results: string[] = []
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue
    }
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(full))
    } else if (entry.isFile()) {
      results.push(full)
    }
  }
  return results.sort()
}

function pickDirectoryEntryFile(dirPath: string, files: string[]): string | null {
  const preferred = ['index.html', 'index.htm', 'index.md', 'README.md', 'readme.md']
  for (const candidate of preferred) {
    const full = path.join(dirPath, candidate)
    if (files.includes(full)) {
      return full
    }
  }
  if (files.length === 1) {
    return files[0] ?? null
  }
  return null
}

export function scanSnapshotPath(
  inputPath: string,
  options: { maxBytes?: number } = {}
): PreflightSnapshotResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SNAPSHOT_BYTES
  const resolved = path.resolve(inputPath)
  if (!fs.existsSync(resolved)) {
    return {
      ok: false,
      findings: [
        {
          category: 'size',
          rule: 'path-not-found',
          file: inputPath,
          message: `Path does not exist: ${inputPath}`,
          remediation: 'Provide an existing file or directory path.'
        }
      ]
    }
  }

  const stat = fs.statSync(resolved)
  const findings: PreflightFinding[] = []
  let entryFile: string

  if (stat.isDirectory()) {
    const files = collectFilesRecursively(resolved)
    if (files.length === 0) {
      return {
        ok: false,
        findings: [
          {
            category: 'size',
            rule: 'empty-directory',
            file: inputPath,
            message: 'Directory contains no publishable files.',
            remediation: 'Add an index.html, index.md, or README.md file to the directory.'
          }
        ]
      }
    }

    for (const file of files) {
      const rel = path.relative(resolved, file)
      const mime = detectAllowedMimeType(file)
      if (!mime) {
        findings.push({
          category: 'mime',
          rule: 'disallowed-mime',
          file: rel,
          message: `Unsupported file type for static snapshot: ${rel}`,
          remediation: 'Allowed extensions are .html, .htm, .md, .markdown, .txt, .json, and .css.'
        })
        continue
      }
      const text = fs.readFileSync(file, 'utf8')
      findings.push(...scanTextContent(text, rel, { contentType: mime }))
    }

    const picked = pickDirectoryEntryFile(resolved, files)
    if (!picked) {
      findings.push({
        category: 'mime',
        rule: 'missing-entrypoint',
        file: inputPath,
        message: 'Could not determine a single snapshot entrypoint in directory.',
        remediation: 'Include index.html, index.md, or README.md, or pass --file <path> directly.'
      })
      return { ok: false, findings }
    }
    entryFile = picked
  } else {
    entryFile = resolved
  }

  const contentType = detectAllowedMimeType(entryFile)
  if (!contentType) {
    findings.push({
      category: 'mime',
      rule: 'disallowed-mime',
      file: path.basename(entryFile),
      message: `Unsupported file extension: ${path.extname(entryFile) || '(none)'}`,
      remediation: 'Allowed extensions are .html, .htm, .md, .markdown, .txt, .json, and .css.'
    })
    return { ok: false, findings }
  }

  const content = fs.readFileSync(entryFile)
  if (content.byteLength === 0) {
    findings.push({
      category: 'size',
      rule: 'empty-file',
      file: path.basename(entryFile),
      message: 'Snapshot file is empty.',
      remediation: 'Add content before publishing.'
    })
  } else if (content.byteLength > maxBytes) {
    findings.push({
      category: 'size',
      rule: 'snapshot-too-large',
      file: path.basename(entryFile),
      message: `Snapshot size (${content.byteLength} bytes) exceeds limit (${maxBytes} bytes).`,
      remediation: 'Reduce file size below the tier limit before uploading.'
    })
  }

  if (!stat.isDirectory()) {
    findings.push(
      ...scanTextContent(content.toString('utf8'), path.basename(entryFile), {
        contentType
      })
    )
  }

  const sha256 = crypto.createHash('sha256').update(content).digest('hex')

  return {
    ok: findings.length === 0,
    findings,
    entryFile,
    contentType,
    byteSize: content.byteLength,
    sha256,
    content
  }
}

export function formatPreflightFindings(findings: readonly PreflightFinding[]): string {
  return findings
    .map((f) => {
      const loc = f.line ? `${f.file}:${f.line}` : f.file
      return `  - [${f.category}/${f.rule}] ${loc}: ${f.message}\n    Fix: ${f.remediation}`
    })
    .join('\n')
}
