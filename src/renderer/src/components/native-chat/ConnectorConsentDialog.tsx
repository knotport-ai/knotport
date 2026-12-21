import { PortalContainerContext } from '../ui/portal-container-context'
import { useRef, useState, type ReactNode } from 'react'
import { Eye, Plug, SlidersHorizontal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DialogClose
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatOffer } from './NativeChatOfferActions'

type ConsentDetails = {
  service: string
  botName: string
  icon: ReactNode
  consentIcon?: ReactNode
  detail?: string | undefined
  unlocks: ReactNode
  review?: string
  reviewTitle?: string
  control?: string
}

export function ConnectorConsentDialog({
  service,
  botName,
  icon,
  consentIcon,
  detail,
  unlocks,
  control,
  review,
  reviewTitle,
  onContinue
}: ConsentDetails & { onContinue: () => void }): React.JSX.Element {
  const t = useTranslate()
  const rows = [
    { Icon: Plug, title: t('connectorConsent.unlock', 'What this unlocks'), body: unlocks },
    {
      Icon: SlidersHorizontal,
      title: t('connectorConsent.control', 'You control access'),
      body:
        control ?? t('connectorConsent.disconnect', 'Disconnect this bot anytime in Connectors.')
    },
    {
      Icon: Eye,
      title: reviewTitle ?? t('connectorConsent.review', 'Review changes'),
      body:
        review ??
        t('connectorConsent.check', 'Check what the bot shares or changes in your account.')
    }
  ]
  const continuing = useRef(false)
  // The consent decision belongs to the full window, even inside a pane with its own portal.
  return (
    <PortalContainerContext.Provider value={null}>
      <DialogContent
        surface="security"
        scrollable
        density="consent"
        className="[overflow-wrap:anywhere]"
        onCloseAutoFocus={(event) => {
          if (continuing.current) {
            event.preventDefault()
          }
          continuing.current = false
        }}
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <div className={cn('my-2', !consentIcon && 'scale-125')}>{consentIcon ?? icon}</div>
          <DialogTitle size="sheet">{service}</DialogTitle>
          <DialogDescription>
            {t('connectorConsent.summary', 'Knotport can use {{service}} for {{bot}}.', {
              service,
              bot: botName
            })}
            {detail && <span className="block">{detail}</span>}
          </DialogDescription>
        </div>
        <div className="grid gap-5">
          {rows.map(({ Icon, title, body }) => (
            <div key={title} className="flex items-start gap-4">
              <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
              <div>
                <h3 className="text-sm font-semibold">{title}</h3>
                <div className="mt-1 text-sm leading-5 text-muted-foreground">{body}</div>
              </div>
            </div>
          ))}
        </div>
        <div className="grid gap-1">
          <button
            type="button"
            className="min-h-11 rounded-full bg-connector-action px-4 text-sm font-semibold text-connector-action-foreground hover:bg-connector-action/90"
            onClick={() => {
              if (!continuing.current) {
                continuing.current = true
                onContinue()
              }
            }}
          >
            {t('bots.cloudSignIn.continue', 'Continue')}
          </button>
          <DialogClose asChild>
            <button
              type="button"
              className="min-h-9 rounded-full text-sm font-medium text-muted-foreground hover:bg-foreground/5"
            >
              {t('common.cancel', 'Cancel')}
            </button>
          </DialogClose>
        </div>
      </DialogContent>
    </PortalContainerContext.Provider>
  )
}

type Action = { label?: string; run: () => void; disabled?: boolean }
type RequestConsent = (run: () => void) => void

/** Keep provider handoffs on the Continue click so browsers still recognize the gesture. */
export function CompactConnectorCard({
  action,
  answering,
  status,
  children,
  extra,
  ...details
}: ConsentDetails & {
  action?: Action | undefined
  answering?: Pick<NativeChatOffer, 'dismissed' | 'dismiss'> | undefined
  status?: ReactNode
  children?: ReactNode
  extra?: ((request: RequestConsent) => ReactNode) | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [alternate, setAlternate] = useState<(() => void) | null>(null)
  const request: RequestConsent = (run) => {
    setAlternate(() => run)
    setOpen(true)
  }
  return (
    <div
      data-connector-card=""
      className="grid w-full max-w-[286px] gap-2.5 rounded-[20px] bg-foreground/[0.045] p-3 text-sm text-foreground dark:bg-white/[0.055] [overflow-wrap:anywhere]"
    >
      <div className="flex items-center gap-3 px-1 pt-1">
        {details.icon}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{details.service}</div>
          <div className="text-xs text-muted-foreground">
            {[t('connectorConsent.subtitle', 'Connector'), details.detail]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        {status}
        {answering && !answering.dismissed && (
          <button
            type="button"
            className="shrink-0 rounded-full px-1.5 py-1 text-xs text-muted-foreground hover:bg-foreground/5"
            onClick={answering.dismiss}
          >
            {t('components.native-chat.offerCard.notNow', 'Not now')}
          </button>
        )}
      </div>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setAlternate(null)
          setOpen(next)
        }}
      >
        {action && (
          <DialogTrigger asChild>
            <button
              type="button"
              disabled={action.disabled}
              aria-label={
                action.label ??
                t('components.native-chat.connectorOffer.connectService', 'Connect {{service}}', {
                  service: details.service
                })
              }
              className="min-h-9 w-full rounded-full bg-foreground/[0.065] px-3 py-1.5 text-sm font-semibold hover:bg-foreground/10 disabled:opacity-60 dark:bg-white/[0.085]"
            >
              {action.label ?? t('connectorConsent.connect', 'Connect')}
            </button>
          </DialogTrigger>
        )}
        {extra && (
          <div className="flex flex-wrap items-center justify-center gap-1 text-xs text-muted-foreground">
            {extra?.(request)}
          </div>
        )}
        <ConnectorConsentDialog
          {...details}
          detail={alternate ? undefined : details.detail}
          onContinue={() => {
            const run = alternate ?? action?.run
            setOpen(false)
            setAlternate(null)
            run?.()
          }}
        />
      </Dialog>
    </div>
  )
}
