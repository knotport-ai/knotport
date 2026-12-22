// The RPC methods agents reach through `knotport collab`. Deciding is the owner's and is not here.
export const COLLAB_WRITE_METHOD_NAMES = [
  'collab.signal.set',
  'collab.signal.clear',
  'collab.consensus.propose',
  'collab.consensus.challenge'
] as const

export const COLLAB_READ_METHOD_NAMES = ['collab.signal.list', 'collab.consensus.read'] as const
