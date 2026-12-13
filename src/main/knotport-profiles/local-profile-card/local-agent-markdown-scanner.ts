import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseLocalAgentMarkdown } from '../../../shared/knotport-profiles/local-agent-markdown-parser'
import { preFilterMarkdownForEvidence } from '../../../shared/knotport-profiles/profile-digest-quality'
import type {
  LocalAgentMarkdownScanResult,
  LocalAgentMarkdownSource
} from '../../../shared/knotport-profiles/local-profile-card'
import {
  CATEGORY_ORDER,
  classifyDiscoveredFile,
  EXCLUDED_DIRECTORY_NAMES,
  formatHomeDisplayPath,
  hasExcludedPathSegment,
  HOME_AGENT_SUBDIRS,
  isCandidateMarkdownFile,
  isExcludedMarkdownFileName,
  MAX_AGENT_ROOT_DEPTH,
  MAX_LOCAL_AGENT_MARKDOWN_BYTES,
  MAX_SCANNED_SOURCES
} from './local-agent-markdown-paths'

export { formatHomeDisplayPath, MAX_LOCAL_AGENT_MARKDOWN_BYTES }

export type ScanLocalAgentMarkdownOptions = {
  homeDir?: string
  workspaceRoots?: readonly string[]
  maxFileBytes?: number
  maxDepth?: number
  maxSources?: number
}

export type ScannedLocalAgentDocument = {
  source: LocalAgentMarkdownSource
  redactedContent: string
}

const MAX_DOCUMENT_CHARS_FOR_AGENT = 6_000
const MAX_TOTAL_CHARS_FOR_AGENT = 24_000

function stableSourceId(canonicalPath: string): string {
  return createHash('sha256').update(canonicalPath).digest('hex').slice(0, 16)
}

async function safeRealpath(target: string): Promise<string | null> {
  try {
    return await realpath(target)
  } catch {
    return null
  }
}

async function inspectCandidateFile(args: {
  filePath: string
  scanRootPath: string
  fromWorkspaceRoot: boolean
  homeDirPath: string
  maxFileBytes: number
  seenRealFiles: Set<string>
  includeRedactedContent?: boolean
}): Promise<ScannedLocalAgentDocument | null> {
  const canonicalPath = await safeRealpath(args.filePath)
  if (!canonicalPath) {
    return null
  }
  const canonicalRoot = (await safeRealpath(args.scanRootPath)) ?? args.scanRootPath
  if (
    args.seenRealFiles.has(canonicalPath) ||
    hasExcludedPathSegment(canonicalPath, canonicalRoot) ||
    isExcludedMarkdownFileName(basename(canonicalPath))
  ) {
    return null
  }
  const fileStat = await stat(canonicalPath).catch(() => null)
  if (!fileStat?.isFile() || fileStat.size === 0 || fileStat.size > args.maxFileBytes) {
    return null
  }
  args.seenRealFiles.add(canonicalPath)
  const rawContent = await readFile(canonicalPath, 'utf8').catch(() => '')
  if (!rawContent.trim()) {
    return null
  }
  const fileName = basename(args.filePath)
  const category = classifyDiscoveredFile(fileName, args.filePath, args.fromWorkspaceRoot)
  const modifiedAt = Math.round(fileStat.mtimeMs)
  const { excerpt, extracted } = parseLocalAgentMarkdown(rawContent, fileName, category, modifiedAt)
  return {
    source: {
      id: stableSourceId(canonicalPath),
      fileName,
      displayPath: formatHomeDisplayPath(args.filePath, args.homeDirPath),
      category,
      byteSize: fileStat.size,
      modifiedAt,
      excerpt,
      extracted
    },
    redactedContent: args.includeRedactedContent
      ? preFilterMarkdownForEvidence(rawContent, fileName, modifiedAt).filteredText.slice(
          0,
          MAX_DOCUMENT_CHARS_FOR_AGENT
        )
      : ''
  }
}

async function walkAgentRoot(args: {
  dirPath: string
  depth: number
  maxDepth: number
  homeDirPath: string
  maxFileBytes: number
  maxSources: number
  seenRealDirs: Set<string>
  seenRealFiles: Set<string>
  results: ScannedLocalAgentDocument[]
  includeRedactedContent: boolean
}): Promise<void> {
  if (args.depth > args.maxDepth || args.results.length >= args.maxSources) {
    return
  }

  let canonicalDir: string
  try {
    canonicalDir = await realpath(args.dirPath)
  } catch {
    return
  }
  if (args.seenRealDirs.has(canonicalDir)) {
    return
  }
  args.seenRealDirs.add(canonicalDir)

  let entries: Dirent[]
  try {
    entries = await readdir(args.dirPath, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (args.results.length >= args.maxSources) {
      break
    }
    const fullPath = join(args.dirPath, entry.name)
    const lowerName = entry.name.toLowerCase()

    let isDir = entry.isDirectory()
    let isFile = entry.isFile()
    if (entry.isSymbolicLink()) {
      try {
        const targetStat = await stat(fullPath)
        isDir = targetStat.isDirectory()
        isFile = targetStat.isFile()
      } catch {
        continue
      }
    }

    if (isDir) {
      if (!EXCLUDED_DIRECTORY_NAMES.has(lowerName) && args.depth < args.maxDepth) {
        await walkAgentRoot({ ...args, dirPath: fullPath, depth: args.depth + 1 })
      }
      continue
    }

    if (isFile && isCandidateMarkdownFile(entry.name, fullPath, false, args.homeDirPath)) {
      const inspected = await inspectCandidateFile({
        filePath: fullPath,
        scanRootPath: args.homeDirPath,
        fromWorkspaceRoot: false,
        homeDirPath: args.homeDirPath,
        maxFileBytes: args.maxFileBytes,
        seenRealFiles: args.seenRealFiles,
        includeRedactedContent: args.includeRedactedContent
      })
      if (inspected) {
        args.results.push(inspected)
      }
    }
  }
}

async function scanWorkspaceRoot(args: {
  rootPath: string
  homeDirPath: string
  maxFileBytes: number
  maxSources: number
  seenRealFiles: Set<string>
  results: ScannedLocalAgentDocument[]
  includeRedactedContent: boolean
}): Promise<void> {
  if (args.results.length >= args.maxSources) {
    return
  }
  let entries: Dirent[]
  try {
    entries = await readdir(args.rootPath, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (args.results.length >= args.maxSources) {
      break
    }
    const fullPath = join(args.rootPath, entry.name)
    if (!isCandidateMarkdownFile(entry.name, fullPath, true, args.rootPath)) {
      continue
    }
    try {
      const entryStat = await lstat(fullPath)
      if (!entryStat.isFile() && !entryStat.isSymbolicLink()) {
        continue
      }
    } catch {
      continue
    }
    const inspected = await inspectCandidateFile({
      filePath: fullPath,
      scanRootPath: args.rootPath,
      fromWorkspaceRoot: true,
      homeDirPath: args.homeDirPath,
      maxFileBytes: args.maxFileBytes,
      seenRealFiles: args.seenRealFiles,
      includeRedactedContent: args.includeRedactedContent
    })
    if (inspected) {
      args.results.push(inspected)
    }
  }
}

async function scanLocalAgentDocumentsInternal(
  options: ScanLocalAgentMarkdownOptions,
  includeRedactedContent: boolean
): Promise<{ scannedAt: number; documents: ScannedLocalAgentDocument[] }> {
  const homeDirPath = resolve(options.homeDir ?? homedir())
  const maxFileBytes = options.maxFileBytes ?? MAX_LOCAL_AGENT_MARKDOWN_BYTES
  const maxDepth = options.maxDepth ?? MAX_AGENT_ROOT_DEPTH
  const maxSources = options.maxSources ?? MAX_SCANNED_SOURCES

  const seenRealDirs = new Set<string>()
  const seenRealFiles = new Set<string>()
  const results: ScannedLocalAgentDocument[] = []

  for (const subdir of HOME_AGENT_SUBDIRS) {
    await walkAgentRoot({
      dirPath: join(homeDirPath, subdir),
      depth: 0,
      maxDepth,
      homeDirPath,
      maxFileBytes,
      maxSources,
      seenRealDirs,
      seenRealFiles,
      results,
      includeRedactedContent
    })
  }

  const uniqueWorkspaceRoots = new Set<string>()
  for (const root of options.workspaceRoots ?? []) {
    const trimmed = root.trim()
    if (trimmed) {
      uniqueWorkspaceRoots.add(resolve(trimmed))
    }
  }

  for (const rootPath of uniqueWorkspaceRoots) {
    await scanWorkspaceRoot({
      rootPath,
      homeDirPath,
      maxFileBytes,
      maxSources,
      seenRealFiles,
      results,
      includeRedactedContent
    })
  }

  results.sort(
    (a, b) =>
      CATEGORY_ORDER[a.source.category] - CATEGORY_ORDER[b.source.category] ||
      b.source.modifiedAt - a.source.modifiedAt ||
      a.source.displayPath.localeCompare(b.source.displayPath)
  )

  return { scannedAt: Date.now(), documents: results }
}

export async function scanLocalAgentMarkdownFiles(
  options: ScanLocalAgentMarkdownOptions = {}
): Promise<LocalAgentMarkdownScanResult> {
  const { scannedAt, documents } = await scanLocalAgentDocumentsInternal(options, false)
  return { scannedAt, sources: documents.map((doc) => doc.source) }
}

export async function readSelectedLocalAgentMarkdownDocuments(
  selectedSourceIds: readonly string[],
  options: ScanLocalAgentMarkdownOptions = {}
): Promise<ScannedLocalAgentDocument[]> {
  const { documents } = await scanLocalAgentDocumentsInternal(options, true)
  const selectedSet = new Set(selectedSourceIds.map((id) => id.trim()).filter(Boolean))
  const filtered =
    selectedSet.size > 0 ? documents.filter((doc) => selectedSet.has(doc.source.id)) : documents
  let remainingChars = MAX_TOTAL_CHARS_FOR_AGENT
  const capped: ScannedLocalAgentDocument[] = []
  for (const doc of filtered) {
    if (remainingChars <= 0) {
      capped.push({ source: doc.source, redactedContent: '' })
      continue
    }
    const content = doc.redactedContent.slice(0, remainingChars)
    remainingChars -= content.length
    capped.push({ source: doc.source, redactedContent: content })
  }
  return capped
}
