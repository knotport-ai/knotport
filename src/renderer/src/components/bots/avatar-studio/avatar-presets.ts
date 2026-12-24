// The drawings Randomize picks from: made with the studio's own prompt, kept with the app, so a bot gets
// one at once and with no network.
import { drawnLook, type AvatarLook } from './avatar-look'

const files = import.meta.glob<string>('./presets/*.svg', {
  eager: true,
  query: '?raw',
  import: 'default'
})

export const AVATAR_PRESETS: readonly string[] = Object.values(files)

/** `count` different presets in a random order, none of them `except`. */
export function randomPresets(
  count: number,
  except: readonly string[] = [],
  random: () => number = Math.random
): AvatarLook[] {
  const left = AVATAR_PRESETS.filter((svg) => !except.includes(svg))
  const picked: AvatarLook[] = []
  while (picked.length < count && left.length > 0) {
    const [svg] = left.splice(Math.floor(random() * left.length), 1)
    const look = drawnLook(svg!)
    if (look) {
      picked.push(look)
    }
  }
  return picked
}

// Handed out since the app opened, so bots made one after another look different until all were seen.
const dealt = new Set<string>()

/** Another preset than the one shown, going through all of them before any comes back. */
export function randomPreset(current?: AvatarLook | null): AvatarLook {
  const shown = current?.kind === 'drawing' ? [current.svg] : []
  let look = randomPresets(1, [...dealt, ...shown])[0]
  if (!look) {
    dealt.clear()
    look = randomPresets(1, shown)[0]
  }
  if (!look) {
    throw new Error('No avatar presets')
  }
  if (look.kind === 'drawing') {
    dealt.add(look.svg)
  }
  return look
}
