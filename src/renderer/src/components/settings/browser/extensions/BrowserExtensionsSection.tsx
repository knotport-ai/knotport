import { useEffect, useState } from 'react'
import { FolderOpen, Puzzle, RotateCw, Settings2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type {
  BrowserExtensionActionResult,
  BrowserExtensionListing,
  BrowserExtensionListResult
} from '../../../../../../shared/browser/extensions/browser-extension-types'
import { createAsyncCache, useCachedAsync } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { browserExtensionFailureMessage } from './browser-extension-failure-message'
import { Button } from '../../../ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { Label } from '../../../ui/label'
import { Skeleton, SkeletonLine, SkeletonText } from '../../../ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { useConfirmationDialog } from '../../../dismiss/confirmation/confirmation-dialog-context'
import { describeUnsupportedBrowserExtensionFeatures } from '../../../browser-pane/assemble-chrome/extensions/browser-extension-permission-messages'
import { browserExtensionRemovalDescription } from '../../../browser-pane/assemble-chrome/extensions/browser-extension-removal-description'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { useRememberedRowCount } from '../../section-layout/use-remembered-row-count'
import { Switch } from '@/components/ui/switch'
import { getBrowserExtensionsSearchEntry } from './browser-extensions-search'
import { BrowserExtensionsWebStoreInstall } from './BrowserExtensionsWebStoreInstall'
import { BrowserExtensionsRefreshNotice } from './BrowserExtensionsRefreshNotice'

type BrowserExtensionsSectionProps = {
  profileId: string
  profileLabel: string
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

const extensionLists = createAsyncCache<BrowserExtensionListResult>()

const LIST_CLASS = 'divide-y divide-settings-divider border-t border-settings-divider'
const ROW_CLASS = 'flex w-full items-center gap-3 py-2.5'

function ExtensionSkeletonRow({ index }: { index: number }): React.JSX.Element {
  return (
    <div className={ROW_CLASS}>
      <Skeleton className="size-6 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm">
          <SkeletonLine width={[128, 160, 112][index % 3]} />
        </div>
        <div className="text-2xs">
          <SkeletonLine width={144} />
        </div>
      </div>
      {/* The row is as tall as its Remove button. */}
      <span className="block h-8" />
    </div>
  )
}

function ExtensionRow({
  extension,
  busy,
  onToggle,
  onOpenOptions,
  onReload,
  onReviewUpdate,
  onRemove
}: {
  extension: BrowserExtensionListing
  busy: boolean
  onToggle: () => void
  onOpenOptions: () => void
  onReload: () => void
  onReviewUpdate: () => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const unsupported = describeUnsupportedBrowserExtensionFeatures(extension.permissions, t)
  const sourceLabel =
    extension.source === 'unpacked'
      ? t('settings.browser.extensions.sourceUnpacked', 'Unpacked')
      : t('settings.browser.extensions.sourceWebStore', 'Chrome Web Store')
  return (
    <div className={ROW_CLASS}>
      {extension.iconDataUrl ? (
        <img src={extension.iconDataUrl} alt="" className="size-6 shrink-0 rounded-sm" />
      ) : (
        <Puzzle className="size-6 shrink-0 text-muted-foreground" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{extension.name}</div>
        <p className="truncate text-2xs text-muted-foreground">
          {extension.version} · {sourceLabel}
        </p>
        {extension.heldUpdateVersion ? (
          <p className="text-2xs text-muted-foreground">
            {t(
              'settings.browser.extensions.heldUpdate',
              'Version {{version}} is waiting for more access.',
              { version: extension.heldUpdateVersion }
            )}
          </p>
        ) : null}
        {unsupported ? <p className="text-2xs text-muted-foreground">{unsupported}</p> : null}
        {extension.loadError
          ? (() => {
              const failure = describeLoadFailure(extension.loadError, extension.name, t, {
                title: t('emptyState.settings.extensionStartFailed', 'Couldn’t start {{name}}', {
                  name: extension.name
                }),
                preserveTitle: true
              })
              return (
                <EmptyState
                  size="row"
                  kind={failure.kind}
                  title={failure.title}
                  description={failure.description}
                  details={failure.details}
                  className="px-0 py-1"
                />
              )
            })()
          : null}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {extension.heldUpdateVersion ? (
          <Button variant="outline" size="xs" onClick={onReviewUpdate} disabled={busy}>
            {t('settings.browser.extensions.reviewAccess', 'Review access')}
          </Button>
        ) : null}
        {extension.hasOptionsPage && extension.enabled ? (
          <Button variant="ghost" size="xs" onClick={onOpenOptions} disabled={busy}>
            <Settings2 className="size-3" />
            {t('settings.browser.extensions.options', 'Options')}
          </Button>
        ) : null}
        <Switch
          checked={extension.enabled}
          disabled={busy}
          aria-label={t('settings.browser.extensions.toggleLabel', 'Turn {{name}} on or off', {
            name: extension.name
          })}
          onCheckedChange={onToggle}
        />
        {extension.source === 'unpacked' ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onReload}
                disabled={busy}
                aria-label={t('settings.browser.extensions.reload', 'Reload from folder')}
              >
                <RotateCw />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {t('settings.browser.extensions.reload', 'Reload from folder')}
            </TooltipContent>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onRemove}
              disabled={busy}
              aria-label={t('settings.browser.extensions.remove', 'Remove')}
            >
              <Trash2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('settings.browser.extensions.remove', 'Remove')}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

export function BrowserExtensionsSection({
  profileId,
  profileLabel,
  settings,
  updateSettings
}: BrowserExtensionsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const enabled = settings.browserExtensionsEnabled !== false
  const confirm = useConfirmationDialog()
  const entry = getBrowserExtensionsSearchEntry()
  const [revision, setRevision] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Why: the store page, the toolbar, updates and failed loads change the list outside Settings.
  useEffect(
    () => window.api.browser.onExtensionsChanged(() => setRevision((value) => value + 1)),
    []
  )

  const {
    data: result,
    loaded,
    loading,
    error
  } = useCachedAsync(
    extensionLists,
    { host: 'local', key: profileId },
    () => window.api.browser.extensionsList({ profileId }),
    { revision }
  )
  const active = result?.active === true
  const extensions = active ? result.extensions : []
  const rememberedRows =
    useRememberedRowCount('browser-extensions', loaded && active, extensions.length) ?? 0
  const emptyText = t(
    'settings.browser.extensions.empty',
    'No extensions installed. Add one from the Chrome Web Store above.'
  )

  const run = async (
    busyKey: string,
    action: () => Promise<BrowserExtensionActionResult>
  ): Promise<void> => {
    setBusyId(busyKey)
    try {
      const outcome = await action()
      if (!outcome.ok) {
        toast.error(browserExtensionFailureMessage(t, outcome))
      }
    } finally {
      setBusyId(null)
      setRevision((value) => value + 1)
    }
  }

  const loadUnpacked = async (): Promise<void> => {
    const directory = await window.api.shell.pickDirectory({})
    if (directory) {
      await run('load-unpacked', () =>
        window.api.browser.extensionsLoadUnpacked({ profileId, directory })
      )
    }
  }

  const remove = async (extension: BrowserExtensionListing): Promise<void> => {
    const confirmed = await confirm({
      title: t('settings.browser.extensions.removeTitle', 'Remove {{name}}?', {
        name: extension.name
      }),
      description: browserExtensionRemovalDescription(extension.source),
      confirmLabel: t('settings.browser.extensions.remove', 'Remove'),
      confirmVariant: 'destructive',
      surface: 'security'
    })
    if (confirmed) {
      await run(extension.id, () =>
        window.api.browser.extensionsRemove({ profileId, extensionId: extension.id })
      )
    }
  }

  return (
    <SearchableSetting
      id="browser-extensions"
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
      className="space-y-3 py-3"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label>{entry.title}</Label>
          <p className="text-xs text-muted-foreground">
            {t(
              'settings.browser.extensions.profileDescription',
              'Extensions turned on here run in tabs that use the {{profile}} profile.',
              { profile: profileLabel }
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {enabled ? (
            <Button
              variant="outline"
              size="xs"
              disabled={!active || busyId !== null}
              onClick={() => void loadUnpacked()}
            >
              <FolderOpen className="size-3" />
              {t('settings.browser.extensions.loadUnpacked', 'Load unpacked…')}
            </Button>
          ) : null}
          <Switch
            checked={enabled}
            aria-label={t(
              'settings.browser.extensions.enabledToggleLabel',
              'Turn browser extensions on or off'
            )}
            onCheckedChange={() => updateSettings({ browserExtensionsEnabled: !enabled })}
          />
        </div>
      </div>
      {enabled ? (
        <BrowserExtensionsWebStoreInstall
          profileId={profileId}
          disabled={!active || busyId !== null}
          onFinished={() => setRevision((value) => value + 1)}
        />
      ) : null}
      {/* A refused refresh keeps the last list, or its empty line, and says so once. */}
      <BrowserExtensionsRefreshNotice open={enabled && loaded && error !== null} />
      {enabled && (loading ? rememberedRows === 0 : active && extensions.length === 0) ? (
        <p className="text-xs text-muted-foreground">
          {loading ? <SkeletonText>{emptyText}</SkeletonText> : emptyText}
        </p>
      ) : null}
      {enabled && loading && rememberedRows > 0 ? (
        <div className={LIST_CLASS}>
          {Array.from({ length: rememberedRows }, (_, index) => (
            <ExtensionSkeletonRow key={index} index={index} />
          ))}
        </div>
      ) : null}
      {enabled && extensions.length > 0 ? (
        <div className={LIST_CLASS}>
          {extensions.map((extension) => (
            <ExtensionRow
              key={extension.id}
              extension={extension}
              busy={busyId !== null}
              onToggle={() =>
                void run(extension.id, () =>
                  window.api.browser.extensionsSetEnabled({
                    profileId,
                    extensionId: extension.id,
                    enabled: !extension.enabled
                  })
                )
              }
              onOpenOptions={() =>
                void run(extension.id, () =>
                  window.api.browser.extensionsOpenOptions({ profileId, extensionId: extension.id })
                )
              }
              onReload={() =>
                void run(extension.id, () =>
                  window.api.browser.extensionsReload({ profileId, extensionId: extension.id })
                )
              }
              onReviewUpdate={() =>
                void run(extension.id, () =>
                  window.api.browser.extensionsReviewUpdate({
                    profileId,
                    extensionId: extension.id
                  })
                )
              }
              onRemove={() => void remove(extension)}
            />
          ))}
        </div>
      ) : null}
    </SearchableSetting>
  )
}
