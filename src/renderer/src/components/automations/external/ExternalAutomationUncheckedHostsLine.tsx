import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RAIL_PAGE_HIDE_NARROW } from '@/components/rail-page/RailPageHeader'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { HostRemoveDialog } from '../../sidebar/host-lifecycle/HostRemoveDialog'
import { focusAutomationListFallback } from '../listing/use-automation-list-focus-recovery'
import {
  currentRemovableUncheckedHost,
  isRemovableUncheckedHost,
  type ExternalAutomationUncheckedSummary,
  type RemovableUncheckedHost
} from './external-automation-unchecked-hosts'

function uncheckedHostsTitle(summary: ExternalAutomationUncheckedSummary): string {
  const [only] = summary.hosts
  if (summary.hosts.length === 1) {
    return [summary.text, ...only.reasons].join('\n')
  }
  return [
    summary.text,
    ...summary.hosts.map((host) =>
      host.reasons.length > 0 ? `${host.label}: ${host.reasons.join('; ')}` : host.label
    )
  ].join('\n')
}

/**
 * Quiet inline toolbar control so failed probes never push page content downward. Stays mounted while no host
 * is unchecked so an open Remove dialog closes deliberately and focus lands on a control that still exists.
 */
export function ExternalAutomationUncheckedHostsLine({
  summary,
  onRetry,
  focusFallbackRef
}: {
  summary: ExternalAutomationUncheckedSummary | null
  onRetry: () => void
  /** Takes focus when the control or its popover disappears. */
  focusFallbackRef: React.RefObject<HTMLElement | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)
  // The dialog keeps rendering the host it opened for while it animates closed.
  const [dialogHost, setDialogHost] = useState<RemovableUncheckedHost | null>(null)
  const triggerWrapRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const focusWithinRef = useRef(false)
  const openingDialogRef = useRef(false)

  const selected = currentRemovableUncheckedHost(summary, selectedKey)
  // A host that is gone, re-added or no longer removable must not keep (or later regain) an open dialog.
  if (selectedKey !== null && selected === null) {
    setSelectedKey(null)
    setRemoveOpen(false)
  }
  if (summary === null && popoverOpen) {
    setPopoverOpen(false)
  }

  const removable = summary?.hosts.filter(isRemovableUncheckedHost) ?? []
  const removableKeySignature = removable.map((host) => host.key).join('\0')
  const hidden = summary === null

  useEffect(() => {
    // Focus inside a control that just unmounted (the trigger, popover or a host's Remove button) would fall to body.
    if (!focusWithinRef.current) {
      return
    }
    const lost = !document.activeElement || document.activeElement === document.body
    if (hidden) {
      focusWithinRef.current = false
      if (lost) {
        focusAutomationListFallback(focusFallbackRef.current)
      }
    } else if (lost) {
      const target = [retryRef.current, triggerRef.current].find((control) => control?.isConnected)
      if (target) {
        target.focus()
      } else {
        focusAutomationListFallback(focusFallbackRef.current)
      }
    }
  }, [hidden, removableKeySignature, popoverOpen, focusFallbackRef])

  const handleFocusIn = (): void => {
    focusWithinRef.current = true
  }
  const handleFocusOut = (event: React.FocusEvent): void => {
    const related = event.relatedTarget instanceof Node ? event.relatedTarget : null
    const staysInside =
      related !== null &&
      (Boolean(triggerWrapRef.current?.contains(related)) ||
        Boolean(contentRef.current?.contains(related)))
    if (!staysInside) {
      focusWithinRef.current = false
    }
  }

  const nameEachHost = (summary?.hosts.length ?? 0) > 1
  const removeShortLabel = t('auto.components.settings.serverList.remove', 'Remove…')

  return (
    <>
      {summary ? (
        <div
          ref={triggerWrapRef}
          className="flex min-w-0 shrink-0 items-center"
          data-external-managers="unchecked"
          onFocus={handleFocusIn}
          onBlur={handleFocusOut}
        >
          <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                ref={triggerRef}
                type="button"
                variant="ghost-muted-disclosure"
                size="toolbar"
                className="max-w-52 min-w-0"
                aria-label={summary.text}
                title={uncheckedHostsTitle(summary)}
              >
                <AlertCircle className="size-3.5 shrink-0" aria-hidden />
                <span className={cn('min-w-0 truncate', RAIL_PAGE_HIDE_NARROW)}>
                  {summary.text}
                </span>
                <span className="hidden tabular-nums @max-[40rem]/rail-page:inline">
                  {summary.hosts.length}
                </span>
                <ChevronDown className="size-3 shrink-0" aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              ref={contentRef}
              align="end"
              wheelScroll
              className="w-80 max-w-(--radix-popover-content-available-width)"
              onFocus={handleFocusIn}
              onBlur={handleFocusOut}
              onCloseAutoFocus={(event) => {
                if (openingDialogRef.current) {
                  openingDialogRef.current = false
                  event.preventDefault()
                }
              }}
            >
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
                <span className="min-w-0 truncate text-xs font-semibold text-foreground">
                  {summary.text}
                </span>
                <Button
                  type="button"
                  ref={retryRef}
                  variant="outline"
                  size="xs"
                  className="shrink-0"
                  onClick={onRetry}
                >
                  {t('auto.components.automations.externalScope.retryUncheckedHosts', 'Retry')}
                </Button>
              </div>
              <div className="scrollbar-sleek max-h-64 divide-y divide-border/50 overflow-y-auto py-1">
                {summary.hosts.map((host) => {
                  const removableHost = isRemovableUncheckedHost(host) ? host : null
                  return (
                    <div
                      key={host.key}
                      className="flex items-start justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-foreground">
                          {host.label}
                        </div>
                        {host.reasons.length > 0 ? (
                          <p
                            className="mt-0.5 line-clamp-2 text-2xs leading-4 text-muted-foreground"
                            title={host.reasons.join('\n')}
                          >
                            {host.reasons.join(' · ')}
                          </p>
                        ) : null}
                      </div>
                      {removableHost ? (
                        <Button
                          type="button"
                          variant="ghost-muted-destructive"
                          size="xs"
                          className="shrink-0"
                          aria-label={
                            nameEachHost
                              ? t(
                                  'auto.components.automations.externalScope.removeNamedUncheckedHost',
                                  'Remove {{host}}…',
                                  { host: host.label }
                                )
                              : t(
                                  'auto.components.automations.externalScope.removeUncheckedHost',
                                  'Remove host…'
                                )
                          }
                          onClick={() => {
                            openingDialogRef.current = true
                            setSelectedKey(removableHost.key)
                            setDialogHost(removableHost)
                            setRemoveOpen(true)
                            setPopoverOpen(false)
                          }}
                        >
                          {removeShortLabel}
                        </Button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      ) : null}
      {dialogHost ? (
        <HostRemoveDialog
          // Remount per host so one host's dialog state never carries into another's.
          key={dialogHost.key}
          open={removeOpen && selected !== null}
          onOpenChange={(open) => {
            setRemoveOpen(open)
            if (!open) {
              setSelectedKey(null)
            }
          }}
          hostId={dialogHost.removal.hostId}
          label={dialogHost.label}
          target={dialogHost.removal.target}
          // This indicator may lag the server catalog; only main's atomic host check is safe here.
          allowWorkspaceCleanup={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const target = [retryRef.current, triggerRef.current].find(
              (control) => control?.isConnected
            )
            if (target) {
              target.focus()
            } else {
              focusAutomationListFallback(focusFallbackRef.current)
            }
          }}
        />
      ) : null}
    </>
  )
}
