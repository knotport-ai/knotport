// A bot's generated face drawn once as the 512 px PNG its Slack app shows: the still face, as the sidebar
// draws it, on its own background.
import { encodeBase64Bytes } from '@/lib/base64-bytes'
import { BOT_AVATAR_SIZE } from '../../../../shared/bot-avatar'
import { generatedAvatar } from '../../../../shared/avatars/generated-avatar'

// The faces carry only a viewBox; a canvas would draw them at the default 300 by 150 without a size.
function sized(svg: string): string {
  return svg.replace('<svg ', `<svg width="${BOT_AVATAR_SIZE}" height="${BOT_AVATAR_SIZE}" `)
}

/** Base64 PNG of the bot's face; null when no canvas can draw it. */
export async function drawBotSlackIcon(seed: string): Promise<string | null> {
  const face = new Image(BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
  face.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized(generatedAvatar('gaze-3d', seed, false).svg))}`
  await face.decode()
  const canvas = document.createElement('canvas')
  canvas.width = BOT_AVATAR_SIZE
  canvas.height = BOT_AVATAR_SIZE
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.imageSmoothingQuality = 'high'
    context.drawImage(face, 0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) {
      return null
    }
    return encodeBase64Bytes(new Uint8Array(await blob.arrayBuffer()))
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
