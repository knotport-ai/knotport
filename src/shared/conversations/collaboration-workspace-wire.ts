import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export type ScopedHostTargetKind = 'bot' | 'workspace'

export const ScopedWorkspaceRequest = lazyZodSchema(() => {
  const path = z.string().max(2048)
  return z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('list'), path }),
    z.strictObject({ action: z.literal('read'), path }),
    z.strictObject({
      action: z.literal('write'),
      path,
      text: z.string().max(256 * 1024),
      signature: z.string().min(1).max(256)
    }),
    z.strictObject({
      action: z.literal('run'),
      operationId: z.uuid(),
      prompt: z.string().trim().min(1).max(8000)
    }),
    z.strictObject({
      action: z.literal('publish'),
      operationId: z.uuid(),
      spaceId: z.uuid(),
      fileId: z.uuid(),
      revisionId: z.uuid()
    })
  ])
})

export const ScopedWorkspaceResult = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('entries'),
      entries: z.array(z.object({ name: z.string(), directory: z.boolean() })).max(1000)
    }),
    z.strictObject({
      kind: z.literal('text'),
      text: z.string().max(256 * 1024),
      signature: z.string(),
      writable: z.boolean()
    }),
    z.strictObject({ kind: z.literal('saved'), signature: z.string() }),
    z.strictObject({ kind: z.literal('conflict') }),
    z.strictObject({ kind: z.literal('run_requested') }),
    z.strictObject({ kind: z.literal('published') }),
    z.strictObject({ kind: z.literal('unavailable') })
  ])
)

export type ScopedWorkspaceRequest = z.infer<typeof ScopedWorkspaceRequest>
export type ScopedWorkspaceResult = z.infer<typeof ScopedWorkspaceResult>

export function scopeForShareAction(action: ScopedWorkspaceRequest['action']) {
  switch (action) {
    case 'run':
      return 'run_bot'
    case 'publish':
      return 'publish_output'
    case 'write':
      return 'edit_files'
    case 'list':
    case 'read':
      return 'view'
  }
}

export const ScopedWorkspaceRequestPayload = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.collaboration.workspace.request'),
    requestId: z.uuid(),
    shareId: z.uuid(),
    targetId: z.string().min(1).max(128),
    targetKind: z.enum(['bot', 'workspace']),
    deadline: z.number().int().positive(),
    request: ScopedWorkspaceRequest
  })
)

export const ScopedWorkspaceResultPayload = lazyZodSchema(() =>
  z.object({
    type: z.literal('p2p.collaboration.workspace.result'),
    requestId: z.uuid(),
    shareId: z.uuid(),
    result: ScopedWorkspaceResult
  })
)

export type ScopedWorkspaceRequestPayload = z.infer<typeof ScopedWorkspaceRequestPayload>
