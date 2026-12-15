import type { AgentSessionOptionCatalog } from '../catalog-providers/agent-session-option-catalog-types'
import type { StructuredAgentSessionOptionState } from '../structured-agent-session-options'

export type StructuredAgentModelCatalogScope = {
  runtime: string
  account: string
  pinned: boolean
}

export function createStructuredAgentSessionCatalogScope() {
  let current: StructuredAgentModelCatalogScope | undefined
  let unpinnedAccount: string | undefined
  return {
    accepts: (scope: StructuredAgentModelCatalogScope | undefined) => !scope || scope === current,
    advance(next: StructuredAgentModelCatalogScope): boolean {
      if (next === current) {
        return false
      }
      const runtimeChanged = current !== undefined && current.runtime !== next.runtime
      const retire =
        runtimeChanged ||
        (current !== undefined && !next.pinned && unpinnedAccount !== next.account)
      current = next
      if (!next.pinned || runtimeChanged) {
        unpinnedAccount = next.pinned ? undefined : next.account
      }
      return retire
    }
  }
}

/** Keep accepted chat values while the new account's model inventory is unknown. */
export function retireStructuredAgentSessionCatalog(
  state: StructuredAgentSessionOptionState,
  seed: AgentSessionOptionCatalog | null
): StructuredAgentSessionOptionState {
  return {
    ...state,
    catalog: seed,
    catalogSource: seed ? 'seed' : null,
    verifiedModelIds: undefined,
    catalogNamesConfiguredModel: undefined,
    catalogSignedOut: undefined,
    fallbackModel: undefined,
    fastModeRestricted: undefined,
    listingInProgress: true
  }
}
