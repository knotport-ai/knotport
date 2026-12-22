import { ChevronRight, Cloud, Code2, KeyRound, Link2, Server } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../ui/button'
import { DialogFooter } from '../ui/dialog'
import type { View } from './cloud-gateway-copy'
import { GatewayMethodButton } from './MobileGatewayServiceRow'
import { TextWithCode } from './TextWithCode'
import { useGatewayServiceAvailability } from './use-gateway-service-availability'

const PUBLIC_LINKS_SETTING = 'KNOTPORT_GATEWAY_PUBLIC_LINKS=1'
/** How long the list waits to learn whether Knotport Gateway belongs in it. */
const AVAILABILITY_WAIT_MS = 400
const LIST_CLASS =
  'divide-y divide-modal-tonal-hairline shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]'

/** The ways to add a gateway: Knotport's own when it is open, the person's own, and the rare ones. */
export function MobileGatewayAddView({
  serviceSaved,
  addressAllowed,
  onChoose,
  onBack
}: {
  serviceSaved: boolean
  /** This computer has no linked gateway and no saved address, so one can still be entered. */
  addressAllowed: boolean
  onChoose: (view: View) => void
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const advancedId = useId()
  const [advanced, setAdvanced] = useState(false)
  const availability = useGatewayServiceAvailability(!serviceSaved)
  // Settled once: a row that arrived later would push the others out from under the pointer.
  const [offered, setOffered] = useState<boolean | null>(serviceSaved ? false : null)
  if (offered === null && availability !== null) {
    setOffered(availability === 'available')
  }
  useEffect(() => {
    const timer = setTimeout(() => setOffered((known) => known ?? false), AVAILABILITY_WAIT_MS)
    return () => clearTimeout(timer)
  }, [])
  const iconClass = 'size-5 shrink-0'

  return (
    <>
      {offered === null ? (
        <div className="h-28" aria-hidden="true" />
      ) : (
        <ul className={LIST_CLASS}>
          {offered ? (
            <GatewayMethodButton
              label={t('components.mobile.gateways.service.knotportName', 'Knotport Gateway')}
              note={t('components.mobile.gateways.service.recommended', 'Recommended')}
              detail={t(
                'components.mobile.gateways.service.choice',
                'Run by Knotport. Nothing to install, free to start.'
              )}
              icon={<Cloud className={iconClass} aria-hidden="true" />}
              onChoose={() => onChoose({ kind: 'service' })}
            />
          ) : null}
          <GatewayMethodButton
            label={t('components.mobile.gateways.design.install', 'Install on a server')}
            detail={t(
              'components.mobile.gateways.design.installChoice',
              'Set up your own gateway on a Linux server over SSH.'
            )}
            icon={<Server className={iconClass} aria-hidden="true" />}
            onChoose={() => onChoose({ kind: 'server' })}
          />
          <GatewayMethodButton
            label={t('components.mobile.gateways.setup.existing', 'Use a link code')}
            detail={t(
              'components.mobile.gateways.design.codeChoice',
              'Link a gateway that’s already running.'
            )}
            icon={<Code2 className={iconClass} aria-hidden="true" />}
            onChoose={() => onChoose({ kind: 'code' })}
          />
        </ul>
      )}
      {addressAllowed || !serviceSaved ? (
        <div>
          <button
            type="button"
            className="flex cursor-pointer items-center gap-2 rounded-md py-1 pr-2 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-expanded:text-foreground"
            aria-expanded={advanced}
            aria-controls={advancedId}
            onClick={() => setAdvanced((open) => !open)}
          >
            <ChevronRight
              className={cn(
                'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                advanced && 'rotate-90'
              )}
              aria-hidden="true"
            />
            {t('components.mobile.gateways.design.advancedMethods', 'Advanced')}
          </button>
          <div
            id={advancedId}
            className={cn(
              'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
              advanced ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            )}
            inert={!advanced}
          >
            <div className="min-h-0 overflow-hidden">
              <ul className={cn('mt-1.5', LIST_CLASS)}>
                {addressAllowed ? (
                  <GatewayMethodButton
                    label={t(
                      'components.mobile.gateways.design.addressMethod',
                      'Connect by address'
                    )}
                    detail={
                      <TextWithCode
                        text={t(
                          'components.mobile.gateways.design.addressChoice',
                          'Only for gateways with {{setting}}.',
                          { setting: PUBLIC_LINKS_SETTING }
                        )}
                        codes={[PUBLIC_LINKS_SETTING]}
                      />
                    }
                    icon={<Link2 className={cn(iconClass, 'text-muted-foreground')} aria-hidden />}
                    onChoose={() => onChoose({ kind: 'address', editing: false })}
                  />
                ) : null}
                {!serviceSaved ? (
                  <GatewayMethodButton
                    label={t('components.mobile.gateways.service.name', 'Gateway service')}
                    detail={
                      <TextWithCode
                        text={t(
                          'components.mobile.gateways.service.keyChoice',
                          'For a self-hosted gateway service and its kgk_ key.'
                        )}
                        codes={['kgk_']}
                      />
                    }
                    icon={
                      <KeyRound className={cn(iconClass, 'text-muted-foreground')} aria-hidden />
                    }
                    onChoose={() => onChoose({ kind: 'service-key' })}
                  />
                ) : null}
              </ul>
            </div>
          </div>
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="outline" onClick={onBack}>
          {t('components.mobile.gateways.design.back', 'Back')}
        </Button>
      </DialogFooter>
    </>
  )
}
