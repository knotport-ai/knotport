// A bot's generated face on the phone: the desktop's own drawing, so both show one face for a bot. Hermes
// has no structuredClone, which DiceBear calls on the plain JSON of its style and options; for the one
// synchronous draw a plain-data clone stands in, and only where none exists.
import { generatedAvatar } from '../../../src/shared/avatars/generated-avatar'
import { projectPictureImage } from '../../../src/shared/avatars/project-picture'
import type { RepoMarkPicture } from '../../../src/shared/repository/appearance/repo-mark-appearance'

function clonePlain(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(clonePlain)
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clonePlain(entry)]))
  }
  return value
}

function drawDiceBear<T>(draw: () => T): T {
  if (typeof globalThis.structuredClone === 'function') {
    return draw()
  }
  Object.assign(globalThis, { structuredClone: clonePlain })
  try {
    return draw()
  } finally {
    Reflect.deleteProperty(globalThis, 'structuredClone')
  }
}

/** The bot's still Gaze 3D face, drawn from its id, as SVG. */
export function mobileBotFaceSvg(botId: string): string {
  return drawDiceBear(() => generatedAvatar('gaze-3d', botId, false).svg)
}

export function mobileProjectPictureSvg(picture: RepoMarkPicture): string {
  return drawDiceBear(() => projectPictureImage(picture, picture.background).svg)
}
