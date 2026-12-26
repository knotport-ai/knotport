// Where negotiated grants show up. In the Inspector the owner sees the governance policy and what
// waits for sign-off under Access & terms, and the grants issued with their usage under Activity;
// anyone else gets Negotiate, which opens the typed terms form. Shared with me lists the grants
// this account received, and My published leads with the requests that wait for the owner.
import { useState } from 'react'
import { Handshake } from 'lucide-react'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { GovernancePolicyControl } from './GovernancePolicyControl'
import { GrantsSection } from './GrantsSection'
import { NegotiateTermsDialog, type NegotiateTarget } from './NegotiateTermsDialog'
import { PendingApprovalsSection } from './PendingApprovalsSection'

export function InspectorGovernancePanel({
  resourceId
}: {
  resourceId: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div data-inspector-governance="" className="mt-3.5 flex flex-col gap-3.5">
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">
          {t('ucp.governance.title', 'Access requests')}
        </h3>
        <div className="rounded-lg bg-surface-inner px-3 py-2">
          <GovernancePolicyControl resourceId={resourceId} />
        </div>
      </section>
      <PendingApprovalsSection resourceId={resourceId} />
    </div>
  )
}

export function InspectorIssuedGrants({ resourceId }: { resourceId: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <GrantsSection
      side="granted_by_me"
      resourceId={resourceId}
      title={t('ucp.grants.issuedTitle', 'Grants issued')}
      emptyText={t('ucp.grants.issuedEmpty', 'No one has a grant for this yet.')}
    />
  )
}

export function InspectorNegotiateButton({
  target,
  onAskBot
}: {
  target: NegotiateTarget
  onAskBot?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        data-inspector-negotiate=""
        onClick={() => setOpen(true)}
      >
        <Handshake className="size-3.5" aria-hidden />
        {t('artifacts.discover.negotiate', 'Negotiate')}
      </Button>
      {open ? (
        <NegotiateTermsDialog
          open={open}
          onOpenChange={setOpen}
          target={target}
          {...(onAskBot ? { onAskBot } : {})}
        />
      ) : null}
    </>
  )
}

export function ReceivedGrantsPane({
  refreshSignal
}: {
  refreshSignal: number
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="max-w-2xl px-2" data-received-grants="">
      <GrantsSection
        side="granted_to_me"
        refreshSignal={refreshSignal}
        headingClassName="text-settings-heading font-semibold text-foreground"
        title={t('ucp.grants.receivedTitle', 'Grants')}
        emptyText={t(
          'ucp.grants.receivedEmpty',
          'Nothing granted to you yet. Negotiate access to an artifact from Discover.'
        )}
      />
    </div>
  )
}

export function OwnerPendingPane({ refreshSignal }: { refreshSignal: number }): React.JSX.Element {
  return (
    <PendingApprovalsSection
      refreshSignal={refreshSignal}
      className={cn('max-w-3xl py-3', RAIL_PAGE_GUTTER_X)}
    />
  )
}
