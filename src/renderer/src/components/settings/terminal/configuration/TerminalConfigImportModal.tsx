import { FileUp } from 'lucide-react'
import type {
  TerminalConfigImportFormat,
  TerminalConfigImportPreview,
  TerminalConfigImportSource
} from '../../../../../../shared/terminal/appearance/terminal-config-import-preview'
import { Button } from '../../../ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { SETTING_LABELS } from '../../search/setting-labels'
import { normalizeTerminalCustomThemes } from '../../../../../../shared/terminal-themes/terminal-custom-themes'
import { translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'

type TerminalConfigImportModalProps = {
  format: TerminalConfigImportFormat
  open: boolean
  onOpenChange: (open: boolean) => void
  preview: TerminalConfigImportPreview | null
  loading: boolean
  choosingFile?: boolean
  onApply: () => void | Promise<void>
  onChooseFile: () => void | Promise<void>
  onRetryPreview?: () => void | Promise<void>
  /** Where the failure showing came from: only a failed search for the config offers Try again. */
  retrySource?: TerminalConfigImportSource['kind']
  applied?: boolean
  applyError?: string | null
}

function formatDiffValue(value: unknown, t: Translate = translate): string {
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
    return entries.length === 0
      ? t('auto.components.settings.GhosttyImportModal.cleared', 'Cleared')
      : entries.map(([k, v]) => `${k}: ${String(v)}`).join(', ')
  }
  return String(value)
}

// Theme selections are opaque IDs, so show the theme names the import resolved instead.
function formatPreviewEntry(
  preview: TerminalConfigImportPreview,
  key: string,
  value: unknown,
  t?: Translate
): string {
  const themeNames = preview.terminalThemes ?? {}
  if (key === 'terminalThemeDark' && themeNames.dark) {
    return themeNames.dark
  }
  if (key === 'terminalThemeLight' && themeNames.light) {
    return themeNames.light
  }
  if (key === 'terminalCustomThemes') {
    const names = new Set([themeNames.dark, themeNames.light])
    return normalizeTerminalCustomThemes(value)
      .filter((theme) => theme.source === 'ghostty' && names.has(theme.name))
      .map((theme) => theme.name)
      .join(', ')
  }
  return formatDiffValue(value, t)
}

// Static branches keep every string visible to localization extraction.
function importCopy(
  format: TerminalConfigImportFormat,
  t: Translate = translate
): {
  title: string
  description: string
  notFound: string
} {
  if (format === 'kitty') {
    return {
      title: t(
        'auto.components.settings.TerminalConfigImportModal.kitty_title',
        'Import from Kitty'
      ),
      description: t(
        'auto.components.settings.TerminalConfigImportModal.kitty_description',
        'Review the settings that will be imported from your kitty.conf and the files it includes.'
      ),
      notFound: t(
        'auto.components.settings.TerminalConfigImportModal.kitty_not_found',
        'No kitty.conf found on this computer. Choose a config file to import one from another location.'
      )
    }
  }
  return {
    title: t('auto.components.settings.GhosttyImportModal.d2f33670a9', 'Import from Ghostty'),
    description: t(
      'auto.components.settings.GhosttyImportModal.2763b0c045',
      'Review the settings that will be imported from your Ghostty config.'
    ),
    notFound: t(
      'auto.components.settings.GhosttyImportModal.not_found_choose_file',
      'No Ghostty config found on this computer. Choose a config file to import one from another location.'
    )
  }
}

export function TerminalConfigImportModal({
  format,
  open,
  onOpenChange,
  preview,
  loading,
  choosingFile = false,
  onApply,
  onChooseFile,
  onRetryPreview,
  retrySource = 'auto',
  applied = false,
  applyError = null
}: TerminalConfigImportModalProps): React.JSX.Element {
  const t = useTranslate()
  const copy = importCopy(format, t)
  const hasChanges = preview?.found === true && Object.keys(preview.diff).length > 0
  const configPaths =
    preview?.configPaths ?? (preview?.configPath !== undefined ? [preview.configPath] : [])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100vh-3rem)] max-w-sm flex-col sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        {!applied ? (
          // A chosen file that failed is chosen again here, which is what trying it again means.
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={loading || choosingFile}
              onClick={() => void onChooseFile()}
            >
              <FileUp className="size-4" />
              {t('auto.components.settings.GhosttyImportModal.80e9b42a86', 'Choose config file')}
            </Button>
          </div>
        ) : null}

        {/* One height for reading, the preview and its result. Long previews (many unsupported keys) scroll
            here so the header and actions stay on screen. */}
        <div className="-mx-6 h-64 min-h-0 shrink overflow-y-auto px-6 scroll-stable scrollbar-sleek empty:hidden">
          {/* A failed choice gives way to the loading line while the next one is picked and read, so
              it never points at the button while that button is held; a dismissed picker brings it back. */}
          {loading || (choosingFile && preview?.error) ? (
            <p className="text-xs text-muted-foreground">
              {t('auto.components.settings.GhosttyImportModal.023a52c1f7', 'Loading preview…')}
            </p>
          ) : preview == null ? null : preview.found ? (
            <div className="space-y-3">
              {configPaths.length > 0 && !applied && (
                <p className="text-xs text-muted-foreground break-all">
                  {configPaths.length === 1
                    ? t('auto.components.settings.GhosttyImportModal.1f744a72f4', 'Config')
                    : t('auto.components.settings.GhosttyImportModal.273e7e81fe', 'Configs')}
                  : {configPaths.join(', ')}
                </p>
              )}
              {applied ? (
                <div>
                  <p className="text-xs font-medium text-green-600 mb-1">
                    {t('auto.components.settings.GhosttyImportModal.4466f4cdaa', 'Import complete')}
                  </p>
                  <ul className="text-xs space-y-1">
                    {Object.entries(preview.diff).map(([key, value]) => (
                      <li key={key} className="flex justify-between gap-2">
                        <span className="text-muted-foreground">{SETTING_LABELS[key] ?? key}</span>
                        <span className="font-mono">
                          {formatPreviewEntry(preview, key, value, t)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : hasChanges ? (
                <div>
                  <p className="text-xs font-medium mb-1">
                    {t(
                      'auto.components.settings.GhosttyImportModal.a4c5dec640',
                      'Settings to update'
                    )}
                  </p>
                  <ul className="text-xs space-y-1">
                    {Object.entries(preview.diff).map(([key, value]) => (
                      <li key={key} className="flex justify-between gap-2">
                        <span className="text-muted-foreground">{SETTING_LABELS[key] ?? key}</span>
                        <span className="font-mono">
                          {formatPreviewEntry(preview, key, value, t)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.GhosttyImportModal.674b5ccd6b',
                    'No new settings to import — your current settings already match.'
                  )}
                </p>
              )}

              {!applied && applyError
                ? (() => {
                    const failure = describeLoadFailure(
                      applyError,
                      t('emptyState.settings.settingsNoun', 'settings'),
                      t,
                      {
                        title: t(
                          'emptyState.settings.importSettingsFailed',
                          'Couldn’t import settings'
                        ),
                        preserveTitle: true
                      }
                    )
                    // Apply changes below tries again, so the row offers no second way.
                    return (
                      <EmptyState
                        size="row"
                        kind={failure.kind}
                        title={failure.title}
                        description={failure.description}
                        details={failure.details}
                      />
                    )
                  })()
                : null}

              {!applied && preview.unsupportedKeys.length > 0 && (
                <div>
                  <p className="text-xs font-medium mb-1">
                    {t(
                      'auto.components.settings.GhosttyImportModal.b58d4c9051',
                      'Unsupported keys'
                    )}
                  </p>
                  <ul className="text-xs space-y-1">
                    {preview.unsupportedKeys.map((key) => (
                      <li key={key} className="text-muted-foreground">
                        {key}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : preview.error ? (
            (() => {
              const failure = describeLoadFailure(
                preview.error,
                t('emptyState.settings.settingsNoun', 'settings'),
                t,
                {
                  title: t('emptyState.settings.importSettingsFailed', 'Couldn’t import settings'),
                  preserveTitle: true,
                  // A chosen file is tried again by choosing it again, with its button above.
                  ...(retrySource === 'chooseFile'
                    ? {
                        genericDescription: t(
                          'emptyState.settings.chooseFileAgain',
                          'Nothing was lost. Choose the file again.'
                        )
                      }
                    : {})
                }
              )
              return (
                <EmptyState
                  size="row"
                  kind={failure.kind}
                  title={failure.title}
                  // In this narrow dialog its lines break between words and sentences, not inside a
                  // word written without spaces; a word too long for the line still wraps.
                  description={<span className="break-keep">{failure.description}</span>}
                  details={failure.details}
                  // Only a failed search for the config offers Try again; a chosen file has its button.
                  primaryAction={
                    onRetryPreview && retrySource === 'auto'
                      ? {
                          retry: true,
                          busy: loading || choosingFile,
                          onClick: () => void onRetryPreview()
                        }
                      : undefined
                  }
                />
              )
            })()
          ) : (
            <p className="text-xs text-muted-foreground">{copy.notFound}</p>
          )}
        </div>

        <DialogFooter>
          {applied ? (
            <Button onClick={() => onOpenChange(false)}>
              {t('auto.components.settings.GhosttyImportModal.b7ddae600c', 'Done')}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t('auto.components.settings.GhosttyImportModal.f96688b6bc', 'Cancel')}
              </Button>
              {hasChanges && (
                <Button disabled={choosingFile} onClick={() => void onApply()}>
                  {t('auto.components.settings.GhosttyImportModal.9759d2dfa2', 'Apply changes')}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
