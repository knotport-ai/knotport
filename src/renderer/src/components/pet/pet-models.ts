import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'
import { translate } from '@/i18n/i18n'

const artwork = import.meta.glob<string>(
  '../../../../../resources/{claude,opencode,gremlin}.webp',
  {
    query: '?url',
    import: 'default',
    eager: true
  }
)

function petArtwork(name: string): string {
  return (
    artwork[`../../../../../resources/${name}.webp`] ?? generatedAvatar('gaze-3d', name, false).src
  )
}

export const DEFAULT_PET_ID = 'claude-the-mage'
export const OPENCODE_PET_ID = 'opencode-the-rogue'
export const GREMLIN_PET_ID = 'gremlin-the-trickster'

export type BundledPetId = typeof DEFAULT_PET_ID | typeof OPENCODE_PET_ID | typeof GREMLIN_PET_ID

export type BundledPet = {
  id: BundledPetId
  label: string
  url: string
}

export const BUNDLED_PETS: readonly BundledPet[] = [
  {
    id: DEFAULT_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.2528586aa7', 'Claudino')
    },
    get url() {
      return petArtwork('claude')
    }
  },
  {
    id: OPENCODE_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.a84d5677ff', 'OpenCode')
    },
    get url() {
      return petArtwork('opencode')
    }
  },
  {
    id: GREMLIN_PET_ID,
    get label() {
      return translate('auto.components.pet.pet.models.7433516faf', 'Gremlin')
    },
    get url() {
      return petArtwork('gremlin')
    }
  }
] as const

export const BUNDLED_PET: BundledPet = BUNDLED_PETS[0]

export function isBundledPetId(id: string | undefined): boolean {
  return BUNDLED_PETS.some((s) => s.id === id)
}

export function findBundledPet(id: string | undefined): BundledPet | undefined {
  return BUNDLED_PETS.find((s) => s.id === id)
}
