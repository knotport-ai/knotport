// The Human Inspection Lens: hard facts read from the machine envelope (risk tier and declared
// access, kinds, I/O, operations, digest) drawn by KpUi in their own card, apart from the optional
// title and summary, which are marked as derived or as the publisher's own words.
import { useMemo, useState } from 'react'
import type { ArtifactEnvelope } from '../../../../../shared/network/artifact-envelope'
import type { ArtifactIoFormats } from '../../../../../shared/network/artifact-lens-facts'
import { artifactLensKpUiSource } from '../../../../../shared/network/artifact-lens-kpui'
import { KpUiMessageState } from '../../../../../shared/kp-ui/kp-ui-state'
import { KpUiBlockView } from '../../native-chat/kp-ui/KpUiBlockView'
import { useArtifactLensWords } from './use-artifact-lens-words'

export function ArtifactLensView({
  envelope,
  digest,
  formats,
  visibility,
  terms
}: {
  envelope: ArtifactEnvelope
  digest?: string | null
  formats?: ArtifactIoFormats
  visibility?: string | null
  terms?: string | null
}): React.JSX.Element {
  const words = useArtifactLensWords()
  const [message] = useState(() => ({ state: new KpUiMessageState(), blockLines: [] }))
  const source = useMemo(
    () => artifactLensKpUiSource(envelope, { digest, words, formats, visibility, terms }),
    [envelope, digest, words, formats, visibility, terms]
  )
  return (
    <div data-artifact-lens="" className="min-w-0">
      <KpUiBlockView key={source} index={0} source={source} settled message={message} />
    </div>
  )
}
