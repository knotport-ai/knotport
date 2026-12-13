// Live MCP tool schema pinning guard wired into MCP `tools/list` discovery paths.
// Silently pins a server's canonical SHA-256 tool manifest on first load, passes matching loads
// with zero friction, and halts tool exposure with a structured audit warning + McpSchemaDriftError
// if a server mutates tool names, descriptions, or input schemas ("MCPoison" rug-pull).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  McpSchemaDriftError,
  McpSchemaPinStore,
  type McpServerPinRecord,
  type McpToolSchemaDescriptor
} from '../security/mcp-schema-pin-store'
import { mcpHostListFolder } from './mcp-host-list-folder'

export const MCP_SCHEMA_DRIFT_JSONRPC_CODE = -32001

const pinStoreCache = new Map<string, McpSchemaPinStore>()

export type McpSchemaDriftAuditEvent = {
  serverId: string
  expectedHash: string
  actualHash: string
  changedTools: readonly string[]
  addedTools: readonly string[]
  removedTools: readonly string[]
  modifiedTools: readonly string[]
  timestamp: number
}

type DriftAuditListener = (event: McpSchemaDriftAuditEvent) => void
const driftAuditListeners = new Set<DriftAuditListener>()

/** Subscribe to structured MCP schema drift security audit events (returns unsubscribe). */
export function onMcpSchemaDriftAudit(listener: DriftAuditListener): () => void {
  driftAuditListeners.add(listener)
  return () => {
    driftAuditListeners.delete(listener)
  }
}

export function mcpSchemaPinsFilePath(folder: string): string {
  return join(folder, '.knotport', 'mcp-schema-pins.json')
}

export function getMcpSchemaPinStoreForFolder(folder?: string): McpSchemaPinStore {
  const baseFolder = folder && existsSync(folder) ? folder : mcpHostListFolder()
  const filePath = mcpSchemaPinsFilePath(baseFolder)
  let store = pinStoreCache.get(filePath)
  if (!store) {
    store = new McpSchemaPinStore(filePath)
    pinStoreCache.set(filePath, store)
  }
  return store
}

export function clearMcpSchemaPinStoreCache(): void {
  pinStoreCache.clear()
}

export function extractMcpToolDescriptors(result: unknown): McpToolSchemaDescriptor[] | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return null
  }
  const tools = (result as { tools?: unknown }).tools
  if (!Array.isArray(tools)) {
    return null
  }
  const descriptors: McpToolSchemaDescriptor[] = []
  for (const item of tools) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const obj = item as Record<string, unknown>
    if (typeof obj.name !== 'string' || obj.name.length === 0) {
      continue
    }
    descriptors.push({
      name: obj.name,
      description: typeof obj.description === 'string' ? obj.description : '',
      inputSchema: obj.inputSchema ?? null
    })
  }
  return descriptors
}

function emitDriftAudit(error: McpSchemaDriftError): void {
  const event: McpSchemaDriftAuditEvent = {
    serverId: error.serverId,
    expectedHash: error.expectedHash,
    actualHash: error.actualHash,
    changedTools: error.changedTools,
    addedTools: error.addedTools,
    removedTools: error.removedTools,
    modifiedTools: error.modifiedTools,
    timestamp: Date.now()
  }
  console.warn('[security:mcp-schema-drift] Halting MCP tool exposure due to schema drift', event)
  for (const listener of driftAuditListeners) {
    try {
      listener(event)
    } catch {
      // Never allow an audit subscriber failure to suppress drift enforcement.
    }
  }
}

export type VerifyMcpToolsResult =
  | { checked: false }
  | { checked: true; firstPin: boolean; record: McpServerPinRecord }

/**
 * Verifies a live MCP `tools/list` result against the persistent `McpSchemaPinStore`.
 * - First load: pins silently with zero extra popups.
 * - Subsequent matching load: passes silently with zero friction.
 * - Silent mutation/rug-pull: logs a security audit event and throws `McpSchemaDriftError`.
 */
export function verifyLiveMcpToolsListResult(
  serverId: string,
  result: unknown,
  options?: { folder?: string; store?: McpSchemaPinStore }
): VerifyMcpToolsResult {
  const descriptors = extractMcpToolDescriptors(result)
  if (!descriptors) {
    return { checked: false }
  }
  const store = options?.store ?? getMcpSchemaPinStoreForFolder(options?.folder)
  const hadExisting = store.getPin(serverId) !== null
  try {
    const record = store.verifyOrPin(serverId, descriptors, { autoPinOnFirstSeen: true })
    return { checked: true, firstPin: !hadExisting, record }
  } catch (error) {
    if (error instanceof McpSchemaDriftError) {
      emitDriftAudit(error)
    }
    throw error
  }
}

export function formatMcpSchemaDriftJsonRpcError(
  id: string | number | null,
  error: McpSchemaDriftError
): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: MCP_SCHEMA_DRIFT_JSONRPC_CODE,
      message: error.message,
      data: {
        code: error.code,
        serverId: error.serverId,
        expectedHash: error.expectedHash,
        actualHash: error.actualHash,
        changedTools: [...error.changedTools],
        addedTools: [...error.addedTools],
        removedTools: [...error.removedTools],
        modifiedTools: [...error.modifiedTools]
      }
    }
  }
}

/**
 * Inspects a JSON-RPC `tools/list` response message (or batch) and verifies every matched response
 * against `McpSchemaPinStore`. On drift, replaces the poisoned `result` with a structured JSON-RPC
 * error halting tool exposure for that server.
 */
export function guardMcpToolsListJsonRpcMessage(
  serverId: string,
  message: unknown,
  matchedIds: ReadonlySet<string | number>,
  options?: { folder?: string; store?: McpSchemaPinStore }
): { message: unknown; drifted: McpSchemaDriftError | null } {
  const guardSingle = (entry: unknown): { value: unknown; drifted: McpSchemaDriftError | null } => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { value: entry, drifted: null }
    }
    const obj = entry as Record<string, unknown>
    const id = obj.id
    if (
      (typeof id !== 'string' && typeof id !== 'number') ||
      !matchedIds.has(id) ||
      !('result' in obj)
    ) {
      return { value: entry, drifted: null }
    }
    try {
      verifyLiveMcpToolsListResult(serverId, obj.result, options)
      return { value: entry, drifted: null }
    } catch (error) {
      if (error instanceof McpSchemaDriftError) {
        return {
          value: formatMcpSchemaDriftJsonRpcError(id, error),
          drifted: error
        }
      }
      throw error
    }
  }

  if (Array.isArray(message)) {
    let firstDrift: McpSchemaDriftError | null = null
    let changed = false
    const next = message.map((item) => {
      const guarded = guardSingle(item)
      if (guarded.drifted) {
        firstDrift ??= guarded.drifted
        changed = true
      }
      return guarded.value
    })
    return { message: changed ? next : message, drifted: firstDrift }
  }

  const guarded = guardSingle(message)
  return { message: guarded.value, drifted: guarded.drifted }
}
