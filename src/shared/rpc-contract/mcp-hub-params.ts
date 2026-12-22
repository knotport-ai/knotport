import * as z from 'zod'
import { HUB_APPROVAL_WAIT_MAX_MS } from '../mcp-hub/hub-defaults'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const clientToken = z.string().min(1).max(512)
const waitMs = z.number().int().min(0).max(HUB_APPROVAL_WAIT_MAX_MS).optional()

export const McpHubListToolsParams = lazyZodSchema(() => z.object({ clientToken }))

export const McpHubCallToolParams = lazyZodSchema(() =>
  z.object({
    clientToken,
    name: z.string().min(1).max(256),
    arguments: z.record(z.string(), z.unknown()).optional(),
    waitMs
  })
)

export const McpHubApprovalStatusParams = lazyZodSchema(() =>
  z.object({ clientToken, approvalId: z.string().min(1).max(200), waitMs })
)
