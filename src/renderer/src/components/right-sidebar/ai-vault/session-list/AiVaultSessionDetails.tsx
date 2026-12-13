import { isAntigravityReferenceSession } from '../../../../../../shared/agent-session/lifecycle/provider-handles/antigravity-session-origin'

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type React from 'react'
import { ArrowRight, MessageSquarePlus, MessagesSquare, Play, SquareTerminal } from 'lucide-react'
import {
  isAiVaultSessionResumableContent,
  type AiVaultSession
} from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { useAppStore } from '@/store/index'
import { nativeChatPreferenceFor } from '../../../../../../shared/agent-launch/choices/structured-native-chat-launch-route'
import {
  adoptsCliConversations,
  CLI_CONVERSATION_ADOPTING_AGENTS
} from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { FirstPromptCard } from './ai-vault-first-prompt-card'
import { ResumeInNewCliTooltipText } from '../session-actions/ai-vault-session-cli-fork-copy'
import {
  sessionDetailConversationTurns,
  sessionPromptPreview
} from '../../../../../../shared/ai-vault/session-display/ai-vault-session-display'
import {
  type AiVaultSubagentResumeActions,
  SessionSubagentsSection
} from './AiVaultSessionSubagents'
import { SessionUnsavedConversationNotice } from './AiVaultSessionUnsavedNotice'
import { useAiVaultSessionAccount } from '../accounts/ai-vault-session-account'
import { SessionAccountSection } from '../accounts/AiVaultSessionAccount'
import {
  AiVaultSessionResumeSplitButton,
  type AiVaultSessionResumeChoice
} from './AiVaultSessionResumeSplitButton'
import { aiVaultResumeInSessionWorkspaceLabel } from './ai-vault-session-worktree-affordances'
import { conversationRoleLabel } from './ai-vault-session-row-display'

export function SessionInlineDetails({
  id,
  session,
  resumeActions,
  onResumeInWorktree,
  onResumeInNewTab,
  subagentResume,
  onContinueInNewSession,
  onResumeInNewChat,
  onResumeInNewCli,
  onJumpToOriginalPane,
  onOpenLog,
  actionsHidden = false
}: {
  id: string
  session: AiVaultSession
  resumeActions: {
    worktree: { worktreeId: string | null; disabled: boolean }
    newTab: { worktreeId: string | null; disabled: boolean }
  }
  onResumeInWorktree: () => void
  onResumeInNewTab: () => void
  subagentResume?: AiVaultSubagentResumeActions | null
  onContinueInNewSession?: () => void
  onResumeInNewChat?: () => void
  onResumeInNewCli?: () => void
  onJumpToOriginalPane?: () => void
  onOpenLog?: () => void
  /** Hides the action bar; the details stay. */
  actionsHidden?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  // Zero-turn sessions cannot resume meaningful content; show not-saved status instead.
  const referenceSession = isAntigravityReferenceSession(session)
  const hasResumableContent = isAiVaultSessionResumableContent(session)
  const showResumeInWorktree = hasResumableContent && Boolean(resumeActions.worktree.worktreeId)
  // Native resume ignores the target and opens the chat in its owning workspace.
  const showResumeInNewTab =
    hasResumableContent &&
    (!resumeActions.worktree.worktreeId ||
      (!session.structuredSession && Boolean(resumeActions.newTab.worktreeId)))
  // Native activation ignores terminal target eligibility, so either resumable target is enough.
  const resumeInWorktreeDisabled =
    resumeActions.worktree.disabled && (!session.structuredSession || resumeActions.newTab.disabled)
  const promptPreview = sessionPromptPreview(session)
  const detailTurns = sessionDetailConversationTurns(session, 2)
  const accountLabel = useAiVaultSessionAccount(session)
  // Chat first where chat is the default for a chat that can take the row over; items keep their surface.
  const chatFirst =
    useAppStore(
      (state) =>
        adoptsCliConversations(session.agent) &&
        CLI_CONVERSATION_ADOPTING_AGENTS[session.agent].some((agent) =>
          nativeChatPreferenceFor(state.settings, agent)
        )
    ) && onResumeInNewChat !== undefined
  const resumeShort = t('auto.components.right.sidebar.AiVaultSessionDetails.resume', 'Resume')
  const chatChoice: AiVaultSessionResumeChoice | null = onResumeInNewChat
    ? {
        key: 'chat',
        label: t(
          'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewNativeChat',
          'Resume in New Chat'
        ),
        shortLabel: resumeShort,
        icon: <MessagesSquare className="size-3.5" />,
        onSelect: onResumeInNewChat
      }
    : null
  const choices = [
    chatFirst ? chatChoice : null,
    showResumeInWorktree
      ? {
          key: 'worktree',
          label: referenceSession
            ? t('aiVault.continueInCli', 'Continue in CLI')
            : aiVaultResumeInSessionWorkspaceLabel(resumeActions.worktree.worktreeId, t),
          shortLabel: referenceSession ? undefined : resumeShort,
          icon: <Play className="size-3.5" />,
          disabled: resumeInWorktreeDisabled,
          onSelect: onResumeInWorktree
        }
      : null,
    showResumeInNewTab
      ? {
          key: 'tab',
          label: referenceSession
            ? t('aiVault.continueInCliNewTab', 'Continue in CLI tab')
            : t(
                'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewTab',
                'Resume in New Tab'
              ),
          shortLabel: referenceSession ? undefined : resumeShort,
          icon: <Play className="size-3.5" />,
          disabled: resumeActions.newTab.disabled,
          onSelect: onResumeInNewTab
        }
      : null,
    chatFirst ? null : chatChoice,
    onResumeInNewCli
      ? {
          key: 'cli',
          label: t(
            'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewCli',
            'Resume in New Terminal'
          ),
          shortLabel: resumeShort,
          icon: <SquareTerminal className="size-3.5" />,
          hint: <ResumeInNewCliTooltipText />,
          onSelect: onResumeInNewCli
        }
      : null,
    onContinueInNewSession
      ? {
          key: 'hand-off',
          label: t(
            'components.agentSessionContinuation.handOffToAnotherAgent',
            'Hand off to agent'
          ),
          icon: <MessageSquarePlus className="size-3.5" />,
          onSelect: onContinueInNewSession
        }
      : null
  ].filter((choice): choice is AiVaultSessionResumeChoice => choice !== null)
  // The live pane is the full chat; otherwise the saved log is the whole conversation.
  const fullChatLink = onJumpToOriginalPane
    ? {
        label: t(
          'auto.components.right.sidebar.AiVaultSessionDetails.openFullChat',
          'Open full chat'
        ),
        onOpen: onJumpToOriginalPane
      }
    : onOpenLog
      ? {
          label: t(
            'auto.components.right.sidebar.AiVaultSessionDetails.openFullLog',
            'Open full log'
          ),
          onOpen: onOpenLog
        }
      : null
  const { scrollRef, contentRef, fade, updateFade } = useBottomFade()

  return (
    <div
      id={id}
      className="mt-2 grid min-w-0 gap-2"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onDragStart={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {!actionsHidden && choices.length > 0 ? (
        <div className="flex min-w-0">
          <AiVaultSessionResumeSplitButton choices={choices} />
        </div>
      ) : null}
      <div
        ref={scrollRef}
        onScroll={updateFade}
        className="scrollbar-sleek max-h-56 min-w-0 overflow-y-auto"
        style={
          fade
            ? { maskImage: 'linear-gradient(to bottom, #000 calc(100% - 24px), transparent)' }
            : undefined
        }
      >
        <div ref={contentRef} className="grid min-w-0 gap-2">
          {hasResumableContent ? (
            <>
              <FirstPromptCard
                key={session.id}
                session={session}
                preview={promptPreview}
                copyHidden={actionsHidden}
              />
              {detailTurns.length > 0 ? (
                <div className="grid min-w-0 gap-1">
                  {detailTurns.map((turn) => (
                    <ConversationTurnLine
                      key={`${turn.role}:${turn.timestamp ?? ''}:${turn.text}`}
                      role={turn.role}
                      text={turn.text}
                      t={t}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-[11.5px] leading-4 text-muted-foreground">
                  {t(
                    'auto.components.right.sidebar.AiVaultSessionDetails.noPreviewAvailable',
                    'No conversation preview available'
                  )}
                </p>
              )}
            </>
          ) : (
            // Replace unsaved previews with one notice instead of a second empty state.
            <SessionUnsavedConversationNotice session={session} logAvailable={Boolean(onOpenLog)} />
          )}
          <SessionSubagentsSection session={session} resume={subagentResume} />
          <SessionAccountSection accountLabel={accountLabel} />
          {!actionsHidden && fullChatLink ? (
            <button
              type="button"
              draggable={false}
              onClick={(event) => {
                event.stopPropagation()
                fullChatLink.onOpen()
              }}
              className="inline-flex w-fit items-center gap-1 rounded-sm text-[11.5px] leading-4 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {fullChatLink.label}
              <ArrowRight className="size-3" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function ConversationTurnLine({
  role,
  text,
  t
}: {
  role: AiVaultSession['previewMessages'][number]['role']
  text: string
  t: Translate
}): React.JSX.Element {
  return (
    <p className="line-clamp-2 select-text text-[12px] leading-4 text-foreground/90 [overflow-wrap:anywhere]">
      <span className="font-medium text-muted-foreground">
        {conversationRoleLabel(role, t)}
        {' · '}
      </span>
      {text}
    </p>
  )
}

/** Fades the bottom edge only while more content sits below it. */
function useBottomFade(): {
  scrollRef: React.RefObject<HTMLDivElement | null>
  contentRef: React.RefObject<HTMLDivElement | null>
  fade: boolean
  updateFade: () => void
} {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState(false)
  const updateFade = useCallback(() => {
    const element = scrollRef.current
    if (element) {
      setFade(element.scrollHeight - element.scrollTop - element.clientHeight > 1)
    }
  }, [])
  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(updateFade)
    observer.observe(content)
    return () => observer.disconnect()
  }, [updateFade])
  return { scrollRef, contentRef, fade, updateFade }
}
