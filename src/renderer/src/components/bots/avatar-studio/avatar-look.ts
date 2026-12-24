// A picture on offer before it is saved: a moving drawing, or a plain square PNG.
import { readAvatarDrawing } from '../../../../../shared/avatars/drawing/animated-avatar'
import type { AvatarDrawing } from '../../../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { BOT_AVATAR_SIZE } from '../../../../../shared/bot-avatar'
import type { BotAvatarImage } from '@/lib/bot-catalog'
import { squareAvatarPng } from '../bot-avatar-upload'
import { drawnAvatarStill } from '../use-drawn-avatar'

export type AvatarLook =
  | { kind: 'drawing'; svg: string; drawing: AvatarDrawing }
  | { kind: 'picture'; png: string }

export function drawnLook(svg: string): AvatarLook | null {
  const drawing = readAvatarDrawing(svg)
  return drawing && { kind: 'drawing', svg, drawing }
}

/** The look held still. */
export function lookSrc(look: AvatarLook): string {
  return look.kind === 'drawing'
    ? drawnAvatarStill(look.drawing, 'idle')
    : `data:image/png;base64,${look.png}`
}

/** What is saved to the bot: a drawing goes with a still of itself, for everywhere that shows PNGs. */
export async function lookImage(look: AvatarLook): Promise<BotAvatarImage> {
  if (look.kind === 'picture') {
    return { png: look.png }
  }
  const still = new Image(BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
  still.src = lookSrc(look)
  await still.decode()
  const canvas = new OffscreenCanvas(BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('bot_avatar_invalid')
  }
  context.drawImage(still, 0, 0, BOT_AVATAR_SIZE, BOT_AVATAR_SIZE)
  return {
    png: await squareAvatarPng(await canvas.convertToBlob({ type: 'image/png' })),
    svg: look.svg
  }
}
