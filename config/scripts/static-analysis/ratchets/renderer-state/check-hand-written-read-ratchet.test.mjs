import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScannedFile, main } from './check-hand-written-read-ratchet.mjs'
import { findHandWrittenReads } from './hand-written-read-patterns.mjs'

const count =
  (pattern) =>
  (source, modules = {}) =>
    findHandWrittenReads('src/renderer/src/components/bots/Shelf.tsx', source, (_, from) =>
      from in modules ? { file: `${from}.tsx`, text: modules[from] } : null
    ).filter((entry) => entry.pattern === pattern).length

/** A component that keeps `books`, `failed`, `loading` and the newest request's number. */
const shelf = (body) => `
  function Shelf({ id }) {
    const [books, setBooks] = useState([])
    const [failed, setFailed] = useState(null)
    const [loading, setLoading] = useState(false)
    const latest = useRef(0)
    ${body}
  }`

describe('own loading or failed state', () => {
  const states = count('own loading or failed state')

  it('finds a read an effect runs that keeps its failure or its end', () => {
    expect(
      [
        `useEffect(() => {
          listBooks(id).then(setBooks, () => setFailed(true))
        }, [id])`,
        `useEffect(() => {
          listBooks(id).then(setBooks).catch(() => setBooks([]))
        }, [id])`,
        `useEffect(() => {
          void listBooks(id).then(setBooks).finally(() => setLoading(false))
        }, [id])`,
        `const load = useCallback(async () => {
          try { setBooks(await listBooks(id)) } catch { setFailed(true) }
        }, [id])
        useEffect(() => void load(), [load])`,
        `const fail = () => setFailed(true)
        useEffect(() => {
          listBooks(id).then(setBooks).catch(() => fail())
        }, [id])`,
        `useEffect(() => {
          latest.current = 1
          listBooks(id).finally(() => { latest.current = 0 })
        }, [id])`
      ].map((body) => states(shelf(body)))
    ).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('finds one a click runs when the request says it reads', () => {
    expect(
      [
        'const retry = () => listBooks(id).finally(() => setLoading(false))',
        `const retry = async () => {
          try { await callRuntimeRpc(host, 'library.books', {}) } finally { setLoading(false) }
        }`,
        `const retry = () =>
          Promise.all([loadBooks(id), loadShelves(id)]).catch(() => setFailed(true))`,
        `const request = scanShelves(id)
        const retry = () => request.catch(() => setFailed(true))`
      ].map((body) => states(shelf(body)))
    ).toEqual([1, 1, 1, 1])
  })

  it('finds a page asked for by what it gives back', () => {
    expect(
      states(
        shelf(`const more = () => {
          void api.shelfHistory({ id, before }).then(setBooks).finally(() => setLoading(false))
        }`)
      )
    ).toBe(1)
  })

  it('finds a read beside a change only when its answer is kept', () => {
    const beside = (rest) =>
      shelf(`const save = async () => {
        try { await saveBook(id); ${rest} } catch { setFailed(true) }
      }`)
    expect(
      [
        'setBooks(await listBooks(id))',
        'const next = await listBooks(id); setBooks(next.books)',
        'await Promise.all([listBooks(id)]).then(([next]) => setBooks(next))',
        'await refreshBooks(id)',
        'const next = await listBooks(id); if (next.length > 0) { await moveBooks(next) }'
      ].map((rest) => states(beside(rest)))
    ).toEqual([1, 1, 1, 0, 0])
  })

  it('leaves alone a read that only closes something when it fails', () => {
    const closing = (handler) =>
      shelf(`const [isOpen, setIsOpen] = useState(false)
        const close = () => setIsOpen(false)
        useEffect(() => void listBooks(id).then(setBooks).catch(() => { ${handler} }), [id])`)
    expect(
      ['setIsOpen(false)', 'close()', 'setIsOpen(false); setFailed(true)', 'setIsOpen(true)'].map(
        (handler) => states(closing(handler))
      )
    ).toEqual([0, 0, 1, 1])
  })

  it('finds a loading flag kept in the app store', () => {
    expect(
      states(`function Ports() {
        const setPortsScanning = useAppStore((s) => s.setPortsScanning)
        const scan = () => scanPorts().finally(() => setPortsScanning(false))
      }`)
    ).toBe(1)
  })

  it('finds a request number, and counts a read that also keeps its failure once', () => {
    const numbered = (rest) =>
      shelf(`const load = async () => {
        const turn = ++latest.current
        ${rest}
      }`)
    expect(
      [
        'const next = await settle(id); if (turn !== latest.current) return; setBooks(next)',
        'await ask(id).then((next) => turn === latest.current && setBooks(next))',
        `try { setBooks(await listBooks(id)) } catch {
          if (turn === latest.current) setFailed(true)
        }`
      ].map((rest) => states(numbered(rest)))
    ).toEqual([1, 1, 1])
  })

  it('leaves alone what changes something', () => {
    expect(
      [
        `const save = async () => {
          setLoading(true)
          try { await saveBook(id) } catch { setFailed(true) } finally { setLoading(false) }
        }`,
        "const rename = () => callRuntimeRpc(host, 'library.rename', {}).catch(() => setFailed(true))",
        'useEffect(() => void addBook(id).catch(() => setFailed(true)), [id])',
        `const tidy = () =>
          findLooseBooks(id)
            .then(async (loose) => { await moveBooks(loose) })
            .catch(() => setFailed(true))`,
        `const save = async () => {
          const turn = ++latest.current
          const saved = await saveBook(id)
          if (turn === latest.current) setBooks(saved)
        }`
      ].map((body) => states(shelf(body)))
    ).toEqual([0, 0, 0, 0, 0])
  })

  it('leaves alone a read that keeps nothing about how it went', () => {
    expect(
      [
        'useEffect(() => void listBooks(id).then(setBooks).catch(() => {}), [id])',
        'useEffect(() => void listBooks(id).catch((e) => console.error(e)), [id])',
        'const press = () => showBook(id).catch(() => toast.error(t("shelf.failed", "No luck")))',
        'const turn = ++latest.current',
        'const { read } = useCachedAsync(cache, { id }, listBooks)'
      ].map((body) => states(shelf(body)))
    ).toEqual([0, 0, 0, 0, 0])
  })

  it('leaves alone the shared reads, which are the only files that may make an answer', () => {
    const own = shelf('useEffect(() => void listBooks(id).catch(() => setFailed(true)), [id])')
    expect(states(own)).toBe(1)
    expect(states(`import { readStateFrom } from '@/lib/read-state/make-read-state'\n${own}`)).toBe(
      0
    )
    expect(states(`import type { ReadState } from '@/lib/read-state/read-state'\n${own}`)).toBe(1)
  })
})

describe('raw error text', () => {
  const texts = count('raw error text')
  const caught = (handler) =>
    shelf(
      `useEffect(() => void listBooks(id).then(setBooks).catch((error) => { ${handler} }), [id])`
    )

  it('finds a failed read whose own words are shown or kept', () => {
    expect(
      [
        'toast.error(error.message)',
        "toast.error(t('shelf.failed', 'No luck'), { description: String(error) })",
        "toast.error(t('shelf.failed', 'No luck: {{why}}', { why: errorMessage(error) }))",
        'setFailed(error instanceof Error ? error.message : String(error))',
        'setFailed(botToolErrorMessage(error).trim())',
        'setFailed(`Failed: ${error}`)',
        "const message = messageOf(error); setBooks((old) => ({ ...old, status: 'error', message }))",
        'const answer = { books: [], error: messageOf(error) }; setBooks(answer)',
        "publishShelf(id, { status: 'failed', error: botErrorMessage(error) })",
        'shelves.get(id).error = error.message'
      ].map((handler) => texts(caught(handler)))
    ).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('finds it in a module that keeps its answers outside React', () => {
    expect(
      texts(`async function read(entry) {
        let error = null
        const books = await callRuntimeRpc(entry.host, 'library.books', {}).catch((failure) => {
          error = errorMessage(failure)
          return null
        })
        entry.view = { books, error }
      }`)
    ).toBe(1)
  })

  it('finds it in markup, when the read keeps the error itself', () => {
    const drawn = (markup) =>
      shelf(`useEffect(() => void listBooks(id).catch((error) => setFailed(error)), [id])
      return ${markup}`)
    expect(
      [
        '<p>{failed.message}</p>',
        '<p title={errorMessage(failed)} />',
        '<ErrorDetailsBlock details={errorMessage(failed)} />',
        '<EmptyState {...describeLoadFailure(failed, noun, t)} />'
      ].map((markup) => texts(drawn(markup)))
    ).toEqual([1, 1, 0, 0])
  })

  it('leaves alone a change whose key looks like a method, and one that a key press runs', () => {
    const shown = '.catch((error) => toast.error(error.message))'
    expect(
      [
        `const save = () => saveSetting('notify.sounds', true)${shown}`,
        `useEffect(() => {
          const onKeyDown = () => void act(id)${shown}
          window.addEventListener('keydown', onKeyDown)
          return () => window.removeEventListener('keydown', onKeyDown)
        }, [id])`,
        `useEffect(() => addShelfListener('keydown', () => void act(id)${shown}), [id])`,
        `useEffect(() => {
          const turn = back ? undoMove() : redoMove()
          void turn${shown}
        }, [back])`
      ].map((body) => texts(shelf(body)))
    ).toEqual([0, 0, 0, 0])
    expect(
      [
        `useEffect(() => void window.addEventListener('focus', () => act(id)${shown}), [id])`,
        `useEffect(() => void addEventListener('keydown', () => listBooks(id)${shown}), [id])`,
        `const show = () => callLibrary(host, 'library.books')${shown}`
      ].map((body) => texts(shelf(body)))
    ).toEqual([1, 1, 1])
  })

  it('leaves alone text that is only logged, compared or described, and the error of a change', () => {
    expect(
      [
        'console.error(error.message)',
        "console.error('read failed', { why: error.message })",
        "if (error.message === 'gone') { setBooks([]) }",
        "setFailed(error.message.includes('offline') ? 'offline' : 'failed')",
        "setFailed(describeLoadFailure(error, t('shelf.noun', 'books'), t))",
        'throw new Error(error.message)'
      ].map((handler) => texts(caught(handler)))
    ).toEqual([0, 0, 0, 0, 0, 0])
    expect(
      texts(shelf('const save = () => saveBook(id).catch((error) => toast.error(error.message))'))
    ).toBe(0)
  })
})

describe('loose useCachedAsync field', () => {
  const fields = count('loose useCachedAsync field')
  const cached = (body) => `import { useCachedAsync } from '@/hooks/use-cached-async'
    function Shelf() { ${body} }`

  it('finds each loose field once per read, however it is taken', () => {
    expect(
      [
        'const { data, loaded, error, loading } = useCachedAsync(cache, scope, load)',
        'const { data: books = [], refresh } = useCachedAsync(cache, scope, load)',
        'const books = useCachedAsync(cache, scope, load).data ?? []',
        `const shelf = useCachedAsync(cache, scope, load)
        return shelf.error ? shelf.error : shelf.loaded ? shelf.data : null`,
        `const shelf = useCachedAsync(cache, scope, load)
        const { data, refresh } = shelf`
      ].map((body) => fields(cached(body)))
    ).toEqual([4, 1, 1, 3, 1])
  })

  it('leaves alone the shared answer, the actions and other hooks', () => {
    expect(
      [
        'const { read, refresh, update } = useCachedAsync(cache, scope, load)',
        'const shelf = useCachedAsync(cache, scope, load); return shelf.read',
        'const { data, error } = useShelf()'
      ].map((body) => fields(cached(body)))
    ).toEqual([0, 0, 0])
  })

  it('follows an import under another name', () => {
    expect(
      fields(`import { useCachedAsync as useKept } from '@/hooks/use-cached-async'
        function Shelf() { const { data } = useKept(cache, scope, load) }`)
    ).toBe(1)
  })
})

describe('made-up value for an unknown answer', () => {
  const defaults = count('made-up value for an unknown answer')

  it('finds a list, count, text or switch made up until the answer is ready', () => {
    expect(
      [
        "const books = read.status === 'ready' ? read.value : []",
        'const books = read.status === "ready" ? read.value : []',
        "const total = read.status === 'ready' ? read.value.length : 0",
        "const name = setting.state === 'ready' ? setting.value : ''",
        "const on = setting.state === 'ready' ? setting.value : true",
        "const books = read.status !== 'ready' ? [] : read.books",
        "const books = open && read.status === 'ready' ? read.books : new Map()",
        "const NONE: Book[] = []\nconst books = read.status === 'ready' ? read.books : NONE"
      ].map(defaults)
    ).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('leaves alone a default that still says unknown, and choices that take no value', () => {
    expect(
      [
        "const books = read.status === 'ready' ? read.value : null",
        "const books = read.status === 'ready' ? read.value : undefined",
        "const books = read.status === 'ready' ? read.value : lastBooks",
        "const tone = read.status === 'ready' ? 'calm' : ''",
        "const books = read.status === 'failed' ? read.kept : []"
      ].map(defaults)
    ).toEqual([0, 0, 0, 0, 0])
  })
})

describe('ignored failure', () => {
  const ignored = count('ignored failure')
  const effect = (body) => shelf(`useEffect(() => { ${body} }, [id])`)

  it('finds a read whose answer is kept and whose failure goes nowhere', () => {
    expect(
      [
        'void listBooks(id).then(setBooks).catch(() => {})',
        'void listBooks(id).then(setBooks, () => undefined)',
        'void listBooks(id).then((next) => { if (live) setBooks(next) }).catch(console.error)',
        "void listBooks(id).then(setBooks).catch((error) => { console.warn('no books', error) })",
        'void listBooks(id).then(setBooks).catch(() => { if (!live) { return } })',
        'void (async () => { try { setBooks(await listBooks(id)) } catch {} })()',
        'const load = async () => { try { const next = await listBooks(id); setBooks(next.books) } catch { return } }; void load()'
      ].map((body) => ignored(effect(body)))
    ).toEqual([1, 1, 1, 1, 1, 1, 1])
  })

  it('finds an empty answer made up from a failure', () => {
    expect(
      [
        'void listBooks(id).catch(() => []).then(setBooks)',
        'void listBooks(id).then((next) => next.books, () => false).then((next) => setBooks(next))',
        'void (async () => { setBooks(await listBooks(id).catch(() => [])) })()',
        'void (async () => { const next = await listBooks(id).catch(() => { return [] }); setBooks(next) })()',
        'void Promise.all([listBooks(id).catch(() => []), listShelves(id)]).then(([next]) => setBooks(next)).catch(() => setFailed(true))'
      ].map((body) => ignored(effect(body)))
    ).toEqual([1, 1, 1, 1, 1])
  })

  it('finds a call straight to the computer that nobody handles', () => {
    expect(
      [
        'void window.api.library.listBooks(id).then(setBooks)',
        "void callLibrary(host, 'library.books').then(setBooks)",
        'void askLibrary(id).then(setBooks)'
      ].map((body) => ignored(effect(body)))
    ).toEqual([1, 1, 0])
  })

  it('leaves alone a failure that is handled or handed on, and one already counted', () => {
    expect(
      [
        'void listBooks(id).then(setBooks).catch(() => setFailed(true))',
        "void listBooks(id).then(setBooks).catch(() => toast.error(t('shelf.failed', 'No luck')))",
        'void listBooks(id).then(setBooks).catch(report)',
        'void listBooks(id).catch(() => null).then((next) => setBooks(next ?? lastBooks))',
        'void (async () => { const next = await listBooks(id).catch(() => null); setBooks(next) })()',
        "void listBooks(id).catch(() => 'failed').then(setBooks)",
        'void listBooks(id).then(setBooks).catch(() => {}).finally(() => setLoading(false))'
      ].map((body) => ignored(effect(body)))
    ).toEqual([0, 0, 0, 0, 0, 0, 0])
  })

  it('leaves alone what keeps no answer, asks for an ability, changes something or follows a failure', () => {
    expect(
      [
        'void listBooks(id).catch(() => {})',
        'const poll = async () => { try { await refreshBooks(id) } catch {} }; void poll()',
        'void probeShelf(id).then(setBooks).catch(() => {})',
        'void hostSupportsShelves(id).then(setBooks).catch(() => false)',
        'void addBook(id).then(setBooks).catch(() => {})',
        'void addBook(id).catch(() => { toast(t("no", "No")); void listBooks(id).then(setBooks).catch(() => {}) })'
      ].map((body) => ignored(effect(body)))
    ).toEqual([0, 0, 0, 0, 0, 0])
  })
})

describe('live region beside ReadArea', () => {
  const regions = count('live region beside ReadArea')
  const AREA = "import { ReadArea } from '@/components/ui/ReadArea'"
  const beside = (markup, before = '') => `${AREA}
    function Shelf() { ${before}; return <div><ReadArea read={shelf.read} />${markup}</div> }`

  it('finds one that says the drawn read is loading or failed', () => {
    const line = '<p role="status">Loading</p>'
    expect(
      [
        [`{shelf.read.status === 'loading' && ${line}}`],
        [`{shelf.read.status === 'failed' ? <p aria-live="polite">No</p> : null}`],
        [`{shelf.read.status !== 'ready' ? ${line} : <Count />}`],
        [`{shelf.read.status === 'ready' ? <Count /> : ${line}}`],
        [`{shelf.read.stale && ${line}}`],
        [
          `{isLoading && open ? ${line} : null}`,
          "const isLoading = shelf.read.status === 'loading'"
        ],
        [`{failure !== null && ${line}}`, 'const failure = shownReadFailure(shelf.read)'],
        [`{shelf.loading && ${line}}`],
        ["<p role=\"status\">{shelf.read.status === 'loading' ? t('loading', 'Loading') : ''}</p>"],
        ['<section aria-live="polite"><ReadArea read={shelf.read} /></section>'],
        ['<ReadArea read={shelf.read} loading={<p role="status">Loading</p>} />'],
        [line, `if (shelf.read.status === 'loading') { return ${line} }`]
      ].map(([markup, before]) => regions(beside(markup, before)))
    ).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1])
  })

  it('leaves alone one that says something else, or that the area itself announces', () => {
    expect(
      [
        '<p role="status">Saved</p>',
        '{saved && <p role="status">Saved</p>}',
        '{shelf.read.status === \'ready\' && saved ? <p role="status">Saved</p> : null}',
        '{shelf.read.status === \'loading\' || saving ? <p role="status">Working</p> : null}',
        '{other.status === \'loading\' && <p role="status">Loading</p>}',
        '{shelf.read.status === \'away\' && <p role="status">Away</p>}',
        '{shelf.read.status === \'loading\' && <p aria-live="off">Loading</p>}',
        '<ReadArea read={shelf.read} failureLine={({ role }) => <p role={role}>No</p>} />',
        '<ReadArea read={shelf.read}>{() => <p role="status">Saved</p>}</ReadArea>'
      ].map((markup) => regions(beside(markup)))
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('follows the component through an alias or a re-export, and not another of its kind', () => {
    const drawn = (head, tag, modules) =>
      regions(
        `${head}
        const Shelf = () =>
          <div><${tag} read={read} />{read.status === 'loading' && <p role="status">Loading</p>}</div>`,
        modules
      )
    const parts = "import { ShelfRead } from './parts'"
    expect([
      drawn("import { ReadArea as Area } from '@/components/ui/ReadArea'", 'Area'),
      drawn("import * as ui from '@/components/ui/ReadArea'", 'ui.ReadArea'),
      drawn(`${AREA}\nconst Area = ReadArea`, 'Area'),
      drawn(parts, 'ShelfRead', {
        './parts': "export { ReadArea as ShelfRead } from '@/components/ui/ReadArea'"
      }),
      drawn(parts, 'ShelfRead', {
        './parts': `${AREA}\nexport const ShelfRead = ReadArea`
      }),
      drawn(parts, 'ShelfRead', {
        './parts': "export * from './more' // ReadArea",
        './more': `${AREA}\nexport { ReadArea as ShelfRead }`
      }),
      drawn("import ShelfRead from './parts'", 'ShelfRead', {
        './parts': `${AREA}\nexport default ReadArea`
      }),
      drawn(parts, 'ShelfRead', { './parts': 'export function ShelfRead() {} // ReadArea' }),
      drawn(parts, 'ShelfRead')
    ]).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 0])
  })
})

describe('the ratchet', () => {
  const BASELINE = 'config/hand-written-read-baseline.txt'
  const settings = (file) => `src/renderer/src/components/settings/${file}`
  const ONE = shelf('useEffect(() => void listBooks(id).catch(() => setFailed(true)), [id])')
  const TWO = `${ONE}\nconst books = read.status === 'ready' ? read.value : []`
  const roots = []
  let errors = []

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    for (const root of roots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  function write(root, files) {
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
      fs.writeFileSync(path.join(root, rel), text)
    }
    execFileSync('git', ['add', '-A'], { cwd: root })
  }

  function repo(files) {
    errors = []
    vi.spyOn(console, 'error').mockImplementation((line) => errors.push(line))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hand-written-read-ratchet-'))
    roots.push(root)
    const git = (...args) => execFileSync('git', args, { cwd: root })
    git('init', '-q')
    write(root, files)
    // Pruning looks for renames since this commit.
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Start')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    vi.stubEnv('KNOTPORT_CODE_QUALITY_BASE', '')
    return root
  }

  const rows = (root) =>
    fs
      .readFileSync(path.join(root, BASELINE), 'utf8')
      .split('\n')
      .filter((line) => line && !line.startsWith('#'))

  it('passes at the baseline and fails above it, saying what was found and what to use', () => {
    const file = settings('Shelf.tsx')
    const root = repo({ [BASELINE]: `# Notes\n1 ${file}\n`, [file]: ONE })
    expect(main(root)).toBe(0)

    write(root, { [file]: TWO })
    expect(main(root)).toBe(1)
    expect(errors[0]).toMatch(
      /^src\/renderer\/src\/components\/settings\/Shelf\.tsx: 2 hand-written read state\(s\), baseline allows 1\. Found own loading or failed state \(line \d+\), made-up value for an unknown answer \(line \d+\)\.$/
    )
    expect(errors[1]).toContain('useCachedAsync')
  })

  it('starts a new file at zero, in each of the three areas and nowhere else', () => {
    const areas = ['settings', 'bots', 'right-sidebar']
    const results = [...areas, 'sidebar'].map((area) =>
      main(repo({ [`src/renderer/src/components/${area}/new/Shelf.tsx`]: ONE }))
    )
    expect(results).toEqual([1, 1, 1, 0])
  })

  it('only goes down: a count below the baseline fails until it is pruned', () => {
    const [fixed, kept, gone] = ['Fixed.tsx', 'Kept.tsx', 'Gone.tsx'].map(settings)
    const root = repo({
      [BASELINE]: `2 ${fixed}\n1 ${kept} # waits on the host\n1 ${gone}\n`,
      [fixed]: ONE,
      [kept]: ONE
    })
    expect(main(root)).toBe(1)
    expect(main(root, '--prune')).toBe(0)
    expect(rows(root)).toEqual([`1 ${fixed}`, `1 ${kept} # waits on the host`])
    expect(main(root)).toBe(0)
  })

  it('carries the count of a moved file to its new path', () => {
    const [from, to] = ['Shelf.tsx', 'shelf/Shelf.tsx'].map(settings)
    const root = repo({ [BASELINE]: `1 ${from}\n`, [from]: ONE })
    fs.rmSync(path.join(root, from))
    write(root, { [to]: ONE })
    expect(main(root)).toBe(1)
    expect(main(root, '--prune')).toBe(0)
    expect(rows(root)).toEqual([`1 ${to}`])
  })

  it('never raises a count or adds a file when pruned', () => {
    const [grown, added] = ['Grown.tsx', 'Added.tsx'].map(settings)
    const root = repo({ [BASELINE]: `1 ${grown}\n`, [grown]: TWO, [added]: ONE })
    main(root, '--prune')
    expect(rows(root)).toEqual([`1 ${grown}`])
    expect(main(root)).toBe(1)
  })

  it('skips tests and fixtures', () => {
    expect(
      ['Shelf.tsx', 'use-shelf.ts', 'Shelf.test.tsx', 'Shelf.fixture.tsx', 'shelf.d.ts'].map(
        (file) => isScannedFile(settings(file))
      )
    ).toEqual([true, true, false, false, false])
  })
})
