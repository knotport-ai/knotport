import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const VERIFY_HANDLER_GROUP: HandlerGroup = {
  name: 'verify',
  keys: ['verify end-state'],
  load: async () => (await import('./verify-end-state.js')).VERIFY_HANDLERS
}
