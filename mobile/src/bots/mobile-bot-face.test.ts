// The phone draws a bot's face with the desktop's generator on Hermes, which has no structuredClone: the
// face must still be the one DiceBear's API draws for that seed (fixtures saved once, see their manifest).
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it } from 'vitest'
import manifest from '../../../src/shared/avatars/__fixtures__/dicebear-api/manifest.json'
import iconsManifest from '../../../src/shared/avatars/__fixtures__/dicebear-api-icons/manifest.json'
import { generatedAvatar } from '../../../src/shared/avatars/generated-avatar'
import { mobileBotFaceSvg, mobileProjectPictureSvg } from './mobile-bot-face'

const BACKGROUND = /<rect width="100" height="100" fill="#[0-9a-f]{6}"\/>/
const stills = manifest.fixtures.filter(
  (fixture) => fixture.style === 'gaze-3d' && !fixture.animated
)
const nodeClone = globalThis.structuredClone

beforeEach(() => {
  Reflect.deleteProperty(globalThis, 'structuredClone')
})
afterEach(() => {
  globalThis.structuredClone = nodeClone
})

it('needs a stand-in: the generator alone throws without structuredClone', () => {
  expect(() => generatedAvatar('gaze-3d', 'no-structured-clone', false)).toThrow(ReferenceError)
})

it.each(stills)(
  'draws $file as the API does, with no structuredClone left behind',
  ({ seed, file }) => {
    const api = readFileSync(
      new URL(`../../../src/shared/avatars/__fixtures__/dicebear-api/${file}`, import.meta.url),
      'utf8'
    )
    expect(mobileBotFaceSvg(seed).replace(BACKGROUND, '')).toBe(api)
    expect('structuredClone' in globalThis).toBe(false)
  }
)

it.each(iconsManifest.fixtures)(
  'draws the project picture $file on Hermes',
  ({ seed, file, icon, background }) => {
    const expected = readFileSync(
      new URL(
        `../../../src/shared/avatars/__fixtures__/dicebear-api-icons/${file}`,
        import.meta.url
      ),
      'utf8'
    )
    expect(
      mobileProjectPictureSvg({ type: 'picture', seed, icon, background: background ?? null })
    ).toBe(expected)
    expect('structuredClone' in globalThis).toBe(false)
  }
)
