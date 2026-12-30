// What a yes says back of the open work its owner was told of, and what it is good for.
import { expect, it } from 'vitest'
import { besideConfirmation, type ActiveWork } from './goal-active-work'

const proposal: Parameters<typeof besideConfirmation>[0] = {
  id: 'p-1',
  title: 'Look at the lease',
  why: 'Two runs were lost.',
  ask: 'Find out why.',
  scopeKey: 'github:acme/sync:issue:15',
  actionKind: 'suggest',
  workKind: null,
  assigneeBotId: null
}
const work: ActiveWork = {
  botId: 'docs',
  title: 'See to the lease',
  proposalId: null,
  itemUid: 'item-1',
  itemNumber: 7,
  underWay: true
}
const told = besideConfirmation(proposal, work)

it('is one short word for one proposal beside one piece of work, whoever has that by now', () => {
  expect(told).toMatch(/^[0-9a-f]{32}$/)
  expect(besideConfirmation({ ...proposal }, { ...work, botId: 'web', itemNumber: 8 })).toBe(told)
})

it.each<[string, Partial<typeof proposal>, Partial<ActiveWork>]>([
  ['another proposal that reads the same', { id: 'p-2' }, {}],
  ['its title', { title: 'Look at the leases' }, {}],
  ['why', { why: 'Three runs were lost.' }, {}],
  ['what it asks', { ask: 'Find out when.' }, {}],
  ['what it is about', { scopeKey: 'github:acme/sync:issue:16' }, {}],
  ['what is done', { actionKind: 'draft_pr' }, {}],
  ['the kind of work', { workKind: 'review' }, {}],
  ['the bot it is for', { assigneeBotId: 'api' }, {}],
  ['another item that reads the same', {}, { itemUid: 'item-2' }],
  ['another proposal beside it', {}, { itemUid: null, proposalId: 'p-3' }],
  ['what that work is called', {}, { title: 'Rewrite the lease' }]
])('is good for nothing else: %s', (_what, of, beside) => {
  expect(besideConfirmation({ ...proposal, ...of }, { ...work, ...beside })).not.toBe(told)
})
