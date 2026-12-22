import * as z from 'zod'
import { BOT_CONNECTOR_PERMISSION_MODES } from '../context-adapters/types'
import { EXTERNAL_CLIENT_TRANSPORTS } from '../mcp-hub/hub-clients'
import { HUB_APPROVAL_WAIT_MAX_MS } from '../mcp-hub/hub-defaults'
import { HUB_TOOL_GROUPS } from '../mcp-hub/hub-tool-groups'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const clientToken = lazyZodSchema(() => z.string().min(1).max(512))
/** Where the agent runs, whose own MCP config may already serve a group. */
const cwd = lazyZodSchema(() => z.string().max(4_096).optional())
const waitMs = lazyZodSchema(() => z.number().int().min(0).max(HUB_APPROVAL_WAIT_MAX_MS).optional())

export const McpHubListToolsParams = lazyZodSchema(() => z.object({ clientToken, cwd }))

export const McpHubCallToolParams = lazyZodSchema(() =>
  z.object({
    clientToken,
    name: z.string().min(1).max(256),
    arguments: z.record(z.string(), z.unknown()).optional(),
    waitMs,
    cwd
  })
)

export const McpHubApprovalStatusParams = lazyZodSchema(() =>
  z.object({ clientToken, approvalId: z.string().min(1).max(200), waitMs })
)

const group = lazyZodSchema(() => z.enum(HUB_TOOL_GROUPS))
/** A client's id, or the agent when it is attached once. */
const client = lazyZodSchema(() => z.string().min(1).max(200))
/** The owner said yes to a change that lets an agent act without asking each time. */
const confirmed = lazyZodSchema(() => z.boolean().optional())

export const McpHubClientsListParams = lazyZodSchema(() => z.object({}))

export const McpHubClientsAttachParams = lazyZodSchema(() =>
  z.object({
    agent: z.string().min(1).max(64),
    transport: z.enum(EXTERNAL_CLIENT_TRANSPORTS).default('stdio'),
    /** The repo whose shared MCP file gets the entry; absent for the agent's own user file. */
    projectPath: z.string().min(1).max(4_096).optional(),
    label: z.string().trim().min(1).max(80).optional(),
    manage: z.array(group).max(HUB_TOOL_GROUPS.length).optional(),
    dryRun: z.boolean().optional(),
    rotate: z.boolean().optional()
  })
)

export const McpHubClientsDetachParams = lazyZodSchema(() =>
  z.object({ client, keepGrants: z.boolean().optional(), force: z.boolean().optional() })
)

export const McpHubClientsSetGrantParams = lazyZodSchema(() =>
  z.object({
    client,
    group,
    mode: z.enum(BOT_CONNECTOR_PERMISSION_MODES),
    allowedRepos: z.array(z.string().min(1).max(200)).max(500).optional(),
    accounts: z.array(z.string().min(1).max(320)).max(50).optional(),
    mcpServers: z.array(z.string().min(1).max(200)).max(200).optional(),
    confirmed
  })
)

export const McpHubClientsRenameParams = lazyZodSchema(() =>
  z.object({ client, label: z.string().trim().min(1).max(80) })
)

export const McpHubClientsEntryParams = lazyZodSchema(() => z.object({ client }))

export const McpHubClientsSetManagedParams = lazyZodSchema(() =>
  z.object({ client, group, managed: z.boolean() })
)

export const McpHubScanCollisionsParams = lazyZodSchema(() =>
  z.object({ agent: z.string().min(1).max(64), cwd })
)

export const McpHubDoctorParams = lazyZodSchema(() => z.object({ client: client.optional() }))
