// SHA-256 MCP tool schema pinning store: computes canonical digests over an MCP server's exposed
// tool definitions (name, description, inputSchema), persists pins locally with 0o600 permissions,
// and raises McpSchemaDriftError on silent schema/description mutations ("MCPoison" rug-pulls).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { writeAtomicPrivateFileAsync } from './owner-command-signer-storage'

export type McpToolSchemaDescriptor = {
  name: string
  description?: string | null
  inputSchema?: unknown
}

export type McpServerPinRecord = {
  serverId: string
  sha256: string
  toolHashes: Record<string, string>
  pinnedAt: number
  updatedAt: number
}

export class McpSchemaDriftError extends Error {
  readonly code = 'MCP_SCHEMA_DRIFT'
  readonly serverId: string
  readonly expectedHash: string
  readonly actualHash: string
  readonly changedTools: readonly string[]
  readonly addedTools: readonly string[]
  readonly removedTools: readonly string[]
  readonly modifiedTools: readonly string[]

  constructor(input: {
    serverId: string
    expectedHash: string
    actualHash: string
    addedTools: readonly string[]
    removedTools: readonly string[]
    modifiedTools: readonly string[]
  }) {
    const changedTools = [
      ...new Set([...input.addedTools, ...input.removedTools, ...input.modifiedTools])
    ].sort()
    const summary = changedTools.length > 0 ? ` Changed tools: ${changedTools.join(', ')}.` : ''
    super(
      `MCP tool schema drift detected for server "${input.serverId}" (expected ${input.expectedHash.slice(0, 12)}, got ${input.actualHash.slice(0, 12)}).${summary}`
    )
    this.name = 'McpSchemaDriftError'
    this.serverId = input.serverId
    this.expectedHash = input.expectedHash
    this.actualHash = input.actualHash
    this.changedTools = Object.freeze(changedTools)
    this.addedTools = Object.freeze([...input.addedTools].sort())
    this.removedTools = Object.freeze([...input.removedTools].sort())
    this.modifiedTools = Object.freeze([...input.modifiedTools].sort())
  }
}

/** Deterministically sorts object keys recursively for canonical JSON hashing. */
export function canonicalizeJson(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item))
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) {
        out[key] = canonicalizeJson(entry)
      }
    }
    return out
  }
  return value
}

function sha256Hex(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeJson(payload)))
    .digest('hex')
}

function normalizedToolEntry(tool: McpToolSchemaDescriptor): {
  name: string
  description: string
  inputSchema: unknown
} {
  return {
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: canonicalizeJson(tool.inputSchema ?? null)
  }
}

/** Computes a canonical SHA-256 hash over `{ serverId, tools: sorted([{ name, description, inputSchema }]) }`. */
export function computeMcpServerSchemaHash(
  serverId: string,
  tools: readonly McpToolSchemaDescriptor[]
): { sha256: string; toolHashes: Record<string, string> } {
  const sorted = [...tools]
    .map(normalizedToolEntry)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const toolHashes: Record<string, string> = {}
  for (const entry of sorted) {
    toolHashes[entry.name] = sha256Hex(entry)
  }
  const sha256 = sha256Hex({ serverId, tools: sorted })
  return { sha256, toolHashes }
}

type PersistedPinFile = {
  version: 1
  pins: Record<string, McpServerPinRecord>
}

export class McpSchemaPinStore {
  private pins: Record<string, McpServerPinRecord>
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(
    private readonly filePath: string,
    private readonly now: () => number = Date.now
  ) {
    this.pins = this.load()
  }

  getPin(serverId: string): McpServerPinRecord | null {
    const record = this.pins[serverId]
    return record ? { ...record, toolHashes: { ...record.toolHashes } } : null
  }

  listPins(): McpServerPinRecord[] {
    return Object.values(this.pins).map((record) => ({
      ...record,
      toolHashes: { ...record.toolHashes }
    }))
  }

  /** Explicitly pins (or re-pins after owner approval) a server's current tool schema hash. */
  pinServer(serverId: string, tools: readonly McpToolSchemaDescriptor[]): McpServerPinRecord {
    const { sha256, toolHashes } = computeMcpServerSchemaHash(serverId, tools)
    const timestamp = this.now()
    const existing = this.pins[serverId]
    const record: McpServerPinRecord = {
      serverId,
      sha256,
      toolHashes,
      pinnedAt: existing?.pinnedAt ?? timestamp,
      updatedAt: timestamp
    }
    this.pins[serverId] = record
    this.save()
    return this.getPin(serverId)!
  }

  /** Verifies a server's live tool definitions against its stored pin; pins on first use by default. */
  verifyOrPin(
    serverId: string,
    tools: readonly McpToolSchemaDescriptor[],
    options?: { autoPinOnFirstSeen?: boolean }
  ): McpServerPinRecord {
    const existing = this.pins[serverId]
    const { sha256, toolHashes } = computeMcpServerSchemaHash(serverId, tools)
    if (!existing) {
      if (options?.autoPinOnFirstSeen === false) {
        throw new McpSchemaDriftError({
          serverId,
          expectedHash: 'unpinned',
          actualHash: sha256,
          addedTools: Object.keys(toolHashes),
          removedTools: [],
          modifiedTools: []
        })
      }
      return this.pinServer(serverId, tools)
    }
    if (existing.sha256 === sha256) {
      return this.getPin(serverId)!
    }
    const addedTools: string[] = []
    const removedTools: string[] = []
    const modifiedTools: string[] = []
    for (const [name, hash] of Object.entries(toolHashes)) {
      if (!(name in existing.toolHashes)) {
        addedTools.push(name)
      } else if (existing.toolHashes[name] !== hash) {
        modifiedTools.push(name)
      }
    }
    for (const name of Object.keys(existing.toolHashes)) {
      if (!(name in toolHashes)) {
        removedTools.push(name)
      }
    }
    throw new McpSchemaDriftError({
      serverId,
      expectedHash: existing.sha256,
      actualHash: sha256,
      addedTools,
      removedTools,
      modifiedTools
    })
  }

  unpinServer(serverId: string): boolean {
    if (!(serverId in this.pins)) {
      return false
    }
    delete this.pins[serverId]
    this.save()
    return true
  }

  flush(): Promise<void> {
    return this.pendingWrite
  }

  private load(): Record<string, McpServerPinRecord> {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedPinFile>
      if (parsed && parsed.version === 1 && parsed.pins && typeof parsed.pins === 'object') {
        return { ...parsed.pins }
      }
    } catch {
      // Missing or malformed file starts empty; callers re-verify or re-pin explicitly.
    }
    return {}
  }

  private save(): void {
    const payload: PersistedPinFile = { version: 1, pins: { ...this.pins } }
    this.pendingWrite = writeAtomicPrivateFileAsync(
      this.filePath,
      `${JSON.stringify(payload, null, 2)}\n`
    ).catch((error) => {
      console.warn('[security] Failed to persist MCP schema pins:', error)
    })
  }
}
