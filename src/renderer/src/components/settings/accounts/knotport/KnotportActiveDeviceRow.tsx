import type { Dispatch, SetStateAction } from 'react'
import { Globe, Laptop, Loader2, Smartphone } from 'lucide-react'
import { toast } from 'sonner'
import { StatusBadge } from '@/components/ui/status-badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  PeopleAccountSecurityOverview,
  PeopleAccountSessionSummary
} from '../../../../../../shared/conversations/people'

function formatSessionTimestamp(iso: string, locale: string): string | null {
  if (!iso) {
    return null
  }
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) {
    return null
  }
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(new Date(parsed))
}

function DeviceSessionIcon({
  session
}: {
  session: PeopleAccountSessionSummary
}): React.JSX.Element {
  const platform = session.platform?.toLowerCase() ?? ''
  if (platform.includes('ios') || platform.includes('android') || platform.includes('iphone')) {
    return <Smartphone className="size-4" aria-hidden />
  }
  if (session.kind === 'web') {
    return <Globe className="size-4" aria-hidden />
  }
  return <Laptop className="size-4" aria-hidden />
}

export async function revokeSessionEntry(args: {
  sessionId: string
  setRevokingId: (id: string | null) => void
  setSecurity: Dispatch<SetStateAction<PeopleAccountSecurityOverview | null>>
  t: Translate
}): Promise<void> {
  args.setRevokingId(args.sessionId)
  try {
    const result = await window.api.people.revokeAccountSession({ sessionId: args.sessionId })
    if (!result.ok) {
      toast.error(
        args.t('settings.knotportAccount.revokeSessionFailed', 'Could not sign out device.')
      )
      return
    }
    if (!result.value.available) {
      toast.error(
        args.t(
          'settings.knotportAccount.revokeSessionWebOnly',
          'Manage active devices on knotport.com.'
        )
      )
      return
    }
    args.setSecurity((current) =>
      current?.available
        ? {
            ...current,
            sessions: current.sessions.filter((entry) => entry.id !== args.sessionId)
          }
        : current
    )
    toast.success(args.t('settings.knotportAccount.sessionRevoked', 'Signed out device'))
  } catch {
    toast.error(
      args.t('settings.knotportAccount.revokeSessionFailed', 'Could not sign out device.')
    )
  } finally {
    args.setRevokingId(null)
  }
}

export async function confirmDeviceEntry(args: {
  deviceId: string
  setConfirmingDeviceId: (id: string | null) => void
  setSecurity: Dispatch<SetStateAction<PeopleAccountSecurityOverview | null>>
  t: Translate
}): Promise<void> {
  if (typeof window.api?.people?.confirmAccountDevice !== 'function') {
    toast.error(
      args.t(
        'settings.knotportAccount.confirmDeviceWebOnly',
        'Confirm pending devices on knotport.com.'
      )
    )
    return
  }
  args.setConfirmingDeviceId(args.deviceId)
  try {
    const result = await window.api.people.confirmAccountDevice({ deviceId: args.deviceId })
    if (!result.ok) {
      toast.error(
        args.t('settings.knotportAccount.confirmDeviceFailed', 'Could not confirm device.')
      )
      return
    }
    if (!result.value.available) {
      toast.error(
        args.t(
          'settings.knotportAccount.confirmDeviceWebOnly',
          'Confirm pending devices on knotport.com.'
        )
      )
      return
    }
    if (!result.value.confirmed) {
      toast.error(
        args.t(
          'settings.knotportAccount.confirmDeviceNotFound',
          'This device is no longer waiting for confirmation.'
        )
      )
      return
    }
    args.setSecurity((current) =>
      current?.available
        ? {
            ...current,
            sessions: current.sessions.map((entry) =>
              entry.deviceId === args.deviceId
                ? { ...entry, authorizationState: 'confirmed' }
                : entry
            )
          }
        : current
    )
    toast.success(args.t('settings.knotportAccount.deviceConfirmed', 'Device confirmed'))
  } catch {
    toast.error(args.t('settings.knotportAccount.confirmDeviceFailed', 'Could not confirm device.'))
  } finally {
    args.setConfirmingDeviceId(null)
  }
}

export function KnotportActiveDeviceRow({
  session,
  currentDevicePendingReview,
  canManageOtherSessions,
  isRevoking,
  isConfirming,
  onRevoke,
  onConfirm
}: {
  session: PeopleAccountSessionSummary
  currentDevicePendingReview: boolean
  canManageOtherSessions: boolean
  isRevoking: boolean
  isConfirming: boolean
  onRevoke: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const title =
    session.deviceName ||
    session.appName ||
    (session.kind === 'web'
      ? t('settings.knotportAccount.webBrowserSession', 'Web browser')
      : 'Knotport Desktop')
  const lastUsed = formatSessionTimestamp(session.lastUsedAt, locale)
  const meta = [
    session.appName && session.deviceName ? session.appName : null,
    session.platform,
    session.signInMethod,
    lastUsed
      ? t('settings.knotportAccount.lastActiveAt', 'Active {{when}}', { when: lastUsed })
      : null
  ]
    .filter(Boolean)
    .join(' · ')
  const isPendingReview = session.current
    ? currentDevicePendingReview
    : session.authorizationState === 'pending_review'
  const showConfirmAction = !session.current && isPendingReview && canManageOtherSessions

  return (
    <div
      data-settings-row=""
      data-active-device-session={session.id}
      className="flex flex-wrap items-center justify-between gap-3 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-muted-foreground">
          <DeviceSessionIcon session={session} />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-medium text-foreground">{title}</p>
            {session.current ? (
              <StatusBadge variant="tag">
                {t('settings.knotportAccount.thisDeviceBadge', 'This device')}
              </StatusBadge>
            ) : null}
            {isPendingReview ? (
              <StatusBadge tone="warning">
                {t('settings.knotportAccount.pendingReviewBadge', 'Pending review')}
              </StatusBadge>
            ) : null}
          </div>
          {meta ? <p className="truncate text-xs text-muted-foreground">{meta}</p> : null}
        </div>
      </div>
      {!session.current ? (
        <div className="flex shrink-0 items-center gap-2">
          {showConfirmAction ? (
            <Button
              type="button"
              variant="default"
              size="xs"
              data-confirm-device={session.deviceId}
              disabled={isConfirming || isRevoking}
              onClick={onConfirm}
            >
              {isConfirming ? <Loader2 className="animate-spin" /> : null}
              {t('settings.knotportAccount.confirmDeviceAction', 'Confirm')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-revoke-session={session.id}
            disabled={isRevoking || isConfirming || !canManageOtherSessions}
            onClick={onRevoke}
          >
            {isRevoking ? <Loader2 className="animate-spin" /> : null}
            {t('auto.components.settings.knotportAccount.signOut', 'Sign out')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
