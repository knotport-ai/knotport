// The writes waiting for the owner, from bots and from agents outside Knotport. It reads and answers
// the store the chats use, so an answer here clears the request everywhere.
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  decideSharedConnectorApproval,
  useSharedTaskRequests
} from '@/components/bots/items/shared-task-requests-store'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { WriteApprovalRequest } from '../../../../../shared/context-adapters/types'
import { writeApprovalDetails } from '../../../../../shared/context-adapters/write-approval-details'
import { IntegrationIconBadge } from '../../integrations/presentation/IntegrationIconBadge'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { connectionServiceName } from './connection-names'
import { timeAgo } from './time-ago'

/** "Comment on owner/repo#12" reads inside a sentence once its first word isn't capitalised. */
function insideSentence(summary: string): string {
  return /^[A-Z][a-z]/.test(summary) ? summary.charAt(0).toLowerCase() + summary.slice(1) : summary
}

function NeedsYouRow({ request }: { request: WriteApprovalRequest }): React.JSX.Element {
  const t = useTranslate()
  const detailsId = useId()
  // Open from the start: these arguments are what the owner says yes to.
  const [open, setOpen] = useState(true)
  const [answering, setAnswering] = useState<'approve' | 'decline' | null>(null)
  const [failed, setFailed] = useState(false)
  const details = writeApprovalDetails({ ...request, accountId: undefined }, t)
  const requester =
    request.requesterLabel ?? t('settings.connections.needsYou.someBot', 'A bot on this computer')

  const answer = async (approve: boolean): Promise<void> => {
    setAnswering(approve ? 'approve' : 'decline')
    setFailed(false)
    const settled = await decideSharedConnectorApproval(
      request.id,
      request.createdAt,
      approve
    ).catch(() => null)
    setAnswering(null)
    setFailed(settled === null || settled.status === 'failed')
  }

  return (
    <div data-settings-row="" data-connection-approval={request.id} className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 items-start gap-3">
          <IntegrationIconBadge bare id={request.connectorId} />
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground wrap-anywhere">
              {t('settings.connections.needsYou.wants', '{{requester}} wants to {{summary}}', {
                requester,
                summary: insideSentence(request.summary)
              })}
            </p>
            <p className="mt-0.5 text-settings-detail text-badge-neutral wrap-anywhere">
              {[
                connectionServiceName(String(request.connectorId), t),
                request.accountId,
                timeAgo(request.createdAt, t)
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {details.length > 0 ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={detailsId}
                className="mt-1 inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setOpen(!open)}
              >
                {t('settings.connections.needsYou.details', 'What it will send')}
                <ChevronRight
                  aria-hidden
                  className={cn(
                    'size-3 transition-transform motion-reduce:transition-none',
                    open && 'rotate-90'
                  )}
                />
              </button>
            ) : null}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={answering !== null}
            onClick={() => void answer(false)}
          >
            <BusyButtonLabel busy={answering === 'decline'}>
              {t('sharedTask.decline', 'Decline')}
            </BusyButtonLabel>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={answering !== null}
            onClick={() => void answer(true)}
          >
            <BusyButtonLabel busy={answering === 'approve'}>
              {t('sharedTask.approveOnce', 'Approve once')}
            </BusyButtonLabel>
          </Button>
        </div>
      </div>
      <Collapse open={open && details.length > 0} id={detailsId}>
        <dl className="grid grid-cols-[minmax(5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 pt-1.5 pl-8 text-xs">
          {details.map((detail) => (
            <div key={detail.field} className="col-span-full grid grid-cols-subgrid">
              <dt className="text-muted-foreground">{detail.label}</dt>
              <dd className="line-clamp-6 whitespace-pre-line text-foreground wrap-anywhere">
                {detail.value}
              </dd>
            </div>
          ))}
        </dl>
      </Collapse>
      <NoticeSlot open={failed}>
        {failed ? (
          <p role="alert" className="pt-1 pl-8 text-xs text-destructive">
            {t('sharedTask.approvalFailed', 'Approval failed')}
          </p>
        ) : null}
      </NoticeSlot>
    </div>
  )
}

export function ConnectionsNeedsYouGroup(): React.JSX.Element | null {
  const t = useTranslate()
  const pending = useSharedTaskRequests().approvals.filter(({ status }) => status === 'pending')
  return (
    <>
      <span role="status" className="sr-only">
        {t('settings.connections.needsYou.count', '{{count}} requests waiting', {
          count: pending.length,
          defaultValue_one: '{{count}} request waiting'
        })}
      </span>
      {pending.length > 0 ? (
        <SettingsGroup
          title={t('settings.connections.needsYou.title', 'Needs you')}
          description={t(
            'settings.connections.needsYou.description',
            'Nothing is sent until you approve it here, in the chat or on your phone.'
          )}
          action={
            <StatusBadge tone="warning">
              {t('settings.connections.needsYou.badge', '{{count}} waiting', {
                count: pending.length
              })}
            </StatusBadge>
          }
        >
          {pending.map((request) => (
            <NeedsYouRow key={request.id} request={request} />
          ))}
        </SettingsGroup>
      ) : null}
    </>
  )
}
