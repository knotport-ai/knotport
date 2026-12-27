// The Knotport Network side of a Bot Item: an order waiting on the owner draws its approval card,
// read fresh from the seller's checkout, and a negotiation a quiet row.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Handshake } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import type { BotItemLinkView } from '../../../../../shared/bots/bot-items'
import { botItemUcpLinkRows } from '../../../../../shared/bots/bot-item-ucp-links'
import type { NetworkResource } from '../../../../../shared/ucp/ucp-wire'
import { InlineUcpActivityBlock } from '../../ucp/InlineUcpActivityBlock'
import { checkoutActivityView } from '../../ucp/ucp-checkout-activity'
import { ucpRpc, type UcpCheckoutView } from '../../ucp/ucp-rpc'

export type BotItemUcpPorts = {
  getCheckout: typeof ucpRpc.getCheckout
  getResource: (resourceId: string) => Promise<NetworkResource>
  approveCheckout: typeof ucpRpc.approveCheckout
  declineCheckout: typeof ucpRpc.declineCheckout
}

const DEFAULT_PORTS: BotItemUcpPorts = {
  getCheckout: (params) => ucpRpc.getCheckout(params),
  getResource: (resourceId) => ucpRpc.getResource(resourceId),
  approveCheckout: (params) => ucpRpc.approveCheckout(params),
  declineCheckout: (params) => ucpRpc.declineCheckout(params)
}

/** The height of a waiting order's card, so the lines below stay put when it takes this one's place. */
const ORDER_MIN_HEIGHT = 'min-h-22'

type OrderState =
  | { kind: 'loading' }
  | { kind: 'error'; error: unknown }
  | { kind: 'ready'; view: UcpCheckoutView; resource: NetworkResource | null }

function BotItemUcpOrder({
  checkoutId,
  ports
}: {
  checkoutId: string
  ports: BotItemUcpPorts
}): React.JSX.Element {
  const t = useTranslate()
  const [state, setState] = useState<OrderState>({ kind: 'loading' })
  const [retrying, setRetrying] = useState(false)
  const latest = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    // Try again, approving and declining each read the order again; only the newest read speaks.
    // No `finally`: React Compiler skips a component that has one.
    const request = ++latest.current
    setRetrying(true)
    try {
      const view = await ports.getCheckout({ checkoutId })
      const resource = await ports.getResource(view.resourceId).catch(() => null)
      if (request === latest.current) {
        setState({ kind: 'ready', view, resource })
        setRetrying(false)
      }
    } catch (err) {
      if (request === latest.current) {
        setState({ kind: 'error', error: err })
        setRetrying(false)
      }
    }
  }, [checkoutId, ports])

  // The order is read again when the language changes.
  useEffect(() => {
    void load()
  }, [load, t])

  if (state.kind === 'loading') {
    return (
      <div
        className={ORDER_MIN_HEIGHT}
        role="status"
        aria-busy="true"
        aria-label={t('bots.items.ucp.loadingOrder', 'Loading the order…')}
      >
        <Skeleton className="my-1 h-6 w-44 rounded" />
      </div>
    )
  }
  if (state.kind === 'error') {
    const failure = describeLoadFailure(
      state.error,
      t('emptyState.bots.orderNoun', 'the order'),
      t,
      { title: t('emptyState.bots.orderLoadFailed', 'Couldn’t load the order') }
    )
    return (
      <div className={ORDER_MIN_HEIGHT}>
        <EmptyState
          size="row"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={{ retry: true, busy: retrying, onClick: () => void load() }}
          className="px-0 py-1 text-2xs"
        />
      </div>
    )
  }
  const pending = state.view.checkout.owner_approval_state === 'pending'
  return (
    <InlineUcpActivityBlock
      activity={checkoutActivityView(
        state.view,
        state.resource,
        t('bots.items.ucp.buyer', 'A Knotport Network buyer')
      )}
      canApprove={pending}
      onApprove={async (args) => {
        await ports.approveCheckout(args)
        await load()
      }}
      onDecline={async (args) => {
        await ports.declineCheckout(args)
        await load()
      }}
    />
  )
}

export function BotItemUcpLinks({
  links,
  ports = DEFAULT_PORTS
}: {
  links: readonly BotItemLinkView[]
  ports?: BotItemUcpPorts
}): React.JSX.Element | null {
  const t = useTranslate()
  const rows = botItemUcpLinkRows(links)
  if (rows.length === 0) {
    return null
  }
  return (
    <div className="mt-1.5 flex flex-col gap-1.5" data-bot-item-ucp-links="">
      {rows.map((row) =>
        row.kind === 'ucp_order' ? (
          <BotItemUcpOrder key={row.key} checkoutId={row.ref} ports={ports} />
        ) : (
          <div
            key={row.key}
            data-bot-item-ucp-negotiation={row.ref}
            className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground"
          >
            <Handshake className="size-3 shrink-0" aria-hidden />
            <span className="truncate">
              {t('bots.items.ucp.negotiation', 'Knotport Network negotiation')}
            </span>
            <SmartTruncate text={row.ref} className="font-mono" />
          </div>
        )
      )}
    </div>
  )
}
