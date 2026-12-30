import React, { useEffect, useRef, useState } from 'react'
import { RAIL_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { useAnchorFocusReturn } from '@/components/status-bar/popover/use-anchor-focus-return'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { agentCliUpdateHostTarget } from '@/store/slices/runtime-host-updates/agent-cli-updates'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import {
  isStartableCliUpdateRow,
  runAgentCliUpdateRow,
  type AgentCliUpdateGroup
} from '../updates/AgentCliUpdateList'
import {
  summarizeAttention,
  type AttentionHeadline,
  type AttentionUpdateFact
} from './attention-summary'
import type { AttentionUpdateId, AttentionUpdateNotice } from './attention-update-notices'
import {
  StatusBarAttentionPopoverBody,
  type AttentionHostRow,
  type AttentionPopoverActions
} from './StatusBarAttentionPopover'
import { useStatusBarAttention, type AttentionHost } from './use-status-bar-attention'
import { openAttentionUpdate } from './attention-open-update'
import type { RestartContinueAdmission } from '../../native-chat-recovery/offers/native-chat-restart-action-turn'

function headlineAria(headline: AttentionHeadline, t: Translate): string {
  switch (headline.kind) {
    case 'resume':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.labelCount',
        '{{count}} agents to resume',
        {
          count: headline.count,
          defaultValue_one: '{{count}} agent to resume'
        }
      )
    case 'resuming':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumingProgressLabel',
        'Resuming agents {{value0}}/{{value1}}',
        { value0: headline.done, value1: headline.total }
      )
    case 'failed':
      // Why: an unconfirmed agent may still be working, so it is never called failed.
      return headline.unconfirmed
        ? t(
            'auto.components.status.bar.NativeChatResumeStatusSegment.checkLabelCount',
            '{{count}} agents to check',
            {
              count: headline.count,
              defaultValue_one: '{{count}} agent to check'
            }
          )
        : t(
            'auto.components.status.bar.NativeChatResumeStatusSegment.chatsFailedLabel',
            '{{count}} agents failed to resume',
            {
              count: headline.count,
              defaultValue_one: '{{count}} agent failed to resume'
            }
          )
    case 'resumed':
      return t(
        'auto.components.status.bar.NativeChatResumeStatusSegment.resumedLabelCount',
        '{{count}} agents resumed',
        { count: headline.count, defaultValue_one: '{{count}} agent resumed' }
      )
    case 'updates':
      return updatesAria(headline.count, headline.attention, t)
  }
}

/** Names the failure itself: "1 update needs attention", never "1 update, more waiting". */
function updatesAria(count: number, attention: number, t: Translate): string {
  if (attention >= count) {
    return t('statusBar.attention.updatesNeedAttention', '{{count}} updates need attention', {
      count,
      defaultValue_one: '{{count}} update needs attention'
    })
  }
  const updates = t('statusBar.attention.updatesCount', '{{count}} updates', {
    count,
    defaultValue_one: '{{count}} update'
  })
  if (attention === 0) {
    return updates
  }
  return t('statusBar.attention.updatesWithAttention', '{{updates}}, {{attention}}', {
    updates,
    attention: t('statusBar.attention.needAttention', '{{count}} need attention', {
      count: attention,
      defaultValue_one: '{{count}} needs attention'
    })
  })
}

/** What the control center's Updates row says. Null when nothing waits. */
export type StatusBarAttentionNotice = Readonly<{
  label: string
  /** The person is needed: agents to resume or check, or updates to install. Finished or running resumes are not. */
  needsAttention: boolean
}>

export function attentionNotice(
  headline: AttentionHeadline | null,
  /** Every waiting update is a command line tool's. */
  onlyClis: boolean,
  t: Translate
): StatusBarAttentionNotice | null {
  if (!headline) {
    return null
  }
  return {
    label:
      headline.kind === 'updates' && headline.attention === 0
        ? onlyClis
          ? t('controlCenter.cliUpdatesReady', '{{count}} CLI updates ready', {
              count: headline.count,
              defaultValue_one: '{{count}} CLI update ready'
            })
          : t('controlCenter.updatesReady', '{{count}} updates ready', {
              count: headline.count,
              defaultValue_one: '{{count}} update ready'
            })
        : headlineAria(headline, t),
    needsAttention: headline.kind !== 'resuming' && headline.kind !== 'resumed'
  }
}

export type StatusBarAttentionInput = Readonly<{
  hosts: readonly AttentionHostRow[]
  notices: readonly AttentionUpdateNotice[]
  cliGroups: readonly AgentCliUpdateGroup[]
  cliFact: AttentionUpdateFact | null
}>

/** What the panel does when a row is pressed. Resume and Retry report what the computer's
 *  occurrence did with the action; the panel closes only when it was taken. */
export type StatusBarAttentionHandlers = Readonly<{
  onOpen: () => void
  onShowHost: (key: string) => void
  onResumeHost: (key: string) => RestartContinueAdmission
  onRetryHost: (key: string) => RestartContinueAdmission
  /** One admission per computer that had agents to resume, so none is skipped silently. */
  onResumeAll: () => readonly HostAdmission[]
  onOpenUpdate: (id: AttentionUpdateId) => void
  onUpdateCli: AttentionPopoverActions['onUpdateCli']
  onUpdateAllClis: () => void
}>

export type HostAdmission = Readonly<{ key: string; admission: RestartContinueAdmission }>

/** Refused computers, each with the revision it had then; a later publication (the other action
 *  settling, or the occurrence being replaced) ends its Busy mark. */
const NO_BUSY: ReadonlyMap<string, string> = new Map()

/** When a row's control goes away under focus (a partial Resume all, a CLI that starts updating),
 *  focus moves to the first remaining row action, or the popover itself, instead of the page. */
function keepFocusInside(content: HTMLElement | null, last: HTMLElement | null): void {
  if (!content || document.activeElement !== document.body) {
    return
  }
  if (last?.isConnected && content.contains(last)) {
    last.focus()
    return
  }
  const next = content.querySelector<HTMLElement>('[data-attention-row-action]:not(:disabled)')
  ;(next ?? content).focus()
}

export type StatusBarAttentionView = Readonly<{
  notice: StatusBarAttentionNotice | null
  open: () => void
}>

/**
 * The "Agents and updates" panel of the control center. `children` draws whatever opens it; the panel itself hangs from
 * `anchorRef`. When nothing waits any more it closes, so new attention never reopens it on its own.
 */
export function StatusBarAttentionPresenter({
  input,
  handlers,
  anchorRef,
  children
}: {
  input: StatusBarAttentionInput
  handlers: StatusBarAttentionHandlers
  anchorRef: React.RefObject<HTMLElement | null>
  children: (attention: StatusBarAttentionView) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const focusReturn = useAnchorFocusReturn(anchorRef)
  const { headline } = summarizeAttention(
    input.hosts.map((host) => host.summary),
    input.cliFact ? [...input.notices, input.cliFact] : input.notices
  )
  const completed = input.cliGroups
    .flatMap((group) => group.rows)
    .filter((row) => row.updated).length
  // Computers that refused a Resume or Retry while this popover was open.
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(NO_BUSY)
  const contentRef = useRef<HTMLDivElement>(null)
  const busy = new Set(
    input.hosts.filter((host) => refused.get(host.key) === host.revision).map((host) => host.key)
  )
  const lastFocused = useRef<HTMLElement | null>(null)
  // A CLI failure dialog opened from a row closes back onto that row.
  const modalOpen = useAppStore((state) => state.activeModal !== 'none')
  // Runs after rows re-render, which may remove the focused button.
  useEffect(() => {
    if (open) {
      keepFocusInside(contentRef.current, lastFocused.current)
    }
  })
  useEffect(() => {
    if (!open || modalOpen) {
      return
    }
    // After the dialog's own focus restore, which runs on a timer as it unmounts.
    const timer = window.setTimeout(() => keepFocusInside(contentRef.current, lastFocused.current))
    return () => window.clearTimeout(timer)
  }, [open, modalOpen])
  if (open && !headline && completed === 0) {
    setOpen(false)
    setRefused(NO_BUSY)
  }
  const setPopoverOpen = (next: boolean): void => {
    setOpen(next)
    setRefused(NO_BUSY)
    if (completed > 0) {
      useAppStore.getState().dismissCompletedAgentCliUpdates()
    }
  }
  const closing =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A): void => {
      setPopoverOpen(false)
      run(...args)
    }
  // Closes only when every computer took it; a busy one keeps the popover open and says so.
  const settle = (admissions: readonly HostAdmission[]): void => {
    const busyKeys = admissions.filter((entry) => entry.admission === 'busy')
    if (busyKeys.length === 0 && admissions.some((entry) => entry.admission === 'accepted')) {
      setPopoverOpen(false)
      return
    }
    const next = new Map(refused)
    for (const { key } of busyKeys) {
      const host = input.hosts.find((candidate) => candidate.key === key)
      if (host) {
        next.set(key, host.revision)
      }
    }
    setRefused(next)
  }
  const actions: AttentionPopoverActions = {
    onShowHost: closing(handlers.onShowHost),
    onResumeHost: (key) => settle([{ key, admission: handlers.onResumeHost(key) }]),
    onRetryHost: (key) => settle([{ key, admission: handlers.onRetryHost(key) }]),
    onResumeAll: () => settle(handlers.onResumeAll()),
    onOpenUpdate: closing(handlers.onOpenUpdate),
    // Updating a CLI keeps the list open, as its own popover did, so progress stays in view.
    onUpdateCli: handlers.onUpdateCli,
    onUpdateAllClis: handlers.onUpdateAllClis,
    onClose: () => setPopoverOpen(false)
  }
  const show = (): void => {
    handlers.onOpen()
    setPopoverOpen(true)
  }
  return (
    <>
      {children({ notice: attentionNotice(headline, input.notices.length === 0, t), open: show })}
      <Popover open={open} onOpenChange={setPopoverOpen}>
        <PopoverAnchor virtualRef={anchorRef} />
        <PopoverContent
          ref={contentRef}
          tabIndex={-1}
          onFocusCapture={(event) => {
            if (event.target instanceof HTMLElement) {
              lastFocused.current = event.target
            }
          }}
          // A CLI's failure dialog opens over the popover; it stays open underneath, so closing the
          // dialog returns focus to the row that opened it.
          onInteractOutside={(event) => {
            if (
              event.target instanceof Element &&
              event.target.closest('[role="dialog"], [role="alertdialog"]')
            ) {
              event.preventDefault()
            } else {
              focusReturn.onInteractOutside()
            }
          }}
          {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
          {...RAIL_POPOVER_PLACEMENT}
          onCloseAutoFocus={focusReturn.onCloseAutoFocus}
          aria-label={t('statusBar.attention.popoverLabel', 'Agents and updates')}
          tone="status"
          // Keep the popover mounted under the dialog for focus restoration.
          className={`${input.cliGroups.length > 0 ? 'w-92' : 'w-80'} max-w-[calc(100vw-1rem)] ${modalOpen ? 'invisible' : ''}`}
        >
          {/* Why a wrapper: the popover owns its own styling; the scroll box lives inside it. */}
          <div className="max-h-[min(32rem,calc(var(--radix-popover-content-available-height)-1rem))] overflow-y-auto scrollbar-sleek">
            <StatusBarAttentionPopoverBody
              hosts={input.hosts}
              notices={input.notices}
              cliGroups={input.cliGroups}
              busy={busy}
              actions={actions}
            />
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}

function startHost(
  host: AttentionHost | undefined,
  pick: (summary: AttentionHost['summary']) => readonly string[]
): RestartContinueAdmission {
  return host ? host.store.startNativeChatRestartContinue(pick(host.summary)) : 'gone'
}

/** Each row runs the action its old status item had. Also drives the real-occurrence fixture. */
export function attentionHandlers(
  hosts: readonly AttentionHost[],
  cliGroups: readonly AgentCliUpdateGroup[]
): StatusBarAttentionHandlers {
  const hostByKey = (key: string) => hosts.find((host) => host.key === key)
  return {
    // A CLI the user updated in a terminal clears once its host is asked again.
    onOpen: () => {
      const { checkAgentCliUpdatesOnOpen } = useAppStore.getState()
      for (const group of cliGroups) {
        void checkAgentCliUpdatesOnOpen(agentCliUpdateHostTarget(group.hostKey))
      }
    },
    onShowHost: (key) => void hostByKey(key)?.store.reopenNativeChatRestartOffer(),
    // The occurrence itself says whether it took the action; it never queues or re-sends one.
    onResumeHost: (key) => startHost(hostByKey(key), (summary) => summary.pendingIds),
    onRetryHost: (key) => startHost(hostByKey(key), (summary) => summary.retryIds),
    // Every computer with agents to resume gets exactly one attempt.
    onResumeAll: () =>
      hosts
        .filter((host) => host.summary.pendingIds.length > 0)
        .map((host) => ({
          key: host.key,
          admission: startHost(host, (summary) => summary.pendingIds)
        })),
    onOpenUpdate: (id) => openAttentionUpdate(id),
    onUpdateCli: runAgentCliUpdateRow,
    onUpdateAllClis: () => {
      cliGroups
        .flatMap((group) => group.rows)
        .filter(isStartableCliUpdateRow)
        .forEach(runAgentCliUpdateRow)
    }
  }
}

/** Agents to resume and waiting updates, read from the live app. */
export function StatusBarAttention({
  anchorRef,
  children
}: Pick<
  React.ComponentProps<typeof StatusBarAttentionPresenter>,
  'anchorRef' | 'children'
>): React.JSX.Element {
  const attention = useStatusBarAttention()
  return (
    <StatusBarAttentionPresenter
      input={attention}
      handlers={attentionHandlers(attention.hosts, attention.cliGroups)}
      anchorRef={anchorRef}
    >
      {children}
    </StatusBarAttentionPresenter>
  )
}
