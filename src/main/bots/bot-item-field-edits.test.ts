import { afterEach, describe, expect, it } from 'vitest'
import { botItemFieldEdits } from '../../shared/bots/bot-item-field-edits'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'

const NOW = 1_800_000_000_000
const AGENT: BotItemBotActor = { kind: 'bot', botId: 'agent', chatId: 'chat' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function item() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const { uid } = store.add(
    {
      ownerBotId: AGENT.botId,
      chatId: AGENT.chatId,
      source: { kind: 'home', title: null },
      title: 'Ship the release',
      doneMeans: 'Tagged',
      status: 'working',
      links: []
    },
    AGENT,
    NOW
  )
  const lastEdit = () => store.events(uid, 0, 100).findLast((event) => event.kind === 'edited')!
  return { store, uid, lastEdit }
}

describe("an item edit's stored payload", () => {
  it('keeps each changed text field with its value before and after', () => {
    const { store, uid, lastEdit } = item()
    store.set(
      uid,
      {
        title: 'Ship the 2.0 release',
        description: 'Desktop and mobile',
        doneMeans: 'Tagged, with notes published'
      },
      AGENT,
      NOW + 1
    )
    expect(lastEdit().data.fields).toEqual({
      title: { from: 'Ship the release', to: 'Ship the 2.0 release' },
      description: { from: null, to: 'Desktop and mobile' },
      doneMeans: { from: 'Tagged', to: 'Tagged, with notes published' }
    })
    expect(botItemFieldEdits(lastEdit().data)).toEqual([
      { field: 'title', before: 'Ship the release', after: 'Ship the 2.0 release', recorded: true },
      { field: 'description', before: null, after: 'Desktop and mobile', recorded: true },
      {
        field: 'doneMeans',
        before: 'Tagged',
        after: 'Tagged, with notes published',
        recorded: true
      }
    ])
  })

  it('records a cleared field as an empty after, and only the fields that changed', () => {
    const { store, uid, lastEdit } = item()
    store.set(uid, { title: 'Ship the release', doneMeans: '' }, AGENT, NOW + 1)
    expect(botItemFieldEdits(lastEdit().data)).toEqual([
      { field: 'doneMeans', before: 'Tagged', after: null, recorded: true }
    ])
  })

  it("keeps the owner's rename the same way", () => {
    const { store, uid, lastEdit } = item()
    store.ownerRename(uid, 'Ship it today', store.get(uid)!.version, OWNER, NOW + 1)
    expect(lastEdit().actor).toEqual(OWNER)
    expect(botItemFieldEdits(lastEdit().data)).toEqual([
      { field: 'title', before: 'Ship the release', after: 'Ship it today', recorded: true }
    ])
  })

  it('is not a text edit when only a yes-or-no field changed', () => {
    const { store, uid, lastEdit } = item()
    store.set(uid, { selfClosing: true }, AGENT, NOW + 1)
    expect(lastEdit().data.fields).toMatchObject({ selfClosing: { from: false, to: true } })
    expect(botItemFieldEdits(lastEdit().data)).toEqual([])
  })
})

describe('older and foreign edit payloads', () => {
  it('reads a bare new value as an after with no before', () => {
    expect(botItemFieldEdits({ fields: { doneMeans: 'Released' } })).toEqual([
      { field: 'doneMeans', before: null, after: 'Released', recorded: true }
    ])
  })

  it('reads a list of field names as fields that changed, without values', () => {
    expect(botItemFieldEdits({ fields: ['doneMeans', 'title', 'labels', 7] })).toEqual([
      { field: 'title', before: null, after: null, recorded: false },
      { field: 'doneMeans', before: null, after: null, recorded: false }
    ])
  })

  it('reads a one-sided change and drops what it cannot place', () => {
    expect(
      botItemFieldEdits({
        fields: { description: { from: 'Old' }, title: 42, priority: { from: 1, to: 2 } }
      })
    ).toEqual([
      { field: 'title', before: null, after: null, recorded: false },
      { field: 'description', before: 'Old', after: null, recorded: true }
    ])
  })

  it('reads an edit with no fields at all as no text edit', () => {
    expect(botItemFieldEdits({})).toEqual([])
    expect(botItemFieldEdits({ fields: null })).toEqual([])
    expect(botItemFieldEdits({ fields: 'title' })).toEqual([])
  })
})
