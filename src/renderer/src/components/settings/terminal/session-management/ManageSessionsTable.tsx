import type { PtyManagementSession } from '../../../../../../preload/api/terminal/pty-management-api'
import { LoaderCircle, RefreshCw, RotateCw, Trash2, X } from 'lucide-react'
import { Button } from '../../../ui/button'
import { EmptyState } from '../../../ui/EmptyState'
import { NoticeSlot } from '../../../ui/notice-slot'
import { Skeleton, SkeletonLine, SkeletonText } from '../../../ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { formatState, formatWorkspace } from './manage-sessions-format'
import { useTranslate } from '@/i18n/use-translate'
import { useRememberedRowCount } from '../../section-layout/use-remembered-row-count'

const DEFAULT_SKELETON_ROWS = 3
// The failed card is about as tall as three rows; standing in for fewer, the failed row does.
const FAILED_CARD_MIN_ROWS = 3

function LoadingSessions({
  rowCount,
  announce = true
}: {
  rowCount: number
  /** Off where the placeholder only holds the space of something else. */
  announce?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const loading = announce ? (
    <span role="status" className="sr-only">
      {t('emptyState.sessions.loading', 'Loading sessions')}
    </span>
  ) : null
  if (rowCount === 0) {
    // The box of the row-size empty state below, so an empty answer lands in place.
    return (
      <div className="flex min-h-9 flex-col justify-center px-3 py-2 text-xs">
        {loading}
        <span className="leading-4">
          <SkeletonText>{t('emptyState.sessions.empty', 'No sessions yet')}</SkeletonText>
        </span>
      </div>
    )
  }
  return (
    <div className="max-h-[360px] overflow-hidden">
      {loading}
      <table aria-hidden className="w-full text-xs">
        <tbody>
          {Array.from({ length: rowCount }, (_, index) => (
            <tr key={index} className="border-t border-settings-divider first:border-t-0">
              <td className="px-3 py-1.5">
                <Skeleton className="size-1.5" />
              </td>
              <td className="px-3 py-1.5">
                <SkeletonLine width={[120, 144, 104][index % 3]} />
              </td>
              <td className="px-3 py-1.5 text-[11px]">
                <SkeletonLine width={200} />
              </td>
              <td className="px-3 py-1.5">
                {/* The row is as tall as its button. */}
                <span className="block size-6" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type ManageSessionsTableProps = {
  sessions: PtyManagementSession[]
  loaded: boolean
  /** Nothing is listed yet and the first answer is on its way. */
  loading: boolean
  /** Why the latest read failed; what was listed before stays. */
  loadError: unknown
  sessionCount: number
  isBusy: boolean
  isRefreshing: boolean
  daemonBusyKind: 'killAll' | 'restart' | null
  ptyIdToTabId: Map<string, string>
  onRefresh: () => void
  onKillAll: () => void
  onRestartDaemon: () => void
  onNavigate: (tabId: string) => void
  onRequestKill: (session: PtyManagementSession) => void
}

export function ManageSessionsTable({
  sessions,
  loaded,
  loading,
  loadError,
  sessionCount,
  isBusy,
  isRefreshing,
  daemonBusyKind,
  ptyIdToTabId,
  onRefresh,
  onKillAll,
  onRestartDaemon,
  onNavigate,
  onRequestKill
}: ManageSessionsTableProps): React.JSX.Element {
  const t = useTranslate()
  const rowCount =
    useRememberedRowCount('terminal-sessions', loaded, sessionCount) ?? DEFAULT_SKELETON_ROWS
  // The failed state below offers Try again, so the header's refresh keeps its place unseen.
  const firstReadFailed = !loading && !loaded && loadError !== null
  const failedTitle = t('emptyState.sessions.loadFailed', 'Couldn’t load sessions')
  const tryAgain = {
    label: t('emptyState.retry', 'Try again'),
    retry: true,
    busy: isRefreshing,
    onClick: onRefresh
  }
  return (
    <div className="flex flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-settings-divider pb-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            {t('auto.components.settings.ManageSessionsSection.a795a9552a', 'Sessions')}
            <span className="ml-1 tabular-nums">
              {loaded ? (
                `(${sessionCount})`
              ) : loading ? (
                <SkeletonText>{`(${rowCount})`}</SkeletonText>
              ) : null}
            </span>
          </span>
          {/* The wrapper adds no box of its own; it only hides the button in place. */}
          <span className={firstReadFailed ? 'invisible contents' : 'contents'}>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => void onRefresh()}
              disabled={isBusy || isRefreshing}
              aria-label={t('auto.components.settings.ManageSessionsSection.b3b1cc5708', 'Refresh')}
              className="text-muted-foreground"
            >
              <RefreshCw className={isRefreshing ? 'animate-spin' : ''} />
            </Button>
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={isBusy || sessionCount === 0}
                onClick={onKillAll}
                aria-label={t(
                  'auto.components.settings.ManageSessionsSection.3282db098c',
                  'Kill all sessions'
                )}
                className="text-muted-foreground hover:text-destructive"
              >
                {daemonBusyKind === 'killAll' ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Trash2 />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t('auto.components.settings.ManageSessionsSection.3282db098c', 'Kill all sessions')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={isBusy}
                onClick={onRestartDaemon}
                aria-label={t(
                  'auto.components.settings.ManageSessionsSection.5ed15e778c',
                  'Restart daemon'
                )}
                className="text-muted-foreground"
              >
                {daemonBusyKind === 'restart' ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <RotateCw />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {t('auto.components.settings.ManageSessionsSection.5ed15e778c', 'Restart daemon')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* A failed refresh keeps the rows below it; the read logs why. */}
      <NoticeSlot open={loaded && loadError !== null}>
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {t('emptyState.sessions.loadFailed', 'Couldn’t load sessions')}
        </p>
      </NoticeSlot>
      {loading ? (
        <LoadingSessions rowCount={rowCount} />
      ) : !loaded ? (
        loadError === null ? null : (
          // The failure takes the placeholder's place and height, held by an unseen copy of it, so
          // nothing below moves whether the first answer brings sessions or a failure.
          <div className="grid">
            <div aria-hidden className="invisible col-start-1 row-start-1">
              <LoadingSessions rowCount={rowCount} announce={false} />
            </div>
            <div className="col-start-1 row-start-1 self-center">
              {rowCount >= FAILED_CARD_MIN_ROWS ? (
                <div className="p-3">
                  <EmptyState
                    size="card"
                    kind="failed"
                    picture={<DuotoneAlertTriangle size={22} />}
                    title={failedTitle}
                    primaryAction={tryAgain}
                  />
                </div>
              ) : (
                <EmptyState size="row" kind="failed" title={failedTitle} primaryAction={tryAgain} />
              )}
            </div>
          </div>
        )
      ) : sessions.length === 0 ? (
        <EmptyState
          size="row"
          kind="first-use"
          title={t('emptyState.sessions.empty', 'No sessions yet')}
        />
      ) : (
        <div className="max-h-[360px] overflow-y-auto scrollbar-sleek">
          <table className="w-full text-xs">
            <tbody>
              {sessions.map((session) => {
                const dotClass = session.isAlive ? 'bg-emerald-500' : 'bg-muted-foreground/40'
                const tabId = ptyIdToTabId.get(session.sessionId) ?? null
                const rowClickable = tabId !== null
                return (
                  <tr
                    key={session.sessionId}
                    className={`border-t border-settings-divider first:border-t-0 ${
                      rowClickable ? 'cursor-pointer hover:bg-accent/60' : ''
                    }`}
                    onClick={rowClickable ? () => onNavigate(tabId) : undefined}
                    aria-label={
                      rowClickable
                        ? t(
                            'auto.components.settings.ManageSessionsSection.2896a50f50',
                            'Go to terminal {{value0}}',
                            { value0: formatWorkspace(session) }
                          )
                        : undefined
                    }
                  >
                    <td className="px-3 py-1.5">
                      <span
                        className={`block size-1.5 rounded-full ${dotClass}`}
                        aria-label={formatState(session)}
                        title={formatState(session)}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <span className="truncate font-mono font-medium">
                        {formatWorkspace(session)}
                      </span>
                    </td>
                    <td
                      className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground"
                      title={session.sessionId}
                    >
                      <span className="block max-w-[280px] truncate">{session.sessionId}</span>
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRequestKill(session)
                        }}
                        disabled={isBusy}
                        aria-label={t(
                          'auto.components.settings.ManageSessionsSection.33c2a1e1b4',
                          'Kill session {{value0}}',
                          { value0: session.sessionId }
                        )}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <X />
                      </Button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
