import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, X } from 'lucide-react'
import { useAppStore } from '../../../store/index'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  dismissPreflightIssue,
  githubProjectKeys,
  isPreflightIssueDismissed
} from './landing-preflight-dismissal'
import { useTranslate } from '@/i18n/use-translate'
import type { PreflightIssue } from './landing-preflight-issues'
import { useLandingPreflightRuntime } from './landing-preflight-runtime'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  openBotHomeTab,
  useBotHomeWorkspaces,
  useBots,
  useLocalDefaultsPending
} from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import { defaultLandingBot } from '../../start-page/start-page-conversations'
import { StartPageChat } from '../../start-page/StartPageChat'

function dismissedPreflightIssueIds(issues: PreflightIssue[], repos: readonly Repo[]): Set<string> {
  return new Set(
    issues
      .filter((issue) => issue.dismissible && isPreflightIssueDismissed(issue.id, repos))
      .map((issue) => issue.id)
  )
}

function PreflightBanner({
  issues,
  repos
}: {
  issues: PreflightIssue[]
  repos: readonly Repo[]
}): React.JSX.Element | null {
  const t = useTranslate()
  // Recheck dismissals when the GitHub project set changes so expired nudges can reappear.
  const githubKey = githubProjectKeys(repos).join('|')
  const [dismissed, setDismissed] = useState<Set<string>>(() =>
    dismissedPreflightIssueIds(issues, repos)
  )

  // Reseed only when GitHub projects change; issues identity is stable and would reset transient dismissals each render.
  const reseedDismissed = useEffectEvent(() =>
    setDismissed(dismissedPreflightIssueIds(issues, repos))
  )
  useEffect(() => {
    reseedDismissed()
  }, [githubKey])

  const visibleIssues = issues.filter((issue) => !dismissed.has(issue.id))
  if (visibleIssues.length === 0) {
    return null
  }

  const dismiss = (issue: PreflightIssue): void => {
    dismissPreflightIssue(issue.id, repos)
    setDismissed((prev) => new Set(prev).add(issue.id))
  }

  return (
    // Keep setup nudges narrow and muted; the styleguide reserves warning/error framing for actual problems.
    <div className="w-full max-w-sm space-y-1.5 rounded-lg border border-border bg-muted/40 p-3">
      {visibleIssues.map((issue) => (
        <div
          key={issue.id}
          className="flex items-start gap-3 rounded-md px-1 py-1.5 first:pt-0 last:pb-0"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500/70" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-[13px] font-medium leading-snug text-foreground">{issue.title}</p>
            <p className="text-xs leading-snug text-muted-foreground">{issue.description}</p>
            <button
              className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline"
              onClick={(event) => openAppHttpLink(issue.fixUrl, { event })}
            >
              {issue.fixLabel}
              <ExternalLink className="size-3" />
            </button>
          </div>
          {issue.dismissible && (
            <button
              className="-mt-0.5 -mr-1 shrink-0 cursor-pointer rounded p-1 text-muted-foreground/70 transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => dismiss(issue)}
              aria-label={t('auto.components.Landing.preflightDismiss', 'Dismiss')}
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

export default function Landing(): React.JSX.Element {
  const repos = useAppStore((s) => s.repos)
  const workspaceSessionReady = useAppStore((s) => s.workspaceSessionReady)
  const pinnedBotIds = useAppStore((s) => s.pinnedBotIds)
  const hasProjects = repos.length > 0
  const { preflightIssues } = useLandingPreflightRuntime()
  const bots = useBots()
  const groups = useBotGroups()
  const homes = useBotHomeWorkspaces(bots, groups)
  const entries = useMemo(
    () => getHostKeyedBotSidebarEntries(bots, groups, homes),
    [bots, groups, homes]
  )
  // Defaults arrive in reverse order. Do not open a partial list before Tomorrow arrives.
  const pending = useLocalDefaultsPending()
  const landingBot = useMemo(
    () => (pending ? null : defaultLandingBot(entries, pinnedBotIds)),
    [entries, pinnedBotIds, pending]
  )
  const landingBotKey = landingBot ? `${landingBot.hostId ?? 'local'}:${landingBot.id}` : null
  const landingBotRef = useRef(landingBot)
  landingBotRef.current = landingBot
  const [retryCount, setRetryCount] = useState(0)
  const preflight =
    hasProjects && preflightIssues.length > 0 ? (
      <PreflightBanner issues={preflightIssues} repos={repos} />
    ) : null

  useEffect(() => {
    setRetryCount(0)
  }, [landingBotKey])

  // Key by host+id so background bot refreshes during openBotChat never cancel the in-flight open.
  useEffect(() => {
    if (!workspaceSessionReady || !landingBotKey) {
      return
    }
    const targetBot = landingBotRef.current
    if (!targetBot) {
      return
    }
    let cancelled = false
    let retryTimer: number | null = null
    const scheduleRetry = (): void => {
      if (!cancelled && retryCount < 4) {
        retryTimer = window.setTimeout(() => {
          setRetryCount((count) => count + 1)
        }, 300)
      }
    }
    void openBotHomeTab(targetBot, { current: () => !cancelled })
      .then((opened) => {
        if (opened === false) {
          scheduleRetry()
        }
      })
      .catch(scheduleRetry)
    return () => {
      cancelled = true
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer)
      }
    }
  }, [workspaceSessionReady, landingBotKey, retryCount])

  if (!workspaceSessionReady || landingBot) {
    return <div className="h-full w-full" />
  }

  return <StartPageChat preflight={preflight} />
}
