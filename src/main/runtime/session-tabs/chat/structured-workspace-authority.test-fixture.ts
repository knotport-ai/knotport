import type { KnotportRuntimeService } from '../../knotport-runtime'

export const availableRevealWorkspace: KnotportRuntimeService['prepareStructuredAgentSessionRevealWorkspace'] =
  async () => ({
    current: () => true,
    check: () => {},
    release: Object.assign(() => {}, { isCurrent: () => true })
  })
