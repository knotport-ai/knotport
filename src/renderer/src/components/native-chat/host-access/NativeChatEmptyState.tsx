import { MessageSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { DuotoneAlertTriangle, DuotoneLockKeyhole } from '@/components/icons/duotone-icons'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useScrollEdgeFades } from '@/lib/list-interaction/use-scroll-edge-fades'
import { formatAgentTypeLabel } from '../../../../../shared/agent-status/presentation/agent-type-label'
import { NATIVE_CHAT_EMPTY_STATE_COPY } from '../../../../../shared/native-chat/native-chat-empty-state'
import type { NativeChatSession } from '../../../../../shared/native-chat/native-chat-types'
import './native-chat-empty-state.css'

/** Who an empty chat introduces in the agent's place, e.g. a bot. */
export type NativeChatPersona = {
  icon: React.ReactNode
  name: string
  /** Optional custom heading overriding the generic "Start a conversation with {{name}}". */
  title?: string
  /** Optional muted role badge shown alongside the heading (e.g. "Personal Chief of Staff"). */
  badge?: string
  subtitle: string
}
export const NATIVE_CHAT_EMPTY_AVATAR_CLASS_NAME = 'size-14 rounded-xl text-3xl'

export function NativeChatEmptyState({
  kind,
  message,
  headline,
  agent,
  persona,
  action,
  onRetry,
  onOpenTerminal,
  retrying = false,
  status
}: {
  kind: 'loading' | 'empty' | 'error' | 'not-agent'
  message?: string
  /** The chat's own sentence for the failure, said once: it takes the generic title's place. */
  headline?: string
  agent?: NativeChatSession['agent']
  persona?: NativeChatPersona | null
  action?: React.ReactNode
  onRetry?: () => void
  onOpenTerminal?: () => void
  /** Structured reads retry automatically; show a loading failure without directing users back to a terminal. */
  retrying?: boolean
  /** Progress the chat is waiting on before it can start, e.g. its workspace being created. */
  status?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()

  if (kind === 'error' && !headline) {
    const failure = describeLoadFailure(
      message,
      t('emptyState.chat.conversationNoun', 'conversation'),
      t,
      {
        title: t('emptyState.chat.loadFailed', 'Couldn’t load conversation'),
        genericDescription: t(
          'emptyState.chat.loadFailedDescription',
          'The transcript couldn’t be read; nothing was lost.'
        )
      }
    )
    return (
      <div className="flex h-full min-h-0 w-full flex-col">
        <EmptyState
          size="page"
          kind={failure.kind}
          picture={
            failure.kind === 'no-access' ? (
              <DuotoneLockKeyhole size={48} />
            ) : (
              <DuotoneAlertTriangle size={48} />
            )
          }
          title={failure.title}
          description={retrying ? undefined : failure.description}
          primaryAction={
            onRetry
              ? {
                  label: t('emptyState.retry', 'Try again'),
                  retry: true,
                  busy: retrying,
                  tone: 'secondary',
                  onClick: onRetry
                }
              : undefined
          }
          secondaryAction={
            onOpenTerminal
              ? {
                  label: t('emptyState.chat.openTerminal', 'Open terminal'),
                  tone: 'ghost',
                  onClick: onOpenTerminal
                }
              : undefined
          }
          actions={action}
          details={retrying ? null : failure.details}
          surfaceVar="var(--chat-canvas)"
        />
      </div>
    )
  }

  const shownPersona = kind === 'empty' ? persona : null
  const copy = shownPersona
    ? {
        title:
          shownPersona.title ??
          t('components.native-chat.state.empty.title', NATIVE_CHAT_EMPTY_STATE_COPY.empty.title, {
            value0: shownPersona.name
          }),
        subtitle: shownPersona.subtitle
      }
    : emptyStateCopy(kind, { message, headline }, agent, retrying, t)
  return (
    <NativeChatCenteredState
      label={copy.title}
      dockAnchored={shownPersona !== null}
      icon={
        shownPersona ? (
          shownPersona.icon
        ) : kind === 'error' ? (
          <div data-empty-state-picture="failed" aria-hidden>
            <DuotoneAlertTriangle size={44} />
          </div>
        ) : (
          <div className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground">
            <MessageSquare className="size-6" />
          </div>
        )
      }
    >
      {shownPersona?.badge ? (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <p className="text-sm font-medium text-chat-foreground-strong">{copy.title}</p>
          <Badge variant="compactSubtle" className="h-4" data-slot="native-chat-persona-badge">
            {shownPersona.badge}
          </Badge>
        </div>
      ) : (
        <p className="text-sm font-medium text-chat-foreground-strong">{copy.title}</p>
      )}
      {copy.subtitle ? (
        <p
          className={cn(
            'text-balance text-xs text-chat-foreground-faint',
            action ? 'max-w-xl' : shownPersona?.badge ? 'max-w-md' : 'max-w-sm'
          )}
        >
          {copy.subtitle}
        </p>
      ) : null}
      {action}
      {status}
    </NativeChatCenteredState>
  )
}

export function NativeChatCenteredState({
  label,
  icon,
  dockAnchored,
  children
}: {
  label: string
  icon: React.ReactNode
  dockAnchored?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const { ref, className, scrollable } = useScrollEdgeFades<HTMLDivElement>()
  return (
    <div
      className="native-chat-empty-state h-full min-h-0 w-full overflow-hidden has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring"
      data-dock-anchored={dockAnchored ? '' : undefined}
    >
      <div
        ref={ref}
        role={scrollable ? 'region' : undefined}
        aria-label={scrollable ? label : undefined}
        tabIndex={scrollable ? 0 : -1}
        className={cn(
          'scrollbar-sleek flex h-full min-h-0 w-full flex-col justify-center-safe overflow-y-auto focus-visible:outline-none',
          className
        )}
      >
        <div className="native-chat-empty-state-content flex w-full shrink-0 flex-col items-center gap-3 p-6 text-center">
          <div className="native-chat-empty-state-icon empty:hidden">{icon}</div>
          {children}
        </div>
      </div>
    </div>
  )
}

function emptyStateCopy(
  kind: 'loading' | 'empty' | 'error' | 'not-agent',
  words: { message?: string; headline?: string },
  agent?: NativeChatSession['agent'],
  retrying = false,
  t: Translate = translate
): { title: string; subtitle: string | null } {
  switch (kind) {
    case 'loading':
      return {
        title: t(
          'components.native-chat.state.loading.title',
          NATIVE_CHAT_EMPTY_STATE_COPY.loading.title
        ),
        subtitle: t(
          'components.native-chat.state.loading.subtitle',
          NATIVE_CHAT_EMPTY_STATE_COPY.loading.subtitle
        )
      }
    case 'error': {
      if (words.headline) {
        return { title: words.headline, subtitle: null }
      }
      return {
        title: t(
          'components.native-chat.state.error.title',
          NATIVE_CHAT_EMPTY_STATE_COPY.error.title
        ),
        subtitle: retrying
          ? null
          : (words.message ??
            t(
              'components.native-chat.state.error.subtitle',
              NATIVE_CHAT_EMPTY_STATE_COPY.error.subtitle
            ))
      }
    }
    case 'not-agent':
      return {
        title: t(
          'components.native-chat.state.notAgent.title',
          NATIVE_CHAT_EMPTY_STATE_COPY.notAgent.title
        ),
        subtitle: t(
          'components.native-chat.state.notAgent.subtitle',
          NATIVE_CHAT_EMPTY_STATE_COPY.notAgent.subtitle
        )
      }
    case 'empty': {
      const agentName = agent
        ? formatAgentTypeLabel(agent)
        : t('components.native-chat.state.empty.defaultAgent', 'the agent')
      return {
        title: t(
          'components.native-chat.state.empty.title',
          NATIVE_CHAT_EMPTY_STATE_COPY.empty.title,
          { value0: agentName }
        ),
        subtitle: t(
          'components.native-chat.state.empty.subtitle',
          NATIVE_CHAT_EMPTY_STATE_COPY.empty.subtitle,
          { value0: agentName }
        )
      }
    }
  }
}
