import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { HUB_TOOL_GROUPS } from './hub-tool-groups'

export const EXTERNAL_CLIENT_TRANSPORTS = ['stdio', 'http'] as const
export type ExternalClientTransport = (typeof EXTERNAL_CLIENT_TRANSPORTS)[number]

/** Where the agent already reaches a service without Knotport. */
export const HUB_YIELD_KINDS = ['local-mcp', 'claude-cloud'] as const

const HubYieldSchema = lazyZodSchema(() =>
  z.object({
    to: z.object({
      kind: z.enum(HUB_YIELD_KINDS),
      name: z.string(),
      file: z.string().optional()
    }),
    /** The owner asked Knotport to serve the group anyway. */
    managed: z.boolean()
  })
)

export type HubYield = z.infer<typeof HubYieldSchema>

export const HubYieldsSchema = lazyZodSchema(() =>
  z.partialRecord(z.enum(HUB_TOOL_GROUPS), HubYieldSchema)
)

export type HubYields = z.infer<typeof HubYieldsSchema>
