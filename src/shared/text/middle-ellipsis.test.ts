import { describe, expect, it, vi } from 'vitest'
import {
  emailEllipsis,
  middleEllipsis,
  pathEllipsis,
  smartEllipsis,
  urlEllipsis,
  type SmartEllipsisMode
} from './middle-ellipsis'

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' })
const graphemes = (text: string): string[] =>
  Array.from(segmenter.segment(text), (part) => part.segment)

/** Every grapheme is one wide, however many characters it is made of. */
const fitsIn = (width: number) => (candidate: string) => graphemes(candidate).length <= width
const count = (text: string, part: string): number => text.split(part).length - 1

const FAMILY = '👩‍👩‍👧‍👦'
/** Chinese, which has no spaces to cut at. */
const NO_SPACES =
  '\u6e2f\u53e3\u6f6e\u6c50\u6807\u7b7e\u5728\u7a84\u680f\u91cc\u7684\u7f29\u77ed\u65b9\u5f0f'
const FILE = 'packages/harbor/src/components/tide-table/TideTableHeader.tsx'
const BRANCH = 'feature/harbor/shorten-long-tide-labels-204'
const PULL_REQUEST = 'https://github.com/example/harbor-lights/pull/204'

describe('middleEllipsis', () => {
  it('keeps both ends, and gives the end the odd character', () => {
    expect(middleEllipsis('abcdefghij', fitsIn(6))).toBe('ab…hij')
    expect(middleEllipsis('abcdefghij', fitsIn(5))).toBe('ab…ij')
  })

  it('never splits an emoji, an accented letter or a flag', () => {
    const text = `${FAMILY}🇳🇴e\u0301${FAMILY}🇳🇴e\u0301${FAMILY}`
    expect(middleEllipsis(text, fitsIn(5))).toBe(`${FAMILY}🇳🇴…e\u0301${FAMILY}`)
  })

  it('cuts between code points where graphemes are not known', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined })
    try {
      const cut = middleEllipsis('🌿🌊🌿🌊🌿🌊', (candidate) => Array.from(candidate).length <= 4)
      expect(cut).toBe('🌿…🌿🌊')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shortens text without spaces the same way', () => {
    expect(middleEllipsis(NO_SPACES, fitsIn(7))).toBe('\u6e2f\u53e3\u6f6e…\u77ed\u65b9\u5f0f')
  })

  it('leaves no gap beside the cut', () => {
    expect(middleEllipsis('Harbor notes for spring', fitsIn(14))).toBe('Harbor…spring')
  })

  it('draws one ellipsis where the text brought its own', () => {
    expect(middleEllipsis('Harbor … notes … for … spring', fitsIn(17))).not.toMatch(/…\s*…/)
    expect(middleEllipsis('abc……………………xyz', fitsIn(8))).toBe('abc…xyz')
  })

  it('leaves no dot of the text beside the cut, where it would read as more of them', () => {
    expect(middleEllipsis('tide.tables.of.the.harbor', fitsIn(11))).toBe('tide…harbor')
    expect(emailEllipsis('marina.lights@example.com', fitsIn(14))).toBe('marina…ple.com')
    expect(emailEllipsis('marina@harbor.example.com', fitsIn(15))).toBe('marina@harb…com')
  })

  it('gives the start the room of a single last letter', () => {
    expect(middleEllipsis('harbor', fitsIn(3))).toBe('ha…')
    expect(middleEllipsis('harbor', fitsIn(4))).toBe('h…or')
  })
})

describe('emailEllipsis', () => {
  it('keeps two long emails on one domain apart by cutting the domain, not the name', () => {
    const domain = 'northwind-industries-holdings.example.com'
    const first = emailEllipsis(`bartholomew.fitzgerald@${domain}`, fitsIn(40))
    const second = emailEllipsis(`bartholomew.fitzgerald+harbor-team@${domain}`, fitsIn(40))
    expect(first).toBe('bartholomew.fitzgerald@northwin…mple.com')
    expect(second).toBe('bartholomew.fitzgerald+harbor-team@no…om')
  })

  it('cuts a name too long to keep, and text that is no email, in the middle', () => {
    expect(emailEllipsis('bartholomew.fitzgerald@example.com', fitsIn(13))).toBe('bartho…le.com')
    expect(emailEllipsis('Signed in with a passkey', fitsIn(11))).toBe('Signe…sskey')
  })
})

describe('pathEllipsis', () => {
  it.each([
    [60, 'packages/harbor/src/components/…/TideTableHeader.tsx'],
    [40, 'packages/harbor/…/TideTableHeader.tsx'],
    [32, 'packages/…/TideTableHeader.tsx'],
    [24, '…/TideTableHeader.tsx'],
    [19, 'TideTableHeader.tsx'],
    [15, 'TideTab…der.tsx']
  ])('gives up folders before the file name in %i characters', (width, expected) => {
    expect(pathEllipsis(FILE, fitsIn(width))).toBe(expected)
  })

  it.each([
    [42, 'feature/…/shorten-long-tide-labels-204'],
    [30, '…/shorten-long-tide-labels-204'],
    [22, 'feature/…de-labels-204'],
    [10, 'shor…s-204']
  ])('keeps the end of a branch in %i characters', (width, expected) => {
    expect(pathEllipsis(BRANCH, fitsIn(width))).toBe(expected)
  })

  it('keeps the root, the line a path points at, and the separator it is written with', () => {
    expect(pathEllipsis('/Volumes/work/projects/harbor/index.ts', fitsIn(20))).toBe(
      '/Volumes/…/index.ts'
    )
    expect(pathEllipsis('src/tide/TideTableHeader.tsx:120', fitsIn(26))).toBe(
      '…/TideTableHeader.tsx:120'
    )
    expect(pathEllipsis('C:\\Work\\projects\\harbor\\index.ts', fitsIn(20))).toBe(
      'C:\\Work\\…\\index.ts'
    )
  })

  it('keeps the folder that a "*" stands for everything in', () => {
    const folder = '/Volumes/work/projects/tide-labels/*'
    expect(pathEllipsis(folder, fitsIn(30))).toBe('/Volumes/work/…/tide-labels/*')
    expect(pathEllipsis(folder, fitsIn(16))).toBe('…/tide-labels/*')
    expect(pathEllipsis('.worktrees/*', fitsIn(10))).toBe('.wor…ees/*')
  })

  it('cuts a name with no folders in the middle', () => {
    expect(pathEllipsis('shorten-long-tide-labels-204', fitsIn(15))).toBe('shorten…els-204')
  })
})

describe('urlEllipsis', () => {
  it.each([
    [45, 'github.com/example/harbor-lights/pull/204'],
    [34, 'github.com/example/…/pull/204'],
    [26, 'github.com/…/pull/204'],
    [18, 'github.com/…/204'],
    [12, '…/pull/204'],
    [6, '…/204']
  ])('keeps the number of a pull request in %i characters', (width, expected) => {
    expect(urlEllipsis(PULL_REQUEST, fitsIn(width))).toBe(expected)
  })

  it('never shows part of the number as if it were all of it', () => {
    for (let width = 6; width < PULL_REQUEST.length; width += 1) {
      expect(urlEllipsis(PULL_REQUEST, fitsIn(width))).toMatch(/\/204$/)
    }
  })

  it('drops what follows a pull request before the pull request', () => {
    expect(urlEllipsis(`${PULL_REQUEST}/files#diff-0123456789`, fitsIn(42))).toBe(
      'github.com/example/harbor-lights/pull/204…'
    )
  })

  it('keeps the site and the page, then the site', () => {
    const page = 'https://docs.example.com/guides/getting-started/install?ref=welcome'
    expect(urlEllipsis(page, fitsIn(48))).toBe('docs.example.com/guides/…/install?ref=welcome')
    expect(urlEllipsis(page, fitsIn(34))).toBe('docs.example.com/guides/…/install')
    // One or two letters of the page would say nothing.
    expect(urlEllipsis(page, fitsIn(20))).toBe('docs.example.com/…')
  })

  it('leaves no dot of the page beside the cut when it drops what follows the page', () => {
    for (const page of ['https://a/b…', 'https://a/b.', 'https://a/b.…']) {
      for (const following of ['?long=12', '#long-12']) {
        expect(urlEllipsis(page + following, fitsIn(5)), page + following).toBe('a/b…')
      }
    }
    expect(urlEllipsis('https://docs.example.com/tide-notes...?ref=welcome', fitsIn(30))).toBe(
      'docs.example.com/tide-notes…'
    )
  })

  it('says that an address is not secure while there is room', () => {
    expect(urlEllipsis('http://example.com/a/b/c/harbor', fitsIn(28))).toBe(
      'http://example.com/…/harbor'
    )
  })

  it('names the site a browser would go to, not the one it is dressed up as', () => {
    expect(urlEllipsis('https://github.com@other.example/a/b/pull/204', fitsIn(30))).toBe(
      'other.example/a/b/pull/204'
    )
  })

  it('shortens other kinds of address, and plain text, without inventing a site', () => {
    expect(urlEllipsis('knotport://resource/abc/share-0123456789-title', fitsIn(40))).toBe(
      'knotport://…/share-0123456789-title'
    )
    expect(urlEllipsis('A page with a long name', fitsIn(11))).toBe('A pag…name')
  })
})

describe('a very deep path or address', () => {
  /** Each search halves what is left to try, and no kind of text needs more than a few of them. */
  const MOST_TRIES = 40
  const folders = Array.from({ length: 200 }, (_, index) => `folder-${index}`)
  const NAME = 'TideTableHeader.tsx'
  const LONG_NAME = 'tide-labels-'.repeat(60)

  function shortenCounting(text: string, mode: SmartEllipsisMode, width: number) {
    const fits = vi.fn(fitsIn(width))
    return { shortened: smartEllipsis(text, mode, fits), tries: fits.mock.calls.length }
  }

  it.each([
    ['path', `${folders.join('/')}/${NAME}`],
    ['url', `https://example.com/${folders.join('/')}/${NAME}?ref=welcome`]
  ] as const)('keeps as many folders of a %s as fit, in few tries', (mode, text) => {
    const site = mode === 'url' ? 'example.com/' : ''
    const ending = `…/${NAME}${mode === 'url' ? '?ref=welcome' : ''}`
    for (const kept of [0, 1, 2, 77, 198]) {
      const expected = `${[...folders.slice(0, kept), ''].join('/')}${ending}`
      const width = graphemes(site + expected).length
      // The next folder needs its own letters and a separator: one short of that changes nothing.
      for (const spare of [0, folders[kept].length]) {
        const { shortened, tries } = shortenCounting(text, mode, width + spare)
        expect(shortened).toBe(site + expected)
        expect(tries).toBeLessThanOrEqual(MOST_TRIES)
      }
    }
  })

  it('keeps the kind and owner of a long branch in few tries', () => {
    const { shortened, tries } = shortenCounting(`${folders.join('/')}/${LONG_NAME}`, 'path', 40)
    expect(shortened).toBe('folder-0/folder-1/…e-labels-tide-labels-')
    expect(tries).toBeLessThanOrEqual(MOST_TRIES)
  })

  it('takes few tries where no folder fits', () => {
    for (const mode of ['path', 'url'] as const) {
      const { tries } = shortenCounting(`example.com/${folders.join('/')}/${LONG_NAME}`, mode, 4)
      expect(tries, mode).toBeLessThanOrEqual(MOST_TRIES)
    }
  })
})

describe('every mode', () => {
  const MODES: SmartEllipsisMode[] = ['middle', 'path', 'email', 'url']
  const TEXTS = [
    FILE,
    BRANCH,
    PULL_REQUEST,
    'https://docs.example.com/guides/getting-started/install?ref=welcome#top',
    'marina.delacroix@northern-harbor-lights.example.com',
    `docs/${FAMILY}/e\u0301te\u0301 🇳🇴/${NO_SPACES}.md`,
    '///',
    'a/',
    '@',
    ''
  ]

  it.each(MODES)('%s keeps text that fits as it is', (mode) => {
    for (const text of TEXTS) {
      expect(smartEllipsis(text, mode, () => true)).toBe(text)
    }
  })

  it.each(MODES)('%s fits at any width, with one ellipsis and whole graphemes', (mode) => {
    for (const text of TEXTS) {
      const own = new Set([...graphemes(text), '…'])
      for (let width = 1; width < graphemes(text).length; width += 1) {
        const shortened = smartEllipsis(text, mode, fitsIn(width))
        expect(graphemes(shortened).length, `${text} in ${width}`).toBeLessThanOrEqual(width)
        expect(count(shortened, '…'), `${text} in ${width}`).toBeLessThanOrEqual(1)
        expect(graphemes(shortened).filter((part) => !own.has(part))).toEqual([])
      }
    }
  })

  it.each(MODES)('%s draws an ellipsis alone where nothing fits', (mode) => {
    expect(smartEllipsis(FILE, mode, () => false)).toBe('…')
  })
})
