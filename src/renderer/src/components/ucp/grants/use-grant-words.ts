// Words and deterministic summaries for grants and typed terms: status pills, access modes,
// quotas, durations and the one-line terms summary an approval card reads.
import { useMemo } from 'react'
import { uiNumberFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  GovernanceMode,
  GrantAccessMode,
  NetworkGrant
} from '../../../../../shared/network/network-grant-wire'
import type { TypedTermsView } from '../../../../../shared/network/network-terms'

const COUNT_FORMAT: Intl.NumberFormatOptions = { maximumFractionDigits: 0 }
/** A request count in the reader's locale, such as `9,870`. */
export const formatCount = (n: number): string => uiNumberFormat(COUNT_FORMAT).format(n)

export type GrantStatusKey = 'active' | 'paused' | 'revoked' | 'expired' | 'other'

export function grantStatusKey(grant: NetworkGrant, nowMs: number): GrantStatusKey {
  const expires = grant.expires_at ? Date.parse(grant.expires_at) : Number.NaN
  if (grant.status === 'active' && Number.isFinite(expires) && expires <= nowMs) {
    return 'expired'
  }
  return (
    (['active', 'paused', 'revoked', 'expired'] as const).find((s) => s === grant.status) ?? 'other'
  )
}

/** `3 h`, `2 d`: the largest whole unit that keeps a duration exact, as terms are signed. */
export function formatSpan(seconds: number, t: Translate): string {
  const s = Math.max(0, Math.round(seconds))
  if (s >= 86_400 && s % 86_400 === 0) {
    return t('ucp.grants.spanDays', '{{n}} d', { n: s / 86_400 })
  }
  if (s >= 3_600) {
    return t('ucp.grants.spanHours', '{{n}} h', { n: Math.round(s / 3_600) })
  }
  return t('ucp.grants.spanMinutes', '{{n}} min', { n: Math.max(1, Math.round(s / 60)) })
}

/** Time left, rounded down: whole days from two days on, so `6 d` rather than `159 h`. */
export function formatTimeLeft(seconds: number, t: Translate): string {
  return seconds >= 172_800
    ? t('ucp.grants.spanDays', '{{n}} d', { n: Math.floor(seconds / 86_400) })
    : formatSpan(seconds, t)
}

function makeWords(t: Translate) {
  const access: Record<GrantAccessMode, string> = {
    pull: t('ucp.grants.accessPull', 'Pull files'),
    invoke: t('ucp.grants.accessInvoke', 'Invoke'),
    both: t('ucp.grants.accessBoth', 'Pull and invoke')
  }
  const status: Record<GrantStatusKey, string> = {
    active: t('ucp.grants.statusActive', 'Active'),
    paused: t('ucp.grants.statusPaused', 'Paused'),
    revoked: t('ucp.grants.statusRevoked', 'Revoked'),
    expired: t('ucp.grants.statusExpired', 'Expired'),
    other: t('ucp.grants.statusOther', 'Pending')
  }
  const modes: Record<GovernanceMode, string> = {
    ask_every_time: t('ucp.governance.askEveryTime', 'Ask every time'),
    auto_within_policy: t('ucp.governance.autoWithinPolicy', 'Auto within policy'),
    autonomous_within_cap: t('ucp.governance.autonomousWithinCap', 'Autonomous within cap')
  }
  const retention = {
    none: t('ucp.grants.retentionNone', 'No retention'),
    session_only: t('ucp.grants.retentionSession', 'Session only'),
    unspecified: t('ucp.grants.retentionUnspecified', 'Retention unspecified')
  }
  return {
    t,
    access,
    status,
    modes,
    retention,
    free: t('ucp.grants.free', 'Free'),
    perDay: (count: number) => t('ucp.grants.perDay', '{{n}}/day', { n: formatCount(count) }),
    total: (count: number) =>
      t('ucp.grants.totalRequests', '{{n}} total', { n: formatCount(count) }),
    /** One deterministic line for typed terms, the same everywhere they are shown. */
    termsLine: (view: TypedTermsView): string =>
      [
        view.accessMode ? access[view.accessMode] : null,
        t('ucp.grants.perDay', '{{n}}/day', { n: formatCount(view.dailyQuota ?? 100) }),
        view.totalQuota !== null
          ? t('ucp.grants.totalRequests', '{{n}} total', { n: formatCount(view.totalQuota) })
          : null,
        formatSpan(view.durationSeconds ?? 86_400, t),
        view.retention ? retention[view.retention] : null,
        view.operations.length > 0 ? view.operations.join(', ') : null,
        t('ucp.grants.free', 'Free')
      ]
        .filter((part): part is string => Boolean(part))
        .join(' · ')
  }
}

export type GrantWords = ReturnType<typeof makeWords>

export function useGrantWords(): GrantWords {
  const t = useTranslate()
  return useMemo(() => makeWords(t), [t])
}
