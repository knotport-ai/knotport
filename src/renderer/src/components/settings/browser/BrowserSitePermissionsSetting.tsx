// @protected-copy: saved site permission choices.
import { useCallback, useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { BrowserSessionProfile } from '../../../../../shared/browser/workspaces/browser-workspace-types'
import {
  BROWSER_SITE_PERMISSIONS,
  browserExternalAppPermissionScheme,
  isBrowserExternalAppPermission,
  isBrowserSitePermissionDecision,
  type BrowserSitePermissionEntry,
  type BrowserSitePermissionKey
} from '../../../../../shared/browser/site-settings/browser-site-permission'
import { Label } from '../../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import {
  browserExternalAppPermissionLabel,
  browserSitePermissionLabel,
  browserSitePermissionSiteName
} from '../../browser-pane/page-prompts/browser-site-permission-copy'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { getBrowserSitePermissionsSearchEntry } from './browser-site-permissions-search'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { useAppStore } from '../../../store/index'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { translateBrowserSessionProfileLabel } from '@/lib/browser/profiles/browser-session-profile-label'

// Permissions in prompt order, then apps by scheme; apps can't be blocked, only asked again.
function sitePermissionRows(
  entry: BrowserSitePermissionEntry,
  t: Translate
): { permission: BrowserSitePermissionKey; label: string; canBlock: boolean }[] {
  const permissions = BROWSER_SITE_PERMISSIONS.filter((permission) => entry.decisions[permission])
  // One shared prefix, so key order is scheme order.
  const apps = Object.keys(entry.decisions).filter(isBrowserExternalAppPermission).sort()
  return [
    ...permissions.map((permission) => ({
      permission,
      label: browserSitePermissionLabel(permission, t),
      canBlock: true
    })),
    ...apps.map((permission) => ({
      permission,
      label: browserExternalAppPermissionLabel(browserExternalAppPermissionScheme(permission), t),
      canBlock: false
    }))
  ]
}

function SitePermissionRow({
  entry,
  permission,
  label,
  canBlock,
  onChange
}: {
  entry: BrowserSitePermissionEntry
  permission: BrowserSitePermissionKey
  label: string
  canBlock: boolean
  onChange: (permission: BrowserSitePermissionKey, value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SettingsRow
      label={label}
      control={
        <Select
          value={entry.decisions[permission]}
          onValueChange={(value) => onChange(permission, value)}
        >
          <SelectTrigger size="sm" className="w-28" aria-label={label}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="allow">
              {t('settings.browser.sitePermissions.allow', 'Allow')}
            </SelectItem>
            {canBlock ? (
              <SelectItem value="block">
                {t('settings.browser.sitePermissions.block', 'Block')}
              </SelectItem>
            ) : null}
            <SelectItem value="ask">
              {t('settings.browser.sitePermissions.ask', 'Ask again')}
            </SelectItem>
          </SelectContent>
        </Select>
      }
    />
  )
}

const NO_PROFILES: readonly BrowserSessionProfile[] = []

/** Remembered answers live on this computer, so only its own browser profiles are listed. */
export function BrowserSitePermissionsSetting(): React.JSX.Element {
  const t = useTranslate()
  const profiles =
    useAppStore((s) => s.browserSessionProfilesByHostId[LOCAL_EXECUTION_HOST_ID]) ?? NO_PROFILES
  const fetchBrowserSessionProfiles = useAppStore((s) => s.fetchBrowserSessionProfiles)
  const [selectedProfileId, setSelectedProfileId] = useState('default')
  const profileId = profiles.some((profile) => profile.id === selectedProfileId)
    ? selectedProfileId
    : 'default'
  // Tag rows by profile so previous-profile permissions cannot be shown or edited.
  const [loaded, setLoaded] = useState<{
    profileId: string
    entries: BrowserSitePermissionEntry[]
  } | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [retrying, setRetrying] = useState(false)
  const mountedRef = useMountedRef()
  const requestSeqRef = useRef(0)
  const activeProfileIdRef = useRef(profileId)
  useEffect(() => {
    activeProfileIdRef.current = profileId
  }, [profileId])
  const entries = loaded?.profileId === profileId ? loaded.entries : null
  const searchEntry = getBrowserSitePermissionsSearchEntry()

  // Startup may load server profiles; this computer’s permissions need local profiles explicitly.
  useEffect(() => {
    void fetchBrowserSessionProfiles(LOCAL_EXECUTION_HOST_ID)
  }, [fetchBrowserSessionProfiles])

  const retryLoad = useCallback(async (): Promise<void> => {
    const requestedProfileId = profileId
    const requestSeq = ++requestSeqRef.current
    setRetrying(true)
    try {
      const nextEntries = await window.api.browser.sitePermissionsList({
        profileId: requestedProfileId
      })
      if (
        mountedRef.current &&
        requestSeq === requestSeqRef.current &&
        activeProfileIdRef.current === requestedProfileId
      ) {
        setLoaded({ profileId: requestedProfileId, entries: nextEntries })
        setLoadError(null)
      }
    } catch (err) {
      console.error('[browser-site-permissions] sitePermissionsList failed', err)
      if (
        mountedRef.current &&
        requestSeq === requestSeqRef.current &&
        activeProfileIdRef.current === requestedProfileId
      ) {
        setLoadError(err)
      }
    } finally {
      if (mountedRef.current && requestSeq === requestSeqRef.current) {
        setRetrying(false)
      }
    }
  }, [mountedRef, profileId])

  useEffect(() => {
    const requestedProfileId = profileId
    const requestSeq = ++requestSeqRef.current
    setLoadError(null)
    setRetrying(false)
    void window.api.browser
      .sitePermissionsList({ profileId: requestedProfileId })
      .then((nextEntries) => {
        if (
          mountedRef.current &&
          requestSeq === requestSeqRef.current &&
          activeProfileIdRef.current === requestedProfileId
        ) {
          setLoaded({ profileId: requestedProfileId, entries: nextEntries })
          setLoadError(null)
        }
      })
      .catch((err) => {
        console.error('[browser-site-permissions] sitePermissionsList failed', err)
        if (
          mountedRef.current &&
          requestSeq === requestSeqRef.current &&
          activeProfileIdRef.current === requestedProfileId
        ) {
          setLoadError(err)
        }
      })
  }, [mountedRef, profileId])

  const changeDecision = (origin: string, permission: BrowserSitePermissionKey, value: string) => {
    const writtenProfileId = profileId
    void window.api.browser
      .sitePermissionsSet({
        profileId: writtenProfileId,
        origin,
        permission,
        decision: isBrowserSitePermissionDecision(value) ? value : null
      })
      .then((nextEntries) =>
        // Late writes must not replace the newly selected profile’s rows.
        setLoaded((current) =>
          current?.profileId === writtenProfileId
            ? { profileId: writtenProfileId, entries: nextEntries }
            : current
        )
      )
      .catch(() => {})
  }

  return (
    <SearchableSetting id="browser-site-permissions" {...searchEntry} className="space-y-3 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <Label>{searchEntry.title}</Label>
          <p className="text-xs text-muted-foreground">{searchEntry.description}</p>
        </div>
        {profiles.length > 1 ? (
          <Select value={profileId} onValueChange={setSelectedProfileId}>
            <SelectTrigger
              size="sm"
              className="max-w-48 shrink-0"
              aria-label={t('settings.browser.sitePermissions.profile', 'Browser profile')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {profiles.map((profile) => (
                <SelectItem key={profile.id} value={profile.id}>
                  {translateBrowserSessionProfileLabel(profile.label, profile.id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      {entries === null && loadError === null ? (
        <div
          className="space-y-2 py-1"
          role="status"
          aria-busy="true"
          aria-label={searchEntry.title}
        >
          <Skeleton shape="control" className="h-9 w-full" />
          <Skeleton shape="control" className="h-9 w-4/5" />
        </div>
      ) : loadError !== null && entries === null ? (
        <EmptyState
          size="card"
          kind="failed"
          picture={<DuotoneAlertTriangle size={22} />}
          title={t('settings.browser.sitePermissions.loadFailed', 'Couldn’t load site permissions')}
          primaryAction={{
            label: t('settings.browser.sitePermissions.tryAgain', 'Try again'),
            retry: true,
            busy: retrying,
            onClick: () => void retryLoad()
          }}
        />
      ) : entries?.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.browser.sitePermissions.empty',
            'No sites have been allowed or blocked yet.'
          )}
        </p>
      ) : null}
      {entries && entries.length > 0 ? (
        <div className="divide-y divide-settings-divider border-t border-settings-divider">
          {entries.map((entry) => (
            <div key={entry.origin} className="py-1">
              <p className="truncate pt-2 text-sm font-medium" title={entry.origin}>
                {browserSitePermissionSiteName(entry.origin, t)}
              </p>
              {sitePermissionRows(entry, t).map(({ permission, label, canBlock }) => (
                <SitePermissionRow
                  key={permission}
                  entry={entry}
                  permission={permission}
                  label={label}
                  canBlock={canBlock}
                  onChange={(changed, value) => changeDecision(entry.origin, changed, value)}
                />
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </SearchableSetting>
  )
}
