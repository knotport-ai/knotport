import {
  EditorialProfileDossier,
  type EditorialProfileDossierProps
} from '@/components/knotport-profiles/EditorialProfileDossier'
import { cn } from '@/lib/class-names'

export type LocalProfileCardPreviewProps = EditorialProfileDossierProps & {
  framed?: boolean
}

export function LocalProfileCardPreview({
  framed = false,
  className,
  ...props
}: LocalProfileCardPreviewProps): React.JSX.Element {
  return (
    <div
      data-profile-card-preview=""
      data-profile-card-framed={framed ? 'true' : 'false'}
      className={cn(framed && 'overflow-hidden rounded-settings-group bg-surface-inner', className)}
    >
      <EditorialProfileDossier {...props} />
    </div>
  )
}
