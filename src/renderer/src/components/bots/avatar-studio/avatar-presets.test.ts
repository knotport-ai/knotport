import { expect, it, vi } from 'vitest'
import { AVATAR_PRESETS, randomPreset, randomPresets } from './avatar-presets'
import { drawnLook } from './avatar-look'

it('ships only drawings the sanitizer accepts, each with its own eyes', () => {
  expect(AVATAR_PRESETS.length).toBeGreaterThanOrEqual(12)
  for (const svg of AVATAR_PRESETS) {
    expect(drawnLook(svg)).not.toBeNull()
    expect(svg).toContain('data-anim="eyes"')
  }
})

it('never offers the same one twice, nor the one shown', () => {
  const all = randomPresets(AVATAR_PRESETS.length)
  expect(new Set(all.map((look) => look.kind === 'drawing' && look.svg)).size).toBe(all.length)
  const shown = randomPreset()
  for (let i = 0; i < 40; i++) {
    expect(randomPreset(shown)).not.toMatchObject({ svg: shown.kind === 'drawing' && shown.svg })
  }
})

it('goes through every preset before one comes back', async () => {
  vi.resetModules()
  const fresh = await import('./avatar-presets')
  const dealt = fresh.AVATAR_PRESETS.map(() => fresh.randomPreset())
  expect(new Set(dealt.map((look) => look.kind === 'drawing' && look.svg)).size).toBe(
    fresh.AVATAR_PRESETS.length
  )
  expect(fresh.randomPreset().kind).toBe('drawing')
})
