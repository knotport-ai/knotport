// The hosted-listing form's header, with the way back to publishing a machine artifact.
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

export function PublishListingHeader({
  isEditing,
  onUseArtifact
}: {
  isEditing: boolean
  onUseArtifact?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="shrink-0 px-5 pt-5 pb-3">
      <DialogHeader>
        <DialogTitle>
          {isEditing
            ? t('ucp.publish.editTitle', 'Edit published resource')
            : t('ucp.publish.title', 'Publish to Knotport Network')}
        </DialogTitle>
        <DialogDescription>
          {t(
            'ucp.publish.description',
            'Publish read-only content or a live service with a canonical Knotport Network address.'
          )}
          {onUseArtifact ? (
            <>
              {' '}
              <button
                type="button"
                onClick={onUseArtifact}
                className="font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t('ucp.artifact.useArtifact', 'Publish a file, folder or manifest as an artifact')}
              </button>
            </>
          ) : null}
        </DialogDescription>
      </DialogHeader>
    </div>
  )
}
