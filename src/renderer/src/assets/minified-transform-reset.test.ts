import { globSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Lightning CSS, the production minifier, treats `transform: none` as resetting the individual
// transform properties and drops an earlier `translate: none`. Tailwind centers dialogs with
// `translate`, so the reset works in dev and the dialog lands off-window in the built app.
it('never pairs an individual transform property with transform in one rule', () => {
  const files = globSync('src/renderer/src/**/*.css')
  expect(files.length).toBeGreaterThan(10)
  const paired = files.flatMap((file) =>
    [
      ...readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .matchAll(/[^{}]*\{([^{}]*)\}/g)
    ]
      .filter(
        ([, body]) =>
          /(?:^|[;\s])(?:translate|scale|rotate)\s*:/.test(body!) &&
          /(?:^|[;\s])transform\s*:/.test(body!)
      )
      .map(([rule]) => `${file}: ${rule.trim()}`)
  )
  expect(paired).toEqual([])
})
