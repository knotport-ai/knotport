import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useNativeChatRailListOpen } from '../../native-chat/viewport/rail/use-native-chat-rail-list-open'
import { selectGroupRailTicks, type GroupMessageRailItem } from './group-message-rail-types'
import { getGroupSenderColor } from './group-rail-sender-color'
import { groupRailItemTitle } from './GroupRailFilterChips'
import { GroupRailHoverPreview } from './GroupRailHoverPreview'
import { GroupRailMessagePanel } from './GroupRailMessagePanel'
import { useMessageRailLabels, type MessageRailKind } from './message-rail-labels'
import type { GroupMessageRailState } from './use-group-message-rail'

const WHEEL_DELTA_LINE = 1
const WHEEL_DELTA_PAGE = 2
const WHEEL_LINE_PX = 16
const PREVIEW_FIRST_LINE_PX = 24

type PreviewTarget = { id: string; top: number }

function railKeyStep(key: string, index: number, count: number): number | null {
  if (key === 'ArrowDown') {
    return index + 1
  }
  if (key === 'ArrowUp') {
    return index - 1
  }
  if (key === 'Home') {
    return 0
  }
  return key === 'End' ? count - 1 : null
}

export const GroupMessageRail = memo(function GroupMessageRail({
  rail,
  kind = 'group',
  scrollRef,
  onSelect,
  onReaderScroll,
  listEnabled = true,
  initialListOpen = false,
  initialPreviewId = null
}: {
  rail: GroupMessageRailState
  kind?: MessageRailKind
  scrollRef: React.RefObject<HTMLDivElement | null>
  onSelect: (item: GroupMessageRailItem) => void
  onReaderScroll?: (delta: number) => void
  listEnabled?: boolean
  initialListOpen?: boolean
  initialPreviewId?: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  useUiLanguageRevision()
  const [target, setTarget] = useState<PreviewTarget | null>(() =>
    initialPreviewId ? { id: initialPreviewId, top: 72 } : null
  )
  const [pinnedListOpen, setPinnedListOpen] = useState(initialListOpen)
  const focusRequest = useRef<string | null>(null)
  const railRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const panelId = useId()
  const labels = useMessageRailLabels(kind)

  const { items, focusId, listMode, colorMap } = rail
  const canHoverOpenList = rail.visible && listMode && listEnabled
  const list = useNativeChatRailListOpen({
    enabled: canHoverOpenList,
    railRef,
    panelRef
  })
  const { openerId, dropOpener } = list
  const listOpen = pinnedListOpen || list.open
  const listModeKind = pinnedListOpen ? 'focus' : list.mode

  const ticks = useMemo(
    () =>
      selectGroupRailTicks({
        items,
        keepIds: [rail.activeId, openerId, focusId, rail.previewId],
        maxTicks: rail.maxTicks
      }),
    [items, rail.activeId, openerId, focusId, rail.previewId, rail.maxTicks]
  )
  const positions = useMemo(() => new Map(items.map((item, index) => [item.id, index])), [items])

  useEffect(() => {
    if (openerId !== null && !positions.has(openerId)) {
      dropOpener()
    }
  }, [dropOpener, openerId, positions])

  useLayoutEffect(() => {
    if (focusRequest.current !== focusId) {
      return
    }
    const index = ticks.findIndex((item) => item.id === focusId)
    if (index !== -1) {
      focusRequest.current = null
      railRef.current?.querySelectorAll<HTMLButtonElement>('[data-group-rail-tick]')[index]?.focus()
    }
  }, [focusId, ticks])

  if (!rail.visible) {
    return null
  }

  const activePreviewId = rail.previewId ?? initialPreviewId
  const previewed =
    listOpen || activePreviewId === null
      ? null
      : (ticks.find((item) => item.id === activePreviewId) ?? null)
  const restingTabId =
    [focusId, rail.activeId].find((id) => ticks.some((item) => item.id === id)) ?? ticks[0]?.id
  const tabId =
    list.open && list.mode === 'focus' && ticks.some((item) => item.id === openerId)
      ? (openerId ?? restingTabId)
      : restingTabId

  const focusTick = (id: string | null): void => {
    const tick = Array.from(
      railRef.current?.querySelectorAll<HTMLButtonElement>('[data-group-rail-tick]') ?? []
    ).find((button) => button.dataset.groupRailTick === id)
    if (tick && !tick.closest('[inert]') && tick.getClientRects().length > 0) {
      tick.focus()
    }
  }

  const pickListed = (id: string): void => {
    const item = items.find((candidate) => candidate.id === id)
    if (!item) {
      return
    }
    const restoreTo = listModeKind === 'focus' ? openerId : null
    setPinnedListOpen(false)
    list.close('pick')
    if (restoreTo !== null) {
      focusTick(restoreTo)
    }
    onSelect(item)
  }

  const showPreview = (item: GroupMessageRailItem, element: HTMLElement): void => {
    if (listOpen || listMode) {
      return
    }
    setTarget({ id: item.id, top: element.offsetTop + element.offsetHeight / 2 })
    rail.onPreview(item.id)
  }

  const closePreview = (): void => {
    rail.onPreview(null)
  }

  const emptyMessageLabel = t('components.native-chat.railEmptyMessage', 'Message')

  return (
    <>
      <HoverCard
        open={previewed !== null}
        onOpenChange={(next) => !next && closePreview()}
        openDelay={0}
        closeDelay={100}
      >
        <HoverCardTrigger asChild>
          <div
            ref={railRef}
            role="toolbar"
            data-group-message-rail=""
            aria-label={labels.rail}
            aria-orientation="vertical"
            data-list-open={listOpen || undefined}
            onPointerEnter={list.pointerEnter}
            onPointerLeave={list.pointerLeave}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                rail.onFocusItem(null)
              }
            }}
            onKeyDown={(event) => {
              if (event.defaultPrevented) {
                return
              }
              if (event.altKey && event.key === 'ArrowDown') {
                if (
                  rail.visible &&
                  listEnabled &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.shiftKey &&
                  event.target instanceof HTMLButtonElement &&
                  event.target.dataset.groupRailTick === tabId
                ) {
                  event.preventDefault()
                  closePreview()
                  if (canHoverOpenList) {
                    list.openFromKeyboard(tabId ?? null)
                  } else {
                    setPinnedListOpen(true)
                  }
                }
                return
              }
              const next = railKeyStep(
                event.key,
                items.findIndex((item) => item.id === tabId),
                items.length
              )
              if (next === null) {
                return
              }
              event.preventDefault()
              const item = items[next]
              if (item) {
                focusRequest.current = item.id
                rail.onFocusItem(item.id)
              }
            }}
            onWheel={(event) => {
              const element = scrollRef.current
              if (!element || event.ctrlKey) {
                return
              }
              const scale =
                event.deltaMode === WHEEL_DELTA_LINE
                  ? WHEEL_LINE_PX
                  : event.deltaMode === WHEEL_DELTA_PAGE
                    ? element.clientHeight
                    : 1
              const delta = event.deltaY * scale
              if (onReaderScroll) {
                onReaderScroll(delta)
              } else {
                element.scrollTop += delta
              }
            }}
            className="group/rail absolute top-1/2 right-2.5 z-10 flex w-7 -translate-y-1/2 flex-col items-end"
          >
            {listEnabled ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    data-group-rail-list-trigger=""
                    aria-label={labels.openList}
                    aria-expanded={listOpen}
                    aria-controls={listOpen ? panelId : undefined}
                    onPointerDown={(event) => {
                      if (listOpen) {
                        event.preventDefault()
                      }
                    }}
                    onClick={() => {
                      closePreview()
                      if (list.open && !pinnedListOpen) {
                        list.close('pick')
                      } else {
                        setPinnedListOpen((prev) => !prev)
                      }
                    }}
                    className={cn(
                      'mb-1 flex h-5 w-6 cursor-pointer items-center justify-center rounded-sm text-muted-foreground/65 opacity-0 transition-[opacity,color,background-color] duration-150 group-hover/rail:opacity-100 group-has-focus-visible/rail:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring hover:bg-accent hover:text-foreground',
                      listOpen && 'bg-accent text-foreground opacity-100'
                    )}
                  >
                    <Search className="size-3" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="left" sideOffset={6}>
                  {labels.openList}
                </TooltipContent>
              </Tooltip>
            ) : null}

            {ticks.map((item) => {
              const lit = item.id === (previewed?.id ?? rail.activeId)
              const tabStop = item.id === tabId
              const color = getGroupSenderColor(item.senderId, item.senderRole, colorMap)
              const isSpecialRequest =
                item.requestKind === 'bot_request' || item.requestKind === 'delegation'
              const senderLabel = item.isSelf ? t('people.chat.you', 'You') : item.senderName
              return (
                <button
                  key={item.id}
                  type="button"
                  data-group-rail-tick={item.id}
                  data-sender-role={item.senderRole}
                  data-request-kind={item.requestKind}
                  data-sender-id={item.senderId}
                  data-hue-index={color.hueIndex ?? item.senderRole}
                  data-active={lit ? 'true' : undefined}
                  tabIndex={tabStop ? 0 : -1}
                  aria-label={t(
                    'bots.groups.rail.tickLabel',
                    '{{sender}} ({{index}} of {{count}}): {{text}}',
                    {
                      sender: senderLabel,
                      index: (positions.get(item.id) ?? 0) + 1,
                      count: items.length,
                      text: groupRailItemTitle(item, emptyMessageLabel)
                    }
                  )}
                  aria-current={item.id === rail.activeId ? 'true' : undefined}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== 'touch') {
                      showPreview(item, event.currentTarget)
                    }
                  }}
                  onFocus={(event) => {
                    rail.onFocusItem(item.id)
                    if (event.currentTarget.matches(':focus-visible')) {
                      showPreview(item, event.currentTarget)
                    }
                  }}
                  onClick={() => {
                    closePreview()
                    onSelect(item)
                  }}
                  className="flex w-full shrink-0 cursor-pointer items-center justify-end rounded-sm py-[4.5px] pr-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isSpecialRequest ? (
                    <span
                      aria-hidden
                      className={cn(
                        'mr-1 size-[3px] shrink-0 rounded-full transition-colors duration-150',
                        color.dotClass
                      )}
                    />
                  ) : null}
                  <span
                    aria-hidden
                    className={cn(
                      'h-[2px] rounded-full transition-[width,background-color] duration-150 ease-out motion-reduce:transition-none',
                      isSpecialRequest
                        ? lit
                          ? cn('w-4.5 group-hover/rail:w-5', color.tickActiveClass)
                          : cn('w-3.5 group-hover/rail:w-4', color.tickIdleClass)
                        : lit
                          ? cn('w-3 group-hover/rail:w-4', color.tickActiveClass)
                          : cn('w-2.5 group-hover/rail:w-3', color.tickIdleClass)
                    )}
                  />
                </button>
              )
            })}
          </div>
        </HoverCardTrigger>

        <HoverCardContent
          side="left"
          align="start"
          alignOffset={(target?.top ?? 0) - PREVIEW_FIRST_LINE_PX}
          sideOffset={8}
          data-group-rail-preview=""
          className="w-72"
        >
          {previewed ? <GroupRailHoverPreview item={previewed} colorMap={colorMap} /> : null}
        </HoverCardContent>
      </HoverCard>

      {listOpen && listEnabled ? (
        <GroupRailMessagePanel
          kind={kind}
          panelRef={panelRef}
          panelId={panelId}
          items={items}
          activeId={rail.activeId}
          colorMap={colorMap}
          mode={listModeKind}
          focusRequest={list.focusRequest + (pinnedListOpen ? 1 : 0)}
          onPick={pickListed}
          onEscape={() => {
            const restoreTo = openerId
            setPinnedListOpen(false)
            list.close('escape')
            focusTick(restoreTo)
          }}
          onPromote={() => {
            setPinnedListOpen(true)
            list.promote(restingTabId ?? null)
          }}
          onFocusLeave={() => {
            setPinnedListOpen(false)
            list.close('blur')
          }}
          onPointerEnter={list.pointerEnter}
          onPointerLeave={list.pointerLeave}
        />
      ) : null}
    </>
  )
})
