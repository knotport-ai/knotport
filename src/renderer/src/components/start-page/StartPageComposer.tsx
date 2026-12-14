import React from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useBotGroupComposerRoom } from '@/components/bots/use-bot-group-composer-room'
import { useBotGroupComposerTransport } from '@/components/bots/use-bot-group-composer-transport'
import { BotWorkspaceChatRoom } from '@/components/bots/use-bot-chat-composer-room'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { NativeChatComposer } from '@/components/native-chat/composer/NativeChatComposer'
import type { NativeChatComposerHandle } from '@/components/native-chat/composer/native-chat-composer-types'
import type { NativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/native-chat-structured-composer-transport'
import { useNativeChatComposerError } from '@/components/native-chat/composer/controls/use-native-chat-composer-notice'
import type { NativeChatComposerNotice } from '@/components/native-chat/composer/controls/native-chat-composer-notice'
import { shouldPreserveEditableFocus } from '@/lib/text-input/focus/editable-focus-preservation'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { StartConversation } from './start-page-conversations'
import { sendFromStartPage } from './start-page-send'

export const START_PAGE_DRAFT_SCOPE = 'start-page'
const TAB_ID = `${START_PAGE_DRAFT_SCOPE}:tab`

const NO_COMMAND_CAUSES = {
  working: false,
  prompt: false,
  background: false,
  sending: false,
  retry: false
} as const

const NO_OPTIONS: NativeChatStructuredComposerTransport['optionsSurface'] = {
  getSnapshot: () => [],
  subscribe: () => () => {},
  setOption: async () => ({ snapshot: [] }),
  invokeAction: async () => ({ snapshot: [] })
}

/** The chat composer, writing to `to`: its draft is the page's own until sent, and `@` lists what the
 *  conversation's own composer lists. */
export function StartPageComposer({
  to,
  bots,
  composerRef
}: {
  to: StartConversation
  bots: readonly Bot[]
  composerRef: React.RefObject<NativeChatComposerHandle | null>
}): React.JSX.Element {
  const t = useTranslate()
  const { composerError, reportComposerError } = useNativeChatComposerError(NO_COMMAND_CAUSES)
  const [sending, setSending] = React.useState(false)
  const group = to.kind === 'group' ? to.group : undefined
  const groupRoom = useBotGroupComposerRoom(START_PAGE_DRAFT_SCOPE, group, bots).room
  const groupTransport = useBotGroupComposerTransport({
    roomId: START_PAGE_DRAFT_SCOPE,
    threadId: undefined,
    group,
    chosen: undefined,
    onSent: () => {
      if (group) {
        void openBotGroup(group).catch((error: unknown) => toast.error(botErrorMessage(error)))
      }
    },
    onError: (error) => {
      if (error) {
        toast.error(error)
      }
    }
  })

  const transport: NativeChatStructuredComposerTransport =
    to.kind === 'group'
      ? groupTransport
      : {
          capturePresentation: () => () => true,
          dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
          send: (text, attachments, request) => {
            if (attachments.length > 0 && to.bot.hostId !== LOCAL_EXECUTION_HOST_ID) {
              toast.error(
                t('start.recipient.imagesUnavailable', 'Open this bot’s chat to send images.')
              )
              return false
            }
            setSending(true)
            return sendFromStartPage(to.bot, text, attachments, request).finally(() =>
              setSending(false)
            )
          },
          sendOut: sending,
          acceptsImages: to.bot.hostId === LOCAL_EXECUTION_HOST_ID,
          worktreeId: folderWorkspaceKey(to.bot.folderWorkspaceId),
          optionsSurface: NO_OPTIONS,
          optionSnapshot: [],
          attachmentStagingScope: START_PAGE_DRAFT_SCOPE,
          onError: reportComposerError,
          runtime: 'local',
          sessionId: START_PAGE_DRAFT_SCOPE,
          runtimeEnvironmentId: null
        }

  const notices = React.useMemo(
    (): NativeChatComposerNotice[] =>
      composerError ? [{ key: 'composer-error', kind: 'error', ...composerError }] : [],
    [composerError]
  )

  // A field elsewhere keeps its focus when the page mounts.
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (!shouldPreserveEditableFocus(document.activeElement)) {
        composerRef.current?.focus({ caretAtEnd: true })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [composerRef])

  const agent =
    to.kind === 'bot'
      ? to.bot.agent
      : (bots.find((bot) => bot.id === to.group.members[0]?.botId)?.agent ?? 'claude')
  const composer = (
    <NativeChatComposer
      ref={composerRef}
      showStarterPrompts
      terminalTabId={TAB_ID}
      paneKey={`${TAB_ID}:composer`}
      draftScopeKey={START_PAGE_DRAFT_SCOPE}
      targetPtyId={null}
      agent={agent}
      structuredTransport={transport}
      notices={notices}
      room={groupRoom}
      hideWorkspaceDetails
    />
  )
  return to.kind === 'bot' ? (
    <BotWorkspaceChatRoom
      workspaceId={to.bot.folderWorkspaceId}
      hostId={to.bot.hostId}
      sessionId={null}
    >
      {composer}
    </BotWorkspaceChatRoom>
  ) : (
    composer
  )
}
