import type React from 'react'
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
import { Download, Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { Button } from '../../ui/button'
import { FieldHintRow } from '../../ui/field-hint-row'
import { SwapLabel } from '../../ui/swap-label'
import { ReleaseBuildPicker } from './ReleaseBuildPicker'
import { useAppVersionState } from './use-app-version'
import { useRefreshFocusHandoff } from './use-refresh-focus-handoff'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import {
  getReleaseChannelLabel,
  updaterMessageText
} from '@/app-shell/updates/updater-message-copy'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { UpdaterCodedMessage } from '../../../../../shared/updater/updater-failure-copy'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import {
  DEV_CHANNEL_PLATFORM_LABEL,
  RELEASE_CHANNELS,
  getVersionChannel,
  isChannelSupportedOnPlatform,
  requiresManualDevChannelInstall,
  type ReleaseBuild,
  type ReleaseChannel
} from '../../../../../shared/updater/release-channel'

const buildLists = createAsyncCache<ReleaseBuild[] | null>()

export function ReleaseChannelSection(): React.JSX.Element {
  const t = useTranslate()
  const updateStatus = useAppStore((s) => s.updateStatus)
  const releaseChannelOverride = useAppStore((s) => s.releaseChannelOverride)
  const setReleaseChannelOverride = useAppStore((s) => s.setReleaseChannelOverride)

  const [appVersion, setAppVersion] = useAppVersionState()
  const platform = getShortcutPlatform()
  const arch = window.api?.platform?.get?.()?.arch
  const runningChannel = appVersion ? getVersionChannel(appVersion) : null
  const requestedChannel = releaseChannelOverride ?? runningChannel ?? 'stable'
  // Synced Mac profiles can carry unsupported hourly channels; fall back instead of offering uninstallable builds.
  const activeChannel = isChannelSupportedOnPlatform(requestedChannel, platform, arch)
    ? requestedChannel
    : 'stable'

  const [builds, setBuilds] = useCachedState(
    buildLists,
    { host: 'local', key: activeChannel },
    null
  )
  const [versionError, setVersionError] = useState<UpdaterCodedMessage | null>(null)
  const [buildsError, setBuildsError] = useState<UpdaterCodedMessage | null>(null)
  // A version already known outlives a failed check of it.
  const loadError = (appVersion === null ? versionError : null) ?? buildsError
  const [loading, setLoading] = useState(false)
  // A pick belongs to its channel; without one, the newest build is selected.
  const [picked, setPicked] = useState<{ channel: ReleaseChannel; tag: string | null } | null>(null)
  const selectedTag = picked?.channel === activeChannel ? picked.tag : (builds?.[0]?.tag ?? null)
  const [settledOnce, setSettledOnce] = useState(false)
  const [rowRetryActive, setRowRetryActive] = useState(false)
  const channelLabelId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const pickerContentRef = useRef<HTMLDivElement>(null)
  const rowRefreshRef = useRef<HTMLButtonElement>(null)
  const prevChannelRef = useRef<ReleaseChannel | null>(null)
  const [versionLoading, setVersionLoading] = useState(false)
  const hasBuilds = Boolean(builds && builds.length > 0)
  // Keep row Refresh mounted through empty/error retries and version-to-build recovery so focus stays stable.
  const showRowRefresh =
    !hasBuilds &&
    (settledOnce ||
      builds !== null ||
      loadError !== null ||
      rowRetryActive ||
      (appVersion !== null && getVersionChannel(appVersion) === null))
  const refreshing = loading || versionLoading
  const { armFrom: armRefreshFocus, clear: clearPendingFocus } = useRefreshFocusHandoff({
    hasBuilds,
    refreshing,
    settledOnce,
    showRowRefresh,
    triggerRef,
    pickerContentRef,
    rowRefreshRef
  })

  const busy = updateStatus.state === 'checking' || updateStatus.state === 'downloading'

  // Without the running version there is no channel to compare against; a failure shows where the
  // build list would have been, and the list's Refresh retries it.
  // Only the newest lookup may settle, so a slow earlier one can't overwrite a retry.
  const versionRequest = useRef(0)
  const loadVersion = useCallback(
    (quiet: boolean): void => {
      const request = ++versionRequest.current
      const current = (): boolean => request === versionRequest.current
      setVersionLoading(!quiet)
      void window.api.updater
        .getVersion()
        .then(
          (version) => {
            if (current()) {
              setVersionError(null)
              setAppVersion(version)
              if (getVersionChannel(version) === null) {
                setRowRetryActive(false)
                clearPendingFocus()
              }
            }
          },
          (error: unknown) => {
            if (current()) {
              setVersionError({ message: errorMessage(error) })
              setRowRetryActive(false)
              clearPendingFocus()
            }
          }
        )
        .finally(() => {
          if (current()) {
            setVersionLoading(false)
          }
        })
    },
    [clearPendingFocus, setAppVersion]
  )
  // What the page already shows is checked quietly; only a first read or a retry looks busy.
  const checkVersion = useEffectEvent(() => loadVersion(appVersion !== null))
  useEffect(() => checkVersion(), [])

  // Version resolution and rapid clicks can overlap loads; reject earlier requests that finish on the wrong channel.
  const latestRequestRef = useRef(0)

  const loadBuilds = useCallback(
    async (
      channel: ReleaseChannel,
      options: {
        force?: boolean
        /** A check behind builds already listed. */
        quiet?: boolean
        /** The build to stay on while it is still listed; without it, the newest is selected. */
        keepTag?: string | null
      } = {}
    ): Promise<void> => {
      const requestId = latestRequestRef.current + 1
      latestRequestRef.current = requestId
      const isStale = (): boolean => latestRequestRef.current !== requestId
      setLoading(!options.quiet)
      setBuildsError(null)
      try {
        const result = await window.api.updater.listBuilds(channel, { force: options.force })
        if (isStale()) {
          return
        }
        if (result.ok) {
          const { builds: listed } = result
          setBuilds(listed)
          setPicked((current) => {
            const kept = current?.channel === channel ? current.tag : options.keepTag
            if (kept === undefined) {
              return null
            }
            return { channel, tag: listed.some((build) => build.tag === kept) ? kept : null }
          })
        } else {
          setBuildsError(result)
        }
      } catch (error) {
        if (!isStale()) {
          setBuildsError({ message: errorMessage(error) })
        }
      } finally {
        // Only the newest request may clear loading; old completions must not flash No builds.
        if (!isStale()) {
          setLoading(false)
          setSettledOnce(true)
          setRowRetryActive(false)
        }
      }
    },
    [setBuilds]
  )

  const checkBuilds = useEffectEvent((channel: ReleaseChannel): void => {
    void loadBuilds(channel, { quiet: builds !== null })
  })
  // Wait for the running version/channel before loading; a stable-placeholder request would be discarded.
  useEffect(() => {
    // A build that isn't a release version has no channel to switch from, so nothing is offered.
    if (appVersion === null || runningChannel === null) {
      return
    }
    const channelChanged =
      prevChannelRef.current !== null && prevChannelRef.current !== activeChannel
    prevChannelRef.current = activeChannel
    // Preserve row-retry focus handoff across the initial version-to-build chain; clear on channel switches.
    if (channelChanged) {
      clearPendingFocus()
      setRowRetryActive(false)
      setPicked(null)
    }
    setSettledOnce(false)
    checkBuilds(activeChannel)
  }, [activeChannel, appVersion, runningChannel, clearPendingFocus])

  const selectedBuild = useMemo(
    () => builds?.find((build) => build.tag === selectedTag) ?? null,
    [builds, selectedTag]
  )

  const handleSwitchTo = (build: ReleaseBuild): void => {
    void window.api.updater
      .check({ channel: build.channel, targetTag: build.tag })
      .catch((error) => {
        toast.error(
          t(
            'auto.components.settings.ReleaseChannelSection.switchFailed',
            'Could not switch to that build.'
          ),
          { description: String((error as Error)?.message ?? error) }
        )
      })
  }

  const isRunningBuild = selectedBuild?.version === appVersion
  // Signed Windows builds reject unsigned dev installers through publisher validation; entry to dev requires manual download, while returns work normally.
  const needsManualInstall = requiresManualDevChannelInstall({
    platform,
    runningChannel,
    targetChannel: activeChannel
  })

  const handleDownloadInstaller = (build: ReleaseBuild): void => {
    // Fall back to release assets when installer naming is unexpected.
    void window.api.shell.openUrl(build.installerUrl ?? build.releaseUrl)
  }

  // A version that resolved but isn't a release version leaves the picker off; say why.
  const shownError =
    loadError ??
    (appVersion !== null && runningChannel === null
      ? {
          message: t(
            'settings.about.channel.unknownVersion',
            "Knotport {{version}} isn't a release build, so its channel can't be changed here.",
            { version: appVersion }
          )
        }
      : null)
  const title = t('settings.about.channel.title', 'Channel')
  const platformLabel = t(
    'auto.components.settings.ReleaseChannelSection.devChannelPlatforms',
    DEV_CHANNEL_PLATFORM_LABEL
  )

  const handleRefresh = (source: 'row' | 'picker'): void => {
    if (refreshing) {
      return
    }
    armRefreshFocus(source)
    if (source === 'row') {
      setRowRetryActive(true)
    }
    if (runningChannel === null) {
      loadVersion(false)
    } else {
      void loadBuilds(activeChannel, {
        force: true,
        keepTag: hasBuilds ? selectedTag : undefined
      })
    }
  }
  const errorText = shownError ? updaterMessageText(shownError) : null
  const unvettedWarning = t(
    'settings.about.channel.unvetted',
    'Unvetted builds can break. Downgrades allowed.'
  )

  return (
    <>
      <div data-settings-row="" className="@container/channel-row">
        <div className="flex items-center justify-between gap-3 @max-[360px]/channel-row:flex-col @max-[360px]/channel-row:items-stretch @max-[360px]/channel-row:gap-2">
          <span id={channelLabelId} className="text-sm font-medium">
            {title}
          </span>
          <div className="shrink-0 @max-[360px]/channel-row:w-full @max-[360px]/channel-row:[&_[role=radiogroup]]:flex @max-[360px]/channel-row:[&_[role=radiogroup]]:w-full @max-[360px]/channel-row:[&_[role=radio]]:flex-1">
            <SettingsSegmentedControl
              value={activeChannel}
              // Selecting the running channel clears the override so browsing cannot permanently pin background checks.
              onChange={(channel) => {
                setReleaseChannelOverride(channel === runningChannel ? null : channel)
              }}
              ariaLabelledBy={channelLabelId}
              size="sm"
              options={RELEASE_CHANNELS.map((channel) => {
                const supported = isChannelSupportedOnPlatform(channel, platform, arch)
                return {
                  value: channel,
                  label: getReleaseChannelLabel(channel, t),
                  // Until the running channel is known, picking one can't tell "clear the override" from "pin this channel".
                  disabled: runningChannel === null || !supported,
                  tooltip: supported ? undefined : platformLabel
                }
              })}
            />
          </div>
        </div>
      </div>
      <div data-settings-row="" className="@container/build-row">
        <div className="flex items-center gap-2 @max-[360px]/build-row:flex-col @max-[360px]/build-row:items-stretch">
          <div className="flex min-w-0 flex-1">
            <ReleaseBuildPicker
              key={activeChannel}
              triggerRef={triggerRef}
              contentRef={pickerContentRef}
              builds={builds ?? []}
              selectedTag={selectedTag}
              runningVersion={appVersion}
              onSelect={(tag) => setPicked({ channel: activeChannel, tag })}
              onRefresh={() => handleRefresh('picker')}
              onRefreshFocusLost={clearPendingFocus}
              refreshing={refreshing}
              disabled={runningChannel === null || !hasBuilds}
              placeholder={
                hasBuilds
                  ? t('auto.components.settings.ReleaseBuildPicker.build', 'Build')
                  : loading || (builds === null && shownError === null)
                    ? t(
                        'auto.components.settings.ReleaseChannelSection.loadingBuilds',
                        'Loading builds…'
                      )
                    : t(
                        'auto.components.settings.ReleaseChannelSection.noBuilds',
                        'No builds found'
                      )
              }
            />
          </div>
          <div className="flex shrink-0 items-center justify-end gap-2">
            {showRowRefresh ? (
              <Button
                ref={rowRefreshRef}
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label={t(
                  'auto.components.settings.ReleaseChannelSection.refresh',
                  'Refresh build list'
                )}
                // Keep focus on the button while retrying; click guard enforces aria-disabled.
                aria-disabled={refreshing}
                onClick={() => handleRefresh('row')}
                onBlur={(event) => {
                  // Only a real focus move to another control forfeits focus handoff.
                  if (event.relatedTarget !== null) {
                    clearPendingFocus()
                  }
                }}
              >
                {refreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              type="button"
              busy={busy}
              disabled={
                runningChannel === null || !selectedBuild || busy || isRunningBuild || refreshing
              }
              onClick={() => {
                if (!selectedBuild) {
                  return
                }
                if (needsManualInstall) {
                  handleDownloadInstaller(selectedBuild)
                  return
                }
                handleSwitchTo(selectedBuild)
              }}
            >
              <SwapLabel
                active={needsManualInstall ? 'download' : isRunningBuild ? 'running' : 'switch'}
                align="center"
                options={{
                  switch: t('settings.about.channel.switch', 'Switch'),
                  running: t('settings.about.channel.running', 'Running'),
                  // Only Windows ever downloads by hand, so only there does it widen the button.
                  download:
                    platform === 'win32' ? (
                      <span className="flex items-center gap-1.5">
                        <Download />
                        {t(
                          'auto.components.settings.ReleaseChannelSection.downloadInstaller',
                          'Download installer'
                        )}
                      </span>
                    ) : null
                }}
              />
            </Button>
          </div>
        </div>
        <FieldHintRow
          className="mt-2"
          error={errorText ?? undefined}
          description={
            needsManualInstall && selectedBuild
              ? t(
                  'auto.components.settings.ReleaseChannelSection.manualInstallHint',
                  '{{value0}} builds are unsigned on Windows, so the in-app updater cannot install one over a signed build. Run the downloaded installer once — Windows will warn about an unknown publisher — and every later switch, including back to {{stable}}, works from here.',
                  {
                    value0: getReleaseChannelLabel(activeChannel, t),
                    stable: getReleaseChannelLabel('stable', t)
                  }
                )
              : selectedBuild && !isRunningBuild && !busy
                ? unvettedWarning
                : undefined
          }
        />
      </div>
    </>
  )
}
