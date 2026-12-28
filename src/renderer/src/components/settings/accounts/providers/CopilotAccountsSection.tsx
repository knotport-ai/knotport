import { useState } from 'react'
import { ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { createAsyncCache } from '@/hooks/use-cached-async'
import { cn } from '@/lib/class-names'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { useAppStore } from '../../../../store/index'
import { Badge } from '../../../ui/badge'
import { Button } from '../../../ui/button'
import type {
  CopilotAccountStatus,
  ProviderRateLimits
} from '../../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { COPILOT_AIC_BUCKET_NAME } from '../../../../../../shared/agent-usage/rate-limits/copilot-usage-buckets'
import { clampUsedPercent } from '../../../../../../shared/agent-usage/display/usage-percentage-display'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { ACCOUNTS_SECTION_IDS } from '../accounts-search'
import {
  CLI_SIGN_IN_TAGGED_LINE_CLASS,
  CliSignInPlaceholder,
  CliUsagePlaceholder
} from './CliSignInPlaceholder'
import { useCliSignIn, type CliSignIn } from './use-cli-sign-in'

const COPILOT_SETTINGS_URL = 'https://github.com/settings/copilot'
const SEARCH_KEYWORDS = ['copilot', 'github', 'aic', 'ai credits', 'usage', 'rate limit']

function sourceLabel(
  source: CopilotAccountStatus['source'],
  t: Translate = translate
): string | null {
  if (source === 'gh-cli') {
    return t('auto.components.settings.CopilotAccountsSection.source.ghCli', 'GitHub CLI')
  }
  if (source === 'cli-cache') {
    return t('auto.components.settings.CopilotAccountsSection.source.cliCache', 'Copilot CLI cache')
  }
  return null
}

function formatResetDate(resetsAt: number | null, locale: string): string | null {
  if (!resetsAt) {
    return null
  }
  try {
    return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(
      new Date(resetsAt)
    )
  } catch {
    return null
  }
}

async function runCopilotRefresh(
  refresh: () => Promise<void>,
  setRefreshing: (value: boolean) => void
): Promise<void> {
  setRefreshing(true)
  try {
    await refresh()
  } finally {
    setRefreshing(false)
  }
}

export const copilotStatuses = createAsyncCache<CliSignIn<CopilotAccountStatus>>()
const SIGNED_OUT: CopilotAccountStatus = {
  signedIn: false,
  login: null,
  host: null,
  planType: null,
  source: null,
  mismatchLogin: null,
  error: null
}

async function readCopilotStatus(): Promise<CopilotAccountStatus> {
  try {
    return await window.api.copilotAccounts.getStatus()
  } catch (error) {
    console.error('Failed to load Copilot account status:', error)
    throw error
  }
}

/** One login can exist on several GitHub hosts, so its name includes the host. */
function copilotAccount({ host, login }: CopilotAccountStatus): string {
  return `${host}:${login?.toLowerCase()}`
}

function copilotUsageAccount({ usageMetadata }: ProviderRateLimits): string | undefined {
  return usageMetadata?.authProvenance
}

export function CopilotAccountsSection({
  host
}: {
  /** Whose sign-in it is: this computer, or the web client's server. */
  host: string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const refreshCopilotRateLimits = useAppStore((s) => s.refreshCopilotRateLimits)
  const [refreshing, setRefreshing] = useState(false)
  const {
    status: signIn,
    usage: copilotUsage,
    outgoingUsage,
    error: loadError
  } = useCliSignIn(copilotStatuses, {
    host,
    provider: 'copilot',
    read: readCopilotStatus,
    refreshUsage: refreshCopilotRateLimits,
    accountOf: copilotAccount,
    usageAccountOf: copilotUsageAccount
  })
  const status = signIn ?? (loadError === null ? null : SIGNED_OUT)
  const statusError =
    loadError === null
      ? (status?.error ?? null)
      : loadError instanceof Error
        ? loadError.message
        : t(
            'auto.components.settings.CopilotAccountsSection.statusLoadFailed',
            'Unable to read Copilot CLI sign-in'
          )

  const handleRefreshUsage = (): void => {
    void runCopilotRefresh(refreshCopilotRateLimits, setRefreshing)
  }

  const reading = refreshing || outgoingUsage !== null
  const signedIn = status?.signedIn === true
  const buckets = copilotUsage?.buckets ?? []
  const aicBucket = buckets.find((bucket) => bucket.name === COPILOT_AIC_BUCKET_NAME) ?? null
  const secondaryBuckets = buckets.filter((bucket) => bucket.name !== COPILOT_AIC_BUCKET_NAME)
  const planType = status?.planType ?? copilotUsage?.planType ?? null
  const effectiveSource: CopilotAccountStatus['source'] =
    copilotUsage?.usageMetadata?.credentialSource === 'gh-cli'
      ? 'gh-cli'
      : copilotUsage?.usageMetadata?.credentialSource === 'cli-cache'
        ? 'cli-cache'
        : (status?.source ?? null)
  const readingSource = sourceLabel(effectiveSource, t)
  const resetDate = formatResetDate(aicBucket?.resetsAt ?? buckets[0]?.resetsAt ?? null, intlLocale)
  const outgoingBuckets = outgoingUsage?.buckets ?? []
  const outgoingNotes = [outgoingBuckets.some((bucket) => bucket.resetsAt), outgoingUsage?.error]
  const unavailableReason =
    signedIn && buckets.length === 0
      ? copilotUsage?.status === 'unavailable' || copilotUsage?.status === 'error'
        ? (copilotUsage.error ?? null)
        : null
      : null
  const staleUsageError =
    signedIn && copilotUsage?.status === 'error' && buckets.length > 0
      ? (copilotUsage.error ?? null)
      : null

  return (
    <div id={ACCOUNTS_SECTION_IDS.copilot} className="scroll-mt-6">
      <SettingsGroup
        title={
          <span className="flex items-center gap-2">
            <AgentIcon agent="copilot" size={16} />
            {t('auto.components.settings.CopilotAccountsSection.title', 'GitHub Copilot')}
          </span>
        }
        description={t(
          'auto.components.settings.CopilotAccountsSection.subtitle',
          'Shows AI credit usage for your Copilot CLI sign-in on this computer. Knotport never uses or stores your GitHub token.'
        )}
        action={
          <a
            href={COPILOT_SETTINGS_URL}
            target="_blank"
            onClick={openAppHttpLinkFromAnchor}
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            {t('auto.components.settings.CopilotAccountsSection.settingsLink', 'Copilot settings')}
            <ExternalLink className="size-3" />
          </a>
        }
      >
        <div className="flex items-start gap-3 py-3">
          <ShieldCheck
            className={cn(
              'mt-0.5 size-4 shrink-0',
              signedIn && buckets.length > 0 ? 'text-foreground' : 'text-muted-foreground'
            )}
          />
          <div className="min-w-0 flex-1 space-y-1">
            {status === null ? (
              <CliSignInPlaceholder
                tagged
                title={t('auto.components.settings.CopilotAccountsSection.signedIn', 'Signed in')}
                detail={t(
                  'auto.components.settings.CopilotAccountsSection.signedInGeneric',
                  'Signed in via Copilot CLI on this computer.'
                )}
                loadingLabel={t(
                  'auto.components.settings.CopilotAccountsSection.loading',
                  'Loading…'
                )}
              />
            ) : signedIn ? (
              <>
                <div className={CLI_SIGN_IN_TAGGED_LINE_CLASS}>
                  <p className="truncate text-xs font-medium">
                    {status?.login
                      ? `@${status.login}`
                      : t('auto.components.settings.CopilotAccountsSection.signedIn', 'Signed in')}
                  </p>
                  {planType ? <Badge variant="secondary">{planType}</Badge> : null}
                  {status?.host && status.host !== 'github.com' ? (
                    <span className="text-xs text-muted-foreground">{status.host}</span>
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {readingSource
                    ? t(
                        'auto.components.settings.CopilotAccountsSection.signedInFrom',
                        'Signed in. Knotport reads AI credits from {{source}}.',
                        { source: readingSource }
                      )
                    : t(
                        'auto.components.settings.CopilotAccountsSection.signedInGeneric',
                        'Signed in via Copilot CLI on this computer.'
                      )}
                </p>
                {status?.mismatchLogin && effectiveSource === 'cli-cache' ? (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'auto.components.settings.CopilotAccountsSection.ghMismatch',
                      'GitHub CLI is signed in as @{{ghLogin}}; using Copilot CLI cache for @{{copilotLogin}}.',
                      { ghLogin: status.mismatchLogin, copilotLogin: status.login ?? '' }
                    )}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <p className={cn('text-xs font-medium', CLI_SIGN_IN_TAGGED_LINE_CLASS)}>
                  {t(
                    'auto.components.settings.CopilotAccountsSection.signedOut',
                    'No GitHub Copilot CLI sign-in found on this computer'
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.CopilotAccountsSection.signedOutHelp',
                    'Run copilot login in a terminal, then click Refresh usage here.'
                  )}
                </p>
              </>
            )}
            {statusError ? <p className="text-xs text-destructive">{statusError}</p> : null}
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
            {t('auto.components.settings.CopilotAccountsSection.refreshUsage', 'Refresh usage')}
          </Button>
        </div>

        {outgoingUsage || buckets.length > 0 ? (
          <SearchableSetting
            title={t('auto.components.settings.CopilotAccountsSection.usageTitle', 'AI credits')}
            description={t(
              'auto.components.settings.CopilotAccountsSection.usageDescription',
              'The status bar shows your remaining AI credits. Chat and Completions appear in usage details.'
            )}
            keywords={SEARCH_KEYWORDS}
            className="py-3"
          >
            {outgoingUsage ? (
              <CliUsagePlaceholder
                tagged
                rows={outgoingBuckets.length}
                notes={outgoingNotes.filter(Boolean).length}
                loadingLabel={t(
                  'auto.components.settings.CopilotAccountsSection.loading',
                  'Loading…'
                )}
              />
            ) : (
              <div className="space-y-1.5">
                {aicBucket ? (
                  <div className="flex items-center gap-2 text-xs">
                    <Badge variant="secondary">
                      <span className="tabular-nums">
                        {Math.round(100 - clampUsedPercent(aicBucket.usedPercent))}%
                      </span>
                    </Badge>
                    <span className="text-muted-foreground">
                      {t(
                        'auto.components.settings.CopilotAccountsSection.aicRemaining',
                        'AI credits remaining'
                      )}
                    </span>
                  </div>
                ) : null}
                {secondaryBuckets.map((bucket) => (
                  <div key={bucket.name} className="flex items-center gap-2 text-xs">
                    <Badge variant="outline">
                      <span className="tabular-nums">
                        {Math.round(100 - clampUsedPercent(bucket.usedPercent))}%
                      </span>
                    </Badge>
                    <span className="text-muted-foreground">{bucket.name}</span>
                  </div>
                ))}
                {resetDate ? (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'auto.components.settings.CopilotAccountsSection.resets',
                      'Resets {{when}}',
                      {
                        when: resetDate
                      }
                    )}
                  </p>
                ) : null}
                {staleUsageError ? (
                  <p className="text-xs text-destructive">
                    {t(
                      'auto.components.settings.CopilotAccountsSection.staleUsage',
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
            title={t('auto.components.settings.CopilotAccountsSection.usageLabel', 'Usage')}
            description={t(
              'auto.components.settings.CopilotAccountsSection.noAllowance',
              'Copilot reported no AI credit allowance for this account.'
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
