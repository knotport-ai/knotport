import type * as z from 'zod'
import { collaborationDocumentRoutes } from './collaboration-document-wire'
import { collaborationResourceRoutes } from './collaboration-wire-resources'
import { collaborationSpaceRoutes } from './collaboration-wire-spaces'
import { collaborationBotOutputRoutes } from './collaboration-bot-output-wire'
export * from './collaboration-wire-models'
export type { CollaborationDocument } from './collaboration-document-wire'
function createRoutes() {
  return {
    ...collaborationSpaceRoutes(),
    ...collaborationResourceRoutes(),
    ...collaborationBotOutputRoutes(),
    ...collaborationDocumentRoutes()
  }
}
type Routes = ReturnType<typeof createRoutes>
export type CollaborationOperation = keyof Routes
export type CollaborationInput<K extends CollaborationOperation> = z.infer<Routes[K]['input']>
export type CollaborationOutput<K extends CollaborationOperation> = z.infer<Routes[K]['output']>

let routes: ReadonlyMap<string, Routes[CollaborationOperation]> | undefined

export function collaborationRoute(operation: unknown): Routes[CollaborationOperation] | undefined {
  if (typeof operation !== 'string') {
    return
  }
  routes ??= new Map(Object.entries(createRoutes()))
  return routes.get(operation)
}
