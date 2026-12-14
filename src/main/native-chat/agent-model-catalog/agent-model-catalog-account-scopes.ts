import { AgentModelCatalogListingWaiters } from './agent-model-catalog-listing-waiters'
import { createAgentModelCatalogFences } from './agent-model-catalog-fences'
import type { AgentModelCatalogEntry } from './agent-model-catalog-entry'
import { retireAgentModelCatalogListing, type InFlightListing } from './agent-model-catalog-lister'
import { agentModelCatalogFingerprint } from './agent-model-catalog-fingerprint'
export const AGENT_MODEL_CATALOG_MAX_ENTRIES = 256
export abstract class CatalogAccountScopes {
  abstract get(fingerprint: string): AgentModelCatalogEntry | null
  protected readonly refreshes = new Map<string, InFlightListing>()
  protected readonly listingWaiters = new AgentModelCatalogListingWaiters(
    (fingerprint) => this.get(fingerprint),
    (fingerprint) => this.refreshes.has(fingerprint)
  )
  protected readonly retirementRevisions = new Map<string, number>()
  // Aborts when an agent's scopes are next retired.
  readonly retirements = createAgentModelCatalogFences<string>()
  retirementRevision(agent: string): number {
    const revision = this.retirementRevisions.get(agent) ?? 0
    this.retirementRevisions.set(agent, revision)
    return revision
  }

  protected retireListings(agent: string): void {
    this.retirementRevisions.set(agent, this.retirementRevision(agent) + 1)
    this.retirements.retire(agent)
    for (const [fingerprint, flight] of this.refreshes) {
      if (flight.agent === agent) {
        retireAgentModelCatalogListing(this.refreshes, this.listingWaiters, fingerprint, flight)
      }
    }
  }

  abstract relistClaudeScope(fingerprint: string): void
  private readonly claudeScopes = new Map<string, string>()
  private readonly claudeAuthChanges = new Map<string, number>()
  private claudeAuthEpoch = 0
  get claudeAuthRevision(): number {
    return this.claudeAuthEpoch
  }
  registerClaudeScope(account: string, fingerprint: string): void {
    this.claudeScopes.delete(fingerprint)
    this.claudeScopes.set(fingerprint, account)
    // Keep up to one catalog's worth of dormant scopes, and always retain running listings.
    if (this.claudeScopes.size > AGENT_MODEL_CATALOG_MAX_ENTRIES) {
      for (const scope of this.claudeScopes.keys()) {
        if (scope !== fingerprint && !this.refreshes.has(scope)) {
          this.claudeScopes.delete(scope)
          if (this.claudeScopes.size <= AGENT_MODEL_CATALOG_MAX_ENTRIES) {
            break
          }
        }
      }
    }
  }

  claudeAuthCurrent(account: string, revision: number): boolean {
    return (this.claudeAuthChanges.get(account) ?? 0) <= revision
  }

  /** A verified login or removal only invalidates this host's scopes for the affected account home. */
  claudeAccountAuthChanged(configDir: string): void {
    const account = agentModelCatalogFingerprint({
      agent: 'claude',
      accountHomeVariable: 'CLAUDE_CONFIG_DIR',
      accountHomePath: configDir,
      wslDistro: null
    })
    this.claudeAuthChanges.set(account, ++this.claudeAuthEpoch)
    this.relistClaudeScope(account)
    for (const [scope, owner] of this.claudeScopes) {
      if (scope !== account && owner === account) {
        this.relistClaudeScope(scope)
      }
    }
  }
}
