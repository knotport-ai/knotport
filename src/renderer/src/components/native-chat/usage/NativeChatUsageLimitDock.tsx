import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import { journalItemProvider } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { botProviderDisplayName } from '../../../../../shared/bots/provider-failover'
import { useUsageLimitFooter } from '@/components/status-bar/usage/usage-limit-footer'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { useNativeChatKnotportStopView } from '../messages/notices/native-chat-knotport-stop-context'
import type { NativeChatDockJoinTarget } from '../pane/dock/native-chat-dock-joined-card'
import { NativeChatUsageLimitCard } from './NativeChatUsageLimitCard'
import type { UsageLimitDockFocusController } from './native-chat-usage-limit-dock-focus'
import {
  nativeChatUsageLimitDockCut,
  resolveActiveUsageLimitStop
} from './native-chat-usage-limit-dock-state'

/** Keep recovery reachable on demand. The composer never hosts a limit notice. */
export function NativeChatUsageLimitDock({
  messages,
  activeAgent,
  visible = true,
  scopeKey,
  focusController,
  children
}: {
  messages: readonly NativeChatMessage[]
  activeAgent?: string
  visible?: boolean
  agentName?: string
  joinTo: NativeChatDockJoinTarget
  scopeKey?: string
  focusController?: UsageLimitDockFocusController
  children: React.ReactNode
}): React.JSX.Element {
  const view = useNativeChatKnotportStopView()
  const t = useTranslate()
  const footer = useUsageLimitFooter()
  const [summary, setSummary] = useState('')
  const cut = nativeChatUsageLimitDockCut(view)
  const source = cut && journalItemProvider(cut.turnItemId)
  const name = source ? botProviderDisplayName(source) : undefined
  const stop =
    visible && footer && (!activeAgent || source === activeAgent)
      ? resolveActiveUsageLimitStop(messages, cut, name)
      : null
  return (
    <>
      {children}
      {footer && stop
        ? createPortal(
            <Popover key={JSON.stringify([scopeKey, stop.turnItemId])}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="whitespace-nowrap text-status-warning-text hover:underline"
                >
                  {name
                    ? t('statusBar.limit.actions', '{{agent}} limit options', { agent: name })
                    : t('statusBar.limit.options', 'Limit options')}
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                sideOffset={9}
                align="start"
                tone="panel"
                className="w-[340px] max-w-[90vw]"
              >
                <span className="sr-only">{summary}</span>
                <NativeChatUsageLimitCard
                  block={stop.block}
                  failure={stop.failure}
                  detail={stop.detail}
                  agentName={name}
                  provider={source ?? undefined}
                  actionable={view.usageLimitTurnItemId === stop.turnItemId}
                  closing={false}
                  portalOwnerId={focusController?.instanceId}
                  onSummary={setSummary}
                />
              </PopoverContent>
            </Popover>,
            footer
          )
        : null}
    </>
  )
}
