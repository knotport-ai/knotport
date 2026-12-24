import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

// The browser decides how far to look up the tree after an element is inserted from the arguments of every :has() in
// the page. One `*` or `:not(...)` argument anywhere makes every insertion of any element walk its ancestors, and a
// compound that is only :has() is tested on every element. While a reply streams, that cost 2 ms per inserted span.

const ROOT = join(import.meta.dirname, '..')

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return sources(path)
    }
    return /\.(css|tsx?)$/.test(entry.name) && !/\.(test|fixture)\.tsx?$/.test(entry.name)
      ? [path]
      : []
  })
}

/** Arguments of every `:has(` in a stylesheet or class string, with nested parentheses. */
function hasArguments(text: string): { argument: string; before: string }[] {
  const found: { argument: string; before: string }[] = []
  for (const match of text.matchAll(/(?<!\.):has\(/g)) {
    const start = match.index + match[0].length
    let depth = 1
    let end = start
    while (depth > 0 && end < text.length) {
      depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0
      end += 1
    }
    found.push({ argument: text.slice(start, end - 1), before: text[match.index - 1] ?? '' })
  }
  return found
}

const files = sources(ROOT).map((path) => ({
  path: relative(ROOT, path),
  css: path.endsWith('.css'),
  text: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm, '')
}))

it('keeps every :has() argument to named elements', () => {
  const wide = files.flatMap(({ path, text }) => [
    ...hasArguments(text)
      .filter(({ argument }) => /(^|[\s>+~,(])\*|:not\(/.test(argument))
      .map(({ argument }) => `${path}: :has(${argument.trim()})`),
    ...[...text.matchAll(/has-\[([^\]\s'"]*(?:\[[^\]]*\][^\]\s'"]*)*)\]:/g)]
      .filter(([, argument]) => /(^|[>+~_,(])\*|:not\(/.test(argument))
      .map(([, argument]) => `${path}: has-[${argument}]`)
  ])
  expect(wide).toEqual([])
})

it('never tests :has() on every element', () => {
  const bare = files
    .filter(({ css }) => css)
    .flatMap(({ path, text }) =>
      hasArguments(text)
        .filter(({ before }) => /[\s>+~,(]/.test(before))
        .map(({ argument }) => `${path}: :has(${argument.trim()})`)
    )
  // Negated in a compound that names its element: `.strip:not(:has(...))`.
  expect(bare.filter((rule) => !NAMED.some((name) => rule.includes(name)))).toEqual([])
})

const NAMED = [
  '[data-active-tab-dock]',
  '[data-settings-row]',
  '[data-worktree-card-status-slot]',
  '[data-settings-group-heading]',
  '+ [data-composer-footer]'
]

// A hovered element restyles whatever its rules could reach. `group-hover:[&>*]` reaches everything inside every
// hovered element in the app, so crossing a long reply restyled thousands of elements.
it('names what a hover rule reaches inside', () => {
  const wide = files.flatMap(({ path, text }) =>
    [
      ...text.matchAll(
        /(?:group|peer)-(?:hover|\[:hover\])(?:\/[\w-]+)?:(?:\*{1,2}:|\[&[^'"\s]*?[>_]\*)[^'"\s]*/g
      )
    ].map(([rule]) => `${path}: ${rule}`)
  )
  expect(wide).toEqual([])
})
