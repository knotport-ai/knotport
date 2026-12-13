// Generated faces, drawn here from the bundled DiceBear styles and never fetched, so every client draws the
// same face for a seed. Bots and agents draw Gaze 3D; people without a picture of their own draw Glass.
import { Avatar, Style } from '@dicebear/core/lite'
import gaze3dDefinition from '@dicebear/styles/gaze-3d.json'
import glassDefinition from '@dicebear/styles/glass.json'
import { BoundedMap } from '../collections/bounded-map'

export type GeneratedAvatarStyle = 'gaze-3d' | 'glass'

/** Gaze 3D draws no background, so its tile is a deep shade of the face's own body colour (22% of it over
 *  the style's ink), the same in light and dark themes. Glass draws its own. */
export const GAZE_3D_BACKGROUNDS: Readonly<Record<string, string>> = {
  '#52dcd8': '#1e4250',
  '#9bd78d': '#2e4140',
  '#9cc8fb': '#2e3e58',
  '#d8b1fb': '#3b3958',
  '#fbabaf': '#433847',
  '#fbb271': '#43393a'
}
const GAZE_3D_INK = '#0f172a'

export type GeneratedAvatar = {
  svg: string
  /** The SVG as a data URI, for an image. */
  src: string
}

// The lite entry skips validation: both definitions ship pinned with the app and the options are ours.
const DEFINITIONS = { 'gaze-3d': gaze3dDefinition, glass: glassDefinition }
const styles = new Map<GeneratedAvatarStyle, Style>()
// Rows mount again as a list scrolls: each face is drawn once per style, seed and motion.
const drawn = new BoundedMap<string, GeneratedAvatar>({ maxEntries: 512 })

/** The face for `seed`; `animated` draws the moving one, whose own CSS stops under reduced motion. */
export function generatedAvatar(
  style: GeneratedAvatarStyle,
  seed: string,
  animated: boolean
): GeneratedAvatar {
  const key = `${style}\u0000${animated ? 'animated' : 'still'}\u0000${seed}`
  const cached = drawn.get(key)
  if (cached) {
    return cached
  }
  const svg = drawAvatar(style, seed, animated)
  const avatar = { svg, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` }
  drawn.set(key, avatar)
  return avatar
}

function drawAvatar(name: GeneratedAvatarStyle, seed: string, animation: boolean): string {
  let style = styles.get(name)
  if (!style) {
    style = new Style(DEFINITIONS[name])
    styles.set(name, style)
  }
  const face = new Avatar(style, { seed, animation })
  if (name === 'glass') {
    return face.toString()
  }
  // A background changes nothing else the seed picks, so the face is drawn again on its body's shade.
  const [body] = [face.toJSON().options.bodyColor].flat()
  const backgroundColor = (typeof body === 'string' && GAZE_3D_BACKGROUNDS[body]) || GAZE_3D_INK
  return new Avatar(style, { seed, animation, backgroundColor }).toString()
}
