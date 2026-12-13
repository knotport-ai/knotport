import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { usePeople } from './use-people'

function openAccountSettings(): void {
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
  state.openSettingsPage()
}

export function PeopleDevicePendingReviewNotice(): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      data-people-device-pending-review=""
      className="mx-0.5 my-1 flex flex-col gap-1.5 rounded-md bg-muted/40 px-2.5 py-2"
    >
      <div className="flex items-start gap-1.5">
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-semibold leading-4 text-foreground">
            {t('people.devicePendingReview.title', 'Device pending review')}
          </p>
          <p className="text-xs leading-4 text-muted-foreground">
            {t(
              'people.devicePendingReview.description',
              'Your contacts are safe. Verify this device in Account Settings, or confirm it from a trusted device, to sync your contacts.'
            )}
          </p>
        </div>
      </div>
      <div className="pl-5">
        <Button type="button" variant="outline" size="xs" onClick={openAccountSettings}>
          {t('people.devicePendingReview.action', 'Verify in Account Settings')}
        </Button>
      </div>
    </div>
  )
}

/** Subtle non-blocking notice above DM / Group chat composers while this device awaits approval. */
export function ChatDevicePendingReviewNotice(): React.JSX.Element | null {
  const t = useTranslate()
  const { snapshot } = usePeople()
  if (snapshot.kind === 'off' || !snapshot.devicePendingReview) {
    return null
  }
  return (
    <div
      role="status"
      data-chat-device-pending-review=""
      className="mb-1.5 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">
          {t(
            'people.chat.devicePendingReviewBanner',
            'This device is pending review — confirm it from a trusted device before sending messages.'
          )}
        </span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="xs"
        data-chat-device-pending-review-settings=""
        onClick={openAccountSettings}
        className="shrink-0"
      >
        {t('people.chat.accountSettings', 'Account Settings')}
      </Button>
    </div>
  )
}
