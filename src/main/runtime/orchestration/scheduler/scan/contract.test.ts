import { expect, it } from 'vitest'
import { parseScans, scanInput, scanPeer, scanPrompt } from './contract'

const task = (key: string, title: string) =>
  scanInput(key, { title, status: 'working', links: [], ref: `#${key.slice(-2)}` })
const placed = (index: number, extra: Record<string, unknown> = {}) => ({
  index,
  quadrant: 1,
  x: 0.8,
  y: 0.9,
  after: [],
  modules: [],
  minutes: 20,
  tier: 'L2',
  rationale: 'Ready to start.',
  ...extra
})

it('relates a batch to the whole open backlog with a reason for each relation', () => {
  const batch = [task('item:83', 'Build toolbar A'), task('item:54', 'Acceptance build')]
  const peers = [
    scanPeer(task('item:84', 'Build toolbar A grouping')),
    scanPeer(task('item:60', 'Ship the release')),
    // A peer that is also in the batch is listed once, as a task to place.
    scanPeer(batch[0])
  ]
  const prompt = scanPrompt(batch, peers).split('\n')
  expect(JSON.parse(prompt.at(-1)!).map((entry: { index: number }) => entry.index)).toEqual([0, 1])
  expect(JSON.parse(prompt.at(-2)!)).toEqual([
    expect.objectContaining({ index: 2, title: 'Build toolbar A grouping' }),
    expect.objectContaining({ index: 3, title: 'Ship the release' })
  ])
  const reply = [
    placed(0, {
      conflicts: [
        { index: 2, reason: 'Both build the same toolbar.' },
        { index: 0, reason: 'Self.' }
      ]
    }),
    placed(1, { after: [{ index: 3, reason: 'Ships after the release.' }, 0], conflicts: [3] })
  ]
  const scans = parseScans(JSON.stringify(reply), batch, peers)
  expect(scans.get('item:83')).toMatchObject({
    after: [],
    links: [{ key: 'item:84', kind: 'conflict', reason: 'Both build the same toolbar.' }]
  })
  // A task named as both prerequisite and conflict keeps the ordering relation only.
  expect(scans.get('item:54')).toMatchObject({
    after: ['item:60', 'item:83'],
    links: [
      { key: 'item:60', kind: 'after', reason: 'Ships after the release.' },
      { key: 'item:83', kind: 'after' }
    ]
  })
})

it('accepts a fenced reply and rejects out-of-range placements', () => {
  const batch = [task('item:19', 'Route messages')]
  const fenced = `\`\`\`json\n${JSON.stringify([placed(0)])}\n\`\`\``
  expect(parseScans(fenced, batch).get('item:19')?.preference.preferredLane).toBe(1)
  expect(() => parseScans(JSON.stringify([placed(1)]), batch)).toThrow('Invalid scan index')
  // A relation to an unknown index is dropped rather than invented.
  expect(
    parseScans(JSON.stringify([placed(0, { after: [7] })]), batch).get('item:19')?.after
  ).toEqual([])
})
