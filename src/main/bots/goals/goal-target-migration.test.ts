// Proposals an earlier Knotport kept, once this one opens their file.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { foundIn, madeGoal, proposalInput, WEDNESDAY } from './goal-store.test-fixture'
import { GoalStore } from './goal-store'
import { linkOfSuggestion } from './goal-target-migration'
import { targetKey } from './goal-target'

const PULL = 'https://github.com/acme/api/pull/12'
const ABOUT_PULL = targetKey('github', 'acme/api', 'pull', '12')

describe('the link a suggestion ended its reason with', () => {
  const said = { title: 'Review the fix', why: `It waits for you. ${PULL}`, ask: 'Review it.' }

  it.each([
    ['is the only address it gives', said],
    ['is in capitals', { ...said, why: `It waits for you. ${PULL.replace('https', 'HTTPS')}` }],
    ['is written again elsewhere', { ...said, ask: `Review it (${PULL}/files).` }]
  ])('is certain when it %s', (_how, words) => {
    expect(linkOfSuggestion(words)).toBe(PULL)
  })

  it.each([
    ['nothing ends with one', { ...said, why: 'It waits for you.' }],
    ['it stands inside the text', { ...said, why: `${PULL} waits for you.` }],
    ['a sentence goes on after it', { ...said, why: `It waits for you. ${PULL}.` }],
    ['another address is named too', { ...said, ask: `Compare it with ${PULL}0.` }],
    ['it opens a place and no one thing', { ...said, why: 'See https://github.com/acme/api' }],
    ['a number is all there is', { ...said, why: 'It waits for you. acme/api#12' }],
    [
      'another is named in capitals',
      { ...said, ask: `Compare HTTPS://GITHUB.COM/acme/api/pull/9.` }
    ],
    ['it carries a token', { ...said, why: 'See https://example.com/report?token=abc123' }]
  ])('is left out when %s', (_how, words) => {
    expect(linkOfSuggestion(words)).toBeNull()
  })
})

describe('a file from before proposals said what they are about', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'goal-migration-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  /** Runs over the file itself, as no store of this version would. */
  const within = <T>(path: string, act: (db: SyncDatabase) => T): T => {
    const db = new SyncDatabase(path)
    try {
      return act(db)
    } finally {
      db.close()
    }
  }

  /** What this version adds to a proposal, as a row from before it has them. */
  const ADDED = {
    assignee_bot_id: null,
    covered_item_uid: null,
    work_kind: null,
    links_weak: 0,
    end_note: null,
    conflict_note: null,
    start_seq: 0
  }

  /** The file as the version before this one left it. */
  const older = (path: string): void =>
    within(path, (db) =>
      db.exec(`DROP INDEX goal_proposals_scope; DROP INDEX goal_proposals_assignee;
        DROP INDEX goal_proposals_conflict;
        DROP TABLE goal_proposal_links; DROP TABLE goal_start_clock;
        DROP TABLE attention_holds; DROP TABLE attention_wakes; DROP TABLE attention_alerts;
        DROP TABLE attention_signals; DROP TABLE attention_rhythm;
        ${Object.keys(ADDED)
          .map((column) => `ALTER TABLE goal_proposals DROP COLUMN ${column};`)
          .join('\n')}
        ALTER TABLE goal_plans DROP COLUMN unstarted;
        UPDATE schema_meta SET value = 2 WHERE key = 'write_floor';
        PRAGMA user_version = 2;`)
    )

  it('names only what the text proves, and changes nothing else in any row', () => {
    const path = join(folder, 'goals.sqlite')
    const store = GoalStore.open(path)
    const looks = madeGoal(store, { kind: 'default', title: 'Look around' })
    const watches = madeGoal(store, { title: 'Watch releases' })
    const add = (
      goal: typeof looks,
      title: string,
      why: string,
      scopeKey: string | null = null,
      evidence: string[] = []
    ): string => {
      const outcome = store.draftProposal(
        goal.botId,
        proposalInput(goal.id, evidence, { title, why, ask: 'Do it.' }),
        evidence.length > 0 ? {} : { suggestion: { id: title } },
        WEDNESDAY
      )
      if (!outcome.ok) {
        throw new Error(outcome.refusal)
      }
      const { id } = outcome.proposal
      within(path, (db) =>
        db.prepare('UPDATE goal_proposals SET scope_key = ? WHERE id = ?').run(scopeKey, id)
      )
      return id
    }
    const cited = foundIn(store, looks, { key: 'cited', url: 'https://github.com/acme/api/pull/9' })
    const seen = foundIn(store, watches, { key: 'seen' })
    const ids = {
      proved: add(looks, 'Review the fix', `It waits for you. ${PULL}`),
      twice: add(looks, 'Look at both', `One follows ${PULL}0 and ${PULL}`),
      unlinked: add(looks, 'Tidy the notes', 'They are out of date.'),
      evidenced: add(looks, 'Look at pull request 9', `It is new. ${PULL}`, null, [cited]),
      triaged: add(watches, 'Fix the release', `It is blocked. ${PULL}`, null, [seen]),
      known: add(looks, 'Merge the fix', `It is ready. ${PULL}`, ABOUT_PULL),
      disagrees: add(looks, 'Read the thread', `It is long. ${PULL}`, targetKey('repo', 'acme/web'))
    }
    store.dispose()
    older(path)
    const rows = (): Record<string, unknown>[] =>
      within(path, (db) => db.prepare('SELECT * FROM goal_proposals ORDER BY id').all())
    const before = rows()

    const opened = GoalStore.open(path)
    const about = Object.fromEntries(
      Object.entries(ids).map(([name, id]) => {
        const { scopeKey, links, linksWeak } = opened.proposal(id)!
        return [name, { scopeKey, links, linksWeak }]
      })
    )
    opened.dispose()
    expect(about).toEqual({
      // Only its text says so, which is shown and proves nothing.
      proved: { scopeKey: null, links: [PULL], linksWeak: true },
      twice: { scopeKey: null, links: [], linksWeak: false },
      unlinked: { scopeKey: null, links: [], linksWeak: false },
      evidenced: { scopeKey: null, links: [], linksWeak: false },
      triaged: { scopeKey: null, links: [], linksWeak: false },
      known: { scopeKey: ABOUT_PULL, links: [PULL], linksWeak: false },
      disagrees: { scopeKey: targetKey('repo', 'acme/web'), links: [], linksWeak: false }
    })
    expect(rows()).toEqual(
      before.map((row) => ({
        ...row,
        ...ADDED,
        ...(row.id === ids.proved ? { links_weak: 1 } : {})
      }))
    )
    // Opened again, there is nothing left to do.
    const settled = rows()
    GoalStore.open(path).dispose()
    expect(rows()).toEqual(settled)
  })
})
