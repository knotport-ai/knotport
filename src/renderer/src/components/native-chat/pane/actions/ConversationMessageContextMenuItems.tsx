import { useMessageEdit } from '@/components/people/message-edit'
import type { SelectionMenu } from '@/components/forward-message/use-message-selection'
import { BatchMenuItems } from '@/components/forward-message/BatchMenuItems'
import {
  CircleCheck,
  Clipboard,
  Copy,
  Flag,
  Forward,
  MessagesSquare,
  Pencil,
  Pin,
  PinOff,
  SquareTerminal,
  TextQuote,
  Trash2
} from 'lucide-react'
import { AgentSessionContinuationMenuItem } from '@/components/agent-session-continuation/AgentSessionContinuationMenuItem'
import { MessageStarMenuItem } from '@/components/native-chat/viewport/timeline/MessageStarMenuItem'
import type { ConversationMessageMenuActions } from '@/components/conversations/message-actions/use-conversation-message-interactions'
import { AgentSessionContextCopyMenuItem } from '@/components/terminal-pane/clipboard/AgentSessionContextCopyMenuItem'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { toCodeClipboardText } from '@/lib/clipboard/clipboard-line-endings'
import type { ChatCopyFile } from '@/lib/clipboard/attachments/chat-attachment-copy'
import type { NativeChatCopyImage } from '../../media/images/native-chat-image-copy'
import { AttachmentCopyMenuItems } from './AttachmentCopyMenuItems'
import type { NativeChatRewindSurface } from '../../messages/actions/use-native-chat-rewind-host'
import { isMacPlatform } from '../routing/native-chat-shortcut'
import { NativeChatCopyKnotportSessionIdMenuItem } from './NativeChatCopyKnotportSessionIdMenuItem'
import {
  CopyQuoteMenuItem,
  ForwardMessageMenuItem,
  NativeChatContextMenuTargetItems,
  NativeChatFindMenuItem
} from './NativeChatContextMenuItems'
import { NativeChatPaneMenuItems } from './NativeChatPaneMenuItems'
import { NativeChatStructuredPaneMenuItems } from './NativeChatStructuredPaneMenuItems'
import type { NativeChatContextMenuTarget } from './native-chat-context-menu-target'
import type { NativeChatContextMenuActions } from './use-native-chat-context-menu'

/** Default NativeChat / terminal pane menu items when not using the full conversation message menu. */
export function NativeChatDefaultContextMenuItems({
  batchMenu,
  closeBatchMenu,
  image,
  file,
  selectedText,
  canPaste,
  target,
  hasEditItems,
  hasSessionItems,
  onQuoteSelection,
  rewind,
  onFind,
  standaloneQuickCommands,
  standaloneSessionItems,
  effectiveHandOff,
  effectiveHandOffDisabled,
  canForwardMessage,
  onOpenForward,
  showTerminalPaneActions,
  onSwitchToTerminal,
  shortcutLabel,
  actions,
  chatPane,
  splitShortcutLabels,
  resolveKnotportSessionId,
  onCopySelection
}: {
  batchMenu?: SelectionMenu
  closeBatchMenu: () => void
  image?: NativeChatCopyImage
  file?: ChatCopyFile
  selectedText: string
  canPaste: boolean
  target: NativeChatContextMenuTarget
  hasEditItems: boolean
  hasSessionItems: boolean
  onQuoteSelection: (text: string) => void
  rewind?: NativeChatRewindSurface
  onFind?: () => void
  standaloneQuickCommands: React.ReactNode
  standaloneSessionItems: React.ReactNode
  effectiveHandOff?: () => void
  effectiveHandOffDisabled?: boolean
  canForwardMessage: boolean
  onOpenForward: () => void
  showTerminalPaneActions: boolean
  onSwitchToTerminal?: () => void
  shortcutLabel: string | null
  actions: NativeChatContextMenuActions
  chatPane?: { tabId: string; worktreeId: string; groupId: string; sessionId: string }
  splitShortcutLabels?: { right: string; down: string }
  resolveKnotportSessionId?: () => Promise<string | null>
  onCopySelection: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const hasSelection = selectedText.trim().length > 0
  const handlesRow = !!batchMenu && !!target.messageId
  return (
    <>
      <AttachmentCopyMenuItems image={image} file={file} />
      {hasSelection ? (
        <DropdownMenuItem onSelect={onCopySelection}>
          <Copy />
          {t('auto.components.nativeChat.contextMenu.copy', 'Copy')}
          <DropdownMenuShortcut>{isMacPlatform() ? '⌘C' : 'Ctrl+C'}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      <NativeChatContextMenuTargetItems
        target={target}
        onQuote={onQuoteSelection}
        rewind={rewind}
      />
      {canPaste ? (
        <DropdownMenuItem onSelect={() => actions.onPaste()}>
          <Clipboard />
          {t('auto.components.terminal.pane.TerminalContextMenu.0a917b591a', 'Paste')}
        </DropdownMenuItem>
      ) : null}
      {hasEditItems && hasSessionItems ? <DropdownMenuSeparator /> : null}
      {onFind ? <NativeChatFindMenuItem onSelect={onFind} /> : null}
      {standaloneQuickCommands}
      {batchMenu && target.messageId && !hasSelection && (
        <BatchMenuItems close={closeBatchMenu} menu={batchMenu} id={target.messageId} />
      )}
      {effectiveHandOff && !handlesRow ? (
        <AgentSessionContinuationMenuItem
          disabled={effectiveHandOffDisabled}
          onSelect={effectiveHandOff}
        />
      ) : null}
      {!handlesRow &&
      canForwardMessage &&
      (effectiveHandOff || !actions.canContinueAgentSessionInNewSession) ? (
        <ForwardMessageMenuItem onSelect={onOpenForward} />
      ) : null}
      {standaloneSessionItems}
      {showTerminalPaneActions ? (
        <>
          {onSwitchToTerminal ? (
            <DropdownMenuItem onSelect={onSwitchToTerminal}>
              <SquareTerminal />
              {t(
                'components.tab.bar.SortableTabContextMenu.switchToTerminalView',
                'Continue in terminal'
              )}
              {shortcutLabel ? <DropdownMenuShortcut>{shortcutLabel}</DropdownMenuShortcut> : null}
            </DropdownMenuItem>
          ) : null}
          {actions.canContinueAgentSessionInNewSession ? (
            <>
              <AgentSessionContinuationMenuItem
                onSelect={actions.onContinueAgentSessionInNewSession}
              />
              {!handlesRow && !effectiveHandOff && canForwardMessage ? (
                <ForwardMessageMenuItem onSelect={onOpenForward} />
              ) : null}
            </>
          ) : null}
          <AgentSessionContextCopyMenuItem onSelect={actions.onCopyAgentSessionContext} />
        </>
      ) : null}
      {chatPane ? (
        <NativeChatStructuredPaneMenuItems
          pane={chatPane}
          leadingSeparator={hasEditItems || hasSessionItems}
          splitShortcutLabels={splitShortcutLabels}
          resolveKnotportSessionId={resolveKnotportSessionId}
        />
      ) : null}
      {showTerminalPaneActions ? (
        <NativeChatPaneMenuItems actions={actions} splitShortcutLabels={splitShortcutLabels} />
      ) : !chatPane && resolveKnotportSessionId ? (
        <>
          {hasEditItems || hasSessionItems ? <DropdownMenuSeparator /> : null}
          <NativeChatCopyKnotportSessionIdMenuItem
            resolveKnotportSessionId={resolveKnotportSessionId}
          />
        </>
      ) : null}
    </>
  )
}

/** Compact full message context menu items (Quote, Open discussion, Copy, Forward, Hand off, Pin, Select, Report, Delete). */
export function ConversationMessageContextMenuItems({
  messageId,
  target,
  selectedText,
  image,
  file,
  canForwardMessage,
  effectiveHandOff,
  effectiveHandOffDisabled,
  conversationMessageActions,
  onCloseBeforeFocus,
  onOpenForward,
  onWriteClipboard,
  onCopySelection
}: {
  messageId: string
  target: NativeChatContextMenuTarget
  selectedText: string
  image?: NativeChatCopyImage
  file?: ChatCopyFile
  canForwardMessage: boolean
  effectiveHandOff?: () => void
  effectiveHandOffDisabled?: boolean
  conversationMessageActions: ConversationMessageMenuActions
  onCloseBeforeFocus: () => void
  onOpenForward: () => void
  onWriteClipboard: (text: string) => void
  onCopySelection: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const hasSelection = selectedText.trim().length > 0
  const edit = useMessageEdit()?.start(messageId)
  const isPinned = conversationMessageActions.isMessagePinned(messageId)
  const canReport = Boolean(
    conversationMessageActions.onReportMessage &&
    conversationMessageActions.canReportMessage?.(messageId)
  )
  const { messageText } = target

  return (
    <>
      <DropdownMenuItem
        data-message-menu-quote=""
        onSelect={() => {
          onCloseBeforeFocus()
          conversationMessageActions.onQuoteMessage(messageId)
        }}
      >
        <TextQuote />
        {t('conversations.messageMenu.quote', 'Quote')}
      </DropdownMenuItem>
      {edit && (
        <DropdownMenuItem
          data-message-menu-edit=""
          onSelect={() => {
            onCloseBeforeFocus()
            edit()
          }}
        >
          <Pencil />
          {t('people.chat.editMessage', 'Edit message')}
        </DropdownMenuItem>
      )}
      {conversationMessageActions.onOpenDiscussion ? (
        <DropdownMenuItem
          data-message-menu-open-discussion=""
          onSelect={() => {
            onCloseBeforeFocus()
            conversationMessageActions.onOpenDiscussion?.(messageId)
          }}
        >
          <MessagesSquare />
          {t('conversations.messageMenu.openDiscussion', 'Open discussion')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      <AttachmentCopyMenuItems image={image} file={file} />
      {target.link ? (
        <DropdownMenuItem onSelect={() => onWriteClipboard(target.link!.destination)}>
          <Copy />
          {target.link.kind === 'url'
            ? t('auto.components.terminal.pane.TerminalLinkActionPopover.copyLink', 'Copy link')
            : t('auto.components.activity.ActivityThreadContextMenu.copyPath', 'Copy Path')}
        </DropdownMenuItem>
      ) : null}
      {target.codeText ? (
        <DropdownMenuItem onSelect={() => onWriteClipboard(toCodeClipboardText(target.codeText!))}>
          <Copy />
          {t('components.native-chat.copyCode', 'Copy code')}
        </DropdownMenuItem>
      ) : null}
      {target.passage ? <CopyQuoteMenuItem passage={target.passage} /> : null}
      {hasSelection || messageText ? (
        <DropdownMenuItem
          data-message-menu-copy=""
          onSelect={
            hasSelection || !messageText ? onCopySelection : () => onWriteClipboard(messageText)
          }
        >
          <Copy />
          {(image || file) && !hasSelection
            ? t('conversations.messageMenu.copyText', 'Copy text')
            : t('conversations.messageMenu.copy', 'Copy')}
        </DropdownMenuItem>
      ) : null}
      {conversationMessageActions.batch ? (
        <BatchMenuItems
          close={onCloseBeforeFocus}
          menu={conversationMessageActions.batch}
          id={messageId}
        />
      ) : canForwardMessage ? (
        <DropdownMenuItem data-message-menu-forward="" onSelect={onOpenForward}>
          <Forward />
          {t('conversations.messageMenu.forward', 'Forward')}
        </DropdownMenuItem>
      ) : null}
      {effectiveHandOff && !conversationMessageActions.batch ? (
        <AgentSessionContinuationMenuItem
          disabled={effectiveHandOffDisabled}
          onSelect={effectiveHandOff}
        />
      ) : null}
      <DropdownMenuItem
        data-message-menu-pin={isPinned ? 'unpin' : 'pin'}
        onSelect={() => conversationMessageActions.onTogglePinMessage(messageId)}
      >
        {isPinned ? <PinOff /> : <Pin />}
        {isPinned
          ? t('conversations.messageMenu.unpin', 'Unpin')
          : t('conversations.messageMenu.pin', 'Pin')}
      </DropdownMenuItem>
      <MessageStarMenuItem messageId={messageId} />
      <DropdownMenuSeparator />
      {!conversationMessageActions.batch && (
        <DropdownMenuItem
          data-message-menu-select=""
          onSelect={() => conversationMessageActions.onSelectMessage(messageId)}
        >
          <CircleCheck />
          {t('conversations.messageMenu.select', 'Select')}
        </DropdownMenuItem>
      )}
      {canReport ? (
        <DropdownMenuItem
          data-message-menu-report=""
          onSelect={() => conversationMessageActions.onReportMessage?.(messageId)}
        >
          <Flag />
          {t('conversations.messageMenu.report', 'Report')}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        variant="destructive"
        data-message-menu-delete=""
        onSelect={() => conversationMessageActions.onDeleteMessage(messageId)}
      >
        <Trash2 />
        {conversationMessageActions.deleteScope?.(messageId) === 'me'
          ? t('conversations.messageMenu.deleteForMe', 'Delete for me')
          : t('conversations.messageMenu.delete', 'Delete')}
      </DropdownMenuItem>
    </>
  )
}
