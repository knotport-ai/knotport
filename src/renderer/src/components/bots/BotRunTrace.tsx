// One of the owner's bots at work, under its Working row: each step as it happens, newest last. It reads
// the bot's hidden session, which the host answers only for this computer's owner, and changes nothing.
import { useLayoutEffect, useMemo, useRef } from 'react'
import { Check, Lock, X } from 'lucide-react'
import { AgentWorkingSpinner } from '@/components/agent/status/AgentWorkingSpinner'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { botToolTitle } from '../../../../shared/bots/bot-tool-labels'
import type { SharedBotSession } from '../../../../shared/bots/shared-bot-session'
import { useStructuredAgentSession } from '../native-chat/session/structured/use-structured-agent-session'
import { nativeChatToolRowVerb } from '../native-chat/tools/lines/native-chat-tool-line-label'
import { botRunTraceSteps, type BotRunTraceStep } from './bot-run-trace-steps'
import { useSharedBotSession } from './use-shared-bot-session'

/** Within this many pixels of the end, the newest step stays in view. */
const FOLLOW_WITHIN_PX = 24

function StepMark({ step }: { step: BotRunTraceStep }): React.JSX.Element {
  if (step.kind === 'text') {
    return <span className="size-1 rounded-full bg-muted-foreground/60" />
  }
  if (step.state === 'running') {
    return <AgentWorkingSpinner className="size-3" />
  }
  return step.state === 'failed' ? (
    <span className="flex size-3.5 items-center justify-center rounded-full bg-destructive/12 text-destructive">
      <X className="size-2.5" />
    </span>
  ) : (
    <span className="flex size-3.5 items-center justify-center rounded-full bg-status-success/15 text-status-success">
      <Check className="size-2.5" />
    </span>
  )
}

function TraceStep({ step }: { step: BotRunTraceStep }): React.JSX.Element {
  const t = useTranslate()
  return (
    <li
      data-bot-run-step={step.kind === 'tool' ? step.state : 'text'}
      className="flex min-w-0 items-start gap-2 text-xs animate-in fade-in-0 duration-200 motion-reduce:animate-none"
    >
      <span aria-hidden className="flex h-4.5 w-3.5 shrink-0 items-center justify-center">
        <StepMark step={step} />
      </span>
      {step.kind === 'text' ? (
        <p className="line-clamp-2 min-w-0 leading-4.5 break-words text-muted-foreground">
          {step.text}
        </p>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 items-center gap-1.5 leading-4.5">
            <span className="min-w-0 shrink-0 font-medium text-foreground">
              {step.verb ? nativeChatToolRowVerb(step.verb, t) : botToolTitle(step.name)}
            </span>
            {step.target ? (
              <code
                title={step.title}
                className="min-w-0 truncate rounded-sm bg-foreground/6 px-1 font-mono text-2xs leading-4.5 text-foreground"
              >
                {step.target}
              </code>
            ) : null}
          </div>
          {step.output ? (
            <pre className="overflow-hidden rounded-md bg-foreground/5 px-2 py-1.5 font-mono text-2xs break-words whitespace-pre-wrap text-muted-foreground">
              {step.output}
            </pre>
          ) : null}
        </div>
      )}
    </li>
  )
}

function TraceNote({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <p className="px-3 pb-2.5 text-xs text-muted-foreground">{children}</p>
}

function TraceSteps({ bot, session }: { bot: Bot; session: SharedBotSession }): React.JSX.Element {
  const t = useTranslate()
  const controller = useStructuredAgentSession({
    sessionId: session.sessionId,
    target: botTarget(bot),
    agent: session.agent,
    isVisible: true,
    botChat: true,
    hostStopping: false
  })
  const steps = useMemo(() => botRunTraceSteps(controller.messages), [controller.messages])
  const list = useRef<HTMLOListElement>(null)
  const scroll = useRef({ top: 0, following: true })
  useLayoutEffect(() => {
    const element = list.current
    if (element && scroll.current.following) {
      element.scrollTo({ top: element.scrollHeight, behavior: motionSafeScrollBehavior() })
    }
  }, [steps])
  if (controller.status === 'error') {
    return (
      <TraceNote>{t('bots.sharedSession.readFailed', 'This session couldn’t be read.')}</TraceNote>
    )
  }
  if (steps.length === 0) {
    return <TraceNote>{t('bots.sharedSession.empty', 'Nothing has run here yet.')}</TraceNote>
  }
  return (
    <ol
      ref={list}
      tabIndex={0}
      aria-label={t('bots.sharedSession.liveStream', 'Live stream')}
      onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => {
        // Only a reader scrolls up; following resumes once they come back to the end.
        const atEnd = scrollHeight - scrollTop - clientHeight <= FOLLOW_WITHIN_PX
        const following = atEnd || (scroll.current.following && scrollTop >= scroll.current.top)
        scroll.current = { top: scrollTop, following }
      }}
      className="flex max-h-60 flex-col gap-2 overflow-y-auto overscroll-contain px-3 pb-2.5 outline-none scrollbar-sleek focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      {steps.map((step) => (
        <TraceStep key={step.key} step={step} />
      ))}
    </ol>
  )
}

export default function BotRunTrace({
  bot,
  runId
}: {
  bot: Bot
  runId: string
}): React.JSX.Element {
  const t = useTranslate()
  const { session, settled, failed } = useSharedBotSession(bot, { runId })
  return (
    <section
      data-bot-run-trace={runId}
      className="mt-1 w-full max-w-140 overflow-hidden rounded-xl bg-foreground/4 dark:bg-foreground/6"
    >
      <div className="flex items-center gap-1.5 px-3 pt-2.5 pb-2 text-2xs">
        <Lock aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {t('bots.sharedSession.onlyYou', 'Only visible to you · Read-only')}
        </span>
        <span aria-hidden className="shrink-0 font-medium text-theme-accent">
          {t('bots.sharedSession.liveStream', 'Live stream')}
        </span>
      </div>
      {session ? (
        <TraceSteps key={session.sessionId} bot={bot} session={session} />
      ) : (
        <TraceNote>
          {failed
            ? t('bots.sharedSession.readFailed', 'This session couldn’t be read.')
            : settled
              ? t('bots.sharedSession.empty', 'Nothing has run here yet.')
              : t('bots.sharedSession.loading', 'Loading session…')}
        </TraceNote>
      )}
    </section>
  )
}
