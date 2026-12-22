import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  BOT_CONNECTOR_PERMISSION_MODES,
  CONTEXT_CONNECT_MODES,
  CONTEXT_DISCONNECT_SCOPES
} from '../context-adapters/types'
import { OptionalString } from './rpc-param-primitives'

const BoundedId = (max: number) => z.string().trim().min(1).max(max)

export const ContextAdaptersListConnectionsParams = lazyZodSchema(() => z.object({}))

export const ContextAdaptersConnectConnectorParams = lazyZodSchema(() =>
  z.object({
    connectorId: BoundedId(64),
    mode: z.enum(CONTEXT_CONNECT_MODES).optional(),
    accessToken: z.string().trim().min(1).max(4096).optional(),
    refreshToken: z.string().trim().min(1).max(4096).optional(),
    accountId: BoundedId(256).optional(),
    accountLabel: BoundedId(256).optional(),
    nodePath: z.string().trim().min(1).max(1024).optional(),
    profileId: BoundedId(128).optional(),
    skipInitialSync: z.boolean().optional()
  })
)

export const ContextAdaptersGetBotPermissionsParams = lazyZodSchema(() =>
  z.object({
    botId: BoundedId(128)
  })
)

export const ContextAdaptersSetBotPermissionParams = lazyZodSchema(() =>
  z.object({
    botId: BoundedId(128),
    connectorId: BoundedId(64),
    mode: z.enum(BOT_CONNECTOR_PERMISSION_MODES),
    allowedRepos: z.array(z.string().trim().min(3).max(200)).max(200).optional()
  })
)

export const ContextAdaptersSyncConnectorParams = lazyZodSchema(() =>
  z.object({
    connectorId: BoundedId(64),
    accountId: BoundedId(256)
  })
)

export const ContextAdaptersDisconnectConnectorParams = lazyZodSchema(() =>
  z.object({
    connectorId: BoundedId(64),
    accountId: BoundedId(256),
    /** Required for an account the computer itself is signed in to. */
    scope: z.enum(CONTEXT_DISCONNECT_SCOPES).optional()
  })
)

export const ContextAdaptersSearchParams = lazyZodSchema(() =>
  z.object({
    query: z.string().max(512).default(''),
    connectorIds: z.array(BoundedId(64)).max(16).optional(),
    accountId: OptionalString,
    kind: z
      .enum([
        'email',
        'calendar_event',
        'document',
        'issue',
        'pull_request',
        'comment',
        'message',
        'chat_message',
        'memory_entry',
        'file'
      ])
      .optional(),
    after: z.number().int().optional(),
    before: z.number().int().optional(),
    limit: z.number().int().min(1).max(100).optional()
  })
)

export const ContextAdaptersListPendingApprovalsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString
  })
)

export const ContextAdaptersApproveWriteRequestParams = lazyZodSchema(() =>
  z.object({
    requestId: BoundedId(128),
    version: z.number().int().positive().optional()
  })
)

export const ContextAdaptersRejectWriteRequestParams = lazyZodSchema(() =>
  z.object({
    requestId: BoundedId(128),
    version: z.number().int().positive().optional(),
    reason: z.string().trim().max(512).optional()
  })
)

export const ContextAdaptersListAuditLogsParams = lazyZodSchema(() =>
  z.object({
    botId: OptionalString,
    limit: z.number().int().min(1).max(500).optional()
  })
)
