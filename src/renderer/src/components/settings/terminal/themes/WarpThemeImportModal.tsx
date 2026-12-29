import { FileUp, FolderOpen, Loader2 } from 'lucide-react'
import type { WarpThemeImportPreviewTheme } from '../../../../../../shared/terminal-themes/terminal-custom-themes'
import { Button } from '../../../ui/button'
import { EmptyState, EmptyStateRetryButton } from '@/components/ui/EmptyState'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../../ui/dialog'
import { ScrollArea } from '../../../ui/scroll-area'
import { Skeleton, SkeletonLine } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import type { UseWarpThemeImportReturn } from './useWarpThemeImport'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { visibleWithOverflow } from '../../../../../../shared/list-overflow'

const SKIPPED_FILES_SHOWN = 8

type WarpThemeImportModalProps = Pick<
  UseWarpThemeImportReturn,
  | 'open'
  | 'mode'
  | 'preview'
  | 'loading'
  | 'desktopOnly'
  | 'applyError'
  | 'previewFailed'
  | 'selectedThemeIds'
  | 'handlePreviewSource'
  | 'handleRetryPreview'
  | 'retrySource'
  | 'handleToggleTheme'
  | 'handleToggleAll'
  | 'handleApply'
  | 'handleOpenChange'
>

function ThemeSwatches({ theme }: { theme: WarpThemeImportPreviewTheme }): React.JSX.Element {
  const colors = [
    theme.terminal.black,
    theme.terminal.red,
    theme.terminal.green,
    theme.terminal.yellow,
    theme.terminal.blue,
    theme.terminal.magenta,
    theme.terminal.cyan,
    theme.terminal.white
  ]
  return (
    <span className="flex shrink-0 overflow-hidden rounded-sm border border-border/60">
      {colors.map((color, index) => (
        <span
          key={index}
          className="h-3 w-2.5"
          style={{ backgroundColor: color ?? 'transparent' }}
        />
      ))}
    </span>
  )
}

const THEME_PLACES = [128, 160, 112, 144, 120]

/** A theme still being read, in a list row's own frame. */
function ThemeRowSkeleton({ width }: { width: number }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <Skeleton className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="text-sm">
          <SkeletonLine width={width} />
        </div>
        <div className="text-xs">
          <SkeletonLine width={64} />
        </div>
      </div>
      <Skeleton className="h-3 w-20 shrink-0" />
    </div>
  )
}

export function WarpThemeImportModal({
  open,
  mode,
  preview,
  loading,
  desktopOnly,
  applyError,
  previewFailed,
  selectedThemeIds,
  handlePreviewSource,
  handleRetryPreview,
  retrySource,
  handleToggleTheme,
  handleToggleAll,
  handleApply,
  handleOpenChange
}: WarpThemeImportModalProps): React.JSX.Element {
  const t = useTranslate()
  const themes = preview?.themes ?? []
  const allSelected = themes.length > 0 && themes.every((theme) => selectedThemeIds.has(theme.id))
  const selectedCount = selectedThemeIds.size
  const skippedCount = preview?.skippedFiles.length ?? 0
  const skippedListed = visibleWithOverflow(preview?.skippedFiles ?? [], SKIPPED_FILES_SHOWN)
  // While a failed pick offers Try again, that reopens its picker: its Choose button keeps its place unseen.
  const pickerRetried = !loading && preview?.found === false && preview.error ? retrySource : null

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent steadyTop className="max-w-2xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm">
            {mode === 'yaml'
              ? t('auto.components.settings.WarpThemeImportModal.yaml_title', 'Import theme YAML')
              : t('auto.components.settings.WarpThemeImportModal.title', 'Import from Warp')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {mode === 'yaml'
              ? t(
                  'auto.components.settings.WarpThemeImportModal.yaml_description',
                  'Import theme YAML files (Warp format) as Knotport terminal themes.'
                )
              : t(
                  'auto.components.settings.WarpThemeImportModal.description',
                  'Import Warp themes as Knotport terminal themes.'
                )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {!desktopOnly ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className={pickerRetried === 'chooseFile' ? 'invisible contents' : 'contents'}>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={loading}
                  onClick={() => void handlePreviewSource({ kind: 'chooseFile' })}
                >
                  <FileUp className="size-4" />
                  {t('auto.components.settings.WarpThemeImportModal.77f3e3d390', 'Choose file')}
                </Button>
              </span>
              <span
                className={pickerRetried === 'chooseFolder' ? 'invisible contents' : 'contents'}
              >
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={loading}
                  onClick={() => void handlePreviewSource({ kind: 'chooseFolder' })}
                >
                  <FolderOpen className="size-4" />
                  {t('auto.components.settings.WarpThemeImportModal.00aaf588da', 'Choose folder')}
                </Button>
              </span>
            </div>
          ) : null}

          {/* Reading themes already takes the list's place, so the dialog doesn't grow around it. */}
          {loading || preview?.found ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                {loading ? (
                  <span role="status" className="flex items-center gap-2">
                    <Loader2 className="size-4 animate-spin" />
                    {t(
                      'auto.components.settings.WarpThemeImportModal.loading',
                      'Loading Warp themes...'
                    )}
                  </span>
                ) : null}
                {!loading && preview?.found && previewFailed ? (
                  // The themes its source gave before stay; this line says the read again failed.
                  <span className="flex items-center gap-2">
                    <span role="status">
                      {t('emptyState.settings.warpThemesLoadFailed', 'Couldn’t load Warp themes')}
                    </span>
                    <EmptyStateRetryButton
                      variant="link-quiet"
                      size="inlineText"
                      onClick={() => void handleRetryPreview()}
                    />
                  </span>
                ) : null}
                {!loading && preview?.found ? (
                  <>
                    <span className={previewFailed ? 'hidden' : undefined}>
                      {t(
                        'auto.components.settings.WarpThemeImportModal.found_theme',
                        'Found {{value0}} themes',
                        {
                          value0: preview.themes.length,
                          count: preview.themes.length,
                          defaultValue_one: 'Found {{value0}} theme'
                        }
                      )}
                      {preview.sourceLabel
                        ? t(
                            'auto.components.settings.WarpThemeImportModal.found_in_source',
                            ' in {{value0}}',
                            { value0: preview.sourceLabel }
                          )
                        : ''}
                    </span>
                    <button
                      type="button"
                      className="text-xs font-medium text-foreground hover:underline"
                      onClick={() => handleToggleAll(!allSelected)}
                    >
                      {allSelected
                        ? t('auto.components.settings.WarpThemeImportModal.clear_all', 'Clear all')
                        : t(
                            'auto.components.settings.WarpThemeImportModal.select_all',
                            'Select all'
                          )}
                    </button>
                  </>
                ) : null}
              </div>

              <div className="rounded-lg border border-border/50">
                <ScrollArea className="h-72">
                  <div className="space-y-1 p-2">
                    {loading
                      ? THEME_PLACES.map((width) => <ThemeRowSkeleton key={width} width={width} />)
                      : null}
                    {(loading ? [] : themes).map((theme) => {
                      const selected = selectedThemeIds.has(theme.id)
                      return (
                        <button
                          type="button"
                          key={theme.id}
                          aria-pressed={selected}
                          onClick={() => handleToggleTheme(theme.id)}
                          className={cn(
                            'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left transition-colors',
                            selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent'
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={cn(
                              'flex size-4 shrink-0 items-center justify-center rounded-sm border text-[10px] leading-none',
                              selected
                                ? 'border-accent-foreground bg-accent-foreground text-accent'
                                : 'border-border bg-background'
                            )}
                          >
                            {selected ? '✓' : null}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-sm font-medium">{theme.name}</span>
                              {theme.mode !== 'unknown' ? (
                                <StatusBadge variant="tag">{theme.mode}</StatusBadge>
                              ) : null}
                            </div>
                            {theme.unsupportedFeatures?.length ? (
                              <p className="truncate text-xs text-muted-foreground">
                                {theme.unsupportedFeatures.join(', ')}
                              </p>
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                {t(
                                  'auto.components.settings.WarpThemeImportModal.colors_only',
                                  'Colors only'
                                )}
                              </p>
                            )}
                          </div>
                          <ThemeSwatches theme={theme} />
                        </button>
                      )
                    })}
                  </div>
                </ScrollArea>
              </div>
            </div>
          ) : preview == null ? null : preview.error ? (
            (() => {
              const failure = describeLoadFailure(
                preview.error,
                t('emptyState.settings.warpThemesNoun', 'Warp themes'),
                t,
                {
                  title: t('emptyState.settings.warpThemesLoadFailed', 'Couldn’t load Warp themes')
                }
              )
              return (
                <EmptyState
                  size="card"
                  kind={failure.kind}
                  title={failure.title}
                  description={failure.description}
                  details={failure.details}
                  // Reads the same place again, opening its picker again for a chosen file or folder.
                  primaryAction={{
                    retry: true,
                    busy: loading,
                    onClick: () => void handleRetryPreview()
                  }}
                />
              )
            })()
          ) : (
            <div className="space-y-2 text-xs text-muted-foreground">
              <p>
                {mode === 'yaml'
                  ? t(
                      'auto.components.settings.WarpThemeImportModal.yaml_no_themes_found',
                      'No themes found in the selected files.'
                    )
                  : t(
                      'auto.components.settings.WarpThemeImportModal.no_themes_found',
                      'No custom Warp themes found.'
                    )}
              </p>
              {mode !== 'yaml' ? (
                <p>
                  {t(
                    'auto.components.settings.WarpThemeImportModal.builtin_themes_hint',
                    "Warp's preloaded themes are part of the Warp app and can't be read from disk. Knotport already includes most of them, like Dracula, Gruvbox, Solarized, and Tokyo Night."
                  )}
                </p>
              ) : null}
              {mode !== 'yaml' ? (
                <p>
                  {t(
                    'auto.components.settings.WarpThemeImportModal.custom_theme_yaml_hint',
                    "Custom and community themes need to exist as YAML files in a Warp themes folder before auto-import can find them. If you cloned Warp's public themes repo, use Choose Folder to import that checkout."
                  )}
                </p>
              ) : null}
              {!desktopOnly ? (
                <p>
                  {t(
                    'auto.components.settings.WarpThemeImportModal.choose_manually',
                    'Choose a theme YAML file or folder to import manually.'
                  )}
                </p>
              ) : null}
            </div>
          )}

          {!loading && preview && skippedCount > 0 ? (
            <div className="rounded-lg border border-border/50 p-3">
              <p className="mb-2 text-xs font-medium">
                {t('auto.components.settings.WarpThemeImportModal.skipped_files', 'Skipped files')}
              </p>
              <ul className="scrollbar-sleek max-h-24 space-y-1 overflow-auto text-xs text-muted-foreground">
                {skippedListed.visible.map((file) => (
                  <li key={`${file.label}:${file.reason}`} className="flex gap-2">
                    <span className="shrink-0 font-medium text-foreground/80">{file.label}</span>
                    <span>{file.reason}</span>
                  </li>
                ))}
                {skippedListed.hiddenCount > 0 ? (
                  <li>
                    {t(
                      'auto.components.settings.WarpThemeImportModal.more_skipped_files',
                      '{{value0}} more skipped files.',
                      { value0: skippedListed.hiddenCount }
                    )}
                  </li>
                ) : null}
              </ul>
            </div>
          ) : null}

          {applyError ? <p className="text-xs text-destructive">{applyError}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t('auto.components.settings.WarpThemeImportModal.cancel', 'Cancel')}
          </Button>
          <Button
            disabled={!preview?.found || selectedCount === 0 || loading}
            onClick={() => void handleApply()}
          >
            {selectedCount > 0
              ? t(
                  'auto.components.settings.WarpThemeImportModal.import_theme',
                  'Import {{value0}} Themes',
                  {
                    value0: selectedCount,
                    count: selectedCount,
                    defaultValue_one: 'Import {{value0}} Theme'
                  }
                )
              : t('auto.components.settings.WarpThemeImportModal.1bceb1553d', 'Import themes')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
