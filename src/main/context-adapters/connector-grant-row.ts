import { z } from 'zod'
import { normalizeAllowedGitHubRepos } from '../../shared/context-adapters/permission-policy'
import {
  BOT_CONNECTOR_PERMISSION_MODES,
  CONNECTOR_GRANT_ORIGINS,
  CONNECTOR_PRINCIPAL_TYPES,
  type BotConnectorPermissionMode,
  type ConnectorGrantOrigin,
  type ConnectorGrantScope,
  type ConnectorPrincipalType,
  type ContextConnectorId
} from '../../shared/context-adapters/types'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { parseJsonStringArray } from './context-index-schema'

/** A folder the owner picked on this Mac. Its path never leaves the host's own process. */
export type GrantedFolder = { id: string; name: string; path: string; pin: string }

export type StoredGrantScope = ConnectorGrantScope & {
  /** What turning Google off replaced, so turning it on again restores a Read-only bot as Read-only. */
  resumeMode?: BotConnectorPermissionMode
  folders?: readonly GrantedFolder[]
}

export type ConnectorGrant = {
  /** The bot's id, or `external_client:<id>`, so no two kinds of principal can share a row. */
  principalKey: string
  principalType: ConnectorPrincipalType
  connectorId: ContextConnectorId
  mode: BotConnectorPermissionMode
  allowedRepos?: readonly string[]
  scope: StoredGrantScope
  origin: ConnectorGrantOrigin
  updatedAt: number
}

const ScopeSchema = lazyZodSchema(() =>
  z.object({
    accounts: z.array(z.string()).optional(),
    mcpServers: z.array(z.string()).optional(),
    mcpServersOff: z.array(z.string()).optional(),
    allRepos: z.literal(true).optional(),
    yieldedTo: z.string().optional(),
    resumeMode: z.enum(BOT_CONNECTOR_PERMISSION_MODES).optional(),
    folders: z
      .array(z.object({ id: z.string(), name: z.string(), path: z.string(), pin: z.string() }))
      .optional()
  })
)

const GrantRowSchema = lazyZodSchema(() =>
  z.object({
    bot_id: z.string(),
    connector_id: z.string(),
    mode: z.enum(BOT_CONNECTOR_PERMISSION_MODES),
    allowed_repos_json: z.string().nullable(),
    updated_at: z.number(),
    principal_type: z.enum(CONNECTOR_PRINCIPAL_TYPES),
    scope_json: z.string().nullable(),
    origin: z.enum(CONNECTOR_GRANT_ORIGINS)
  })
)

/** Null when a stored scope can't be read: the row must then grant nothing, never everything. */
function parseScope(raw: string | null): StoredGrantScope | null {
  if (raw === null) {
    return {}
  }
  try {
    const parsed = ScopeSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function toGrant(raw: unknown): ConnectorGrant | null {
  const parsed = GrantRowSchema.safeParse(raw)
  if (!parsed.success) {
    return null
  }
  const row = parsed.data
  const scope = parseScope(row.scope_json)
  return {
    principalKey: row.bot_id,
    principalType: row.principal_type,
    connectorId: row.connector_id,
    mode: scope === null ? 'off' : row.mode,
    ...(row.allowed_repos_json !== null
      ? { allowedRepos: normalizeAllowedGitHubRepos(parseJsonStringArray(row.allowed_repos_json)) }
      : {}),
    scope: scope ?? {},
    origin: row.origin,
    updatedAt: row.updated_at
  }
}
