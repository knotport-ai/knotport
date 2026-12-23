// Opening a run or delegation from the sidebar: the chat's Home panel shows it, and the transcript goes
// to the message a run answers. Asks are taken once, and lapse if the chat never comes up.
import { useEffect, useSyncExternalStore } from 'react'
import { useLatestHandler } from '@/lib/use-latest-handler'
import { useAppStore } from '@/store'
import type {
  ActiveAgentRunView,
  ConversationId,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'

const ASK_LIFETIME_MS = 10_000

type Ask<T> = { conversationId: ConversationId; target: T; until: number }

function createAskSlot<T>() {
  let pending: Ask<T> | null = null
  const listeners = new Set<() => void>()
  const set = (next: Ask<T> | null): void => {
    pending = next
    listeners.forEach((listener) => listener())
  }
  return {
    ask: (conversationId: ConversationId, target: T): void =>
      set({ conversationId, target, until: Date.now() + ASK_LIFETIME_MS }),
    read: (): Ask<T> | null => pending,
    clear: (): void => set(null),
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

export type ConversationPanelTarget =
  | { kind: 'delegation'; id: string }
  | { kind: 'run'; botId: string }

const panelAsk = createAskSlot<ConversationPanelTarget>()
const messageAsk = createAskSlot<string>()

function showPanel(conversationId: ConversationId, target: ConversationPanelTarget): void {
  const { setRightSidebarTab, setRightSidebarOpen } = useAppStore.getState()
  setRightSidebarTab('bot-activity')
  setRightSidebarOpen(true)
  panelAsk.ask(conversationId, target)
}

/** Call once the conversation is the open one. */
export function openConversationDelegation({
  id,
  conversationId
}: Pick<DelegationView, 'id' | 'conversationId'>): void {
  messageAsk.clear()
  showPanel(conversationId, { kind: 'delegation', id })
}

/** Call once the conversation is the open one. */
export function openConversationRun(run: ActiveAgentRunView): void {
  if (run.triggerMessageId) {
    messageAsk.ask(run.conversationId, run.triggerMessageId)
  } else {
    messageAsk.clear()
  }
  showPanel(run.conversationId, { kind: 'run', botId: run.botId })
}

/** Hands this conversation's panel what the sidebar asked it to show. */
export function useConversationPanelTarget(
  conversationId: ConversationId | undefined,
  show: (target: ConversationPanelTarget) => void
): void {
  const pending = useSyncExternalStore(panelAsk.subscribe, panelAsk.read)
  const handle = useLatestHandler(show)
  useEffect(() => {
    if (!pending || pending.conversationId !== conversationId || panelAsk.read() !== pending) {
      return
    }
    panelAsk.clear()
    if (Date.now() <= pending.until) {
      handle(pending.target)
    }
  }, [conversationId, handle, pending])
}

/** Takes the transcript to the asked message once it is among those shown. */
export function useConversationMessageTarget(
  conversationId: ConversationId | undefined,
  messages: readonly MessageView[],
  jumpToMessage: (clientId: string) => void
): void {
  const pending = useSyncExternalStore(messageAsk.subscribe, messageAsk.read)
  const jump = useLatestHandler(jumpToMessage)
  useEffect(() => {
    if (!pending || pending.conversationId !== conversationId || messageAsk.read() !== pending) {
      return
    }
    if (Date.now() > pending.until) {
      messageAsk.clear()
      return
    }
    const message = messages.find(({ serverId }) => serverId === pending.target)
    if (message) {
      messageAsk.clear()
      // After the transcript has laid out a chat that only now opened.
      requestAnimationFrame(() => jump(message.clientId))
    }
  }, [conversationId, jump, messages, pending])
}
