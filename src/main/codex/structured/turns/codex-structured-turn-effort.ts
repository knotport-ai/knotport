import { agentSessionAccountFingerprint } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-fingerprint'
import type { CodexEffortForDispatch } from '../../../../shared/agent-session/lifecycle/records/agent-session-codex-efforts'
import { codexModelAllowsEffort } from '../../../../shared/agent-session/options/model-catalog/codex-model-effort'
import { listedModelDescribing } from '../../../../shared/agent-session/options/model-catalog/structured-agent-session-listed-model'
import { codexAcquireCatalogListing } from '../catalog/codex-structured-catalog-entry'
import type { CodexTurnHost } from './codex-structured-turn-contract'

export function codexTurnEffort(
  host: CodexTurnHost,
  saved: CodexEffortForDispatch | undefined,
  model: string | undefined
): { picked?: string; reasoningEffort: string | null } {
  const home = host.codexHome
  const account = home
    ? agentSessionAccountFingerprint('codex', { variable: 'CODEX_HOME', path: home }, null)
    : undefined
  const listing = model ? codexAcquireCatalogListing(host.catalogAccess, true) : null
  const listed =
    listing && model ? listedModelDescribing(listing.models, undefined, model) : undefined
  const reported =
    account && model && model === host.reportedOptions?.model
      ? host.reportedOptions.effort
      : undefined
  const report =
    saved?.sealed && listing && (!listed || !codexModelAllowsEffort(listed, reported))
      ? undefined
      : reported
  const candidate =
    saved && saved.account === account && saved.model === model ? saved.effort : undefined
  const picked =
    candidate &&
    (!saved?.sealed || !listing || listed) &&
    (candidate === report || codexModelAllowsEffort(listed, candidate))
      ? candidate
      : undefined
  const declared = listed?.declaredDefaultEffort ?? undefined
  return {
    picked,
    reasoningEffort:
      picked ?? report ?? (codexModelAllowsEffort(listed, declared) ? declared : undefined) ?? null
  }
}
