import { Fragment } from 'react'
import { Minus } from 'lucide-react'
import type { ChangelogData } from '../../../../../shared/updater/update-status-types'
import { getReleaseNotesUrlForVersion } from '../../../../../shared/updater/release-channel'
import { UPDATER_FAILURE_COPY } from '../../../../../shared/updater/updater-failure-copy'
import { Button } from '../../ui/button'
import { Progress } from '../../ui/progress'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useUpdateRestartWarning } from '@/app-shell/updates/public-update-restart'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import {
  updateDownloadProgressParts,
  type UpdateDownloadProgress
} from './update-download-progress'

function isAnimatedGif(url: string | undefined): boolean {
  return typeof url === 'string' && url.toLowerCase().endsWith('.gif')
}

/** Percent, size and speed under the bar; each part keeps its line, so a narrow card wraps between parts. */
function UpdateDownloadProgressLine(progress: UpdateDownloadProgress): React.JSX.Element {
  const t = useTranslate()
  const [status, ...details] = updateDownloadProgressParts(progress, t, useIntlLocale())
  return (
    <p className="text-xs text-muted-foreground tabular-nums" data-update-download-progress="">
      <span className="whitespace-nowrap">{status}</span>
      {details.map((detail) => (
        <Fragment key={detail}>
          {' '}
          <span className="whitespace-nowrap">
            <span aria-hidden>·</span> {detail}
          </span>
        </Fragment>
      ))}
    </p>
  )
}

export function UpdateDownloadingContent({
  version,
  percent,
  transferred,
  total,
  bytesPerSecond,
  changelog,
  prefersReducedMotion,
  mediaFailed,
  mediaLoaded,
  onMediaError,
  onMediaLoad,
  onCollapse,
  showReleaseNotes
}: {
  version: string
  percent: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
  changelog: ChangelogData | null
  prefersReducedMotion: boolean
  mediaFailed: boolean
  mediaLoaded: boolean
  onMediaError: () => void
  onMediaLoad: () => void
  onCollapse: () => void
  showReleaseNotes: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const release = changelog?.release
  const releaseNotesUrl = release ? release.releaseNotesUrl : getReleaseNotesUrlForVersion(version)
  const showMedia =
    release?.mediaUrl && !mediaFailed && !(prefersReducedMotion && isAnimatedGif(release.mediaUrl))
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        {release ? (
          <h3 className="text-sm font-semibold">
            {t('auto.components.UpdateCard.f58b5c57a6', 'New:')} {release.title}
          </h3>
        ) : (
          <h3 className="text-sm font-semibold">
            {t('auto.components.UpdateCard.558842597d', 'Downloading Update')}
          </h3>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 min-w-[44px] min-h-[44px] -m-2"
          onClick={onCollapse}
          aria-label={t('auto.components.UpdateCard.8acbdd3961', 'Minimize to status bar')}
        >
          <Minus className="size-3.5" />
        </Button>
      </div>
      {showMedia && release?.mediaUrl && (
        <div className="relative overflow-hidden rounded-md">
          {!mediaLoaded && (
            <div
              className="w-full bg-muted/50 animate-pulse rounded-md"
              style={{ aspectRatio: '16/9' }}
            />
          )}
          <img
            src={release.mediaUrl}
            alt=""
            className={`w-full rounded-md ${mediaLoaded ? '' : 'absolute inset-0'}`}
            style={!mediaLoaded ? { visibility: 'hidden' } : undefined}
            onError={onMediaError}
            onLoad={onMediaLoad}
          />
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {release
          ? release.description
          : t('auto.components.UpdateCard.93794ea932', 'Knotport v{{value0}} is downloading.', {
              value0: version
            })}
      </p>
      {showReleaseNotes && releaseNotesUrl && (
        <button
          type="button"
          className="text-xs text-muted-foreground underline hover:text-foreground self-start"
          onClick={(event) => openAppHttpLink(releaseNotesUrl, { event })}
        >
          {release
            ? t('auto.components.UpdateCard.aad383aecc', 'Release notes')
            : t('auto.components.UpdateCard.44324ef542', 'Release notes')}
        </button>
      )}
      <div className="flex flex-col gap-2 mt-1">
        <Progress value={percent} className="h-1.5" />
        <UpdateDownloadProgressLine
          percent={percent}
          transferred={transferred}
          total={total}
          bytesPerSecond={bytesPerSecond}
        />
      </div>
    </div>
  )
}

export function UpdateReadyToInstallContent({
  version,
  requiredByTeam,
  requiredByKnotport,
  automaticInstallHeld,
  restartWhenIdle,
  onRestart,
  onRestartNow,
  onClose
}: {
  version: string
  requiredByTeam?: boolean
  requiredByKnotport?: boolean
  automaticInstallHeld?: boolean
  restartWhenIdle?: boolean
  onRestart: () => void
  /** Restarts without waiting for running work; absent where the app cannot. */
  onRestartNow?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const warning = useUpdateRestartWarning(onRestartNow !== undefined)
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t('auto.components.UpdateCard.17412483da', 'Ready to Install')}
        </h3>
        {!requiredByTeam && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7 shrink-0 min-w-[44px] min-h-[44px] -m-2"
            onClick={onClose}
            aria-label={t('auto.components.UpdateCard.8acbdd3961', 'Minimize to status bar')}
          >
            <Minus className="size-3.5" />
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {restartWhenIdle
          ? t(
              'updates.publicMac.restartWhenIdle',
              'Knotport will restart after active work finishes.'
            )
          : requiredByKnotport
            ? t(
                'updates.emergencyRequired.summary',
                'Knotport {{version}} is required. Restart to update.',
                { version }
              )
            : requiredByTeam
              ? t(
                  'updates.teamRequired.summary',
                  'Your team requires Knotport {{version}}. Restart to update.',
                  { version }
                )
              : t(
                  'auto.components.UpdateCard.6714206e5a',
                  "Knotport v{{value0}} is downloaded. Restart when you're ready.",
                  { value0: version }
                )}
      </p>
      {automaticInstallHeld && !restartWhenIdle && (
        <p className="text-xs text-muted-foreground">
          {t(
            'updates.failure.automaticInstallTerminalBusy',
            UPDATER_FAILURE_COPY.automaticInstallTerminalBusy
          )}
        </p>
      )}
      {warning ? <p className="text-xs text-status-warning-foreground">{warning}</p> : null}
      {onRestartNow || restartWhenIdle ? (
        <div className="flex gap-2">
          {onRestartNow ? (
            <Button size="sm" className="flex-1" onClick={onRestartNow}>
              {t('updates.teamRequired.restartNow', 'Restart now')}
            </Button>
          ) : null}
          {restartWhenIdle ? (
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={() =>
                void window.api.updater.cancelPublicUpdateRestart?.().catch(console.error)
              }
            >
              {t('updates.publicMac.cancelRestart', 'Cancel restart')}
            </Button>
          ) : null}
        </div>
      ) : (
        <Button variant="default" size="sm" onClick={onRestart} className="w-full">
          {t('auto.components.UpdateCard.68b235d264', 'Restart to Update')}
        </Button>
      )}
    </div>
  )
}
