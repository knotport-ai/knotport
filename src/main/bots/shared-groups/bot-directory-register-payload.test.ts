import { expect, it } from 'vitest'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { faceAvatar, uploadAvatar } from '../../../shared/bot-avatar'
import { makeTestBot } from '../bot.test-fixture'
import {
  buildPublicBotRegisterPayload,
  buildRegisterBotsRequest
} from './bot-directory-register-payload'

const face = {
  source: 'generated',
  style: 'gaze-3d',
  renderer_version: 'gaze-3d-v1',
  uploaded_asset: null,
  version: 1
}

it('registers a bot that shows its face with that face only', () => {
  const rolled = makeTestBot({ id: 'rolled-bot', avatar: faceAvatar('abcdef123456') })
  expect(buildPublicBotRegisterPayload(rolled).avatar_descriptor).toEqual({
    ...face,
    seed: 'abcdef123456'
  })
})

it('names a shipped drawing and keeps the face seed for apps that cannot draw it', () => {
  const drawn = makeTestBot({ id: 'drawn-bot', avatar: uploadAvatar('0123456789abcdef') })
  const { avatar_descriptor } = buildPublicBotRegisterPayload(drawn, false, {
    kind: 'drawing',
    name: 'sheep-2'
  })
  expect(avatar_descriptor).toEqual({
    ...face,
    source: 'uploaded',
    seed: 'drawn-bot',
    uploaded_asset: 'knotport-drawing:sheep-2'
  })
  // What the server takes for a bot's picture: at most 512 characters and nothing like a path.
  expect(avatar_descriptor.uploaded_asset!.length).toBeLessThanOrEqual(512)
  expect(avatar_descriptor.uploaded_asset).not.toMatch(/^(?:file:|\/|~|[a-z]:[\\/])|\.\.[\\/]/i)
})

it('registers an uploaded picture with no copy to send as the face', () => {
  const photo = makeTestBot({ id: 'photo-bot', avatar: uploadAvatar('fedcba9876543210') })
  expect(buildPublicBotRegisterPayload(photo).avatar_descriptor).toEqual({
    ...face,
    seed: 'photo-bot'
  })
})

it('sends an uploaded picture as its copy, then as a reference to the copy the server keeps', () => {
  const photo = makeTestBot({ id: 'photo-bot', avatar: uploadAvatar('fedcba9876543210') })
  const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
  const digest = 'ab'.repeat(32)
  expect(
    buildPublicBotRegisterPayload(photo, false, { kind: 'picture', dataUrl, digest })
      .avatar_descriptor
  ).toEqual({ ...face, source: 'uploaded', seed: 'photo-bot', uploaded_asset: dataUrl })

  const kept = buildPublicBotRegisterPayload(photo, false, { kind: 'keep', digest })
  expect(kept.avatar_descriptor).toEqual({
    ...face,
    source: 'uploaded',
    seed: 'photo-bot',
    uploaded_asset: `knotport-picture:${digest}`
  })
  // A reference fits today's 512-character rule, so even a server without pictures takes it.
  expect(kept.avatar_descriptor.uploaded_asset).toHaveLength(81)
})

it('gives each bot in a batch its own picture', () => {
  const drawn = makeTestBot({ id: 'drawn-bot', avatar: uploadAvatar('0123456789abcdef') })
  const plain = makeTestBot({ id: 'plain-bot' })
  const { request } = buildRegisterBotsRequest({
    bots: [plain, drawn],
    pictures: new Map([['drawn-bot', { kind: 'drawing', name: 'fox' } as const]]),
    previousBotIds: new Set([BotIdSchema.parse('plain-bot')])
  })
  expect(
    request.bots.map(({ bot_id, avatar_descriptor }) => [bot_id, avatar_descriptor.uploaded_asset])
  ).toEqual([
    ['plain-bot', null],
    ['drawn-bot', 'knotport-drawing:fox']
  ])
})
