// Project pictures, drawn here from the bundled DiceBear Icons style (Bootstrap Icons) and never fetched,
// so every client draws the same picture for a project's stored seed.
import { Avatar, Style } from '@dicebear/core/lite'
import iconsDefinition from '@dicebear/styles/icons.json'
import { BoundedMap } from '../collections/bounded-map'
import type { RepoPicture } from '../repository/appearance/repo-picture'
import type { GeneratedAvatar } from './generated-avatar'

/** Every icon the grid offers, in the style's own order. */
export const PROJECT_PICTURE_ICONS: readonly string[] = Object.keys(
  iconsDefinition.components.icon.variants
)
const KNOWN_ICONS = new Set(PROJECT_PICTURE_ICONS)

let style: Style | null = null
// Every row draws its project's mark: each picture is drawn once per seed, icon and colour.
const drawn = new BoundedMap<string, GeneratedAvatar>({ maxEntries: 256 })

const iconsOf = new BoundedMap<string, string>({ maxEntries: 256 })

/** The icon the picture draws: the picked one, else the one its seed picks. */
export function projectPictureIcon(picture: RepoPicture): string {
  if (picture.icon && KNOWN_ICONS.has(picture.icon)) {
    return picture.icon
  }
  const cached = iconsOf.get(picture.seed)
  if (cached) {
    return cached
  }
  style ??= new Style(iconsDefinition)
  const [icon] = [new Avatar(style, { seed: picture.seed }).toJSON().options.iconVariant].flat()
  const name = typeof icon === 'string' ? icon : ''
  iconsOf.set(picture.seed, name)
  return name
}

/** The picture for `picture`; `background` is the project's own colour when it has one, else the seed picks. */
export function projectPictureImage(
  picture: RepoPicture,
  background: string | null = null
): GeneratedAvatar {
  const icon = picture.icon && KNOWN_ICONS.has(picture.icon) ? picture.icon : null
  const key = `${picture.seed}\u0000${icon ?? ''}\u0000${background ?? ''}`
  const cached = drawn.get(key)
  if (cached) {
    return cached
  }
  // The lite entry skips validation: the definition ships pinned with the app and the options are ours.
  style ??= new Style(iconsDefinition)
  const svg = new Avatar(style, {
    seed: picture.seed,
    ...(icon ? { iconVariant: [icon] } : {}),
    ...(background ? { backgroundColor: [background] } : {})
  }).toString()
  const image = { svg, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
  drawn.set(key, image)
  return image
}
