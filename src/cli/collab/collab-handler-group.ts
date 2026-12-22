import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const COLLAB_HANDLER_GROUP: HandlerGroup = {
  name: 'collab',
  keys: [
    'collab signal set',
    'collab signal clear',
    'collab signal list',
    'collab consensus read',
    'collab consensus propose',
    'collab consensus challenge'
  ],
  load: async () => (await import('./collab.js')).COLLAB_HANDLERS
}
