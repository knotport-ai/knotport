import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const FRICTION_HANDLER_GROUP: HandlerGroup = {
  name: 'friction',
  keys: ['friction report', 'friction list'],
  load: async () => (await import('./friction-commands.js')).FRICTION_HANDLERS
}
