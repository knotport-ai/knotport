import { describe, expect, it } from 'vitest'
import { parseP2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import { makeTestBot } from '../bots/bot.test-fixture'
import { preparePrivateBotTurnContext } from './p2p-private-bot-context'
import type { PrivateMessageRecord } from './p2p-store-types'

const AVA = parseP2pEndpointId('person:acct_11111111111111111111111111111111:dev_1').canonical
const BEN = parseP2pEndpointId('person:acct_22222222222222222222222222222222:dev_2').canonical

function rows(lines: readonly [seconds: number, mine: boolean, body: string][]) {
  return lines.map(([seconds, mine, body], index): PrivateMessageRecord => ({
    messageId: `message-${index + 1}`,
    peerEndpointId: BEN,
    direction: mine ? 'outgoing' : 'incoming',
    senderEndpointId: mine ? AVA : BEN,
    recipientEndpointId: mine ? BEN : AVA,
    body,
    replyToMessageId: null,
    envelopeId: `envelope-${index + 1}`,
    deliveryState: mine ? 'sent' : 'received',
    transport: 'stateless_relay',
    createdAt: new Date(Date.UTC(2026, 11, 22, 10, 0, seconds)).toISOString()
  }))
}

const promptFor = (historyRows: readonly PrivateMessageRecord[]): string =>
  preparePrivateBotTurnContext({
    localEndpointId: AVA,
    peerEndpointId: BEN,
    peerDisplayName: 'Ben',
    bot: makeTestBot({ id: 'bot_research', name: 'Research Bot' }),
    triggerMessageId: 'message-9',
    triggerBody: '@Research Bot sum it up.',
    isOwnerRequest: true,
    historyRows
  }).prompt

describe('preparePrivateBotTurnContext', () => {
  it('reads short messages sent in a row as one entry of the history', () => {
    const prompt = promptFor(
      rows([
        [0, false, 'hey'],
        [4, false, 'the launch'],
        [9, false, 'moved to Friday'],
        [12, true, 'ok']
      ])
    )
    expect(prompt).toContain('"text":"hey the launch moved to Friday"')
    expect(prompt).toContain('"burst":{"n":3,"from_seq":1,')
    expect(prompt).toContain('"text":"ok"}')
  })

  it('spends one of its eight turns on a run of short messages', () => {
    const run = Array.from({ length: 10 }, (_, index): [number, boolean, string] => [
      100 + index * 3,
      false,
      `part ${index}`
    ])
    const older = Array.from({ length: 11 }, (_, index): [number, boolean, string] => [
      index,
      index % 2 === 0,
      `older ${index}`
    ])
    const prompt = promptFor(rows([...older, ...run]))
    expect(prompt).toContain('"text":"older 4"')
    expect(prompt).toContain('part 9')
  })
})
