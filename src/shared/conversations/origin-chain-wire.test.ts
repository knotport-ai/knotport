import { expect, it } from 'vitest'
import { chatErrorOf } from './chat-error-wire'
import { botItemRef, botItemUidOfRef, OriginChainWire } from './origin-chain-wire'

it('reads the chain a server states, and none from an older one or a broken one', () => {
  expect(OriginChainWire.parse({ parent_run_id: 'run_1', parent_item_ref: null })).toMatchObject({
    parent_run_id: 'run_1',
    parent_item_ref: null
  })
  expect(OriginChainWire.parse(undefined)).toBeUndefined()
  expect(OriginChainWire.parse('broken')).toBeNull()
})

it('names an item in the server’s form, and reads only that form back', () => {
  expect(botItemRef('0193a610-3300_a.b')).toBe('bot-item:0193a610-3300_a.b')
  expect(botItemRef('has space')).toBeUndefined()
  expect(botItemUidOfRef('bot-item:item-1')).toBe('item-1')
  expect(botItemUidOfRef('delegation:del-1')).toBeUndefined()
  expect(botItemUidOfRef(null)).toBeUndefined()
})

it('tells work refused because its run ended from any other refusal', () => {
  expect(chatErrorOf(409, 'PARENT_RUN_ENDED', null)).toMatchObject({
    kind: 'refused',
    parentRunEnded: true
  })
  expect(chatErrorOf(409, 'RUN_CANCELED', null)).not.toHaveProperty('parentRunEnded')
})
