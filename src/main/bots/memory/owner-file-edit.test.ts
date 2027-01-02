import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EntryFields } from '../../../shared/bot-memory/ledger'
import { runDreamConsolidation } from './consolidator'
import { BotMemoryLedgerStore } from './ledger-store'

const owner = { authority: 'owner', source: 'owner-settings' } as const
const start = new Date(2026, 11, 19, 12).getTime()
let folder = ''

beforeEach(() => {
  folder = fs.mkdtempSync(join(tmpdir(), 'owner-file-edit-'))
})
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

const inFolder = (...names: string[]) => join(folder, ...names)
const file = () => fs.readFileSync(inFolder('MEMORY.md'), 'utf8')
const shownLines = () => file().match(/^- \[m_/gm)?.length ?? 0

function bot() {
  const store = new BotMemoryLedgerStore()
  const active = async () => (await store.ensureReady('bot', folder)).active
  const sync = () => store.reconcileIdleOwnerEdit('bot', folder)
  return {
    active,
    sync,
    remember: async (count: number, kind: EntryFields['kind']) => {
      // Where several rules share a line, each is written without this label.
      const label = kind === 'rule' ? 'Rule: ' : ''
      for (let i = 0; i < count; i++) {
        await store.add('bot', folder, { kind, text: `${label}Keep check ${i}` }, owner)
      }
    },
    edit: (id: string, text: string) => store.edit('bot', folder, id, text, owner),
    forget: (id: string) => store.forget('bot', folder, id, owner),
    dream: (count: number) =>
      runDreamConsolidation({
        botId: 'bot',
        folder,
        store,
        firstFrom: start,
        through: start + 1_000,
        trigger: 'night',
        gather: async ({ since }) => ({
          signals: Array.from({ length: count }, (_, i) => ({
            id: `chat m${1000 + i}`,
            at: start + 1 + i,
            evidence: 'chat' as const,
            text: `Learned check ${i}`
          })).filter(({ at }) => at > since),
          chats: 1,
          items: 0
        }),
        assess: async (candidates) =>
          candidates.map((_, candidate) => ({ candidate, keep: true, kind: 'lesson' as const }))
      }),
    /** The owner adds one line, and nothing else may change. */
    expectOnlyAdded: async () => {
      const before = await active()
      fs.appendFileSync(inFolder('MEMORY.md'), '- Never force-push main\n')
      expect(await sync()).toEqual({ reconciled: 1 })
      const after = await active()
      expect(after.slice(0, before.length)).toEqual(before)
      expect(after.slice(before.length).map(({ text }) => text)).toEqual(['Never force-push main'])
    }
  }
}

const writeNotes = (count: number) => {
  fs.rmSync(inFolder('memory', 'notes'), { recursive: true, force: true })
  fs.mkdirSync(inFolder('memory', 'notes'), { recursive: true })
  for (let i = 0; i < count; i++) {
    fs.writeFileSync(inFolder('memory', 'notes', `note-${i}.md`), `# Note ${i}\n`)
  }
}
/** As a version before this one left it. */
const forgetWhatWasShown = () => {
  const path = inFolder('memory', '.render-meta.json')
  const { shownIds: _, ...rest } = JSON.parse(fs.readFileSync(path, 'utf8'))
  fs.writeFileSync(path, JSON.stringify(rest))
}

describe('what the owner changes in MEMORY.md itself', () => {
  it('leaves the lessons that had no room in the file alone', async () => {
    const { dream, expectOnlyAdded, active } = bot()
    await dream(197)
    await dream(197)
    expect(await active()).toHaveLength(197)
    expect(file()).toContain('memory/_dream-lessons.md')
    expect(shownLines()).toBeLessThan(197)
    await expectOnlyAdded()
  })

  it.each([
    ['facts', 'fact', 250, 6, 0],
    ['facts', 'fact', 250, 0, 6],
    // With and without notes, this many rules are written one or two to a line.
    ['rules', 'rule', 188, 6, 0],
    ['rules', 'rule', 188, 0, 6]
  ] as const)(
    'leaves %s alone when the notes changed since (%s, %i, %i to %i notes)',
    async (_, kind, count, notesBefore, notesAfter) => {
      const { remember, expectOnlyAdded, active } = bot()
      writeNotes(notesBefore)
      await remember(count, kind)
      expect(await active()).toHaveLength(count)
      writeNotes(notesAfter)
      await expectOnlyAdded()
    }
  )

  it('leaves everything alone that it cannot tell was in the file', async () => {
    const { remember, active, sync } = bot()
    await remember(3, 'fact')
    const before = await active()
    forgetWhatWasShown()
    const kept = file().split('\n')
    const without = kept.filter((line) => !line.includes('Keep check 1'))
    fs.writeFileSync(inFolder('MEMORY.md'), without.join('\n'))
    expect(await sync()).toEqual({ reconciled: 0 })
    expect(await active()).toEqual(before)
    // It was written again, so the next deletion is one it can tell.
    fs.writeFileSync(inFolder('MEMORY.md'), without.join('\n'))
    expect(await sync()).toEqual({ reconciled: 1 })
    expect((await active()).map(({ text }) => text)).toEqual(['Keep check 0', 'Keep check 2'])
  })

  it('tells a deletion from a file an older version wrote, once it was seen unchanged', async () => {
    const { remember, active, sync } = bot()
    await remember(2, 'fact')
    forgetWhatWasShown()
    expect(await sync()).toEqual({ reconciled: 0 })
    fs.writeFileSync(inFolder('MEMORY.md'), file().replace(/^.*Keep check 1\b.*\n/m, ''))
    expect(await sync()).toEqual({ reconciled: 1 })
    expect((await active()).map(({ text }) => text)).toEqual(['Keep check 0'])
  })

  it('takes an edit to one of several rules on a line for that rule alone', async () => {
    const { remember, active, sync } = bot()
    await remember(210, 'rule')
    const before = await active()
    fs.writeFileSync(inFolder('MEMORY.md'), file().replace(/Keep check 7(?!\d)/, 'Drop check 7'))
    expect(await sync()).toEqual({ reconciled: 1 })
    const after = await active()
    expect(after[7]?.text).toBe('Drop check 7')
    expect(after.filter((_, i) => i !== 7)).toEqual(before.filter((_, i) => i !== 7))
  })

  it('forgets every rule on a line the owner deleted, and no other', async () => {
    const { remember, active, sync } = bot()
    await remember(210, 'rule')
    const line = file()
      .split('\n')
      .find((text) => text.includes(' ; '))!
    const gone = line.match(/m_[a-z0-9]+/g)!
    const before = await active()
    fs.writeFileSync(inFolder('MEMORY.md'), file().replace(`${line}\n`, ''))
    expect(await sync()).toEqual({ reconciled: gone.length })
    expect(gone.length).toBeGreaterThan(1)
    expect(await active()).toEqual(before.filter(({ id }) => !gone.includes(id)))
  })

  it('takes rules cut short for want of room for no edit', async () => {
    const { expectOnlyAdded, active } = bot()
    const store = new BotMemoryLedgerStore()
    for (let i = 0; i < 210; i++) {
      const text = `Keep check ${i} ${'with a concrete example '.repeat(8)}`
      await store.add('bot', folder, { kind: 'rule', text }, owner)
    }
    expect(file()).toContain('\u2026')
    expect(await active()).toHaveLength(210)
    await expectOnlyAdded()
  })

  it('takes a file older than the memory for no change to what was saved since', async () => {
    const { remember, active, edit, forget, sync } = bot()
    await remember(3, 'fact')
    const paths = [inFolder('MEMORY.md'), inFolder('memory', '.render-meta.json')]
    const older = paths.map((path) => fs.readFileSync(path, 'utf8'))
    const [first, second] = await active()
    await forget(first!.id)
    await edit(second!.id, 'Keep check 1 twice')
    const before = await active()
    // The memory was saved, and writing the files failed.
    paths.forEach((path, i) => fs.writeFileSync(path, older[i]!))
    fs.writeFileSync(paths[0]!, older[0]!.replace(/^.*Keep check 2.*\n/m, ''))
    expect(await sync()).toEqual({ reconciled: 0 })
    expect(await active()).toEqual(before)
  })

  it('keeps a memory whose line the owner put a secret in, without the secret', async () => {
    const { remember, active, sync } = bot()
    await remember(2, 'fact')
    const before = await active()
    const secret = `ghp_${'a1B2c3D4'.repeat(5)}`
    fs.writeFileSync(
      inFolder('MEMORY.md'),
      file().replace('Keep check 1', `Keep check 1 ${secret}`)
    )
    expect(await sync()).toEqual({ reconciled: 0 })
    expect(await active()).toEqual(before)
    expect(file()).not.toContain(secret)
  })
})
