import { useEffect, useMemo, useRef, useState } from 'react'
import { RICH_COPY_EMAIL } from '../../../../shared/native-chat/copy/rich-copy-email.test-fixture'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { useAppStore } from '@/store'
import { defineFixture } from '../../component-fixtures/component-fixture'
import type { NativeChatComposerHandle } from './composer/native-chat-composer-types'
import type { NativeChatMessageListHandle } from './messages/actions/use-native-chat-reveal-latest'
import { NativeChatMessageList } from './NativeChatMessageList'
import {
  emptyNativeChatContextMenuActions,
  useNativeChatContextMenu
} from './pane/actions/use-native-chat-context-menu'
import type { NativeChatLiveSession } from './session/terminal/read/native-chat-live-session-contract'

/** What the chat-copy specs send in through `window.setChatCopyScene`. */
type ChatCopyScene = {
  messages: Pick<NativeChatMessage, 'role' | 'blocks'>[]
  working?: boolean
  copyOnSelect?: boolean
  /** How long the first message's turn took; its reply then ends in a line that says so. */
  workedSeconds?: number
}

const quoted = RICH_COPY_EMAIL.replace(/^/gm, '> ')

const SAMPLE: ChatCopyScene = {
  messages: [
    { role: 'user', blocks: [{ type: 'text', text: 'Draft a reply to Avery, please.' }] },
    {
      role: 'assistant',
      blocks: [
        { type: 'text', text: `Here is the mail as a quote:\n\n${quoted}\n\nChange what you like.` }
      ]
    },
    {
      role: 'assistant',
      blocks: [
        {
          type: 'text',
          text: `And as a draft:\n\n\`\`\`draft\n${RICH_COPY_EMAIL}\n\`\`\`\n\nThe date is still open.`
        }
      ]
    }
  ]
}

/** A real transcript with the real pane menu, and two plain boxes a copy can be pasted into. */
function ChatCopyPane(): React.JSX.Element {
  const [scene, setScene] = useState(SAMPLE)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<NativeChatMessageListHandle>(null)
  const composerRef = useRef<NativeChatComposerHandle | null>(null)
  useEffect(() => {
    const quotes: string[] = []
    Reflect.set(window, 'chatCopyQuotes', quotes)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a quote only asks the composer these two things.
    composerRef.current = {
      acceptsText: () => true,
      appendText: (text: string) => void quotes.push(text)
    } as unknown as NativeChatComposerHandle
    Reflect.set(window, 'setChatCopyScene', (next: ChatCopyScene) => {
      useAppStore.setState((state) => ({
        settings: state.settings && {
          ...state.settings,
          terminalClipboardOnSelect: next.copyOnSelect === true
        }
      }))
      setScene(next)
    })
  }, [])
  const session = useMemo<NativeChatLiveSession>(
    () => ({
      agent: 'claude',
      sessionId: 'fixture-copy',
      status: 'ready',
      readPhase: 'ready',
      messages: scene.messages.map((message, index) => ({
        id: `copy-${index}`,
        source: 'transcript',
        timestamp: Date.UTC(2026, 10, 17, 9, 30 + index),
        ...message
      })),
      hasMore: false,
      loadingEarlier: false,
      olderHistoryGeneration: 0,
      loadEarlier: async () => 'applied'
    }),
    [scene]
  )
  const { onContextMenuCapture, onPointerDownCapture, menu } = useNativeChatContextMenu({
    rootRef,
    composerRef,
    messageListRef: listRef,
    showTerminalPaneActions: false,
    actions: { ...emptyNativeChatContextMenuActions, onPaste: () => {} }
  })
  return (
    <div>
      <div
        ref={rootRef}
        onContextMenuCapture={onContextMenuCapture}
        onPointerDownCapture={onPointerDownCapture}
        className="native-chat-appearance relative flex h-240 flex-col bg-chat-pane"
      >
        <NativeChatMessageList
          ref={listRef}
          session={session}
          isWorking={scene.working === true}
          expandSignal={false}
          settledTurns={
            scene.workedSeconds === undefined
              ? undefined
              : new Map([['copy-0', { startedAt: 0, workedSeconds: scene.workedSeconds }]])
          }
        />
        {menu}
      </div>
      <textarea aria-label="Plain paste target" className="h-10 w-full bg-card" />
      <div
        role="textbox"
        aria-label="Rich paste target"
        contentEditable
        suppressContentEditableWarning
        className="scrollbar-sleek h-10 w-full overflow-auto bg-card"
      />
    </div>
  )
}

export const chatCopy = defineFixture({ width: 760, render: () => <ChatCopyPane /> })
