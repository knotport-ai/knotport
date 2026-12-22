import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { HubListedTool } from './hub-tool-result'

/** Always offered: they say what the client may do and read back what it asked, and need no grant. */
export const HUB_WHOAMI_TOOL = 'knotport_whoami'
export const HUB_APPROVAL_STATUS_TOOL = 'knotport_approval_status'

export const HubApprovalStatusArgs = lazyZodSchema(() =>
  z.strictObject({
    approvalId: z.string().min(1).max(200),
    waitMs: z.number().int().min(0).optional()
  })
)

export const HUB_META_TOOLS: readonly HubListedTool[] = [
  {
    name: HUB_WHOAMI_TOOL,
    title: 'What this Knotport connection may do',
    description:
      'Say which Knotport tools this connection has, which ask the owner first, and how to ask for more.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  },
  {
    name: HUB_APPROVAL_STATUS_TOOL,
    title: 'Read a waiting approval',
    description:
      'Wait for the owner to answer a write that returned waiting_for_owner, and read its result.',
    inputSchema: {
      type: 'object',
      properties: {
        approvalId: { type: 'string' },
        waitMs: { type: 'integer', minimum: 0 }
      },
      required: ['approvalId'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  }
]
