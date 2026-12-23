// The owner's read-only view of one of their bots' hidden shared sessions: its transcript as it runs and,
// while it works, Stop. It has no composer, and the host answers only this computer's owner.
import { useCallback } from 'react'
import { Square } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { SharedBotSession } from '../../../../shared/bots/shared-bot-session'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '../native-chat/appearance/native-chat-appearance-style'
import { useNativeChatStoreAppearanceStyle } from '../native-chat/appearance/use-native-chat-store-appearance-style'
import { NativeChatMessageList } from '../native-chat/NativeChatMessageList'
import { selectNativeChatViewState } from '../native-chat/session/status/native-chat-view-state'
import { useStructuredAgentSessionHostExecution } from '../native-chat/session/status/structured-agent-session-status-hooks'
import { useStructuredAgentSession } from '../native-chat/session/structured/use-structured-agent-session'
import { useStructuredChatLiveSession } from '../native-chat/session/structured/use-structured-chat-live-session'
import { structuredTranscriptState } from '../native-chat/use-native-chat-structured-session-controller'
import { BotGroupTranscriptOwner, useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { BotAvatar } from './BotAvatar'
import {
  closeSharedBotSessionInspector,
  useSharedBotSessionInspector,
  type SharedBotSessionInspection
} from './shared-bot-session-inspector'
import { useSharedBotSession } from './use-shared-bot-session'

const SHEET_TAB = 'shared-bot-session'
const NO_BOTS: readonly Bot[] = []

function Placeholder({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs text-muted-foreground">
      {children}
    </div>
  )
}

function SessionTranscript({
  bot,
  session
}: {
  bot: Bot
  session: SharedBotSession
}): React.JSX.Element {
  const t = useTranslate()
  const { sessionId } = session
  const target = botTarget(bot)
  const execution = useStructuredAgentSessionHostExecution(sessionId, target)
  const controller = useStructuredAgentSession({
    sessionId,
    target,
    agent: execution.agent ?? session.agent,
    isVisible: true,
    botChat: true,
    hostStopping: execution.stopping
  })
  const live = useStructuredChatLiveSession(
    controller,
    controller.status === 'ready' ? 'known' : 'reading',
    sessionId,
    execution.agent ?? session.agent,
    true
  )
  const view = selectNativeChatViewState(live)
  const files = useBotGroupFileContexts(NO_BOTS, bot, SHEET_TAB)
  const context = files.get(bot.id) ?? null
  const stopping = execution.stopping || controller.stopPressed
  const { stop } = controller
  const onStop = useCallback(() => void stop(), [stop])
  return (
    <>
      {controller.canStop || stopping ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
          <AgentWorkingSpinner className="size-2.5" />
          <span className="min-w-0 flex-1 truncate">
            {stopping
              ? t('bots.sharedSession.stopping', 'Stopping…')
              : t('bots.items.status.working', 'In progress')}
          </span>
          <Button variant="outline" size="xs" disabled={stopping} onClick={onStop}>
            <Square className="size-3" />
            {t('components.native-chat.workerDock.stop', 'Stop')}
          </Button>
        </div>
      ) : null}
      {view.kind === 'ready' ? (
        <BotGroupTranscriptOwner
          context={context}
          sessionId={sessionId}
          tabId={SHEET_TAB}
          isVisible
        >
          <NativeChatMessageList
            session={live}
            {...structuredTranscriptState(controller)}
            isVisible
            expandSignal={false}
            awaitingInput={controller.prompts.length > 0 ? 'shown' : null}
            stopping={stopping}
            structuredAttachments
            runtimeContext={context?.runtimeContext ?? null}
          />
        </BotGroupTranscriptOwner>
      ) : (
        <Placeholder>
          {view.kind === 'error'
            ? t('bots.sharedSession.readFailed', 'This session couldn’t be read.')
            : view.kind === 'loading'
              ? t('bots.sharedSession.loading', 'Loading session…')
              : t('bots.sharedSession.empty', 'Nothing has run here yet.')}
        </Placeholder>
      )}
    </>
  )
}

function InspectedSession({ bot, sessionId }: SharedBotSessionInspection): React.JSX.Element {
  const t = useTranslate()
  const lookup = useSharedBotSession(bot, { sessionId })
  if (lookup.session) {
    return <SessionTranscript key={lookup.session.sessionId} bot={bot} session={lookup.session} />
  }
  return (
    <Placeholder>
      {lookup.failed
        ? t('bots.sharedSession.readFailed', 'This session couldn’t be read.')
        : lookup.settled
          ? t('bots.sharedSession.empty', 'Nothing has run here yet.')
          : t('bots.sharedSession.loading', 'Loading session…')}
    </Placeholder>
  )
}

export default function SharedBotSessionSheet(): React.JSX.Element | null {
  const t = useTranslate()
  const open = useSharedBotSessionInspector((state) => state.open)
  const appearance = useNativeChatStoreAppearanceStyle()
  if (!open) {
    return null
  }
  return (
    <Sheet open onOpenChange={(next) => !next && closeSharedBotSessionInspector()}>
      <SheetContent className="sm:max-w-[720px]" data-shared-bot-session="">
        <div className="flex shrink-0 items-center gap-2.5 border-b border-border p-4 pr-12">
          <BotAvatar bot={open.bot} className="size-7 rounded-[17%] text-xs" />
          <div className="flex min-w-0 flex-col">
            <SheetTitle>
              <span className="block truncate">{open.bot.name}</span>
            </SheetTitle>
            <SheetDescription>
              <span className="text-xs">
                {t('bots.sharedSession.readOnly', 'Read-only · Only you can see this')}
              </span>
            </SheetDescription>
          </div>
        </div>
        <div
          data-native-chat-root="true"
          data-native-chat-scheme={appearance.colorScheme}
          style={appearance}
          className={cn(
            NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
            'relative flex min-h-0 flex-1 flex-col text-chat-foreground'
          )}
        >
          <InspectedSession key={`${open.bot.id}:${open.sessionId}`} {...open} />
        </div>
      </SheetContent>
    </Sheet>
  )
}
