import {
  EditorialProfileDossier,
  type EditorialProfileDossierProps
} from './EditorialProfileDossier'

export type KnotportProfileCardProps = EditorialProfileDossierProps

/** Quiet editorial profile dossier surface shared across My Card, Settings, and Contacts. */
export function KnotportProfileCard(props: KnotportProfileCardProps): React.JSX.Element {
  return <EditorialProfileDossier {...props} />
}
