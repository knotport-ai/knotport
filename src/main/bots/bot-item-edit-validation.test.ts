// Waiting is for others: a wait on the owner's own word is refused toward Needs you, and any other wait
// stands, whoever or whatever it waits on.
import { expect, it } from 'vitest'
import lifecycleCases from '../../shared/i18n/locales/bot-item-lifecycle-cases-zh.json'
import { assertBotItemSetInput } from './bot-item-edit-validation'

const zh = lifecycleCases.botItemLifecycleCases

const waiting = (note: string) => () => assertBotItemSetInput({ status: 'waiting', note })

it.each([
  'Owner review of the plan',
  'waiting on owner to pick A or B',
  'Awaiting your approval to merge',
  'the owner must pick the plan before I go on',
  'needs owner intervention on the failing runner',
  ...zh.ownerWaits
])('refuses a wait on the owner, pointing to Needs you: %s', (note) => {
  expect(waiting(note)).toThrow(/--status needs-you --intent decision\|verify --ask/)
})

it.each([
  "Waiting on Nora's review",
  'waiting for CI on acme/app#12',
  'CI finishes, then your approval will be requested',
  'implementation, which also needs owner approval',
  ...zh.otherWaits,
  'Vendor reply on the quota ticket',
  'Usage limit resets at 14:00'
])('keeps a wait on another person, a reviewer, CI or a service: %s', (note) => {
  expect(waiting(note)).not.toThrow()
})
