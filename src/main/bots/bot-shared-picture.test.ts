import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AVATAR_PRESET_DIGESTS } from '../../shared/avatars/drawing/avatar-preset-reference'
import { safeAvatarDrawing } from '../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { faceAvatar, uploadAvatar } from '../../shared/bot-avatar'
import {
  createSharedBotPictures,
  SHARED_PICTURE_MAX_DATA_URL_BYTES,
  sharedPictureCopy,
  sharedPictureOfDrawing
} from './bot-shared-picture'

const PRESETS = join(
  import.meta.dirname,
  '../../renderer/src/components/bots/avatar-studio/presets'
)

function savedPreset(name: string): string {
  const saved = safeAvatarDrawing(readFileSync(join(PRESETS, `${name}.svg`), 'utf8'))
  if (!saved) {
    throw new Error(`${name} is not a drawing`)
  }
  return saved
}

it('lists the digest of every shipped drawing as a bot saves it, and nothing else', () => {
  const names = readdirSync(PRESETS)
    .filter((file) => file.endsWith('.svg'))
    .map((file) => file.slice(0, -'.svg'.length))
  const listed = Object.fromEntries(
    names.map((name) => [name, createHash('sha256').update(savedPreset(name)).digest('hex')])
  )
  // A failure prints the table to paste after a drawing is added or redrawn.
  expect(Object.keys(AVATAR_PRESET_DIGESTS).sort()).toEqual(names.sort())
  for (const name of names) {
    expect(AVATAR_PRESET_DIGESTS[name]).toContain(listed[name])
  }
})

it('names a saved shipped drawing, and nothing the owner made', () => {
  expect(sharedPictureOfDrawing(savedPreset('fox'))).toEqual({ kind: 'drawing', name: 'fox' })
  const edited = savedPreset('fox').replace('</svg>', '<circle cx="1" cy="1" r="1"/></svg>')
  expect(sharedPictureOfDrawing(safeAvatarDrawing(edited))).toBeNull()
  expect(sharedPictureOfDrawing(null)).toBeNull()
})

it('reads only uploads, each version once, and retries a home it could not read', async () => {
  const drawings: Record<string, string | null> = {
    drawn: savedPreset('owl-2'),
    photo: null
  }
  let unreadable = true
  const readDrawing = vi.fn(async (botId: string) => {
    if (botId === 'locked' && unreadable) {
      throw new Error('EACCES')
    }
    return botId === 'locked' ? savedPreset('bear') : (drawings[botId] ?? null)
  })
  const sharedPictures = createSharedBotPictures({ readDrawing })
  const bots = [
    { id: 'drawn', avatar: uploadAvatar('a1') },
    { id: 'photo', avatar: uploadAvatar('b1') },
    { id: 'rolled', avatar: faceAvatar('abcdef123456') },
    { id: 'plain', avatar: null },
    { id: 'locked', avatar: uploadAvatar('c1') }
  ]

  const first = await sharedPictures(bots)
  expect([...first]).toEqual([['drawn', { kind: 'drawing', name: 'owl-2' }]])
  expect(readDrawing.mock.calls.map(([id]) => id).sort()).toEqual(['drawn', 'locked', 'photo'])

  unreadable = false
  readDrawing.mockClear()
  const second = await sharedPictures(bots)
  expect(readDrawing.mock.calls.map(([id]) => id)).toEqual(['locked'])
  expect(second.get('locked')).toEqual({ kind: 'drawing', name: 'bear' })

  // A new picture has a new version, so it is read again.
  readDrawing.mockClear()
  drawings.drawn = null
  const third = await sharedPictures([{ id: 'drawn', avatar: uploadAvatar('a2') }])
  expect(readDrawing.mock.calls.map(([id]) => id)).toEqual(['drawn'])
  expect(third.size).toBe(0)
})

// A stand-in encoder: its PNG for each edge is that many bytes, so the copy's size is under test control.
function encoderOf(sizes: Record<number, number | null>) {
  return vi.fn((_png: Uint8Array, maxEdge: number) => {
    const size = sizes[maxEdge]
    return size === null || size === undefined ? null : new Uint8Array(size).fill(maxEdge)
  })
}

it('shares a small PNG copy at the largest edge whose data URL fits', () => {
  const encodePng = encoderOf({ 128: 40_000, 96: 20_000, 64: 9_000 })
  const copy = sharedPictureCopy(new Uint8Array([1, 2, 3]), encodePng)

  expect(encodePng.mock.calls.map(([, edge]) => edge)).toEqual([128, 96])
  expect(copy?.kind).toBe('picture')
  if (copy?.kind !== 'picture') {
    return
  }
  expect(copy.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  expect(copy.dataUrl.length).toBeLessThanOrEqual(SHARED_PICTURE_MAX_DATA_URL_BYTES)
  expect(Buffer.from(copy.dataUrl.split(',')[1]!, 'base64')).toEqual(
    Buffer.from(new Uint8Array(20_000).fill(96))
  )
  expect(copy.digest).toBe(createHash('sha256').update(copy.dataUrl).digest('hex'))
})

it('shares no copy that cannot be decoded or made small enough', () => {
  expect(sharedPictureCopy(new Uint8Array([1]), encoderOf({ 128: null }))).toBeNull()
  expect(
    sharedPictureCopy(new Uint8Array([1]), encoderOf({ 128: 60_000, 96: 50_000, 64: 40_000 }))
  ).toBeNull()
})

it('shares an uploaded or studio picture as its copy, and a shipped drawing by name', async () => {
  const drawings: Record<string, string | null> = {
    shipped: savedPreset('fox'),
    studio: safeAvatarDrawing(
      savedPreset('fox').replace('</svg>', '<circle cx="1" cy="1" r="1"/></svg>')
    ),
    photo: null
  }
  const readImage = vi.fn(async (botId: string) => new TextEncoder().encode(botId))
  const sharedPictures = createSharedBotPictures({
    readDrawing: async (botId) => drawings[botId] ?? null,
    readImage,
    encodePng: encoderOf({ 128: 1_000 })
  })
  const pictures = await sharedPictures(
    ['shipped', 'studio', 'photo'].map((id) => ({ id, avatar: uploadAvatar(`${id}-1`) }))
  )

  expect(pictures.get('shipped')).toEqual({ kind: 'drawing', name: 'fox' })
  expect(pictures.get('studio')?.kind).toBe('picture')
  expect(pictures.get('photo')?.kind).toBe('picture')
  // A shipped drawing never needs its picture read.
  expect(readImage.mock.calls.map(([id]) => id).sort()).toEqual(['photo', 'studio'])
})

it('shares only the face without an encoder, and reads an unreadable picture again', async () => {
  const withoutEncoder = createSharedBotPictures({
    readDrawing: async () => null,
    readImage: async () => new Uint8Array([1])
  })
  expect((await withoutEncoder([{ id: 'photo', avatar: uploadAvatar('p1') }])).size).toBe(0)

  let unreadable = true
  const readImage = vi.fn(async () => {
    if (unreadable) {
      throw new Error('EACCES')
    }
    return new Uint8Array([1])
  })
  const sharedPictures = createSharedBotPictures({
    readDrawing: async () => null,
    readImage,
    encodePng: encoderOf({ 128: 1_000 })
  })
  const bots = [{ id: 'photo', avatar: uploadAvatar('p1') }]
  expect((await sharedPictures(bots)).size).toBe(0)
  unreadable = false
  expect((await sharedPictures(bots)).get('photo')?.kind).toBe('picture')
  // Once copied, the same version is not read again.
  await sharedPictures(bots)
  expect(readImage).toHaveBeenCalledTimes(2)
})
