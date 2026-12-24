import React, { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { CircleArrowUp } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  canRestartForUpdateNow,
  isUpdateWaitingForRestart,
  restartForUpdateNow,
  useUpdateRestartWarning
} from '@/app-shell/updates/public-update-restart'
import { RAIL_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { APP_RAIL_ICON_SIZE, APP_RAIL_ICON_STROKE_WIDTH, AppRailButton } from './AppRailButton'
import { useRailItemFocusHandoff } from './use-rail-item-focus-handoff'

const POPOVER_ID = 'update-restart-popover'

export function selectUpdateRailButtonShown(state: Pick<AppState, 'updateStatus'>): boolean {
  return canRestartForUpdateNow() && isUpdateWaitingForRestart(state.updateStatus)
}

/** Stays in the rail while a downloaded update waits, even with its card minimized or the status bar hidden. */
export function UpdateRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  useRailItemFocusHandoff(buttonRef)
  const label = t('updates.rail.title', 'Restart to finish update')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <AppRailButton
              ref={buttonRef}
              itemId="update"
              icon={
                <>
                  <CircleArrowUp
                    size={APP_RAIL_ICON_SIZE + 1}
                    strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                    aria-hidden
                  />
                  <span
                    aria-hidden
                    className="absolute right-[2px] top-[2px] size-[5px] rounded-full bg-foreground/80"
                  />
                </>
              }
              label={label}
              pressed={open}
              aria-expanded={open}
              aria-controls={open ? POPOVER_ID : undefined}
              tabStop={tabStop}
              className="relative"
            />
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        id={POPOVER_ID}
        aria-label={label}
        {...RAIL_POPOVER_PLACEMENT}
        tone="status"
        className="w-[264px]"
        // A held Enter that opened this must not go on to press Restart now.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true })
          }
        }}
      >
        <UpdateRestartPopoverBody title={label} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

function UpdateRestartPopoverBody({
  title,
  onClose
}: {
  title: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const version = useAppStore((s) =>
    s.updateStatus.state === 'downloaded' ? s.updateStatus.version : ''
  )
  const setUpdateCardCollapsed = useAppStore((s) => s.setUpdateCardCollapsed)
  const warning = useUpdateRestartWarning(true)
  const restart = (): void => {
    onClose()
    void restartForUpdateNow().catch((error: unknown) => {
      toast.error(
        t(
          'auto.components.UpdateCard.restartToInstallFailed',
          'Could not restart to install the update.'
        ),
        { description: error instanceof Error ? error.message : String(error) }
      )
    })
  }
  return (
    <div className="flex flex-col gap-2.5 p-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-[12.5px] font-semibold">{title}</h3>
        <p className="text-[11.5px] text-muted-foreground">
          {t('updates.rail.ready', 'Knotport {{version}} is ready.', { version })}
        </p>
        {warning ? <p className="text-xs text-status-warning-foreground">{warning}</p> : null}
      </div>
      <div className="flex items-center gap-1">
        <Button size="xs" onClick={restart}>
          {t('updates.teamRequired.restartNow', 'Restart now')}
        </Button>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => {
            onClose()
            setUpdateCardCollapsed(false)
          }}
        >
          {t('settings.about.status.showDetails', 'Show details')}
        </Button>
      </div>
    </div>
  )
}
