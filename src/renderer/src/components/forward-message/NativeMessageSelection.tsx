import { botFaceSeed } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { createContext, useContext, useCallback, type ReactNode, type RefObject } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isNativeChatKnotportCard } from '../../../../shared/native-chat/native-chat-knotport-card'
import { nativeChatNoticeBlock } from '../../../../shared/native-chat/transcript/notices/native-chat-notice'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import {
  ConversationSelectionBar,
  MessageSelectCheckbox
} from '@/components/conversations/message-actions/ConversationSelectionBar'
import {
  NATIVE_CHAT_DOCK_COLUMN,
  NATIVE_CHAT_DOCK_GUTTER
} from '../native-chat/pane/dock/native-chat-dock-column'
import { useMessageSelection } from './use-message-selection'
import { nativeImage } from './native-batch-images'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { BatchMessage } from './message-batch'

export function botMessageSource(bot: Bot | null | undefined, label: string) {
  return {
    sourceLabel: bot?.name ?? label,
    defaultBotName: bot?.name ?? label,
    defaultBotId: bot?.id ?? null,
    defaultBotAvatarSeed: bot ? botFaceSeed(bot) : null
  }
}

export type NativeSelectionSource = {
  messages: readonly NativeChatMessage[]
  agent: string
  owner?: RuntimeFileOperationArgs | null
  working: boolean
}

export function nativeSelectionMessages(
  source: NativeSelectionSource,
  ownName: string
): BatchMessage[] {
  const rows: BatchMessage[] = []
  const tail = source.messages.at(-1)
  for (const m of source.messages) {
    if (
      (m.role !== 'user' && m.role !== 'assistant') ||
      m.pendingSend ||
      m.deliveryState ||
      m.unsent ||
      m.queued ||
      m.awaitingSteerReceipt ||
      m.shortened ||
      m.state === 'running' ||
      m.awaitsRetry ||
      m.sentWhileStopping ||
      m.stoppedBeforeStart ||
      m.mergedInto ||
      isNativeChatKnotportCard(m) ||
      nativeChatNoticeBlock(m.blocks) ||
      m.command ||
      m.from ||
      m.automationRun ||
      m.goalCheckAnswer
    ) {
      continue
    }
    if (
      m.role === 'assistant' &&
      source.working &&
      m.state !== 'completed' &&
      (m === tail || (!!m.turnId && m.turnId === tail?.turnId))
    ) {
      continue
    }
    if (m.blocks.some((block) => block.type !== 'text' && block.type !== 'image-ref')) {
      continue
    }
    const body = m.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
    const media = m.blocks.flatMap((block) =>
      block.type === 'image-ref' ? [nativeImage(block, source.owner)] : []
    )
    if (!body.trim() && !media.length) {
      continue
    }
    rows.push({
      id: m.id,
      body,
      authorName: m.role === 'user' ? m.asker?.name || m.typist?.name || ownName : source.agent,
      timestamp: m.timestamp,
      media,
      senderKind: m.role === 'user' ? 'person' : 'bot'
    })
  }
  return rows
}

type Selection = ReturnType<typeof useMessageSelection>
export const NativeSelectionContext = createContext<Selection | null>(null)
export function useNativeSelection(
  source: NativeSelectionSource | undefined,
  scope: string,
  root: RefObject<HTMLElement | null>,
  active: boolean,
  focus: () => void
) {
  const t = useTranslate()
  const own =
    useAppStore((s) => s.knotportProfileAuthStatus?.cloud?.displayName?.trim()) ||
    t('bots.groups.you', 'You')
  const { messages, working, agent, owner } = source ?? {}
  const items = useCallback(
    () =>
      messages && agent
        ? nativeSelectionMessages({ messages, agent, owner, working: !!working }, own)
        : [],
    [messages, working, agent, owner, own]
  )
  const selection = useMessageSelection({
    messages: items,
    scope,
    root,
    active,
    focus,
    source: agent ?? ''
  })
  return source ? selection : null
}

export function NativeSelectionRow({ id, children }: { id: string; children: ReactNode }) {
  const selection = useContext(NativeSelectionContext)
  if (!selection?.mode || !selection.menu.selectable(id)) {
    return children
  }
  const selected = selection.selectedIds.has(id)
  return (
    <div
      className="flex min-w-0 cursor-pointer items-start gap-2.5 select-none"
      data-message-selected={selected || undefined}
      onClickCapture={(event) => {
        event.preventDefault()
        event.stopPropagation()
        selection.toggle(id, event.shiftKey)
      }}
    >
      <MessageSelectCheckbox selected={selected} />
      <div className="pointer-events-none min-w-0 flex-1">{children}</div>
    </div>
  )
}

export function NativeSelectionDock({ children }: { children: ReactNode }) {
  const selection = useContext(NativeSelectionContext)
  return (
    <>
      {selection?.mode && (
        <ConversationSelectionBar
          gutterClassName={NATIVE_CHAT_DOCK_GUTTER}
          surfaceClassName={NATIVE_CHAT_DOCK_COLUMN}
          selectedCount={selection.selectedIds.size}
          onCopy={selection.copy}
          onForward={selection.forward}
          onClear={selection.clear}
          onCancel={selection.cancel}
          onHandoff={selection.handoff}
          shareable={selection.shareable}
        />
      )}
      <div className={selection?.mode ? 'hidden' : 'contents'}>{children}</div>
    </>
  )
}
