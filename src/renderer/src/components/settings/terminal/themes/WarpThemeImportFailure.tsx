import { EmptyState } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type { WarpThemeImportSource } from '../../../../../../shared/terminal-themes/terminal-custom-themes'

/**
 * A failed read, in the place the theme list takes while it is read and once it is shown, so the dialog
 * keeps its size. A failed search for Warp's themes offers Try again; a chosen file or folder is chosen
 * again with its own button above, which is what trying it again means, and the card says so.
 */
export function ThemeImportFailure({
  error,
  source,
  onRetry
}: {
  error: string
  /** What was read: Warp's own themes, or a file or folder chosen for the import. */
  source: WarpThemeImportSource['kind']
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const chooseAgain =
    source === 'chooseFile'
      ? t('emptyState.settings.chooseFileAgain', 'Nothing was lost. Choose the file again.')
      : source === 'chooseFolder'
        ? t('emptyState.settings.chooseFolderAgain', 'Nothing was lost. Choose the folder again.')
        : undefined
  const failure = describeLoadFailure(
    error,
    t('emptyState.settings.warpThemesNoun', 'Warp themes'),
    t,
    {
      title: t('emptyState.settings.warpThemesLoadFailed', 'Couldn’t load Warp themes'),
      ...(chooseAgain ? { genericDescription: chooseAgain } : {})
    }
  )
  return (
    <div className="grid">
      {/* The list's line and its framed list, unseen: the list's height and its frame's two 1px edges. */}
      <div aria-hidden inert className="invisible col-start-1 row-start-1 space-y-3">
        <p className="text-xs">{'\u00a0'}</p>
        <div className="box-content h-72 py-px" />
      </div>
      <div className="col-start-1 row-start-1 self-center">
        <EmptyState
          size="card"
          kind={failure.kind}
          title={failure.title}
          description={failure.description}
          details={failure.details}
          primaryAction={source === 'auto' ? { retry: true, onClick: onRetry } : undefined}
        />
      </div>
    </div>
  )
}
