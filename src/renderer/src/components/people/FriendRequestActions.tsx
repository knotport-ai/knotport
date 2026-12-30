import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ContactRequestView } from './people-view-model'
import type { People } from './use-people'

export function FriendRequestActions({
  people,
  request,
  compact = false
}: {
  people: People
  request: ContactRequestView
  compact?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const activity = people.activity.requests.get(request.id)
  const pending = activity?.state.kind === 'pending' ? activity.answer : null
  const failed = activity?.state.kind === 'failed' ? activity.state.message : null
  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-1"
      aria-busy={pending !== null}
      data-friend-request-actions={request.id}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          size={compact ? 'xs' : 'toolbar'}
          variant="default"
          disabled={pending !== null}
          data-friend-request-accept={request.id}
          onClick={() => people.actions.accept(request)}
          busy={pending === 'accept'}
        >
          {t('people.requests.accept', 'Accept')}
        </Button>
        <Button
          type="button"
          size={compact ? 'xs' : 'toolbar'}
          variant="secondary"
          disabled={pending !== null}
          data-friend-request-decline={request.id}
          onClick={() => people.actions.decline(request)}
          busy={pending === 'reject'}
        >
          {t('people.requests.decline', 'Decline')}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-xs break-words text-destructive">
          {failed}
        </p>
      ) : null}
    </div>
  )
}
