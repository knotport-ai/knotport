import * as z from 'zod'
import { MCP_SHARE_TARGET_KINDS } from '../connections/connection-views'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ConnectionsReadParams = lazyZodSchema(() => z.object({}))

export const McpDiscoveredShareParams = lazyZodSchema(() =>
  z.object({
    key: z.string().min(1).max(200),
    target: z.object({
      kind: z.enum(MCP_SHARE_TARGET_KINDS),
      id: z.string().min(1).max(200)
    }),
    on: z.boolean()
  })
)
