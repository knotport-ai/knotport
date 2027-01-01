import { useState } from 'react'
import { ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { createAsyncCache } from '@/hooks/use-cached-async'
import { cn } from '@/lib/class-names'
import { useAppStore } from '../../../../store/index'
import { Button } from '../../../ui/button'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import type {
  GrokAccountStatus,
  ProviderRateLimits
} from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatRateLimitUserFacingError } from '../../../../../../shared/agent-usage/status-copy/rate-limit-user-facing-error'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { ACCOUNTS_SECTION_IDS } from '../accounts-search'
import { CliSignInPlaceholder, CliUsagePlaceholder } from './CliSignInPlaceholder'
import { CliSignInFailedRow } from './CliSignInFailedRow'
import { useCliSignIn, type CliSignIn } from './use-cli-sign-in'

const GROK_CLI_DOCS_URL = 'https://docs.x.ai/build/overview'

export const signInStatuses = createAsyncCache<CliSignIn<GrokAccountStatus>>()
const SIGNED_OUT: GrokAccountStatus = {
  signedIn: false,
  email: null,
  teamId: null,
  tokenFresh: false,
  error: null
}

async function readSignInStatus(): Promise<GrokAccountStatus> {
  try {
    return await window.api.grokAccounts.getStatus()
  } catch (error) {
    console.error('Failed to load Grok account status:', error)
    throw error
  }
}

function grokAccount({ email, teamId }: GrokAccountStatus): string {
  return email ?? teamId ?? ''
}

function grokUsageAccount({ usageMetadata }: ProviderRateLimits): string | null | undefined {
  return usageMetadata?.account?.email
}

export function GrokAccountsSection({
  host
}: {
  /** Whose sign-in it is: this computer, or the web client's server. */
  host: string
}): React.JSX.Element {
  const t = useTranslate()
  const refreshGrokRateLimits = useAppStore((s) => s.refreshGrokRateLimits)
  const [refreshing, setRefreshing] = useState(false)
  const {
    status: signIn,
    usage: grokUsage,
    outgoingUsage,
    error: loadError,
    refresh: refreshStatus
  } = useCliSignIn(signInStatuses, {
    host,
    provider: 'grok',
    read: readSignInStatus,
    refreshUsage: refreshGrokRateLimits,
    accountOf: grokAccount,
    usageAccountOf: grokUsageAccount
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
          t('emptyState.settings.grokSignInNoun', 'Grok sign-in'),
          t,
          {
            title: t('emptyState.settings.grokSignInLoadFailed', 'Couldn’t load Grok sign-in')
          }
        )

  // Try again reads the sign-in itself, without waiting on usage.
  const handleReadSignIn = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshStatus()
    } finally {
      setRefreshing(false)
    }
  }

  const handleRefreshUsage = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshGrokRateLimits()
      await refreshStatus()
    } finally {
      setRefreshing(false)
    }
  }

  const reading = refreshing || outgoingUsage !== null
  const signedIn = status?.signedIn === true
  const tokenFresh = status?.tokenFresh === true
  // Unified billing has monthly included usage instead of weekly credits; keep its usage row visible.
  const usageIsWeekly = Boolean((grokUsage ?? outgoingUsage)?.weekly)
  const usageWindow = grokUsage?.weekly ?? grokUsage?.monthly ?? null
  // Explain unreported usage instead of hiding the row or implying healthy allowance (#15740).
  const unavailableReason =
    signedIn && !usageWindow && grokUsage?.status === 'unavailable'
      ? formatRateLimitUserFacingError(grokUsage.error, t) || null
      : null

  return (
    <div id={ACCOUNTS_SECTION_IDS.grok} className="scroll-mt-6">
      <SettingsGroup
        title={
          <span className="flex items-center gap-2">
            <AgentIcon agent="grok" size={16} />
            {t('auto.components.settings.GrokAccountsSection.a1b2c3d4e5', 'Grok (xAI)')}
          </span>
        }
        description={t(
          'auto.components.settings.GrokAccountsSection.f6e5d4c3b2',
          'Shows weekly credit usage from your Grok CLI sign-in (session file ~/.grok/auth.json).'
        )}
        action={
          <a
            href={GROK_CLI_DOCS_URL}
            target="_blank"
            onClick={openAppHttpLinkFromAnchor}
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('auto.components.settings.GrokAccountsSection.0d8e77bc40', 'Grok CLI docs')}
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
                  title={t('auto.components.settings.GrokAccountsSection.b2c3d4e5f6', 'Signed in')}
                  detail={t(
                    'auto.components.settings.GrokAccountsSection.b36fa2c908',
                    'Signed in. Knotport reads the Grok CLI session stored on disk.'
                  )}
                  loadingLabel={t(
                    'auto.components.settings.GrokAccountsSection.ad47a33f72',
                    'Loading…'
                  )}
                />
              ) : signedIn ? (
                <>
                  <SmartTruncate
                    mode="email"
                    text={
                      status?.email ??
                      t('auto.components.settings.GrokAccountsSection.b2c3d4e5f6', 'Signed in')
                    }
                    className="text-xs font-medium"
                  />
                  <p className="text-xs text-muted-foreground">
                    {tokenFresh
                      ? t(
                          'auto.components.settings.GrokAccountsSection.b36fa2c908',
                          'Signed in. Knotport reads the Grok CLI session stored on disk.'
                        )
                      : t(
                          'auto.components.settings.GrokAccountsSection.f08c41de73',
                          'Session expired — run grok on the computer running Knotport and wait for it to start. If prompted, complete sign-in, then click Refresh usage. No chat message is needed.'
                        )}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs font-medium">
                    {t(
                      'auto.components.settings.GrokAccountsSection.e5f6a7b8c9',
                      'Not signed in to Grok CLI'
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'auto.components.settings.GrokAccountsSection.f6a7b8c9d0',
                      'In a terminal, run grok login, then click Refresh usage here.'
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
              className="shrink-0 gap-1"
            >
              {reading ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <RefreshCw className="size-3" />
              )}
              {t('auto.components.settings.GrokAccountsSection.3325d996cb', 'Refresh usage')}
            </Button>
          </div>
        )}

        {outgoingUsage || usageWindow ? (
          <SearchableSetting
            title={
              usageIsWeekly
                ? t('auto.components.settings.GrokAccountsSection.a8f3e2c1b4', 'Weekly credits')
                : t('auto.components.settings.GrokAccountsSection.e6dadc1e2b', 'Monthly usage')
            }
            description={
              usageIsWeekly
                ? t(
                    'auto.components.settings.GrokAccountsSection.b7e2d9f0a3',
                    'Same weekly credit % as the grok /usage screen in the terminal.'
                  )
                : t(
                    'auto.components.settings.GrokAccountsSection.75e396bf42',
                    'Included monthly usage for Grok unified-billing accounts.'
                  )
            }
            keywords={['grok', 'xai', 'usage', 'credits', 'oauth']}
            className="py-3"
          >
            {usageWindow ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="min-w-9 font-medium tabular-nums">
                  {Math.round(usageWindow.usedPercent)}%
                </span>
                {usageWindow.resetDescription ? (
                  <span className="text-muted-foreground">
                    {t(
                      'auto.components.settings.GrokAccountsSection.c6d1a8f4e2',
                      'Resets {{when}}',
                      {
                        when: usageWindow.resetDescription
                      }
                    )}
                  </span>
                ) : null}
                {grokUsage?.usageMetadata?.authProvenance ? (
                  <span className="truncate text-muted-foreground">
                    {grokUsage.usageMetadata.authProvenance}
                  </span>
                ) : null}
              </div>
            ) : (
              <CliUsagePlaceholder
                rows={1}
                notes={0}
                loadingLabel={t(
                  'auto.components.settings.GrokAccountsSection.ad47a33f72',
                  'Loading…'
                )}
              />
            )}
          </SearchableSetting>
        ) : unavailableReason ? (
          <SearchableSetting
            title={t('auto.components.settings.GrokAccountsSection.0bb18642b7', 'Usage')}
            description={t(
              'auto.components.settings.GrokAccountsSection.a8f4139350',
              'Grok reported no usage percentage for this account.'
            )}
            keywords={['grok', 'xai', 'usage', 'credits', 'oauth']}
            className="py-3"
          >
            <p className="text-xs text-muted-foreground">{unavailableReason}</p>
          </SearchableSetting>
        ) : null}
      </SettingsGroup>
    </div>
  )
}
