import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScannedFile, main } from './check-hand-written-read-ratchet.mjs'
import { findHandWrittenReads } from './hand-written-read-patterns.mjs'

const found = (source) =>
  findHandWrittenReads('src/renderer/src/components/bots/Shelf.tsx', source).map(
    ({ pattern, line }) => `${line} ${pattern}`
  )
const count = (pattern) => (source) =>
  found(source).filter((entry) => entry.endsWith(pattern)).length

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
        `const shelf = useCachedAsync(cache, scope, load)
        return shelf.error ? shelf.error : shelf.loaded ? shelf.data : null`,
        `const shelf = useCachedAsync(cache, scope, load)
        const { data, refresh } = shelf`
      ].map((body) => fields(cached(body)))
    ).toEqual([4, 1, 3, 1])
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
        "const total = read.status === 'ready' ? read.value.length : 0",
        "const name = setting.state === 'ready' ? setting.value : ''",
        "const on = setting.state === 'ready' ? setting.value : true",
        "const books = read.status !== 'ready' ? [] : read.books",
        "const books = open && read.status === 'ready' ? read.books : new Map()",
        "const NONE: Book[] = []\nconst books = read.status === 'ready' ? read.books : NONE"
      ].map(defaults)
    ).toEqual([1, 1, 1, 1, 1, 1, 1])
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

describe('live region beside ReadArea', () => {
  const regions = count('live region beside ReadArea')
  const beside = (markup) => `const Shelf = () => <div><ReadArea read={read} />${markup}</div>`

  it('finds one only in a file that draws ReadArea', () => {
    const region = '<p role="status">Loading</p>'
    expect(regions(beside(region))).toBe(1)
    expect(regions(`const Shelf = () => <div>${region}</div>`)).toBe(0)
  })

  it('counts an element once, and not one that stays quiet', () => {
    expect(
      [
        '<p role="status" aria-live="polite">Loading</p>',
        "<p role={failed ? 'alert' : 'status'} />",
        '<p aria-live="off" />',
        '<p role="list" />'
      ].map((markup) => regions(beside(markup)))
    ).toEqual([1, 1, 0, 0])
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
    execFileSync('git', ['init', '-q'], { cwd: root })
    write(root, files)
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
