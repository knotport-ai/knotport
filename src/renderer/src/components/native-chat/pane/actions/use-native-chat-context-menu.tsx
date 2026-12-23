import type { SelectionMenu } from '@/components/forward-message/use-message-selection'
import {
  useCallback,
  useRef,
  useState,
  type MouseEventHandler,
  type PointerEventHandler,
  type RefObject
} from 'react'
import { flushSync } from 'react-dom'
import { formatNativeChatQuote } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { readNativeChatTranscriptSelection } from '../../selection-quotes/native-chat-transcript-selection'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { MenuDensity } from '@/components/ui/menu-item'
import type { ConversationMessageMenuActions } from '@/components/conversations/message-actions/use-conversation-message-interactions'
import {
  ConversationMessageContextMenuItems,
  NativeChatDefaultContextMenuItems
} from './ConversationMessageContextMenuItems'
import {
  readNativeChatCopyImage,
  type NativeChatCopyImage
} from '../../media/images/native-chat-image-copy'
import {
  readChatCopyFile,
  type ChatCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import { formatOptionalPrimaryShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'

import { NativeChatSelectionQuote } from '../../selection-quotes/NativeChatSelectionQuote'
import type { NativeChatComposerHandle } from '../../composer/native-chat-composer-types'
import {
  noNativeChatContextMenuTarget,
  readNativeChatContextMenuTarget,
  type NativeChatContextMenuTarget,
  type NativeChatLinkContextResolver
} from './native-chat-context-menu-target'
import type { ForwardMessagePayload } from '@/components/forward-message/forward-message-format'
import {
  useNativeChatMessageContextActions,
  type NativeChatForwardContext
} from '@/components/forward-message/use-native-chat-message-actions'

export type { NativeChatForwardContext }
import type { NativeChatFileLinkContext } from '../../links/actions/native-chat-file-link-context'
import type { NativeChatMessageListHandle } from '../../messages/actions/use-native-chat-reveal-latest'
import type { NativeChatRewindSurface } from '../../messages/actions/use-native-chat-rewind-host'
import { useNativeChatStandaloneMenu } from './use-native-chat-standalone-menu'
import type { NativeChatSessionMenuSource } from './use-native-chat-session-context-actions'
import {
  keepSelectionThroughMenuPress,
  menuPointMissesSelection,
  opensNativeEditableMenu,
  getNativeChatSelectedText
} from './native-chat-context-menu-selection'

type NativeChatContextMenuState = {
  open: boolean
  point: { x: number; y: number }
  selectedText: string
  canPaste: boolean
  image?: NativeChatCopyImage
  file?: ChatCopyFile
  target: NativeChatContextMenuTarget
  returnFocusTo: Element | null
}

/** What was pressed, or what a message without words carries when the press landed beside it. */
function readCopyableAttachment(
  pressed: EventTarget,
  target: NativeChatContextMenuTarget
): Pick<NativeChatContextMenuState, 'image' | 'file'> {
  const image = readNativeChatCopyImage(pressed)
  const file = image ? undefined : readChatCopyFile(pressed)
  const row =
    image || file || target.messageText || !(pressed instanceof Element)
      ? null
      : pressed.closest('[data-native-chat-message-author]')
  if (!row) {
    return { image, file }
  }
  const rowImage = readNativeChatCopyImage(row, { within: true })
  return { image: rowImage, file: rowImage ? undefined : readChatCopyFile(row, { within: true }) }
}

export type UseNativeChatContextMenuArgs = {
  batchMenu?: SelectionMenu
  rootRef: RefObject<HTMLElement | null>
  composerRef: RefObject<NativeChatComposerHandle | null>
  enabled?: boolean
  /** Bridge-only escape hatch; structured sessions have no terminal view. */
  onSwitchToTerminal?: () => void
  /** Hand off a standalone structured chat; terminal panes supply their own action. */
  onHandOff?: () => void
  handOffDisabled?: boolean
  /** Enables single-message "Hand off to agent" in People DMs, Groups, and fallback message rows. */
  enableMessageHandOff?: boolean
  /** Full conversation message actions (Quote, Open discussion, Pin, Select, Report, Delete). */
  conversationMessageActions?: ConversationMessageMenuActions
  /** Optional menu density override; defaults to `'compact'` when `conversationMessageActions` is set. */
  menuDensity?: MenuDensity
  /** Optional override when forwarding a right-clicked message. */
  onForwardMessage?: (payload: ForwardMessagePayload) => void
  forwardContext?: NativeChatForwardContext
  actions: NativeChatContextMenuActions
  showTerminalPaneActions?: boolean
  splitShortcutLabels?: { right: string; down: string }
  chatPane?: { tabId: string; worktreeId: string; groupId: string; sessionId: string }
  chatSession?: NativeChatSessionMenuSource
  /** A structured chat tab's Knotport session ID; a chat in a terminal pane is that terminal's agent. */
  resolveKnotportSessionId?: () => Promise<string | null>
} & NativeChatContextMenuTargetArgs

export type NativeChatContextMenuTargetArgs = {
  messageListRef?: RefObject<Partial<Pick<NativeChatMessageListHandle, 'messageCopyText'>> | null>
  /** A function resolves per link, for a transcript whose rows come from several workspaces. */
  fileLinkContext?: NativeChatFileLinkContext | null | NativeChatLinkContextResolver
  rewind?: NativeChatRewindSurface
  onFind?: (returnFocusTo: Element | null) => void
}

export type NativeChatContextMenuActions = {
  onPaste: () => void
  onSplitRight: () => void
  onSplitDown: () => void
  canEqualizePaneSizes: boolean
  onEqualizePaneSizes: () => void
  canExpandPane: boolean
  isPaneExpanded: boolean
  onToggleExpand: () => void
  canContinueAgentSessionInNewSession: boolean
  onContinueAgentSessionInNewSession: () => void
  onCopyAgentSessionContext: () => void
  onSetTitle: () => void
  canClearPaneTitle: boolean
  onClearPaneTitle: () => void
  onCopyTerminalId: () => void
  onCopyPaneId: () => void
  canCopyAgentSessionId: boolean
  onCopyAgentSessionId: () => void
  canClosePane: boolean
  onClosePane: () => void
}

export const emptyNativeChatContextMenuActions: Omit<NativeChatContextMenuActions, 'onPaste'> = {
  onSplitRight: () => {},
  onSplitDown: () => {},
  canEqualizePaneSizes: false,
  onEqualizePaneSizes: () => {},
  canExpandPane: false,
  isPaneExpanded: false,
  onToggleExpand: () => {},
  canContinueAgentSessionInNewSession: false,
  onContinueAgentSessionInNewSession: () => {},
  onCopyAgentSessionContext: () => {},
  onSetTitle: () => {},
  canClearPaneTitle: false,
  onClearPaneTitle: () => {},
  onCopyTerminalId: () => {},
  onCopyPaneId: () => {},
  canCopyAgentSessionId: false,
  onCopyAgentSessionId: () => {},
  canClosePane: false,
  onClosePane: () => {}
}

export function useNativeChatContextMenu({
  rootRef,
  composerRef,
  enabled = true,
  onSwitchToTerminal,
  onHandOff,
  handOffDisabled,
  enableMessageHandOff = false,
  conversationMessageActions,
  batchMenu,
  menuDensity,
  onForwardMessage,
  forwardContext,
  actions,
  showTerminalPaneActions = true,
  splitShortcutLabels,
  chatPane,
  chatSession,
  resolveKnotportSessionId,
  messageListRef,
  fileLinkContext = null,
  rewind,
  onFind
}: UseNativeChatContextMenuArgs): {
  onContextMenuCapture: MouseEventHandler<HTMLElement>
  onPointerDownCapture: PointerEventHandler<HTMLElement>
  menu: React.JSX.Element
} {
  const menuOpenedAtRef = useRef(0)
  const [state, setState] = useState<NativeChatContextMenuState>({
    open: false,
    point: { x: 0, y: 0 },
    selectedText: '',
    canPaste: false,
    target: noNativeChatContextMenuTarget,
    returnFocusTo: null
  })
  const keybindings = useAppStore((s) => s.keybindings)
  const shortcutLabel = formatOptionalPrimaryShortcutLabel('terminal.toggleNativeChat', keybindings)
  const { image, file, target } = state
  const {
    effectiveHandOff,
    effectiveHandOffDisabled,
    canForwardMessage,
    openForward,
    dialogs: messageActionDialogs
  } = useNativeChatMessageContextActions({
    target,
    onHandOff,
    handOffDisabled,
    enableMessageHandOff,
    onForwardMessage,
    forwardContext,
    chatPane
  })
  const hasSelection = state.selectedText.trim().length > 0
  const useFullConversationMessageMenu = Boolean(
    !hasSelection &&
    conversationMessageActions &&
    target.messageId &&
    (target.messageText || image || file)
  )
  const hasEditItems =
    image !== undefined ||
    file !== undefined ||
    hasSelection ||
    state.canPaste ||
    Boolean(target.quoteText ?? target.link ?? target.codeText ?? target.messageText) ||
    (target.rewindItemId !== null && rewind !== undefined) ||
    target.slackPostedItemId !== null
  const hasSessionItems =
    onFind !== undefined ||
    effectiveHandOff !== undefined ||
    canForwardMessage ||
    showTerminalPaneActions
  const hasItems =
    useFullConversationMessageMenu ||
    hasEditItems ||
    hasSessionItems ||
    chatPane !== undefined ||
    resolveKnotportSessionId !== undefined

  const writeClipboard = useCallback((text: string) => {
    const apiWrite = window.api?.ui?.writeClipboardText
    if (typeof apiWrite === 'function') {
      void apiWrite(text).catch(() => {})
    } else {
      void navigator.clipboard?.writeText(text).catch(() => {})
    }
  }, [])

  if (!enabled && state.open) {
    setState({ ...state, open: false, image: undefined, file: undefined })
  }

  const onContextMenuCapture = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      // Multi-workspace buttons need the event to reach their own menu trigger.
      if (
        event.target instanceof Element &&
        event.target.closest('[data-conversation-target-menu]')
      ) {
        return
      }
      event.stopPropagation()
      if (opensNativeEditableMenu(event.target)) {
        // A cancelled event opens no native menu that could consume the hint.
        if (!event.defaultPrevented) {
          window.api.ui.markPlainTextContextMenuTarget()
        }
        return
      }
      event.preventDefault()
      if (!enabled) {
        return
      }
      menuOpenedAtRef.current = Date.now()
      const root = rootRef.current
      const selectedText = getNativeChatSelectedText(root)
      const missesSelection =
        selectedText !== '' && menuPointMissesSelection(event.clientX, event.clientY)
      // Native menus drop a selection the press missed; editors own theirs, so only a reply's goes.
      if (missesSelection && root && readNativeChatTranscriptSelection(root)) {
        window.getSelection()?.removeAllRanges()
      }
      const target = readNativeChatContextMenuTarget(event.target, {
        root: rootRef.current,
        composer: composerRef.current,
        messageList: messageListRef?.current ?? null,
        linkContext: fileLinkContext
      })
      setState({
        open: true,
        point: { x: event.clientX, y: event.clientY },
        selectedText: missesSelection ? '' : selectedText,
        canPaste: isEditableTarget(event.target),
        returnFocusTo: rootRef.current?.ownerDocument.activeElement ?? null,
        ...readCopyableAttachment(event.target, target),
        target
      })
    },
    [composerRef, enabled, fileLinkContext, messageListRef, rootRef]
  )

  const setOpen = useCallback((open: boolean) => {
    if (!open && Date.now() - menuOpenedAtRef.current < 100) {
      return
    }
    setState((prev) => ({ ...prev, open }))
  }, [])

  const standaloneMenu = useNativeChatStandaloneMenu({
    pane: showTerminalPaneActions ? undefined : chatPane,
    source: showTerminalPaneActions ? undefined : chatSession,
    close: () => setState((prev) => ({ ...prev, open: false }))
  })
  return {
    onContextMenuCapture,
    onPointerDownCapture: keepSelectionThroughMenuPress,
    menu: (
      <DropdownMenu open={enabled && state.open && hasItems} onOpenChange={setOpen} modal={false}>
        {/* Mounted here as the menu root adds no DOM; it steps aside while the menu is open. */}
        <NativeChatSelectionQuote
          rootRef={rootRef}
          composerRef={composerRef}
          enabled={enabled && !(state.open && hasItems)}
        />
        <DropdownMenuTrigger asChild>
          <button
            aria-hidden
            tabIndex={-1}
            className="pointer-events-none fixed size-px opacity-0"
            style={{ left: state.point.x, top: state.point.y }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          data-native-chat-context-menu=""
          density={menuDensity ?? (useFullConversationMessageMenu ? 'compact' : 'default')}
          className={useFullConversationMessageMenu ? 'w-48 min-w-44' : 'min-w-56'}
          sideOffset={0}
          align="start"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // A closing menu must not clear a newly opened menu's target.
            setState((prev) =>
              prev.open
                ? prev
                : {
                    ...prev,
                    image: undefined,
                    file: undefined,
                    target: noNativeChatContextMenuTarget,
                    returnFocusTo: null
                  }
            )
          }}
        >
          {useFullConversationMessageMenu && conversationMessageActions && target.messageId ? (
            <ConversationMessageContextMenuItems
              messageId={target.messageId}
              target={target}
              selectedText={state.selectedText}
              image={image}
              file={file}
              canForwardMessage={canForwardMessage}
              effectiveHandOff={effectiveHandOff}
              effectiveHandOffDisabled={effectiveHandOffDisabled}
              conversationMessageActions={conversationMessageActions}
              onCloseBeforeFocus={() =>
                flushSync(() => setState((prev) => ({ ...prev, open: false })))
              }
              onOpenForward={() => openForward(target)}
              onWriteClipboard={writeClipboard}
            />
          ) : (
            <NativeChatDefaultContextMenuItems
              closeBatchMenu={() => setState((prev) => ({ ...prev, open: false }))}
              batchMenu={batchMenu ?? conversationMessageActions?.batch}
              image={image}
              file={file}
              selectedText={state.selectedText}
              canPaste={state.canPaste}
              target={target}
              hasEditItems={hasEditItems}
              hasSessionItems={hasSessionItems}
              onQuoteSelection={(text) => {
                flushSync(() => setState((prev) => ({ ...prev, open: false })))
                composerRef.current?.appendText(formatNativeChatQuote(text))
              }}
              rewind={rewind}
              onFind={onFind ? () => onFind(state.returnFocusTo) : undefined}
              standaloneQuickCommands={standaloneMenu.quickCommands}
              standaloneSessionItems={standaloneMenu.sessionItems}
              effectiveHandOff={effectiveHandOff}
              effectiveHandOffDisabled={effectiveHandOffDisabled}
              canForwardMessage={canForwardMessage}
              onOpenForward={() => openForward(target)}
              showTerminalPaneActions={showTerminalPaneActions}
              onSwitchToTerminal={onSwitchToTerminal}
              shortcutLabel={shortcutLabel}
              actions={actions}
              chatPane={chatPane}
              splitShortcutLabels={splitShortcutLabels}
              resolveKnotportSessionId={resolveKnotportSessionId}
              onWriteClipboard={writeClipboard}
            />
          )}
        </DropdownMenuContent>
        {standaloneMenu.dialogs}
        {messageActionDialogs}
      </DropdownMenu>
    )
  }
}
