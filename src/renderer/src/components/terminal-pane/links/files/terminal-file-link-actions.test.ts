import { afterEach, expect, it, vi } from 'vitest'
import { buildFileLinkActions } from './terminal-file-link-actions'
import { openDetectedFilePath } from './terminal-file-open-routing'
import type * as PathMapping from '../../host-files/terminal-file-path-mapping'

vi.mock('./terminal-file-open-routing', () => ({ openDetectedFilePath: vi.fn() }))
vi.mock('./terminal-worktree-path-link', () => ({
  resolveKnownWorktreeRootPathLink: () => null
}))
vi.mock('../../host-files/terminal-file-path-mapping', async (importOriginal) => ({
  ...(await importOriginal<typeof PathMapping>()),
  getTerminalFileContext: () => ({
    worktreeId: 'wt-html',
    worktreePath: '/Users/demo/project',
    target: { kind: 'local' },
    sourceHostResolved: true
  }),
  shouldOpenTerminalFileWithSystemDefault: () => true
}))

// The menu on a chat link to a bot's local HTML page: it is a page, so it offers the browsers.
const PAGE =
  '/Users/demo/agent-session-attachments/50000000-0000-4000-9000-000000000000/preview.html'
const deps = { worktreeId: 'wt-html', worktreePath: '/Users/demo/project', hostFileOnly: true }

afterEach(() => {
  vi.clearAllMocks()
})

it('offers Knotport Browser for a local HTML file and opens the file there', () => {
  const actions = buildFileLinkActions(PAGE, null, null, deps, { kind: 'local' })
  const rows = [actions.primary, actions.alternate, ...(actions.secondaryActions ?? [])]
  const knotport = rows.find((row) => row?.label === 'Knotport Browser')

  expect(actions.kind).toBe('file')
  expect(actions.destination).toBe(PAGE)
  expect(rows.map((row) => row?.label)).toContain('System Browser')
  expect(knotport?.external).toBe(false)

  void knotport!.run()
  expect(openDetectedFilePath).toHaveBeenCalledWith(PAGE, null, null, {
    ...deps,
    browserDestination: 'knotport'
  })
})

it('keeps Open file for a file that is not a page', () => {
  const notes = PAGE.replace('preview.html', 'review.md')
  const actions = buildFileLinkActions(notes, null, null, deps, { kind: 'local' })

  expect(actions.primary.label).toBe('Open file')
  void actions.primary.run()
  expect(openDetectedFilePath).toHaveBeenCalledWith(notes, null, null, deps)
})
