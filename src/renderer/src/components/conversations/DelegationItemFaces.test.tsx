// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DelegationItemFaces } from './DelegationItemFaces'
import type { DelegationParticipantDisplay } from './InlineDelegationBlock'

afterEach(cleanup)

const ADA: DelegationParticipantDisplay = {
  kind: 'person',
  id: 'acct_11111111111111111111111111111111',
  name: 'Ada',
  avatarUrl: null
}
const SCOUT: DelegationParticipantDisplay = {
  kind: 'bot',
  id: 'bot_scout',
  name: 'Scout',
  avatarUrl: null,
  avatarSeed: 'scout'
}
const PIXEL: DelegationParticipantDisplay = {
  kind: 'bot',
  id: 'bot_pixel',
  name: 'Pixel',
  avatarUrl: null,
  avatarSeed: 'pixel'
}

const facesOf = (participants: readonly DelegationParticipantDisplay[]): HTMLElement =>
  render(<DelegationItemFaces participants={participants} />).container.querySelector<HTMLElement>(
    '[data-delegation-item-faces]'
  )!

it('keeps one participant as its own face', () => {
  const faces = facesOf([SCOUT])
  expect(faces.querySelector('[data-avatar-mosaic]')).toBeNull()
  expect(faces.querySelector('[data-participant]')?.getAttribute('data-participant')).toBe(SCOUT.id)
  expect(faces.title).toBe('Scout')
})

it('splits two between the halves of one square the size of one face', () => {
  const faces = facesOf([ADA, SCOUT])
  const square = faces.querySelector<HTMLElement>('[data-avatar-mosaic]')!
  expect(square.className).toContain('size-4')
  expect(square.getAttribute('data-mosaic-grid')).toBe('2x1')
  const halves = [...faces.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
  expect(halves.map((half) => half.dataset.mosaicMember)).toEqual([ADA.id, SCOUT.id])
  for (const half of halves) {
    expect(half.querySelector('img')).not.toBeNull()
  }
  expect(faces.title).toBe('Ada and Scout')
})

it('stitches three or more into a grid in one square the size of one face, in the order given', () => {
  const faces = facesOf([ADA, SCOUT, PIXEL])
  const mosaics = faces.querySelectorAll<HTMLElement>('[data-avatar-mosaic]')
  expect(mosaics).toHaveLength(1)
  expect(mosaics[0]!.className).toContain('size-4')
  expect(mosaics[0]!.getAttribute('data-mosaic-grid')).toBe('2x2')
  const tiles = [...faces.querySelectorAll<HTMLElement>('[data-mosaic-tile]')]
  expect(tiles.map((tile) => tile.dataset.mosaicMember)).toEqual([ADA.id, SCOUT.id, PIXEL.id])
  for (const tile of tiles) {
    expect(tile.querySelector('img')).not.toBeNull()
  }
  expect(faces.querySelector('[data-participant]')).toBeNull()
  expect(faces.title).toBe('Ada, Scout, and Pixel')
})

it('draws someone on both ends of it once', () => {
  const faces = facesOf([SCOUT, SCOUT])
  expect(faces.querySelector('[data-avatar-mosaic]')).toBeNull()
  expect(faces.querySelectorAll('[data-participant]')).toHaveLength(1)
})
