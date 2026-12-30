import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { useAppStore } from '@/store'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { ScopedWorkspaceBrowser } from './ScopedWorkspaceBrowser'
import { ScopedShareActions } from './ScopedShareActions'
import type {
  CollaborationShare,
  CollaborationShareReceipt,
  CollaborationShareScope
} from '../../../../../shared/conversations/collaboration-wire'
import type {
  ScopedShareAction,
  ScopedShareDirection,
  ScopedSharesPanelApi
} from './ScopedSharesPanel'

export function useShareScopeLabels(): Record<CollaborationShareScope, string> {
  const t = useTranslate()
  return {
    view: t('collaboration.shares.scope.view', 'View'),
    edit_files: t('collaboration.shares.scope.edit', 'Edit files'),
    run_bot: t('collaboration.shares.scope.run', 'Run the bot'),
    publish_output: t('collaboration.shares.scope.publish', 'Publish output')
  }
}

/** A shared version lives on its group's shelf, so opening it means going to that group. */
function OpenSharedVersionGroup({
  share,
  onOpened
}: {
  share: CollaborationShare
  onOpened: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { accountId, groups } = useUnifiedGroups()
  const group = groups.find((entry) => entry.id === share.spaceId)
  if (!accountId || !group) {
    return null
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="justify-self-start"
      onClick={() => {
        useAppStore.getState().openGroupChat({ accountId, conversationId: group.id })
        onOpened()
      }}
    >
      {t('collaboration.shares.openGroup', 'Open {{group}}', { group: group.title })}
    </Button>
  )
}

export function ScopedShareReview({
  share,
  direction,
  api,
  onClose,
  onDecided
}: {
  share: CollaborationShare
  direction: ScopedShareDirection
  api: ScopedSharesPanelApi
  onClose: () => void
  onDecided: (share: CollaborationShare) => void
}): React.JSX.Element {
  const t = useTranslate()
  const scopeLabels = useShareScopeLabels()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [receipts, setReceipts] = useState<CollaborationShareReceipt[] | null>(null)
  const [activityFailed, setActivityFailed] = useState(false)
  const operations = useRef<Partial<Record<ScopedShareAction, string>>>({})
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    let current = true
    void api.receipts({ shareId: share.shareId }).then(
      (result) => {
        if (current) {
          setReceipts(result.items)
        }
      },
      () => {
        if (current) {
          setActivityFailed(true)
        }
      }
    )
    return () => {
      current = false
      mounted.current = false
    }
  }, [api, share.shareId, share.version])

  const decide = async (action: ScopedShareAction): Promise<void> => {
    const operationId = (operations.current[action] ??= createNonSecureContextUuid())
    setBusy(true)
    setFailure(null)
    try {
      const current = await api.decide(action, {
        shareId: share.shareId,
        operationId,
        expectedVersion: share.version
      })
      if (mounted.current) {
        onDecided(current)
      }
    } catch {
      if (mounted.current) {
        setFailure(
          t(
            'collaboration.shares.decisionFailed',
            'Could not update access. Refresh and try again.'
          )
        )
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }

  const receiptLabels: Record<CollaborationShareReceipt['type'], string> = {
    offered: t('collaboration.shares.receipt.offered', 'Access offered'),
    accepted: t('collaboration.shares.receipt.accepted', 'Access accepted'),
    declined: t('collaboration.shares.receipt.declined', 'Access declined'),
    expired: t('collaboration.shares.receipt.expired', 'Access expired'),
    revoked: t('collaboration.shares.receipt.revoked', 'Access revoked'),
    output_published: t('collaboration.shares.receipt.published', 'Posted output')
  }
  const intlLocale = useIntlLocale()
  const date = new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' })
  const canDecide = direction === 'incoming' && share.state === 'pending'
  const canRevoke =
    direction === 'outgoing' && (share.state === 'pending' || share.state === 'accepted')

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent steadyTop size="form" density="compact" busy={busy}>
        <DialogHeader>
          <DialogTitle size="compact">{share.targetLabel}</DialogTitle>
          <DialogDescription size="compact">
            {t('collaboration.shares.review', 'Review access')}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-md bg-muted/40 p-3 text-settings-detail">
          <dt className="text-muted-foreground">{t('collaboration.shares.owner', 'Shared by')}</dt>
          <dd>{share.issuer.displayName ?? share.issuer.id}</dd>
          <dt className="text-muted-foreground">
            {t('collaboration.shares.recipient', 'Recipient')}
          </dt>
          <dd>{share.recipientDisplayName ?? share.recipientAccountId}</dd>
          <dt className="text-muted-foreground">
            {t('collaboration.shares.permission', 'Access')}
          </dt>
          <dd>
            {(share.state === 'accepted' ? share.effectiveScopes : share.scopes)
              .map((scope) => scopeLabels[scope])
              .join(', ')}
          </dd>
          <dt className="text-muted-foreground">{t('collaboration.shares.expiry', 'Expires')}</dt>
          <dd>
            <time dateTime={share.expiresAt}>{date.format(new Date(share.expiresAt))}</time>
          </dd>
          {share.hostOnline !== null ? (
            <>
              <dt className="text-muted-foreground">{t('collaboration.shares.host', 'Host')}</dt>
              <dd>
                {share.hostOnline
                  ? t('collaboration.shares.online', 'Online')
                  : t('collaboration.shares.offline', 'Host offline')}
              </dd>
            </>
          ) : null}
          {share.ownerApprovalRequired ? (
            <>
              <dt className="text-muted-foreground">
                {t('collaboration.shares.approval', 'Owner approval')}
              </dt>
              <dd>{t('collaboration.shares.approvalRequired', 'Required for bot runs')}</dd>
            </>
          ) : null}
        </dl>
        {direction === 'incoming' &&
        share.targetKind === 'workspace' &&
        share.state === 'accepted' &&
        share.effectiveScopes.includes('view') ? (
          <ScopedWorkspaceBrowser
            shareId={share.shareId}
            readOnly={!share.effectiveScopes.includes('edit_files')}
          />
        ) : null}
        {direction === 'incoming' &&
        share.targetKind === 'artifact' &&
        share.effectiveScopes.includes('view') ? (
          <OpenSharedVersionGroup share={share} onOpened={onClose} />
        ) : null}
        {direction === 'incoming' && share.state === 'accepted' ? (
          <ScopedShareActions share={share} />
        ) : null}
        <section className="space-y-1">
          <h3 className="font-semibold text-settings-heading">
            {t('collaboration.shares.activity', 'Activity')}
          </h3>
          {activityFailed ? (
            <p role="status" className="text-settings-detail text-muted-foreground">
              {t('collaboration.shares.activityFailed', 'Activity is unavailable.')}
            </p>
          ) : null}
          <ol
            className="max-h-36 overflow-y-auto scrollbar-sleek"
            aria-busy={!receipts && !activityFailed}
          >
            {receipts?.map((receipt) => (
              <li
                key={receipt.eventId}
                className="flex min-w-0 items-center justify-between gap-2 py-1 text-settings-detail"
              >
                {receipt.result && api.openResult ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    className="min-w-0 justify-start"
                    onClick={() => {
                      const result = receipt.result
                      if (result) {
                        void api
                          .openResult?.(result)
                          .catch(() =>
                            setFailure(
                              t(
                                'collaboration.shares.resultUnavailable',
                                'This result is unavailable.'
                              )
                            )
                          )
                      }
                    }}
                  >
                    <ArrowUpRight aria-hidden />
                    <span className="truncate">
                      {t('collaboration.shares.postedResult', 'Posted {{name}}', {
                        name: receipt.result.name
                      })}
                    </span>
                  </Button>
                ) : (
                  <span>{receiptLabels[receipt.type]}</span>
                )}
                <time className="shrink-0 text-muted-foreground" dateTime={receipt.occurredAt}>
                  {date.format(new Date(receipt.occurredAt))}
                </time>
              </li>
            ))}
          </ol>
        </section>
        {failure ? (
          <p role="alert" className="text-settings-detail text-destructive">
            {failure}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" size="xs" disabled={busy}>
              {t('collaboration.shares.close', 'Close')}
            </Button>
          </DialogClose>
          {canDecide ? (
            <>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void decide('decline')}
              >
                {t('collaboration.shares.declineAction', 'Decline')}
              </Button>
              <Button size="xs" disabled={busy} onClick={() => void decide('accept')}>
                {t('collaboration.shares.acceptAction', 'Accept')}
              </Button>
            </>
          ) : null}
          {canRevoke ? (
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => void decide('revoke')}
            >
              {t('collaboration.shares.revokeAction', 'Revoke access')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
