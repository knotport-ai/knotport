import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ExternalAutomationAction } from '../../../../../shared/automations/external/external-automation'
import type { AutomationHostCatalogEntry } from '../hosts/automation-host-catalog-types'
import {
  externalAutomationScopes,
  listScopedExternalAutomationManagers,
  runScopedExternalAutomationAction,
  type ExternalAutomationScope,
  type ScopedExternalAutomationFailure,
  type ScopedExternalAutomationManager
} from './external-automation-scope-client'
import { externalAutomationScopeKey } from './external-automation-scope-keys'
import { useExternalAutomationScopeRetention } from './use-external-automation-scope-retention'

/** Keep discovered scope with every in-view manager; host-local IDs such as openclaw:local cannot reconstruct its authority. */

export type ScopedExternalAutomationsInput = {
  /** The hosts in view. Only these are probed, and only these are retained. */
  scopeEntries: readonly AutomationHostCatalogEntry[]
}

export type ScopedExternalAutomationsView = {
  managers: readonly ScopedExternalAutomationManager[]
  /** Scopes that answered with neither a manager nor a denial. */
  failures: readonly ScopedExternalAutomationFailure[]
  loading: boolean
  /** Reloads every in-view scope; safe to call from the page's refresh path. */
  reload: (options?: ScopedExternalAutomationsReloadOptions) => Promise<void>
  runExternalAction: (
    scope: ExternalAutomationScope,
    jobId: string,
    action: ExternalAutomationAction
  ) => Promise<void>
}

export type ScopedExternalAutomationsReloadOptions = {
  /** Scope keys to probe afresh instead of taking main's cached answer (an explicit Retry). */
  refreshScopeKeys?: Iterable<string>
}

const EMPTY_VIEW = {
  managers: [] as readonly ScopedExternalAutomationManager[],
  failures: [] as readonly ScopedExternalAutomationFailure[]
}

const MAX_CACHED_SCOPE_SIGNATURES = 16
const cachedViewBySignature = new Map<string, typeof EMPTY_VIEW>()

function rememberScopedExternalView(signature: string, view: typeof EMPTY_VIEW): void {
  cachedViewBySignature.delete(signature)
  cachedViewBySignature.set(signature, view)
  while (cachedViewBySignature.size > MAX_CACHED_SCOPE_SIGNATURES) {
    const oldest = cachedViewBySignature.keys().next()
    if (oldest.done) {
      break
    }
    cachedViewBySignature.delete(oldest.value)
  }
}

/** Test seam: clears persistent external automation scope cache between test cases. */
export function resetScopedExternalAutomationsCache(): void {
  cachedViewBySignature.clear()
}

export function useScopedExternalAutomations({
  scopeEntries
}: ScopedExternalAutomationsInput): ScopedExternalAutomationsView {
  useExternalAutomationScopeRetention(scopeEntries)

  const scopes = useMemo(() => externalAutomationScopes(scopeEntries), [scopeEntries])
  const signature = useMemo(
    () => scopes.map((scope) => externalAutomationScopeKey(scope)).join(' '),
    [scopes]
  )
  const initialCached = cachedViewBySignature.get(signature)
  const [result, setResult] = useState(() => initialCached ?? EMPTY_VIEW)
  const [loading, setLoading] = useState(() => !initialCached)
  const scopesRef = useRef(scopes)
  scopesRef.current = scopes
  const signatureRef = useRef(signature)
  signatureRef.current = signature
  // Let the page’s mount refresh issue the first load rather than duplicating it here.
  const loadedSignatureRef = useRef(signature)
  // A selection change can overtake the probe it replaced; only the newest wins.
  const loadTokenRef = useRef(0)

  const reload = useCallback(
    async (options?: ScopedExternalAutomationsReloadOptions): Promise<void> => {
      const token = ++loadTokenRef.current
      const requestSignature = signatureRef.current
      loadedSignatureRef.current = requestSignature
      const refreshKeys = new Set(options?.refreshScopeKeys)
      if (!cachedViewBySignature.has(requestSignature) || refreshKeys.size > 0) {
        setLoading(true)
      }
      // Main orders refreshes: reads after one join its probe, and older probes cannot repopulate the cache.
      const next = await listScopedExternalAutomationManagers(
        scopesRef.current,
        refreshKeys
      ).finally(() => {
        if (token === loadTokenRef.current) {
          setLoading(false)
        }
      })
      if (token !== loadTokenRef.current) {
        return
      }
      const nextView = { managers: next.managers, failures: next.failures }
      rememberScopedExternalView(requestSignature, nextView)
      setResult(nextView)
    },
    []
  )

  // The scope set is the query: when it changes, what is on screen is another host's answer.
  useEffect(() => {
    if (loadedSignatureRef.current === signature) {
      return
    }
    const cached = cachedViewBySignature.get(signature)
    // Clear previous-host managers immediately unless we have a cached SWR answer for the new scope.
    setResult(cached ?? EMPTY_VIEW)
    setLoading(!cached)
    void reload().catch(() => undefined)
  }, [signature, reload])

  return {
    loading,
    managers: result.managers,
    failures: result.failures,
    reload,
    runExternalAction: useCallback(
      async (scope, jobId, action) => await runScopedExternalAutomationAction(scope, jobId, action),
      []
    )
  }
}
