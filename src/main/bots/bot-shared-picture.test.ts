import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AVATAR_PRESET_DIGESTS } from '../../shared/avatars/drawing/avatar-preset-reference'
import { safeAvatarDrawing } from '../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { faceAvatar, uploadAvatar } from '../../shared/bot-avatar'
import { createSharedBotPictures, sharedPictureOfDrawing } from './bot-shared-picture'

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
  const sharedPictures = createSharedBotPictures(readDrawing)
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
