// Waiting takes any note and never reads it: whom or what it waits on is `waitsOn`, which has no owner.
import { expect, it } from 'vitest'
import lifecycleCases from '../../shared/i18n/locales/bot-item-lifecycle-cases-zh.json'
import { BotItemsSet } from '../../shared/rpc-contract/bots-items-params'
import { assertBotItemSetInput } from './bot-item-edit-validation'

const zh = lifecycleCases.botItemLifecycleCases

it.each([
  ['event', 'Waiting for CI; owner approval not needed'],
  ['event', 'your review of the report was very helpful; waiting on CI'],
  ['person', "Waiting on Nora's review"],
  ['dependency', 'implementation, which also needs owner approval'],
  ['time', 'Usage limit resets at 14:00'],
  ['event', zh.waitOnEvent]
] as const)('takes a wait on %s whatever its note says: %s', (waitsOn, note) => {
  expect(() => assertBotItemSetInput({ status: 'waiting', waitsOn, note })).not.toThrow()
})

it('still needs a one-line note, and keeps the kind to Waiting', () => {
  expect(() => assertBotItemSetInput({ status: 'waiting', waitsOn: 'event' })).toThrow(
    /needs --note/
  )
  expect(() => assertBotItemSetInput({ status: 'working', waitsOn: 'event' })).toThrow(
    /--waits-on goes with --status waiting/
  )
})

it('refuses the owner as a kind on the wire, pointing to Needs you', () => {
  const sent = { item: '1', status: 'waiting', note: 'CI on #9' }
  expect(BotItemsSet.safeParse({ ...sent, waitsOn: 'person' }).success).toBe(true)
  // A CLI from before the kind leaves it out.
  expect(BotItemsSet.safeParse(sent).success).toBe(true)
  expect(BotItemsSet.safeParse({ ...sent, waitsOn: 'owner' }).error?.issues[0]?.message).toMatch(
    /--status needs-you --intent decision\|verify --ask/
  )
})
