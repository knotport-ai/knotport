import { useState } from 'react'
import { ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { isLinuxUserAgent } from '@/app-shell/platform/user-agent-platform'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { createAsyncCache } from '@/hooks/use-cached-async'
import { cn } from '@/lib/class-names'
import { useAppStore } from '../../../../store/index'
import { Button } from '../../../ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import type { CursorAccountStatus } from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatRateLimitUserFacingError } from '../../../../../../shared/agent-usage/status-copy/rate-limit-user-facing-error'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { ACCOUNTS_SECTION_IDS } from '../accounts-search'
import { CliSignInPlaceholder, CliUsagePlaceholder } from './CliSignInPlaceholder'
import { CliSignInFailedRow } from './CliSignInFailedRow'
import { useCliSignIn, type CliSignIn } from './use-cli-sign-in'

const CURSOR_USAGE_DASHBOARD_URL = 'https://cursor.com/dashboard/spending'
const SEARCH_KEYWORDS = ['cursor', 'usage', 'plan', 'spend', 'billing', 'rate limit']

function credentialSourceLabel(
  source: CursorAccountStatus['credentialSource'],
  t: Translate = translate
): string | null {
  if (source === 'keychain' && isLinuxUserAgent()) {
    return t(
      'auto.components.settings.CursorAccountsSection.source.keyring',
      'Linux keyring (cursor-agent)'
    )
  }
  if (source === 'keychain') {
    return t(
      'auto.components.settings.CursorAccountsSection.source.keychain',
      'macOS Keychain (cursor-agent)'
    )
  }
  if (source === 'cli') {
    return t('auto.components.settings.CursorAccountsSection.source.cli', 'Cursor CLI auth file')
  }
  if (source === 'desktop') {
    return t('auto.components.settings.CursorAccountsSection.source.desktop', 'Cursor IDE')
  }
  return null
}

export const cursorStatuses = createAsyncCache<CliSignIn<CursorAccountStatus>>()
const SIGNED_OUT: CursorAccountStatus = {
  signedIn: false,
  email: null,
  displayName: null,
  credentialSource: null,
  planType: null,
  tokenFresh: false,
  error: null
}

async function readCursorStatus(): Promise<CursorAccountStatus> {
  try {
    return await window.api.cursorAccounts.getStatus()
  } catch (error) {
    console.error('Failed to load Cursor account status:', error)
    throw error
  }
}

/** Its usage never says whose it is. */
function cursorAccount({ email, displayName }: CursorAccountStatus): string {
  return email ?? displayName ?? ''
}

export function CursorAccountsSection({
  host
}: {
  /** Whose sign-in it is: this computer, or the web client's server. */
  host: string
}): React.JSX.Element {
  const t = useTranslate()
  const refreshCursorRateLimits = useAppStore((s) => s.refreshCursorRateLimits)
  const [refreshing, setRefreshing] = useState(false)
  const {
    status: signIn,
    usage: cursorUsage,
    outgoingUsage,
    error: loadError,
    refresh: refreshStatus
  } = useCliSignIn(cursorStatuses, {
    host,
    provider: 'cursor',
    read: readCursorStatus,
    refreshUsage: refreshCursorRateLimits,
    accountOf: cursorAccount
  })
  const status = signIn ?? (loadError === null ? null : SIGNED_OUT)
  // A failed read, or an error the sign-in reports, leaves no account known: the failed row takes the
  // sign-in line's place, and its Try again reads the sign-in again. The read logs the reason.
  const statusFailure: unknown = loadError !== null ? loadError : status?.error || null
  const failure =
    statusFailure === null
      ? null
      : describeLoadFailure(
          statusFailure,
          t('emptyState.settings.cursorSignInNoun', 'Cursor sign-in'),
          t,
          {
            title: t('emptyState.settings.cursorSignInLoadFailed', 'Couldn’t load Cursor sign-in')
          }
        )

  // Try again asks for the sign-in itself; a usage refresh reads it only when it brings new usage.
  const handleReadSignIn = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshStatus()
    } finally {
      setRefreshing(false)
    }
  }

  // Let the snapshot effect reload status once; each extra read touches an externally owned keychain item.
  const handleRefreshUsage = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshCursorRateLimits()
    } finally {
      setRefreshing(false)
    }
  }

  const reading = refreshing || outgoingUsage !== null
  const signedIn = status?.signedIn === true
  const tokenFresh = status?.tokenFresh === true
  const sourceLabel = credentialSourceLabel(status?.credentialSource ?? null, t)
  const pools = cursorUsage?.buckets ?? []
  const monthly = cursorUsage?.monthly ?? null
  const outgoingFigures = [outgoingUsage?.monthly, ...(outgoingUsage?.buckets ?? [])].filter(
    Boolean
  )
  const outgoingNotes = [outgoingFigures[0]?.resetDescription, outgoingUsage?.error]
  // Explain unknown/failed usage rather than hiding the signed-in account or implying healthy allowance.
  const unavailableReason =
    signedIn && pools.length === 0 && !monthly
      ? cursorUsage?.status === 'unavailable' || cursorUsage?.status === 'error'
        ? formatRateLimitUserFacingError(cursorUsage.error, t) || null
        : null
      : null
  // Stale snapshots retain numbers; show their refresh failure beside them.
  const staleUsageError =
    signedIn && cursorUsage?.status === 'error' && (pools.length > 0 || monthly)
      ? formatRateLimitUserFacingError(cursorUsage.error, t) || null
      : null

  return (
    <div id={ACCOUNTS_SECTION_IDS.cursor} className="scroll-mt-6">
      <SettingsGroup
        title={
          <span className="flex items-center gap-2">
            <AgentIcon agent="cursor" size={16} />
            {t('auto.components.settings.CursorAccountsSection.title', 'Cursor')}
          </span>
        }
        description={t(
          'auto.components.settings.CursorAccountsSection.subtitle',
          'Shows your Cursor plan usage from the sign-in already on this computer. Knotport only reads it — it never changes your Cursor login.'
        )}
        action={
          <a
            href={CURSOR_USAGE_DASHBOARD_URL}
            target="_blank"
            onClick={openAppHttpLinkFromAnchor}
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('auto.components.settings.CursorAccountsSection.dashboardLink', 'Cursor dashboard')}
            <ExternalLink className="size-3" />
          </a>
        }
      >
        {failure ? (
          <CliSignInFailedRow
            failure={failure}
            busy={refreshing}
            onRetry={() => void handleReadSignIn()}
          />
        ) : (
          <div className="flex items-start gap-3 py-3">
            <ShieldCheck
              className={cn(
                'mt-0.5 size-4 shrink-0',
                signedIn && tokenFresh ? 'text-foreground' : 'text-muted-foreground'
              )}
            />
            <div className="min-w-0 flex-1 space-y-1">
              {status === null ? (
                <CliSignInPlaceholder
                  title={t('auto.components.settings.CursorAccountsSection.signedIn', 'Signed in')}
                  detail={t(
                    'auto.components.settings.CursorAccountsSection.signedInGeneric',
                    'Signed in. Knotport reads the Cursor session stored on this computer.'
                  )}
                  loadingLabel={t(
                    'auto.components.settings.CursorAccountsSection.loading',
                    'Loading…'
                  )}
                />
              ) : signedIn ? (
                <>
                  <SmartTruncate
                    mode="email"
                    text={
                      status?.email ??
                      status?.displayName ??
                      t('auto.components.settings.CursorAccountsSection.signedIn', 'Signed in')
                    }
                    className="text-xs font-medium"
                  />
                  <p className="text-xs text-muted-foreground">
                    {tokenFresh
                      ? sourceLabel
                        ? t(
                            'auto.components.settings.CursorAccountsSection.signedInFrom',
                            'Signed in. Knotport reads the session stored in {{source}}.',
                            { source: sourceLabel }
                          )
                        : t(
                            'auto.components.settings.CursorAccountsSection.signedInGeneric',
                            'Signed in. Knotport reads the Cursor session stored on this computer.'
                          )
                      : t(
                          'auto.components.settings.CursorAccountsSection.expired',
                          'Sign-in expired — run cursor-agent login on the computer running Knotport, then click Refresh usage.'
                        )}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs font-medium">
                    {t(
                      'auto.components.settings.CursorAccountsSection.signedOut',
                      'No Cursor sign-in found on this computer'
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'auto.components.settings.CursorAccountsSection.signedOutHelp',
                      'Sign in with Cursor IDE, or run cursor-agent login in a terminal, then click Refresh usage here.'
                    )}
                  </p>
                </>
              )}
            </div>
            <Button
              variant="outline"
              size="xs"
              disabled={reading}
              onClick={() => void handleRefreshUsage()}
              className="shrink-0"
            >
              {reading ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <RefreshCw className="size-3" />
              )}
              {t('auto.components.settings.CursorAccountsSection.refreshUsage', 'Refresh usage')}
            </Button>
          </div>
        )}

        {outgoingUsage || pools.length > 0 || monthly ? (
          <SearchableSetting
            title={t('auto.components.settings.CursorAccountsSection.usageTitle', 'Plan usage')}
            description={t(
              'auto.components.settings.CursorAccountsSection.usageDescription',
              'Cursor bills two pools that reset with your billing cycle, plus on-demand spend once they run out.'
            )}
            keywords={SEARCH_KEYWORDS}
            className="py-3"
          >
            {outgoingUsage ? (
              <CliUsagePlaceholder
                rows={outgoingFigures.length}
                notes={outgoingNotes.filter(Boolean).length}
                loadingLabel={t(
                  'auto.components.settings.CursorAccountsSection.loading',
                  'Loading…'
                )}
              />
            ) : (
              <div className="space-y-1">
                {pools.map((pool) => (
                  <div key={pool.name} className="flex items-center gap-2 text-xs">
                    <span className="min-w-9 font-medium tabular-nums">
                      {Math.round(pool.usedPercent)}%
                    </span>
                    <span className="text-muted-foreground">{pool.name}</span>
                  </div>
                ))}
                {monthly ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="min-w-9 font-medium tabular-nums">
                      {Math.round(monthly.usedPercent)}%
                    </span>
                    <span className="text-muted-foreground">
                      {t('auto.components.settings.CursorAccountsSection.planTotal', 'Plan')}
                    </span>
                  </div>
                ) : null}
                {(monthly ?? pools[0])?.resetDescription ? (
                  <p className="text-xs text-muted-foreground">
                    {t('auto.components.settings.CursorAccountsSection.resets', 'Resets {{when}}', {
                      when: (monthly ?? pools[0])?.resetDescription ?? ''
                    })}
                  </p>
                ) : null}
                {staleUsageError ? (
                  <p className="text-xs text-destructive">
                    {t(
                      'auto.components.settings.CursorAccountsSection.staleUsage',
                      'Last known usage — the latest refresh failed: {{reason}}',
                      { reason: staleUsageError }
                    )}
                  </p>
                ) : null}
              </div>
            )}
          </SearchableSetting>
        ) : unavailableReason ? (
          <SearchableSetting
            title={t('auto.components.settings.CursorAccountsSection.usageLabel', 'Usage')}
            description={t(
              'auto.components.settings.CursorAccountsSection.noAllowance',
              'Cursor reported no usage allowance for this account.'
            )}
            keywords={SEARCH_KEYWORDS}
            className="py-3"
          >
            <p className="text-xs text-muted-foreground">{unavailableReason}</p>
          </SearchableSetting>
        ) : null}
      </SettingsGroup>
    </div>
  )
}
