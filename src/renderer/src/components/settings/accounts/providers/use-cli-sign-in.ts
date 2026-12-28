import { useCallback, useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useCachedAsync, type AsyncCache } from '@/hooks/use-cached-async'
import { useAppStore } from '@/store'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'

type CliUsage = RateLimitState['copilot' | 'cursor' | 'grok']

/** An account's name, null for nobody, or undefined where that can't be told. */
type Account = string | null | undefined

/** A CLI's sign-in with the usage on record when it was read, and whose usage that is. */
export type CliSignIn<Status> = { status: Status; usage: CliUsage; usageAccount: Account }

type SignInStatus = { signedIn: boolean; error: string | null }

function signedInAccount<Status extends SignInStatus>(
  status: Status,
  accountOf: (status: Status) => string
): Account {
  if (status.signedIn) {
    return accountOf(status)
  }
  // The web client can't read its server's sign-in, so it reports none beside the server's usage.
  return status.error !== null || isWebClientLocation() ? undefined : null
}

function isSameReading(left: CliUsage | undefined, right: CliUsage): boolean {
  return left?.updatedAt === right?.updatedAt
}

/**
 * The account a CLI is signed in to, and its usage. New usage can be another account's, so each update
 * reads the sign-in again, and the pair read before it stays until that answers. The sign-in can change
 * first too, outside Knotport: usage of the account before it is then left out, and read again. A
 * sign-in that can't be read is null, not the last one known, which may be someone else's by now.
 */
export function useCliSignIn<Status extends SignInStatus>(
  cache: AsyncCache<CliSignIn<Status>>,
  {
    host,
    provider,
    read,
    refreshUsage,
    accountOf,
    usageAccountOf
  }: {
    host: string
    provider: 'copilot' | 'cursor' | 'grok'
    /** Keep the functions stable: a new one is a new `refresh`. */
    read: () => Promise<Status>
    refreshUsage: () => Promise<void>
    /** Who a sign-in belongs to. */
    accountOf: (status: Status) => string
    /** Who a reading says it belongs to, in the same words. Without that, it is whoever it was first seen with. */
    usageAccountOf?: (usage: ProviderRateLimits) => string | null | undefined
  }
): {
  status: Status | null
  usage: ProviderRateLimits | null
  /** The last account's usage while this one's is on its way: only for how much room to keep. */
  outgoingUsage: ProviderRateLimits | null
  error: unknown
  refresh: () => Promise<void>
} {
  const latest = useAppStore((s) => s.rateLimits[provider])
  const readPair = useCallback(
    async (last: CliSignIn<Status> | undefined): Promise<CliSignIn<Status>> => {
      const usage = useAppStore.getState().rateLimits[provider]
      const status = await read()
      const firstSeenWith = isSameReading(last?.usage, usage) ? last?.usageAccount : undefined
      const seenWith =
        firstSeenWith === undefined ? signedInAccount(status, accountOf) : firstSeenWith
      return { status, usage, usageAccount: (usage && usageAccountOf?.(usage)) ?? seenWith }
    },
    [provider, read, accountOf, usageAccountOf]
  )
  const { data, error, upToDate, refresh } = useCachedAsync(cache, { host }, readPair, {
    revision: latest?.updatedAt
  })
  const pair = error === null ? data : undefined
  const isLatest = isSameReading(pair?.usage, latest)

  const account = pair && signedInAccount(pair.status, accountOf)
  // Time 0 marks a slot nothing was read into, or whose usage is turned off: it is nobody's.
  const othersUsage =
    pair?.usage?.updatedAt && account !== undefined && account !== pair.usageAccount
      ? pair.usage
      : null
  // Asked once for each account that finds another's usage; a failed read leaves that usage on record.
  const request = othersUsage && account !== null ? `${othersUsage.updatedAt} ${account}` : null
  const [answered, setAnswered] = useState<string | null>(null)
  useEffect(() => {
    // A remembered sign-in may have changed back since, so this visit's answer decides.
    if (request === null || !upToDate) {
      return
    }
    let current = true
    void refreshUsage().finally(() => {
      if (current) {
        setAnswered(request)
      }
    })
    return () => {
      current = false
    }
  }, [request, upToDate, refreshUsage])

  if (!pair) {
    return { status: null, usage: latest, outgoingUsage: null, error, refresh }
  }
  if (othersUsage) {
    // Newer usage than the pair's is this account's, about to show.
    const coming = request !== null && (request !== answered || !isLatest)
    return {
      status: pair.status,
      usage: null,
      outgoingUsage: coming ? othersUsage : null,
      error,
      refresh
    }
  }
  // A poll in progress or a failed one changes the reading's state, not whose it is.
  return {
    status: pair.status,
    usage: isLatest ? latest : pair.usage,
    outgoingUsage: null,
    error,
    refresh
  }
}
