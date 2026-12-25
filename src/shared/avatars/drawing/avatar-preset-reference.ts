// A drawing the app ships travels to teammates as its name: each app draws it from its own copy, so the
// picture's bytes never leave the owner's computer. Apps that don't know the name show the bot's
// generated face instead.

const PREFIX = 'knotport-drawing:'
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+){0,3}$/
const MAX_NAME_LENGTH = 40

/**
 * Each shipped drawing's file name, with the SHA-256 of the form a bot saves it in
 * (`safeAvatarDrawing`). A bot's saved drawing is a shipped one when its digest is listed here.
 * Keep a redrawn drawing's old digest under the same name, so bots that picked it still match.
 */
export const AVATAR_PRESET_DIGESTS: Readonly<Record<string, readonly string[]>> = {
  bear: ['474f55c332d244bf222175f5b2802ae373ebce71e394e6c332e91d0a3d012b5b'],
  boy: ['f0226d1274cc9ace479b51a0ed2c789889446925f98cdd9da67eadcb31f9c3a7'],
  bunny: ['d506b588aef7baeed8f137d3916d6a0c62b2470cc4f590f39088032f3f1daf8b'],
  'cat-1': ['241a9f4a751034e1a82502a782515be6bf084c44821fc880aa3a11d210bbc359'],
  'cat-2': ['ede896c4ae19886499e2585219ae77eea846a534490555062a4f2c953e429884'],
  'cat-3': ['ce114abd20aac91f7de33435018c1d5b4943612ade33d0ff9311ea09cb8701ab'],
  dragon: ['d158e9dfb41a89db74ebe966e13ff495fe344785d200728587c21cb5e06da7c9'],
  fox: ['ff6c9e9ae4eb71c44eaefe3ba44b1a3f7034d521084d0681aa580a36c7f89036'],
  frog: ['e3422e8945776d2fc6ea712a9a7935e23341481b2c603e54aea187da02d44710'],
  'maid-1': ['66e1027431a293fedb1468d76dc490f8ace9f5ce72a6c3a50dd7b235a47e5e61'],
  'maid-2': ['70eddf71fe90a9ae62f29cb4cdffeb1c50113265f7678801fb3c63178c9e40f3'],
  'maid-3': ['77546ee745d7934f9bc03bf92b930acd320fb0bbfa02bb82f5316caecd63d782'],
  'owl-1': ['bcb084f5f8b916ad0372f49a0e5d15e01e3f00c14f7b79946aeb8f08f2e37826'],
  'owl-2': ['c1cab9444d68a09de6a3c9d75381e89ed48c2b21c19847da14f36ead06fc0abf'],
  'owl-3': ['c0aadc3318c52e50d52ec89afde22ed10852bc00586fecb70e3413eb9a08902b'],
  redhair: ['f8f0e422853f291e7264cebc64d3d331c62bbc3eac7191c836cbeb7083ae1f3a'],
  'sheep-1': ['ca2ffeb2a4717a1c3934782b0e76538843101429b7ed343ac47e2b97608acebb'],
  'sheep-2': ['eb6762aa6dcfd5f126a421517ee9b9c4499a883cf264961b3f4bc61b94b30675'],
  'sheep-3': ['2efb6bb79288bc79ec4ef6b89cb8d99037f4a96d61096099d3da76bc05941d2f']
}

function isPresetName(name: string): boolean {
  return name.length <= MAX_NAME_LENGTH && NAME.test(name)
}

/** What a bot's directory entry carries for a shipped drawing. */
export function avatarPresetReference(name: string): string {
  if (!isPresetName(name)) {
    throw new Error('avatar_preset_name_invalid')
  }
  return `${PREFIX}${name}`
}

/** The shipped drawing a directory entry names; null for anything else, an image address included. */
export function avatarPresetNameOf(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed?.startsWith(PREFIX)) {
    return null
  }
  const name = trimmed.slice(PREFIX.length)
  return isPresetName(name) ? name : null
}
