import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import {
  emptyClaudeAccountsState,
  emptyCodexAccountsState,
  getProviderAccountsOwnerKey,
  watchProviderAccounts
} from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import type {
  ClaudeRateLimitAccountsState,
  CodexRateLimitAccountsState
} from '../../../../../shared/agent-accounts/managed-account-types'
import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

// Each host's rosters stay known while the page is away, so it reopens on the accounts it last showed.
const codexRosters = createAsyncCache<CodexRateLimitAccountsState>()
const claudeRosters = createAsyncCache<ClaudeRateLimitAccountsState>()
const ownerUsages = createAsyncCache<RateLimitState | null>()
const NO_CODEX_ACCOUNTS = emptyCodexAccountsState()
const NO_CLAUDE_ACCOUNTS = emptyClaudeAccountsState()

export function useAccountsPaneRoster(scopeEnvironmentId: string | null) {
  const [rosterRevision, nextRoster] = useReducer((revision: number) => revision + 1, 0)
  const host = getProviderAccountsOwnerKey(ownerTarget(scopeEnvironmentId))
  const [ownerCodexAccounts, setCodexAccounts, codexAccountsLoaded] = useCachedState(
    codexRosters,
    { host },
    NO_CODEX_ACCOUNTS
  )
  const [ownerClaudeAccounts, setClaudeAccounts, claudeAccountsLoaded] = useCachedState(
    claudeRosters,
    { host },
    NO_CLAUDE_ACCOUNTS
  )
  // A remote host's usage comes only from its own stream; this desktop's polls describe other logins.
  const [ownerUsage, setOwnerUsage] = useCachedState<RateLimitState | null>(
    ownerUsages,
    { host },
    null
  )
  const [answeredHost, setAnsweredHost] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  // Which providers' accounts this host already shows, so a failed read knows what it leaves unknown.
  const knownRef = useRef({ codex: codexAccountsLoaded, claude: claudeAccountsLoaded })
  useEffect(() => {
    knownRef.current = { codex: codexAccountsLoaded, claude: claudeAccountsLoaded }
  }, [codexAccountsLoaded, claudeAccountsLoaded])
  const reloadRoster = useCallback(() => {
    setRetrying(true)
    nextRoster()
  }, [])

  useEffect(() => {
    let answered = false
    const read = { codex: false, claude: false }
    // Keep remote watchers open for streamed usage after the initial snapshot; local watchers resolve once.
    const watcher = watchProviderAccounts(ownerTarget(scopeEnvironmentId), {
      onSnapshot: (snapshot) => {
        answered = true
        setAnsweredHost(host)
        setRetrying(false)
        // Failed-provider rosters are substituted empty data; retain prior state and keep the loaded gate shut.
        if (!snapshot.failedProviders?.includes('codex')) {
          read.codex = true
          setCodexAccounts(snapshot.codex)
        }
        if (!snapshot.failedProviders?.includes('claude')) {
          read.claude = true
          setClaudeAccounts(snapshot.claude)
        }
        if (scopeEnvironmentId) {
          setOwnerUsage(snapshot.rateLimits)
        }
      },
      onClosedAfterSnapshot: () => setOwnerUsage(null),
      onError: (error) => {
        setAnsweredHost(host)
        setRetrying(false)
        // Usage from an earlier visit can't be checked against a host that doesn't answer now.
        if (!answered) {
          setOwnerUsage(null)
        }
        console.error('[accounts] provider accounts failed to load', error)
        const known = knownRef.current
        // A provider left with nothing known says so in its own place, beside the one Try again; the
        // toast speaks only when every list on screen is kept.
        if ((known.codex || read.codex) && (known.claude || read.claude)) {
          toast.error(
            translate(
              'auto.components.settings.AccountsPane.loadAccountsFailed',
              'Could not load provider accounts.'
            )
          )
        }
      }
    })
    return () => {
      watcher.close()
    }
  }, [scopeEnvironmentId, host, rosterRevision, setCodexAccounts, setClaudeAccounts, setOwnerUsage])

  return {
    ownerCodexAccounts,
    setCodexAccounts,
    codexAccountsLoaded,
    ownerClaudeAccounts,
    setClaudeAccounts,
    claudeAccountsLoaded,
    /** This host has answered since the page opened, even if only with an error. */
    rosterAnswered: answeredHost === host,
    ownerUsage: scopeEnvironmentId ? ownerUsage : null,
    /** A reload asked for is on its way. */
    rosterLoading: retrying,
    reloadRoster
  }
}

function ownerTarget(environmentId: string | null): RuntimeClientTarget {
  return environmentId ? { kind: 'environment', environmentId } : { kind: 'local' }
}
