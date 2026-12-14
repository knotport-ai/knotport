import {
  useLayoutEffect,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { Check, SquareTerminal } from 'lucide-react'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { AgentDefaultContextMenu } from './agent-combobox-items'
import { bindAgentRailScroll, revealAgent } from './agent-picker-rail-scroll'
import type { AgentPickerChoice } from './agent-picker-search-rows'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

type Agent = AgentPickerEntry['agent']

// The Blank Terminal pane has no search; its list takes focus instead. False when the pane has neither.
const focusSearch = (from: Element, onlyFollowing = false) => {
  const picker = from.closest<HTMLElement>('[data-agent-launch-picker]')
  const target = picker?.querySelector<HTMLElement>(
    '[cmdk-input]:not(:disabled), [data-agent-picker-blank-terminal]'
  )
  if (
    !target ||
    (onlyFollowing && !(from.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING))
  ) {
    return false
  }
  // Why: preventScroll keeps the model list still; only the picker scrolls, so typing stays visible.
  target.focus({ preventScroll: true })
  if (picker) {
    const box = picker.getBoundingClientRect()
    const at = target.getBoundingClientRect()
    picker.scrollTop += Math.min(0, at.top - box.top) + Math.max(0, at.bottom - box.bottom)
  }
  return true
}

const TABBABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

// Forward Tab from any rail tab (even an arrow-focused one before the selected tab) leaves the rail.
const focusAfterRail = (rail: Element) => {
  if (focusSearch(rail, true)) {
    return true
  }
  const picker = rail.closest<HTMLElement>('[data-agent-launch-picker]')
  if (!picker) {
    return false
  }
  const tabbable = [...picker.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)].filter(
    (el) => el.getClientRects().length > 0 && !el.closest('[inert]')
  )
  const next = tabbable.find((el) =>
    Boolean(rail.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
  )
  if (next) {
    next.focus()
    return true
  }
  if (rail.closest('[role="menu"]') && tabbable[0] && !rail.contains(tabbable[0])) {
    tabbable[0].focus()
    return true
  }
  return false
}

/** Match the model row height so icons and model names share a baseline. */
const RAIL_ROW_HEIGHT = 32
const RAIL_PADDING = 8
const RAIL_DIVIDER_HEIGHT = 9
// Eight model rows, list padding and the inset search.
const LIST_CAP_HEIGHT = '20rem'
export const AGENT_PICKER_FOOTER_ROW_HEIGHT = 41

/**
 * The picker body's one height for every agent and state (full list, short list, loading, errors):
 * the whole rail, or the list cap if taller, plus room for the rows under it.
 */
export function agentPickerBodyHeight(agents: number, blankTerminal: boolean, footerPx: number) {
  const rail =
    (agents + (blankTerminal ? 1 : 0)) * RAIL_ROW_HEIGHT +
    RAIL_PADDING +
    (blankTerminal ? RAIL_DIVIDER_HEIGHT : 0)
  return `calc(max(${LIST_CAP_HEIGHT}, ${rail}px) + ${footerPx}px)`
}

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true })

export type AgentPickerAgentRailProps = {
  entries: AgentPickerEntry[]
  /** Null while the Blank Terminal tile is the selected agent. */
  pane: Agent | null
  blankTerminal?: AgentPickerChoice
  defaultAgent?: Agent | 'blank' | null
  onSetDefault?: (agent: Agent) => void
  onSelect: (agent: Agent) => void
  matchingAgents?: readonly string[]
  /** ArrowUp from the first agent, or Shift+Tab: the rows over the rail. */
  onLeaveUp?: () => void
}

/**
 * Where a pane puts its search and models: beside the rail. The rail stays mounted while keyed
 * panes swap, so its focus and scroll survive a change of agent.
 */
export function useAgentPickerRailPane() {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [searchSlot, setSearchSlot] = useState<HTMLElement | null>(null)
  // The footer can finish laying out after cmdk has revealed the initial model.
  useLayoutEffect(() => {
    if (!slot) {
      return
    }
    const observer = new ResizeObserver(() => {
      slot.querySelector('[cmdk-item][data-current="true"]')?.scrollIntoView({ block: 'nearest' })
    })
    observer.observe(slot)
    return () => observer.disconnect()
  }, [slot])
  return {
    paneRef: setSlot,
    searchRef: setSearchSlot,
    searchSlot,
    frame: (pane: ReactNode) => (slot ? createPortal(pane, slot) : null)
  }
}

/** The picker's capture handler: Shift+Tab from the pane's search goes back to the browsed agent. */
export function returnToAgentRail(event: KeyboardEvent<HTMLElement>) {
  if (
    event.key === 'Tab' &&
    event.shiftKey &&
    event.target instanceof HTMLElement &&
    event.target.matches('[cmdk-input], [data-agent-picker-blank-terminal]')
  ) {
    const selectedTab = event.currentTarget.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]'
    )
    if (
      !selectedTab ||
      selectedTab.getClientRects().length === 0 ||
      !(selectedTab.compareDocumentPosition(event.target) & Node.DOCUMENT_POSITION_FOLLOWING)
    ) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    selectedTab.focus()
  }
}

/** Agents in a left rail beside their pane (search and models); picking one only browses it. */
export function AgentPickerAgentRail({
  paneRef,
  searchRef,
  searching,
  ...rail
}: AgentPickerAgentRailProps & {
  paneRef: (node: HTMLElement | null) => void
  searchRef?: (node: HTMLElement | null) => void
  searching?: boolean
}) {
  return (
    // The picker body holds one height (agentPickerBodyHeight); this row takes what its footers leave.
    <div className="flex flex-1 flex-col">
      {searchRef ? <div ref={searchRef} className="shrink-0 px-2 pt-2 pb-1.5" /> : null}
      {/* Four rows plus group padding stay available even if the outer picker has to scroll.
          Round both panes down together so the footer never cuts through the next row. */}
      <div className="mb-1.5 flex min-h-34 flex-1 px-2 [&>*]:max-h-[calc(round(down,100%_-_0.5rem,2rem)_+_0.5rem)]">
        <div className={cn('relative w-12 shrink-0', searching && 'hidden')}>
          <AgentPickerAgentList {...rail} />
        </div>
        <div
          className={cn(
            'relative min-w-0 flex-1 overflow-hidden rounded-lg',
            searching ? 'bg-transparent' : 'bg-muted/55'
          )}
        >
          <div
            ref={paneRef}
            // The setup panel's surface marker, so portaled model rows keep its flat highlight.
            data-agent-launch-setup=""
            // The list fills the height below search; short lists, loading and errors sit at its top.
            className="absolute inset-0 flex flex-col [&_[cmdk-list]]:h-auto [&_[cmdk-list]]:max-h-none [&_[cmdk-list]]:min-h-0! [&_[cmdk-list]]:flex-1 [&>[cmdk-root]]:overflow-y-auto [&>[cmdk-root]]:scrollbar-sleek"
          />
        </div>
      </div>
    </div>
  )
}

export function AgentPickerAgentList({
  entries,
  pane,
  blankTerminal,
  defaultAgent,
  onSetDefault,
  onSelect,
  matchingAgents,
  onLeaveUp,
  named
}: AgentPickerAgentRailProps & {
  named?: { currentAgent: string; panelId: string }
}) {
  const t = useTranslate()
  return (
    <div
      ref={named ? undefined : bindAgentRailScroll}
      // Whatever moves focus here (arrows, Shift+Tab, the rows above), the agent clears the edge fade.
      onFocus={(event) => {
        if (!named && event.target instanceof HTMLElement && event.target.matches('[role="tab"]')) {
          revealAgent(event.currentTarget, event.target)
        }
      }}
      role="tablist"
      aria-orientation="vertical"
      aria-label={t('agentPicker.agents', 'Agents')}
      data-agent-launch-setup={named ? '' : undefined}
      className={cn(
        'flex flex-col overflow-x-hidden',
        named
          ? 'scrollbar-sleek min-h-0 overflow-y-auto border-r border-border p-1'
          : // oxlint-disable-next-line renderer-scrollbar-style/require-styled-vertical-scrollbar -- The icon rail uses edge fades.
            'absolute inset-0 overflow-y-auto py-1 scrollbar-none data-[scroll-fade=both]:[mask-image:linear-gradient(to_bottom,transparent,#000_20px,#000_calc(100%-20px),transparent)] data-[scroll-fade=bottom]:[mask-image:linear-gradient(to_bottom,#000_calc(100%-20px),transparent)] data-[scroll-fade=top]:[mask-image:linear-gradient(to_bottom,transparent,#000_20px)]'
      )}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          return
        }
        // The menu would read these keys as typeahead and item moves.
        event.stopPropagation()
        const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
        const index = event.target instanceof HTMLElement ? tabs.indexOf(event.target) : -1
        const move = (next: number) => {
          event.preventDefault()
          tabs[(next + tabs.length) % tabs.length]?.focus()
        }
        if (event.key === 'ArrowUp' && index === 0 && onLeaveUp) {
          event.preventDefault()
          onLeaveUp()
        } else if (event.key === 'ArrowDown') {
          move(index + 1)
        } else if (event.key === 'ArrowUp') {
          move(index - 1)
        } else if (event.key === 'Home') {
          move(0)
        } else if (event.key === 'End') {
          move(tabs.length - 1)
        } else if (event.key === 'ArrowRight') {
          focusSearch(event.currentTarget)
          event.preventDefault()
        } else if (event.key === 'Tab' && !event.shiftKey) {
          if (focusAfterRail(event.currentTarget)) {
            event.preventDefault()
          }
        } else if (onLeaveUp && event.key === 'Tab' && event.shiftKey) {
          event.preventDefault()
          onLeaveUp()
        }
      }}
    >
      {blankTerminal ? (
        <>
          <AgentDefaultContextMenu
            isDefault={blankTerminal.isDefault ?? false}
            onSetDefault={blankTerminal.onSetDefault}
          >
            <AgentPickerRailTab
              label={blankTerminal.label}
              selected={pane === null}
              onClick={blankTerminal.onSelect}
            >
              <SquareTerminal className="size-[18px]" />
            </AgentPickerRailTab>
          </AgentDefaultContextMenu>
          <div aria-hidden className="h-1 shrink-0" />
        </>
      ) : null}
      {entries.map((entry) => {
        const missing = entry.surfaces.length === 0
        const matched = matchingAgents?.includes(entry.agent) ?? false
        return (
          <AgentDefaultContextMenu
            key={entry.agent}
            isDefault={defaultAgent === entry.agent}
            onSetDefault={onSetDefault && !missing ? () => onSetDefault(entry.agent) : undefined}
          >
            <AgentPickerRailTab
              label={entry.label}
              selected={entry.agent === pane}
              missing={missing}
              dimmed={Boolean(matchingAgents?.length) && !matched}
              matched={matched}
              named={named !== undefined}
              aria-controls={named?.panelId}
              aria-current={named?.currentAgent === entry.agent || undefined}
              onFocus={named ? () => onSelect(entry.agent) : undefined}
              onClick={() => onSelect(entry.agent)}
            >
              <AgentVariantIcon agent={entry.agent} size={named ? 16 : 18} />
            </AgentPickerRailTab>
          </AgentDefaultContextMenu>
        )
      })}
    </div>
  )
}

function AgentPickerRailTab({
  label,
  selected,
  missing,
  dimmed,
  matched,
  named,
  onClick,
  children,
  ...trigger
}: ComponentProps<'button'> & {
  label: string
  selected: boolean
  missing?: boolean
  dimmed?: boolean
  matched?: boolean
  named?: boolean
  onClick: () => void
  children: ReactNode
}) {
  const tab = (
    <button
      // The context menu trigger above hands its handlers through here.
      {...trigger}
      type="button"
      role="tab"
      tabIndex={selected ? 0 : -1}
      aria-selected={selected}
      aria-label={label}
      data-slot={named ? 'command-item' : undefined}
      data-selected={named ? selected : undefined}
      data-dim={dimmed || undefined}
      data-match={matched || undefined}
      // Why: a click keeps focus, and typing, in the search field.
      onMouseDown={named ? undefined : (event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'relative flex shrink-0 items-center outline-none transition-[color,background-color,opacity]',
        named
          ? 'jump-palette-item h-8 min-w-0 gap-2 rounded-md px-2 text-left text-[13px] text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/60'
          : cn(
              'h-8 justify-start pl-2 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
              selected
                ? 'w-full rounded-l-md rounded-r-none bg-muted/55 text-foreground'
                : 'w-[42px] rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
            ),
        missing && (selected ? 'opacity-60' : 'opacity-40 hover:opacity-70'),
        dimmed && 'opacity-25 hover:opacity-[.78]'
      )}
    >
      {matched ? (
        <span className="absolute right-0.5 top-0.5 size-1 rounded-full bg-foreground/55" />
      ) : null}
      {children}
      {named ? <span className="min-w-0 flex-1 truncate">{label}</span> : null}
      {trigger['aria-current'] ? (
        <Check aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
    </button>
  )
  return named ? (
    tab
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>{tab}</TooltipTrigger>
      {/* Beside the rail, so the label never covers the list. */}
      <TooltipContent side="left" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** The form holds Blank Terminal: its one checked row, which closes as a current model row does. */
export function AgentPickerBlankTerminalPane({
  label,
  disabled,
  onClose
}: {
  label: string
  disabled?: boolean
  onClose: () => void
}) {
  return (
    <Command
      ref={focusOnMount}
      surface="inline"
      density="model"
      data-agent-picker-blank-terminal=""
      // Why: the model rows' selection surface.
      data-agent-launch-setup=""
      onKeyDown={(event) => event.stopPropagation()}
    >
      <CommandList className="scroll-py-0">
        <CommandGroup>
          <CommandItem
            value="blank"
            selection="palette"
            disabled={disabled}
            data-current
            onSelect={onClose}
          >
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className="flex size-3.5 shrink-0 items-center justify-center">
              <Check className="size-3.5 text-muted-foreground" />
            </span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  )
}
