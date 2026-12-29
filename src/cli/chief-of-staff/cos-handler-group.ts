import type { HandlerGroup } from '../dispatch/handler-group-manifest'

export const COS_HANDLER_GROUP: HandlerGroup = {
  name: 'chief-of-staff',
  keys: [
    'cos overview',
    'cos items',
    'cos sessions',
    'cos activity',
    'cos connectors',
    'cos delegate',
    'cos delegations',
    'cos watermark',
    'cos proposals',
    'cos proposals plan'
  ],
  load: async () => (await import('./cos.js')).COS_HANDLERS
}
