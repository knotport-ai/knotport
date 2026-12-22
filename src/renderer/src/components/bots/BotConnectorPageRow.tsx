import React, { useContext, useEffect, useId, useLayoutEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BARE_LOGO_BOX, BotLogoBare } from './apps/BotAppRow'
import {
  BotConnectorPageSections,
  BotConnectorPageTitle,
  BotConnectorRowKey,
  openBotConnectorPage
} from './bot-connector-page'
import {
  BotConnectorMenu,
  ConnectorStatus,
  RowFixOrStatus,
  RowName,
  STATUS_DOT_CLASSES,
  type BotConnectorRowFrameProps
} from './bot-connector-row-parts'
import { botConnectorTitleText } from './bot-connector-titles'
import { BotConnectorManagement } from './BotConnectorManagement'

/** A connector list's row, or its own page while that shows; its dialogs stay mounted either way. */
export function BotConnectorPageRow({
  rowKey,
  page,
  onOpen,
  renderTrigger,
  selected = false,
  muted = false,
  emphasized = false,
  ...props
}: BotConnectorRowFrameProps & {
  rowKey: string
  page: string | null
  /** What a click does in place of opening the row's page, e.g. a person's tabs; null opens nothing. */
  onOpen?: (() => void) | null
  renderTrigger?: (button: React.JSX.Element) => React.JSX.Element
  /** What the row stands for is showing, e.g. the person whose tabs are up. */
  selected?: boolean
  /** Greyed out: asked, not in yet. */
  muted?: boolean
  /** Something new since the owner looked. */
  emphasized?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const setPageTitle = useContext(BotConnectorPageTitle)
  const shown = page === rowKey
  const management = props.detail !== undefined
  const open = (): void => openBotConnectorPage(rowKey)
  const openRow = onOpen === undefined ? open : onOpen
  const interactive = openRow !== null || renderTrigger !== undefined
  const rowButton = useRef<HTMLButtonElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const subtitleId = useId()
  const statusId = useId()
  const wasShown = useRef(false)
  useEffect(() => {
    // Into the page: focus Back. Back to the list: focus the row that opened it.
    if (shown && !wasShown.current) {
      backButton.current?.focus({ preventScroll: true })
    } else if (!shown && wasShown.current && page === null) {
      rowButton.current?.focus({ preventScroll: management })
    }
    wasShown.current = shown
  }, [shown, page, management])
  // Continue an explicitly started sign-in when the owner is still on the list.
  const defaultOpen = props.defaultOpen ?? false
  const sawDefaultOpen = useRef(defaultOpen)
  useEffect(() => {
    if (defaultOpen && !sawDefaultOpen.current && page === null) {
      openBotConnectorPage(rowKey)
    }
    sawDefaultOpen.current = defaultOpen
  }, [defaultOpen, page, rowKey])
  const { actions, name } = props
  const nameText = typeof name === 'string' ? name : botConnectorTitleText(name)
  const detailStatus = props.detail?.status ?? (props.status?.listOnly ? null : props.status)
  // Only a resolved, visible row takes over the heading. The list stays navigable while loading.
  useLayoutEffect(() => {
    if (!shown || !setPageTitle) {
      return
    }
    setPageTitle(nameText)
    return () => setPageTitle(null)
  }, [shown, setPageTitle, nameText])
  const trigger = (
    <button
      ref={rowButton}
      type="button"
      aria-describedby={
        [props.description && subtitleId, props.status && statusId].filter(Boolean).join(' ') ||
        undefined
      }
      onClick={openRow ?? undefined}
      className={cn(
        'flex max-w-full min-w-0 text-left text-sm outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-ring',
        emphasized ? 'font-semibold' : 'font-medium'
      )}
    >
      {props.detail ? (
        <span className="[overflow-wrap:anywhere]">{nameText}</span>
      ) : (
        <RowName name={name} />
      )}
    </button>
  )
  return (
    <div
      hidden={page !== null && !shown}
      className={
        shown
          ? 'flex flex-col motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2 motion-safe:duration-150'
          : 'group'
      }
    >
      {shown ? (
        <>
          {!setPageTitle ? (
            <Button
              ref={backButton}
              variant="ghost"
              size="xs"
              className="-ml-1.5 self-start"
              onClick={() => openBotConnectorPage(null)}
            >
              <ChevronLeft />
              {t('settings.bots.connectors', 'Connectors')}
            </Button>
          ) : null}
          <div className="flex items-start gap-3 pt-3 pb-1">
            <span className="shrink-0 *:size-10!">
              {props.logo ?? (
                <span className="flex items-center justify-center rounded-lg bg-muted [&_img]:size-6">
                  {props.icon}
                </span>
              )}
            </span>
            <div className="min-w-0 flex-1">
              {!setPageTitle ? (
                <h2 className="line-clamp-2 text-base leading-5 font-semibold break-words">
                  {nameText}
                </h2>
              ) : null}
              {props.detail ? (
                <ConnectorStatus
                  label={
                    detailStatus
                      ? detailStatus.label
                      : props.checking
                        ? ''
                        : t('bots.connectors.connectedGroup', 'Connected')
                  }
                  tone={detailStatus ? detailStatus.tone : props.checking ? 'neutral' : 'connected'}
                  checking={props.checking === true}
                  wrap
                />
              ) : (
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{props.description}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
              {props.notice}
              {!props.detail ? (
                <RowFixOrStatus
                  props={props.status?.listOnly ? { ...props, status: null } : props}
                  onOpen={open}
                />
              ) : null}
              {props.trailing}
              {actions && !props.detail ? (
                <BotConnectorMenu
                  name={nameText}
                  actions={actions}
                  alwaysShown
                  popover={props.menuPopover}
                />
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <div
          className={cn(
            'group/header relative flex min-h-[52px] items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent/40',
            selected && 'bg-accent hover:bg-accent'
          )}
        >
          {/* Every row's logo is its bare mark in one 20 px box; the page's heading keeps its tile. */}
          <BotLogoBare.Provider value={true}>
            {props.logo ?? (
              <span className={cn(BARE_LOGO_BOX, 'text-muted-foreground')}>{props.icon}</span>
            )}
          </BotLogoBare.Provider>
          <div className="min-w-0 flex-1">
            {/* Stretched over the row, so a click anywhere but the fix opens its page. */}
            {interactive ? (
              renderTrigger ? (
                renderTrigger(trigger)
              ) : (
                trigger
              )
            ) : (
              <span
                className={cn(
                  'flex max-w-full min-w-0 text-sm font-medium',
                  muted && 'text-muted-foreground'
                )}
              >
                <RowName name={name} />
              </span>
            )}
            {/* Keep the identity and the problem visible together. */}
            {props.description ? (
              <div id={subtitleId} className="text-xs text-badge-neutral [overflow-wrap:anywhere]">
                {props.fix && !props.status ? (
                  <span
                    className={cn('mr-1.5 inline-block align-middle', STATUS_DOT_CLASSES.attention)}
                    aria-hidden
                  />
                ) : null}
                {props.description}
              </div>
            ) : null}
            {props.status ? (
              <p
                id={statusId}
                className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
              >
                <span className={STATUS_DOT_CLASSES[props.status.tone]} aria-hidden />
                <span className="min-w-0 [overflow-wrap:anywhere]">{props.status.label}</span>
              </p>
            ) : null}
          </div>
          {props.fix ? (
            <Button
              variant="ghost"
              size="xs"
              className={cn(
                'relative h-auto max-w-[42%] whitespace-normal [overflow-wrap:anywhere]',
                !interactive && '-mr-2'
              )}
              disabled={props.fix.disabled}
              aria-label={interactive ? undefined : `${props.fix.label} · ${nameText}`}
              onClick={() => {
                if (props.fix?.opensRow || props.fix?.listOnly) {
                  openRow?.()
                }
                props.fix?.onClick()
              }}
            >
              {props.fix.label}
            </Button>
          ) : null}
          {props.notice}
          {props.checking ? (
            <LoaderCircle className="size-4 shrink-0 animate-spin text-muted-foreground" />
          ) : null}
          {props.trailing}
          {interactive ? (
            <ChevronRight
              aria-hidden
              className="pointer-events-none -mr-1.5 size-4 shrink-0 text-muted-foreground group-hover/header:text-foreground"
            />
          ) : null}
        </div>
      )}
      <div hidden={!shown} className={shown ? 'flex flex-col' : undefined}>
        <BotConnectorRowKey.Provider value={null}>
          <BotConnectorPageSections.Provider value={!props.detail}>
            {shown && props.detail ? <BotConnectorManagement props={props} /> : null}
            {props.children}
          </BotConnectorPageSections.Provider>
        </BotConnectorRowKey.Provider>
      </div>
    </div>
  )
}
