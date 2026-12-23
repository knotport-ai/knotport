import { AlertCircle, RotateCw } from 'lucide-react'
import { AgentSemanticLoader } from '@/components/agent/status/AgentSemanticLoader'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  nativeChatRestartResumeState,
  type NativeChatRestartResumeEvent
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import { nativeChatRestartResumeWords } from '../../../../../../shared/native-chat/transcript/notices/native-chat-restart-resume-words'
import { nativeChatKnotportStopRowText } from '../../../../../../shared/native-chat/transcript/continuation/native-chat-knotport-stop-words'
import { nativeChatLoaderState } from '../../../../../../shared/native-chat/transcript/turns/native-chat-loader-state'
import { NativeChatInterruptedContinueButton } from '../../usage/NativeChatInterruptedContinue'
import { NativeChatEventRow } from '../events/NativeChatEventRow'
import { useNativeChatMessageTimeLabel } from '../rows/NativeChatMessageTimestamp'
import { agentSessionRestartResultText } from './agent-session-restart-note-text'
import { useNativeChatKnotportStopView } from './native-chat-knotport-stop-context'
import { sayNativeChatKnotportStopTranslated } from './native-chat-knotport-stop-words-text'
import { sayNativeChatRestartResumeTranslated } from './native-chat-restart-resume-words-text'

/** A restart that cut a reply and what came of it, as one quiet line in the transcript. */
export function NativeChatRestartResumeRow({
  event,
  messageId
}: {
  event: NativeChatRestartResumeEvent
  messageId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const view = useNativeChatKnotportStopView()
  const { hostLabel, remoteHost, continueAvailable } = view
  const state = nativeChatRestartResumeState(event, view.restart)
  const time = useNativeChatMessageTimeLabel(event.at)
  // A paired server with no name to show is still a remote server; its id is not a name.
  const server =
    hostLabel ?? (remoteHost ? sayNativeChatKnotportStopTranslated('unnamedServer') : null)
  const { title, outcome } = nativeChatRestartResumeWords(
    event,
    state,
    // The unnamed server's words fit after "on", not at a sentence's start.
    { machine: event.cause === 'reboot' ? hostLabel : server, remoteHost },
    sayNativeChatRestartResumeTranslated
  )
  const failed = state === 'failed' || state === 'unconfirmed'
  const continueNow =
    event.turnItemId !== null && event.turnItemId === view.offeredTurnItemId
      ? view.continueNow
      : null
  const retry = failed && event.latest ? (continueNow ?? view.retryRestart ?? null) : null
  const action =
    state === 'paused' && continueNow ? (
      <NativeChatInterruptedContinueButton onContinue={continueNow} />
    ) : retry ? (
      <Button
        type="button"
        size="xs"
        variant={state === 'failed' ? 'destructive-tint' : 'ghost'}
        onClick={() => retry()}
      >
        {t('components.native-chat.notices.restartResumeRetry', 'Retry')}
      </Button>
    ) : null
  const label = [title, outcome].filter(Boolean).join(' · ')
  const lines = [
    event.result !== null
      ? agentSessionRestartResultText(event.result, t)
      : state === 'failed'
        ? t(
            'components.native-chat.interruptedContinue.failed',
            "Couldn't continue this chat. Try again, or send a message."
          )
        : null,
    event.cause !== null && server !== null
      ? nativeChatKnotportStopRowText(
          event.cause,
          server,
          { continueAvailable: continueAvailable || state !== 'paused', remoteHost },
          sayNativeChatKnotportStopTranslated
        )
      : null,
    time
  ].filter((line): line is string => line !== null)
  // A line in progress, or one whose Continue says it all, has nothing more to open.
  const opens = state !== 'resuming' && !(state === 'paused' && action) && lines.length > 0
  return (
    <div role="status" data-native-chat-restart-resume={state} className="min-w-0">
      <NativeChatEventRow
        icon={
          state === 'resuming' ? (
            <AgentSemanticLoader state={nativeChatLoaderState({ kind: 'run', stage: 'working' })} />
          ) : failed ? (
            <AlertCircle
              aria-hidden
              className={
                state === 'failed' ? 'size-3.5 text-destructive' : 'size-3.5 text-chat-warning'
              }
            />
          ) : (
            <RotateCw aria-hidden className="size-3.5" />
          )
        }
        badge={state === 'resumed' ? 'resumed' : state === 'paused' ? 'paused' : null}
        label={label}
        action={action}
        timestamp={opens && !failed ? event.at : null}
        details={
          opens ? (
            <div className="flex flex-col gap-0.5 pb-1 text-xs leading-normal text-chat-foreground-faint [overflow-wrap:anywhere]">
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null
        }
        detailsAreRows
        disclosureKey={messageId === undefined ? undefined : `restart-resume:${messageId}`}
        chevronInline={failed}
        controlsShown
      >
        {/* Wraps where the pane is narrow: what came of the reply must not be cut off. */}
        <span className="whitespace-normal">
          <span
            className={
              state === 'failed'
                ? 'text-destructive'
                : state === 'unconfirmed'
                  ? 'text-chat-warning'
                  : 'text-chat-foreground'
            }
          >
            {title}
          </span>
          {outcome ? ` · ${outcome}` : null}
        </span>
      </NativeChatEventRow>
    </div>
  )
}
