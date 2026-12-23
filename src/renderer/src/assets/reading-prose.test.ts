import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const prose = read('./reading-prose.css')
const preview = read('./markdown-preview.css')

it('ships every font the prose faces load, each with its license', () => {
  const urls = [...prose.matchAll(/url\('(\.\/fonts\/[^']+)'\)/g)].map((match) => match[1]!)
  expect(new Set(urls).size).toBe(3)
  for (const url of urls) {
    expect(existsSync(new URL(url, import.meta.url)), url).toBe(true)
  }
  expect(readdirSync(new URL('./fonts/slop-sans/', import.meta.url)).sort()).toEqual([
    'EcoGPT-LICENSE.txt',
    'OFL.txt',
    'SlopSans.woff2',
    'ThirdPartyNotices.txt'
  ])
  expect(read('./fonts/inter/OFL.txt')).toContain('SIL OPEN FONT LICENSE Version 1.1')
})

it('keeps cliché marks off until Review turns them on', () => {
  const rule = (selector: RegExp): string => selector.exec(prose)?.[1] ?? ''
  expect(rule(/\n\.reading-prose \{([^}]*)\}/)).toContain("'calt' 0")
  expect(rule(/\n\.reading-prose\[data-review='on'\][^{]*\{([^}]*)\}/)).toContain("'calt' 1")
})

it('draws code, quotes, callouts and tables without outlines', () => {
  const blocks = [...preview.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, selector]) =>
    /\.markdown-body[^,]*\b(pre|code|blockquote|table|th|td)\b|\.markdown-alert/.test(selector!)
  )
  expect(blocks.length).toBeGreaterThan(5)
  for (const [, selector, body] of blocks) {
    expect(body, selector).not.toMatch(/border(-left|-top|-bottom|-right)?: *\d*\.?\d+px solid/)
  }
})

it('leaves no second background behind the lines of a code block', () => {
  // A themed `.markdown-body code` tint outranks `.markdown-body pre code` and paints every line.
  expect(preview).not.toMatch(/\.markdown-(light|dark) \.markdown-body code\s*[,{]/)
})
