import { expect, it } from 'vitest'
import {
  type ConnectorGroup,
  connectorOfferOf,
  connectorOfferBody
} from '../../../shared/bots/bot-connector-offer'
import { BotConnectorOffer } from '../../../shared/rpc-contract/bots-look-around-params'
import { storedConnectorOffer } from './journal-storage-bot-schema'

it('keeps legacy offers and a readable fallback for a persisted group', () => {
  const legacy = { botId: 'b', source: 'slack' } as const
  expect(connectorOfferOf(connectorOfferBody(legacy, 'Ada'))).toEqual(legacy)
  const group: ConnectorGroup = {
    offerGroupId: 'g',
    sessionId: 'chat',
    continuationLabel: 'Review issues',
    continuationPrompt: 'Review the team backlog.',
    requiredConnectorIds: ['slack', 'linear']
  }
  const body = connectorOfferBody({ ...legacy, group }, 'Ada')
  expect('connectorOffer' in body).toBe(false)
  expect(storedConnectorOffer.parse(connectorOfferOf(body))).toEqual({ ...legacy, group })
  expect(connectorOfferOf(body)?.group).toEqual(group)
  expect(body.text).toContain('Slack, Linear')
  expect(body.text).toContain(group.continuationPrompt)
})

it('rejects incomplete, duplicate, unrelated or unbound requirements', () => {
  const ask = { callerSessionId: 'chat', source: 'slack' }
  const continuation = { continuationLabel: 'Review', continuationPrompt: 'Review issues.' }
  expect(BotConnectorOffer.safeParse(ask).success).toBe(true)
  for (const ids of [[], ['slack', 'slack'], ['linear'], ['slack', 'mcp']]) {
    expect(
      BotConnectorOffer.safeParse({
        ...ask,
        continuation: { ...continuation, requiredConnectorIds: ids }
      }).success
    ).toBe(false)
  }
  expect(BotConnectorOffer.safeParse({ ...ask, source: 'mcp' }).success).toBe(false)
})
