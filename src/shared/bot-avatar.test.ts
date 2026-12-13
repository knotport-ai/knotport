import { describe, expect, it } from 'vitest'
import { generatedAvatar } from './avatars/generated-avatar'
import {
  botFaceSeed,
  botRolledFaceSeed,
  botUploadVersion,
  faceAvatar,
  rollFaceSeed,
  uploadAvatar
} from './bot-avatar'
import { SettableBotAvatar } from './rpc-contract/bot-avatar-params'
import { botSlackIconLook } from './bots/bot-slack-icon'

const DEEP_TILE = /<rect width="100" height="100" fill="#[0-9a-f]{6}"\/>/

describe('bot avatar values', () => {
  it('draws the id face for null and for an older Knotport value, the rolled face for face:<seed>', () => {
    expect(botFaceSeed({ id: 'bot-1', avatar: null })).toBe('bot-1')
    expect(botFaceSeed({ id: 'bot-1', avatar: 'mascot:D1' })).toBe('bot-1')
    expect(botFaceSeed({ id: 'bot-1', avatar: 'face:k3j9x0aa1b2c' })).toBe('k3j9x0aa1b2c')
    expect(botFaceSeed({ id: 'bot-1', avatar: uploadAvatar('v1') })).toBe('bot-1')
    expect(botUploadVersion('face:k3j9x0aa1b2c')).toBeNull()
  })

  it('reads only well-formed seeds', () => {
    expect(botRolledFaceSeed('face:')).toBeNull()
    expect(botRolledFaceSeed('face:a b')).toBeNull()
    expect(botRolledFaceSeed('face:../../etc')).toBeNull()
    expect(botRolledFaceSeed(faceAvatar('abc123def456'))).toBe('abc123def456')
  })

  it('accepts a rolled face when set, and takes anything else as null', () => {
    expect(SettableBotAvatar.parse('face:abc123def456')).toBe('face:abc123def456')
    expect(SettableBotAvatar.parse('face:bad seed!')).toBeNull()
    expect(SettableBotAvatar.parse('mascot:D1')).toBeNull()
    expect(SettableBotAvatar.parse(null)).toBeNull()
    expect(() => SettableBotAvatar.parse(uploadAvatar('v1'))).toThrow()
  })

  it('rolls a seed that differs from the current one even when the dice repeat it', () => {
    const repeated = rollFaceSeed(null, () => 0)
    expect(repeated).toBe('aaaaaaaaaaaa')
    const draws = [
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5
    ]
    const next = rollFaceSeed(repeated, () => draws.shift() ?? 0.9)
    expect(next).not.toBe(repeated)
    expect(botRolledFaceSeed(faceAvatar(next))).toBe(next)
  })

  it('draws a distinct Gaze 3D face on its deep tile for a rolled seed', () => {
    const byId = generatedAvatar('gaze-3d', 'bot-1', false).svg
    const rolled = generatedAvatar('gaze-3d', 'k3j9x0aa1b2c', false).svg
    expect(rolled).not.toBe(byId)
    expect(rolled).toMatch(DEEP_TILE)
  })

  it('names the Slack icon after the rolled seed, and none for an upload', () => {
    const id = botSlackIconLook({ avatar: null })
    const rolled = botSlackIconLook({ avatar: 'face:k3j9x0aa1b2c' })
    expect(rolled).not.toBe(id)
    expect(rolled).toMatch(/^v\d+(?:-[A-Za-z0-9]+)+$/)
    expect(botSlackIconLook({ avatar: uploadAvatar('v1') })).toBeNull()
  })
})
