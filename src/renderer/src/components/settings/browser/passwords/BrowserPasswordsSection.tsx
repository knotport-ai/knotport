import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { DuotoneKeyRound } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import type {
  BrowserPasswordEntrySummary,
  BrowserPasswordImportResult,
  BrowserPasswordsStatus
} from '../../../../../../shared/browser/passwords/browser-passwords-types'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { SettingsRow } from '../../form-controls/SettingsFormControls'
import { BrowserPasswordPreferences } from './BrowserPasswordPreferences'
import {
  BrowserPasswordEntryDialog,
  type BrowserPasswordEntryFormStart
} from './BrowserPasswordEntryDialog'
import {
  BrowserPasswordImportMenu,
  type BrowserPasswordImportSource
} from './BrowserPasswordImportMenu'
import { BrowserPasswordList } from './BrowserPasswordList'
import { BrowserPasswordNeverList } from './BrowserPasswordNeverList'
import { toastBrowserPasswordImportResult } from './browser-password-import-toast'
import { browserPasswordHostOf, getBrowserPasswordsSearchEntry } from './browser-passwords-copy'

type VaultView = {
  status: BrowserPasswordsStatus | null
  entries: BrowserPasswordEntrySummary[]
  neverOrigins: string[]
  loadedAt: number | null
}

// Below this many logins every row fits on screen, so a search field is noise.
const SEARCH_THRESHOLD = 6

type BrowserPasswordsSectionProps = {
  browserProfileId: string
  profileLabel: string
  settings: Pick<
    GlobalSettings,
    'browserPasswordsOfferToSave' | 'browserPasswordsFillRequiresReauth'
  >
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

/** Saved logins for the profile picked under Session & Cookies, as Extensions does. */
export function BrowserPasswordsSection(props: BrowserPasswordsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const entry = getBrowserPasswordsSearchEntry(t)
  return (
    <SearchableSetting
      id="browser-passwords"
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
      className="space-y-3 py-3"
    >
      <BrowserPasswordsProfile key={props.browserProfileId} {...props} />
    </SearchableSetting>
  )
}

function BrowserPasswordsProfile({
  browserProfileId,
  profileLabel,
  settings,
  updateSettings
}: BrowserPasswordsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const api = window.api.browserPasswords
  const confirm = useConfirmationDialog()
  const [view, setView] = useState<VaultView>({
    status: null,
    entries: [],
    neverOrigins: [],
    loadedAt: null
  })
  const [loadError, setLoadError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<BrowserPasswordEntryFormStart | null>(null)
  const editRequest = useRef(0)
  const mountedRef = useMountedRef()

  // Why no `finally`: React Compiler skips a component that has one, and this read must stay
  // memoized, since `window.api` can hand out a new object on every render.
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [status, entries, neverOrigins] = await Promise.all([
        api.getStatus({ browserProfileId }),
        api.list({ browserProfileId }),
        api.listNever({ browserProfileId })
      ])
      if (mountedRef.current) {
        setView({
          status,
          entries: entries ?? [],
          neverOrigins: neverOrigins ?? [],
          loadedAt: Date.now()
        })
        setLoadError(null)
        setLoading(false)
      }
    } catch (error) {
      if (mountedRef.current) {
        setLoadError(error)
        setLoading(false)
      }
    }
  }, [api, browserProfileId, mountedRef])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const visibleEntries = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return needle
      ? view.entries.filter(
          (item) =>
            item.origin.toLowerCase().includes(needle) ||
            item.username.toLowerCase().includes(needle)
        )
      : view.entries
  }, [view.entries, query])

  const runImport = async (run: () => Promise<BrowserPasswordImportResult>): Promise<void> => {
    toastBrowserPasswordImportResult(await run())
    await refresh()
  }
  const importCsv = (): void => void runImport(() => api.importCsv({ browserProfileId }))
  const importBrowser = (source: BrowserPasswordImportSource): void =>
    void runImport(() => api.importFromBrowser({ browserProfileId, ...source }))

  const authFailed = (): void => {
    toast.error(t('settings.browser.passwords.authFailed', 'Could not confirm it was you'))
  }

  const openAdd = (): void => {
    editRequest.current += 1
    setForm({ mode: 'add' })
  }

  // Why Touch ID before the dialog opens: the edit form shows the saved password.
  const edit = async (item: BrowserPasswordEntrySummary): Promise<void> => {
    const request = ++editRequest.current
    const details = await api.getEntryDetails({ browserProfileId, entryId: item.id })
    if (request !== editRequest.current) {
      return
    }
    if (!details.ok) {
      if (details.reason === 'auth-failed') {
        authFailed()
      }
      return
    }
    setForm({
      mode: 'edit',
      entryId: item.id,
      site: browserPasswordHostOf(item.origin),
      username: item.username,
      password: details.password,
      note: details.note
    })
  }

  const copy = async (item: BrowserPasswordEntrySummary): Promise<void> => {
    const result = await api.copyPassword({ browserProfileId, entryId: item.id })
    if (result.ok) {
      toast.success(
        t(
          'settings.browser.passwords.copied',
          'Password copied. Knotport clears it from the clipboard in 2 minutes.'
        )
      )
    } else if (result.reason === 'auth-failed') {
      authFailed()
    }
  }

  const remove = async (item: BrowserPasswordEntrySummary): Promise<void> => {
    const confirmed = await confirm({
      title: t('common.delete', 'Delete'),
      description: [
        browserPasswordHostOf(item.origin),
        item.username || t('settings.browser.passwords.noUsername', '(no username)'),
        t(
          'settings.browser.passwords.deleteConfirmDescription',
          'Knotport won’t fill it anymore. This can’t be undone.'
        )
      ].join('\n'),
      confirmLabel: t('settings.browser.passwords.deleteConfirm', 'Delete'),
      confirmVariant: 'destructive'
    })
    if (confirmed && (await api.deleteEntry({ browserProfileId, entryId: item.id }))) {
      await refresh()
    }
  }

  const removeNever = async (origin: string): Promise<void> => {
    if (await api.removeNever({ browserProfileId, origin })) {
      await refresh()
    }
  }

  const deleteAll = async (): Promise<void> => {
    const confirmed = await confirm({
      title: t('common.delete', 'Delete'),
      description: t(
        'settings.browser.passwords.deleteAllConfirmDescription',
        'All saved passwords, notes, and never-save sites in the {{profile}} profile will be permanently deleted. This can’t be undone.',
        { profile: profileLabel }
      ),
      confirmLabel: t('common.delete', 'Delete'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    const result = await api.deleteAll({ browserProfileId })
    if (result.ok) {
      toast.success(t('settings.browser.passwords.deletedAll', 'Password data deleted'))
      await refresh()
    } else if (result.reason === 'auth-failed') {
      authFailed()
    } else {
      toast.error(t('settings.browser.passwords.deleteAllFailed', 'Could not delete password data'))
    }
  }

  // A host without the saved-password service answers without availability; stay idle rather than crash Settings.
  const availability = view.status?.availability
  const unavailableReason = availability && !availability.available ? availability.reason : null
  const ready =
    view.loadedAt !== null && !unavailableReason && (view.status === null || Boolean(availability))
  const actionsDisabled = !ready || view.status === null

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label>{getBrowserPasswordsSearchEntry(t).title}</Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.browser.passwords.profileDescription',
              'Saved logins for the {{profile}} profile. Knotport fills one only when you pick it under a sign-in field.',
              { profile: profileLabel }
            )}{' '}
            {t(
              'settings.browser.passwords.empty',
              'Knotport offers to save a login after you sign in. You can also bring them from another browser or a CSV file.'
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <BrowserPasswordImportMenu
            disabled={actionsDisabled}
            onImportCsv={importCsv}
            onImportBrowser={importBrowser}
          />
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={actionsDisabled}
            onClick={openAdd}
          >
            <Plus />
            {t('settings.browser.passwords.add', 'Add')}
          </Button>
        </div>
      </div>

      {unavailableReason ? (
        <div>
          <p className="text-sm text-destructive">
            {t(
              'settings.browser.passwords.unavailableTitle',
              'Saved passwords are off on this computer'
            )}
          </p>
          <p className="text-xs text-muted-foreground">{unavailableReason}</p>
        </div>
      ) : null}

      <BrowserPasswordPreferences
        settings={settings}
        updateSettings={updateSettings}
        reauthMethod={view.status?.reauthMethod ?? null}
      />

      {view.loadedAt === null && loadError ? (
        (() => {
          const failure = describeLoadFailure(
            loadError,
            t('emptyState.settings.savedPasswordsNoun', 'saved passwords'),
            t,
            {
              title: t(
                'emptyState.settings.savedPasswordsLoadFailed',
                'Couldn’t load saved passwords'
              )
            }
          )
          return (
            <EmptyState
              size="row"
              kind={failure.kind}
              title={failure.title}
              description={failure.description}
              details={failure.details}
              primaryAction={{ retry: true, busy: loading, onClick: () => void refresh() }}
            />
          )
        })()
      ) : view.loadedAt === null && !unavailableReason ? (
        <div
          role="status"
          aria-label={t('emptyState.settings.loadingSavedPasswords', 'Loading saved passwords')}
          className="space-y-2 py-1"
        >
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : null}

      {ready && view.entries.length === 0 ? (
        <EmptyState
          size="card"
          kind="first-use"
          picture={<DuotoneKeyRound size={22} />}
          title={t('settings.browser.passwords.emptyTitle', 'No saved passwords yet')}
        />
      ) : null}

      {ready && view.entries.length > 0 ? (
        <div className="space-y-2">
          {view.entries.length > SEARCH_THRESHOLD ? (
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('settings.browser.passwords.search', 'Search {{count}} passwords', {
                count: view.entries.length
              })}
              aria-label={t('settings.browser.passwords.searchLabel', 'Search passwords')}
              density="compact"
            />
          ) : null}
          {visibleEntries.length > 0 ? (
            <BrowserPasswordList
              entries={visibleEntries}
              now={view.loadedAt ?? 0}
              actions={{
                onCopy: (item) => void copy(item),
                onEdit: (item) => void edit(item),
                onDelete: (item) => void remove(item)
              }}
            />
          ) : (
            <p className="py-4 text-center text-xs text-muted-foreground">
              {t('settings.browser.passwords.noMatches', 'No saved passwords match.')}
            </p>
          )}
        </div>
      ) : null}

      {ready ? (
        <BrowserPasswordNeverList
          origins={view.neverOrigins}
          onRemove={(origin) => void removeNever(origin)}
        />
      ) : null}

      {ready ? (
        <SettingsRow
          className="border-t border-border/50"
          label={t('settings.browser.passwords.deleteAllTitle', 'Delete all password data')}
          description={t(
            'settings.browser.passwords.deleteAllDescription',
            'Every saved password, note and never-save site in the {{profile}} profile.',
            { profile: profileLabel }
          )}
          control={
            <Button type="button" variant="destructive" size="xs" onClick={() => void deleteAll()}>
              {t('settings.browser.passwords.deleteAllAction', 'Delete…')}
            </Button>
          }
        />
      ) : null}

      <BrowserPasswordEntryDialog
        browserProfileId={browserProfileId}
        start={form}
        onDone={(saved) => {
          setForm(null)
          if (saved) {
            void refresh()
          }
        }}
      />
    </>
  )
}
