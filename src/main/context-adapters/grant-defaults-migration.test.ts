import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import type { ConnectorGrantStore } from './connector-grant-store'
import {
  presetReadGrants,
  recordBotGrantEdit,
  seedBotGrants,
  type GrantBot
} from './connector-grants'
import { ContextIndexDb } from './context-index-db'
import { migrateGrantDefaults } from './grant-defaults-migration'

const GOOGLE_ON: GrantBot = { id: 'google-on', google: true }
const GOOGLE_OFF: GrantBot = { id: 'google-off', google: false }
const SUPERAGENT: GrantBot = { id: 'super', chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG }
const BEFORE = [GOOGLE_ON, GOOGLE_OFF, SUPERAGENT]

let dir: string
let db: ContextIndexDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kp-defaults-'))
  db = new ContextIndexDb(join(dir, 'context.sqlite'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const rows = (store: ConnectorGrantStore, botId: string) =>
  store.list(botId).map(({ updatedAt: _at, ...row }) => row)
const modes = (botId: string) =>
  Object.fromEntries(db.grants.list(botId).map((row) => [row.connectorId, row.mode]))

describe('the asking defaults', () => {
  it('leaves every earlier bot exactly what it had, read or not yet', () => {
    const legacy = new ContextIndexDb(':memory:')
    for (const store of [legacy.grants, db.grants]) {
      presetReadGrants(store, SUPERAGENT.id, ['gmail', 'github'])
    }
    BEFORE.forEach((bot) => seedBotGrants(legacy.grants, bot))
    // One bot was read before the update; the others never were.
    seedBotGrants(db.grants, GOOGLE_ON)
    migrateGrantDefaults(db.grants, BEFORE)
    for (const { id } of BEFORE) {
      expect(rows(db.grants, id), id).toEqual(rows(legacy.grants, id))
    }
    expect(modes(GOOGLE_ON.id)).toMatchObject({ gmail: 'auto_write', github: 'auto_write' })
    legacy.close()
  })

  it('starts a bot made afterwards asking, with no reach to every repository', () => {
    migrateGrantDefaults(db.grants, BEFORE)
    seedBotGrants(db.grants, { id: 'new', google: true })
    expect(new Set(Object.values(modes('new')))).toEqual(new Set(['ask_on_write']))
    expect(db.grants.find('new', 'github')).toMatchObject({ origin: 'baseline', scope: {} })
    seedBotGrants(db.grants, { ...SUPERAGENT, id: 'new-super' })
    expect(new Set(Object.values(modes('new-super')))).toEqual(new Set(['read']))
  })

  it('turns Google on asking for a new bot, and as it was for one that had it', () => {
    migrateGrantDefaults(db.grants, BEFORE)
    recordBotGrantEdit(db.grants, { id: 'new' }, { id: 'new', google: true })
    expect(modes('new').gmail).toBe('ask_on_write')
    const off = { ...GOOGLE_ON, google: false }
    recordBotGrantEdit(db.grants, GOOGLE_ON, off)
    expect(modes(GOOGLE_ON.id).gmail).toBe('off')
    recordBotGrantEdit(db.grants, off, GOOGLE_ON)
    expect(modes(GOOGLE_ON.id).gmail).toBe('auto_write')
  })

  it('happens once, whichever process sharing the file gets there first', () => {
    const other = new ContextIndexDb(join(dir, 'context.sqlite'))
    migrateGrantDefaults(db.grants, [GOOGLE_ON])
    // A bot the first process did not know is new to both.
    migrateGrantDefaults(other.grants, [GOOGLE_ON, { id: 'late' }])
    expect(other.grants.list('late')).toEqual([])
    seedBotGrants(other.grants, { id: 'late' })
    expect(modes('late').linear).toBe('ask_on_write')
    other.close()
  })
})
