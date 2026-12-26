import { expect, it } from 'vitest'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type { SharedBotPicture } from '../bot-shared-picture'
import {
  BotPictureShare,
  directoryPictureAnswer,
  keepReference,
  type DirectoryPictureAnswer
} from './bot-picture-share'

const capability = { max_data_url_bytes: 65_536, max_request_bytes: 1_048_576 }

function picture(id: string, size = 100): Extract<SharedBotPicture, { kind: 'picture' }> {
  return {
    kind: 'picture',
    dataUrl: `data:image/png;base64,${'A'.repeat(size - 22)}`,
    digest: id.padEnd(64, '0')
  }
}

/** The answer a server gives: per bot, the digest it now stores, or null for a face. */
function answer(
  stored: Record<string, string | null>,
  takes: typeof capability | null = capability
): DirectoryPictureAnswer {
  return { capability: takes, stored: new Map(Object.entries(stored)) }
}

const bots = (...ids: string[]) => ids.map((id) => ({ id }))

it('reads which picture a server stores from the reference it answers with', () => {
  const descriptor = (source: string, uploaded_asset: string | null) => ({
    source,
    style: 'gaze-3d',
    seed: 'seed',
    renderer_version: 'gaze-3d-v1',
    uploaded_asset,
    version: 1
  })
  const parsed = directoryPictureAnswer(
    [
      {
        bot_id: BotIdSchema.parse('kept'),
        avatar_descriptor: descriptor('uploaded', keepReference('a'.repeat(64)))
      },
      {
        bot_id: BotIdSchema.parse('named'),
        avatar_descriptor: descriptor('uploaded', 'knotport-drawing:fox')
      },
      { bot_id: BotIdSchema.parse('face'), avatar_descriptor: descriptor('generated', null) }
    ],
    undefined
  )
  expect(parsed.capability).toBeNull()
  expect([...parsed.stored]).toEqual([
    ['kept', 'a'.repeat(64)],
    ['named', null],
    ['face', null]
  ])
})

it('sends no picture until the server says it takes them, then sends each once and keeps it', () => {
  const share = new BotPictureShare()
  const pictures = new Map<string, SharedBotPicture>([
    ['photo', picture('photo')],
    ['drawn', { kind: 'drawing', name: 'fox' }]
  ])

  // A server that never said it takes pictures: the photo shows its face, a shipped drawing goes by name.
  const first = share.plan(bots('photo', 'drawn'), pictures)
  expect([...first.sends]).toEqual([['drawn', { kind: 'drawing', name: 'fox' }]])
  expect(first.settle(answer({ photo: null, drawn: null }, null))).toBe(false)
  expect(share.plan(bots('photo', 'drawn'), pictures).sends.has('photo')).toBe(false)

  // The same answer from a server that takes pictures asks for a pass with them at once.
  const learning = share.plan(bots('photo', 'drawn'), pictures)
  expect(learning.settle(answer({ photo: null, drawn: null }))).toBe(true)
  const sending = share.plan(bots('photo', 'drawn'), pictures)
  expect(sending.sends.get('photo')).toEqual(picture('photo'))
  expect(sending.settle(answer({ photo: picture('photo').digest, drawn: null }))).toBe(false)

  // Every later pass names the copy the server keeps.
  expect(share.plan(bots('photo', 'drawn'), pictures).sends.get('photo')).toEqual({
    kind: 'keep',
    digest: picture('photo').digest
  })
})

it('sends a changed picture again, and the face once the owner removes it', () => {
  const share = new BotPictureShare()
  share.plan(bots('photo'), new Map()).settle(answer({ photo: null }))
  share
    .plan(bots('photo'), new Map([['photo', picture('one')]]))
    .settle(answer({ photo: picture('one').digest }))

  const changed = share.plan(bots('photo'), new Map([['photo', picture('two')]]))
  expect(changed.sends.get('photo')).toEqual(picture('two'))
  changed.settle(answer({ photo: picture('two').digest }))

  const removed = share.plan(bots('photo'), new Map())
  expect(removed.sends.size).toBe(0)
  removed.settle(answer({ photo: null }))
  // Choosing it again later sends it again: the server no longer has it.
  expect(
    share.plan(bots('photo'), new Map([['photo', picture('two')]])).sends.get('photo')
  ).toEqual(picture('two'))
})

it('keeps each request within the server budget and sends the rest in the passes that follow', () => {
  const share = new BotPictureShare()
  const budget = { max_data_url_bytes: 65_536, max_request_bytes: 250 }
  const ids = ['a', 'b', 'c']
  share.plan(bots(...ids), new Map()).settle(answer({ a: null, b: null, c: null }, budget))
  const pictures = new Map(ids.map((id) => [id, picture(id, 120)]))

  const first = share.plan(bots(...ids), pictures)
  expect([...first.sends.keys()]).toEqual(['a', 'b'])
  expect(
    first.settle(answer({ a: picture('a').digest, b: picture('b').digest, c: null }, budget))
  ).toBe(true)

  const second = share.plan(bots(...ids), pictures)
  expect(second.sends.get('a')?.kind).toBe('keep')
  expect(second.sends.get('c')).toEqual(picture('c', 120))
  expect(
    second.settle(
      answer({ a: picture('a').digest, b: picture('b').digest, c: picture('c').digest }, budget)
    )
  ).toBe(false)
})

it('keeps the older picture of a bot whose new one waits for budget', () => {
  const share = new BotPictureShare()
  const budget = { max_data_url_bytes: 65_536, max_request_bytes: 150 }
  share.plan(bots('a', 'b'), new Map()).settle(answer({ a: null, b: 'b'.padEnd(64, '0') }, budget))

  const pass = share.plan(
    bots('a', 'b'),
    new Map([
      ['a', picture('a', 120)],
      ['b', picture('new', 120)]
    ])
  )
  expect(pass.sends.get('a')?.kind).toBe('picture')
  expect(pass.sends.get('b')).toEqual({ kind: 'keep', digest: 'b'.padEnd(64, '0') })
})

it('sends nothing larger than the server takes, nor to a bot the server did not answer for', () => {
  const share = new BotPictureShare()
  share.plan(bots('big', 'other'), new Map()).settle(answer({ big: null }))
  const pass = share.plan(
    bots('big', 'other'),
    new Map([
      ['big', picture('big', 70_000)],
      ['other', picture('other')]
    ])
  )
  expect(pass.sends.size).toBe(0)
  expect(pass.settle(answer({ big: null }))).toBe(false)
})

it('never sends a refused picture again until it changes, nor one the server lost twice', () => {
  const share = new BotPictureShare()
  share.plan(bots('photo', 'lost'), new Map()).settle(answer({ photo: null, lost: null }))
  const pictures = new Map([
    ['photo', picture('photo')],
    ['lost', picture('lost')]
  ])

  const sent = share.plan(bots('photo', 'lost'), pictures)
  sent.settle(answer({ photo: null, lost: picture('lost').digest }))
  const refusedOnce = share.plan(bots('photo', 'lost'), pictures)
  expect(refusedOnce.sends.has('photo')).toBe(false)

  // Kept, then lost: sent again once.
  refusedOnce.settle(answer({ photo: null, lost: null }))
  const resent = share.plan(bots('photo', 'lost'), pictures)
  expect(resent.sends.get('lost')).toEqual(picture('lost'))
  resent.settle(answer({ photo: null, lost: picture('lost').digest }))
  share.plan(bots('photo', 'lost'), pictures).settle(answer({ photo: null, lost: null }))
  expect(share.plan(bots('photo', 'lost'), pictures).sends.size).toBe(0)

  expect(
    share.plan(bots('photo'), new Map([['photo', picture('new')]])).sends.get('photo')
  ).toEqual(picture('new'))
})

it('forgets a lost picture once the server keeps it again', () => {
  const share = new BotPictureShare()
  share.plan(bots('bot'), new Map()).settle(answer({ bot: null }))
  const pictures = new Map([['bot', picture('bot')]])
  const { digest } = picture('bot')
  share.plan(bots('bot'), pictures).settle(answer({ bot: digest }))
  // Lost once, sent again, then kept.
  share.plan(bots('bot'), pictures).settle(answer({ bot: null }))
  share.plan(bots('bot'), pictures).settle(answer({ bot: digest }))
  const kept = share.plan(bots('bot'), pictures)
  expect(kept.sends.get('bot')).toEqual({ kind: 'keep', digest })
  kept.settle(answer({ bot: digest }))

  // A later loss is a first loss again: the picture goes once more.
  share.plan(bots('bot'), pictures).settle(answer({ bot: null }))
  expect(share.plan(bots('bot'), pictures).sends.get('bot')).toEqual(picture('bot'))
})

it('stops sending pictures after a request with them is refused as invalid', () => {
  const share = new BotPictureShare()
  share.plan(bots('photo'), new Map()).settle(answer({ photo: null }))
  const pictures = new Map([['photo', picture('photo')]])

  const network = share.plan(bots('photo'), pictures)
  network.failed(new TypeError('fetch failed'))
  expect(share.plan(bots('photo'), pictures).sends.get('photo')?.kind).toBe('picture')

  const invalid = share.plan(bots('photo'), pictures)
  invalid.failed(new ChatRequestError(400, 'INVALID_REQUEST', null, false, null))
  expect(share.plan(bots('photo'), pictures).sends.size).toBe(0)
  // Even after the server says again that it takes pictures.
  share.plan(bots('photo'), pictures).settle(answer({ photo: null }))
  expect(share.plan(bots('photo'), pictures).sends.size).toBe(0)
})

it('forgets one account server pictures when another signs in', () => {
  const share = new BotPictureShare()
  share.plan(bots('photo'), new Map()).settle(answer({ photo: null }))
  share
    .plan(bots('photo'), new Map([['photo', picture('photo')]]))
    .settle(answer({ photo: picture('photo').digest }))
  share.reset()
  expect(share.plan(bots('photo'), new Map([['photo', picture('photo')]])).sends.size).toBe(0)
})
