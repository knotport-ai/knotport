import React, { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight, KeyRound, Monitor } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { resolveNativeChatFontSizes } from '../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ContentCard } from '@/components/ui/content-card'
import CommentMarkdown from '@/components/comment-markdown/CommentMarkdown'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { getAgentLabel } from '../authoring/automation-draft-model'
import { getAutomationRunContent } from './automation-run-content'
import { automationRunErrorText } from './automation-run-error-copy'
import { useFullAutomationRun } from './use-full-automation-run'
import { pendingAutomationSetupReview } from '../authoring/automation-setup-review'
import type { SetupTrustMismatch } from '../../../../../shared/worktree/create-types'
import type { SelectedAutomationRunHistoryOutcome } from './use-selected-automation-run-history'
import { AutomationRunErrorNotice, AutomationRunSetupSkippedNotice } from '../automation-page-parts'
import { AutomationRunRerunButton } from './AutomationRunRerunButton'
import { AutomationRunDetailsRail, AutomationRunWorkspaceLink } from './AutomationRunDetailsRail'
import {
  formatAutomationRunLabel,
  getAutomationRunNeighbors,
  getAutomationRunStepKey
} from './automation-run-identity-label'
import { AutomationsPageFrame, AutomationsPageTitle } from '../AutomationsPageFrame'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'

export function AutomationRunDetailsPage({
  nav,
  automation,
  run: listedRun,
  runs,
  history,
  relativeNow,
  hostLabel,
  workspaceName,
  workspaceActionLabel,
  canRerun,
  isRerunPending,
  onRerun,
  onOpenWorkspace,
  onSignIn,
  onReviewSetup,
  onSelectRun,
  onShowAllRuns
}: {
  nav: React.ReactNode
  automation: Automation | null
  run: AutomationRun
  /** The automation's history, newest first; Newer/Older step through it. */
  runs: readonly AutomationRun[]
  /** The read that listed `run`; Details re-reads its full row through the same owner. */
  history: SelectedAutomationRunHistoryOutcome
  relativeNow: number
  hostLabel: string
  workspaceName: string | null
  workspaceActionLabel: string | null
  canRerun: boolean
  isRerunPending: boolean
  onRerun: () => void
  onOpenWorkspace: () => void
  /** Reconnects the host that needed credentials; absent when nothing can sign in. */
  onSignIn?: () => void
  onReviewSetup: (content: SetupTrustMismatch) => void
  onSelectRun: (run: AutomationRun) => void
  /** Opens the automation's Runs list. */
  onShowAllRuns: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const { nativeChatAppearance, terminalFontSize } = useAppStore(
    useShallow((state) => ({
      nativeChatAppearance: state.settings?.nativeChatAppearance,
      terminalFontSize: state.settings?.nativeChatAppearance?.matchTerminalInterface
        ? state.settings.terminalFontSize
        : undefined
    }))
  )
  const outputTextStyle = useMemo<CSSProperties & Record<`--${string}`, string>>(() => {
    const { fontSize, codeFontSize } = resolveNativeChatFontSizes({
      nativeChatAppearance,
      terminalFontSize
    })
    return {
      '--text-sm': `${fontSize}px`,
      '--text-chat-code': `${codeFontSize}px`,
      '--chat-inline-code-ratio': `${codeFontSize / fontSize}em`
    }
  }, [nativeChatAppearance, terminalFontSize])
  const full = useFullAutomationRun(listedRun, history)
  const run = full.run
  const failed = run.status === 'dispatch_failed'
  const agentLabel = automation ? getAgentLabel(automation.agentId) : undefined
  const savedError = automationRunErrorText(run, agentLabel)
  const errorText =
    run.status === 'dispatch_failed' &&
    run.sessionKind === 'chat' &&
    savedError === "The bot's turn ended without finishing (failure)."
      ? t(
          'automations.runFailures.botProviderErrorNotSaved',
          "The bot's turn failed, but this run did not save the provider's error. The original Chat may contain more details."
        )
      : savedError
  // Why: a failed run's reason has its own banner; Output shows only what the agent printed.
  const content = getAutomationRunContent(failed ? { ...run, error: null } : run, t)
  // Without the automation, the run can't be checked against its approval.
  const setupReview = automation
    ? pendingAutomationSetupReview(automation, {
        skipped: run.setupSkippedReason === 'setup-changed',
        content: run.setupSkippedContent
      })
    : { content: null }
  const reviewContent = setupReview?.content
  const { newer, older } = getAutomationRunNeighbors(runs, listedRun.id)
  const needsCredentials = run.status === 'skipped_needs_interactive_auth'

  const stepRef = useRef({ newer, older, onSelectRun })
  useEffect(() => {
    stepRef.current = { newer, older, onSelectRun }
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const step = getAutomationRunStepKey(event)
      if (!step || hasVisibleOverlay()) {
        return
      }
      const target = stepRef.current[step]
      if (target) {
        event.preventDefault()
        stepRef.current.onSelectRun(target)
      }
    }
    addAppKeyListener('keydown', onKeyDown)
    return () => removeAppKeyListener('keydown', onKeyDown)
  }, [])

  // The nonbreaking space keeps each separator with the preceding item.
  const dot = <span aria-hidden="true">{'\u00a0· '}</span>
  const stepLabel = {
    newer: t('auto.components.automations.runIdentity.newerRun', 'Newer run'),
    older: t('auto.components.automations.runIdentity.olderRun', 'Older run')
  }

  const headerActions = (
    <>
      {canRerun && automation ? (
        <AutomationRunRerunButton pending={isRerunPending} onRerun={onRerun} />
      ) : null}
      {/* Why: left reads as back in time, so Older sits left and Newer right. */}
      {(['older', 'newer'] as const).map((step) => {
        const target = step === 'newer' ? newer : older
        const Icon = step === 'newer' ? ChevronRight : ChevronLeft
        return (
          <Tooltip key={step}>
            <TooltipTrigger asChild>
              <span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-toolbar"
                  aria-label={stepLabel[step]}
                  aria-keyshortcuts={step === 'newer' ? 'K' : 'J'}
                  disabled={!target}
                  onClick={() => target && onSelectRun(target)}
                >
                  <Icon className="size-4" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>
              {stepLabel[step]}
            </TooltipContent>
          </Tooltip>
        )
      })}
    </>
  )

  return (
    <AutomationsPageFrame nav={nav} actions={() => headerActions}>
      <div className="flex flex-col gap-3 pt-3">
        {/* Why: the breadcrumb shows the run and its status; the heading stays for focus and screen readers. */}
        <header className="min-w-0">
          <AutomationsPageTitle className="sr-only">
            {formatAutomationRunLabel(run, t, intlLocale)}
          </AutomationsPageTitle>
          <p className="min-h-5 min-w-0 text-xs leading-5 text-muted-foreground">
            {agentLabel ? (
              <span>
                {agentLabel}
                {dot}
              </span>
            ) : null}
            {workspaceName ? (
              <>
                <AutomationRunWorkspaceLink
                  workspaceName={workspaceName}
                  workspaceActionLabel={workspaceActionLabel}
                  onOpenWorkspace={onOpenWorkspace}
                />
                {dot}
              </>
            ) : null}
            <span className="inline-block max-w-full wrap-anywhere">
              <Monitor aria-hidden="true" className="mr-1 inline size-3 align-[-0.125em]" />
              {'\u2060'}
              {hostLabel}
              {run.outputSnapshot?.truncated ? dot : null}
            </span>
            {run.outputSnapshot?.truncated ? (
              <span>
                {t(
                  'auto.components.automations.AutomationsPage.latestSavedOutput',
                  'Latest saved output'
                )}
              </span>
            ) : null}
          </p>
        </header>

        {run.setupSkippedReason === 'setup-changed' ? (
          <AutomationRunSetupSkippedNotice
            review={setupReview}
            onReview={reviewContent ? () => onReviewSetup(reviewContent) : undefined}
          />
        ) : null}
        {needsCredentials ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <span className="min-w-0 flex-1">
              {errorText ??
                t(
                  'auto.components.automations.runIdentity.needsCredentials',
                  '{{host}} needs credentials to reconnect, so this run did not start.',
                  { host: hostLabel }
                )}
            </span>
            {onSignIn ? (
              <Button type="button" variant="outline" size="xs" onClick={onSignIn}>
                <KeyRound className="size-3.5" />
                {t('auto.components.automations.runIdentity.signIn', 'Sign in to {{host}}', {
                  host: hostLabel
                })}
              </Button>
            ) : null}
          </div>
        ) : failed ? (
          <AutomationRunErrorNotice
            label={t('auto.components.automations.runIdentity.runFailed', 'Run failed.')}
            error={
              errorText ??
              t(
                'auto.components.automations.runIdentity.noFailureReason',
                'This run did not start, and no reason was recorded.'
              )
            }
          />
        ) : null}

        {/* Why: the detail page's 8 | 4 grid; Output and the rail share their top and bottom edges. */}
        <div className="@container">
          <div className="grid grid-cols-1 gap-3 @4xl:grid-cols-12">
            <ContentCard
              label={t('auto.components.automations.runIdentity.output', 'Output')}
              className="flex flex-col @4xl:col-span-8"
              bodyClassName="flex-1"
            >
              {full.failed ? (
                <div
                  role="alert"
                  className="mb-2.5 flex items-center gap-2 text-xs text-muted-foreground"
                >
                  {t(
                    'auto.components.automations.AutomationsPage.fullOutputUnavailable',
                    "Couldn't load the full output."
                  )}
                  <Button type="button" variant="outline" size="xs" onClick={full.retry}>
                    {t('auto.components.automations.AutomationsPage.retryFullOutput', 'Retry')}
                  </Button>
                </div>
              ) : null}
              <CommentMarkdown
                variant="document"
                content={content}
                singleTildeStrikethrough={false}
                style={outputTextStyle}
                className="text-sm leading-relaxed text-foreground [&_h1]:text-[1.2857em] [&_h2]:text-[1.1429em] [&_h3]:text-[1.0714em] [&_table]:text-[0.9286em] [&_:not(pre)>code]:text-[length:var(--chat-inline-code-ratio)] [&_pre]:text-[length:var(--text-chat-code)] [&_pre_code]:text-[length:inherit]"
              />
            </ContentCard>
            <AutomationRunDetailsRail
              className="@4xl:col-span-4"
              automation={automation}
              run={run}
              runs={runs}
              agentLabel={agentLabel}
              relativeNow={relativeNow}
              hostLabel={hostLabel}
              workspaceName={workspaceName}
              workspaceActionLabel={workspaceActionLabel}
              onOpenWorkspace={onOpenWorkspace}
              onSelectRun={onSelectRun}
              onShowAllRuns={onShowAllRuns}
            />
          </div>
        </div>
      </div>
    </AutomationsPageFrame>
  )
}
