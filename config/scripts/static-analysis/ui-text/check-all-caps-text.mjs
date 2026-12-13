// Fails when the interface sets text in all capitals: the Tailwind `uppercase` class, CSS or React
// Native uppercase/small-caps transforms, or words typed in capitals in a locale catalog. Sentence case
// plus weight carries hierarchy instead (docs/STYLEGUIDE.md, Typography). There is no baseline.
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { readTrackedSources } from '../ratchet-baseline/ratchet-baseline.mjs'

const SOURCE_ROOTS = ['src/renderer', 'src/shared', 'mobile', 'docs/site']
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|css|html)$/
// Test names and fixtures of non-UI logic describe casing; they render nothing.
const NOT_UI = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const CATALOG_ROOTS = ['src/renderer/src/i18n/locales', 'mobile/src/i18n/locales', 'mobile/locales']

// Acronyms, initialisms and literal names that are written in capitals in every language.
// Add a word only when its capitals are its correct spelling, never to keep a shouted label.
export const ALLOWED_WORDS = new Set(
  [
    // Computing and network acronyms
    'ACL ACP ADC ADO AI AM ANSI API APK APNG APFS ARN ASCII AVD AWS',
    'CDP CI CLI CNAME CNY CPU CRLF CSS CSV DAG DM DNS DOM EOF GB GBK GIF GLM GPU',
    'GDPR GL HID HTML HTTP HTTPS ID IDE IIP IP IPC IT JIS JPEG JPG JQL JSON JSX KB LAN LF LLM',
    'MB MCP MD MDX MDNS MIDI MLS MR MRU MS NTFS OK OS OSC P2P PAT PC PCM PDF PID PM PNG PR PTY QR',
    'RAM RC REST RFC RPC RRULE SAML SCSS SDK SHA SIXEL SKU SOCKS SQL SSE SSH SSO STT SVG TCC TCP TLS TTL TUI TXT',
    'UCP UDID UI UNC URL USB USD UTF UX VM VPN VS WCAG WLAN WSL XML YAML',
    // Names written in capitals: GNOME, the OMP agent, GSD, YOLO mode, macOS's ABC layout, Windows CMD, README files
    'ABC CMD GNOME GSD OMP README YOLO',
    // Literals quoted in prose: git refs, environment variables, HTTP methods, errno, date and .env formats
    'AND DD ENOENT GET HEAD HOME KEY MM PATH POST VALUE YYYY',
    // Locale tags and country names
    'EE UU EUA ABD US USA XA',
    // Acronyms in other languages: IA, KI, ИИ (AI), IU (UI), SO, ОС (OS), ПК (PC), ПО (software), ЦП (CPU),
    // ИТ (IT), США (USA), ВМ (VM), КБ, МБ, ОК, and Turkish ÖÖ/ÖS (AM/PM)
    'IA IU KI SO ÖÖ ÖS ВМ ИИ ИТ КБ МБ ОК ОС ПК ПО США ЦП'
  ].flatMap((group) => group.split(' '))
)

// Cased letters only, so a Latin acronym ends where Hangul or kana particles begin (PR을, APIキー).
const WORD = /[\p{Lu}\p{Ll}\p{Lt}\p{N}]+/gu
// Spans whose capitals are code or data, not typography: placeholders, markup, inline code, URLs,
// file names (SKILL.md), shell variables ($PATH), identifiers (KNOTPORT_HOME) and issue keys (ENG-123).
const LITERAL_SPAN =
  /\{\{[^}]*\}\}|<[^>]*>|`[^`]*`|\b[a-z][a-z+.-]*:\/\/\S+|\b[\p{Lu}\d_-]+\.[a-z]{1,8}\b|\$\{?\w+\}?|\b\w*_\w*\b|\b\p{Lu}+-\d+\b/gu

/** All-caps words in catalog text that are not allowed acronyms. */
export function findAllCapsWords(text) {
  const words = []
  for (const [word] of text.replace(LITERAL_SPAN, ' ').matchAll(WORD)) {
    // Digits never decide: SOCKS5 is SOCKS, and P2P is listed whole.
    const letters = word.replace(/\p{N}/gu, '')
    const shouted = /\p{Lu}.*\p{Lu}/u.test(letters) && !/\p{Ll}/u.test(letters)
    if (shouted && !ALLOWED_WORDS.has(word) && !ALLOWED_WORDS.has(letters)) {
      words.push(word)
    }
  }
  return words
}

const CSS_TRANSFORM = /text-transform\s*:\s*uppercase\b/gi
const SMALL_CAPS = /font-variant(?:-caps)?\s*:[^;{}'"`]*\b(?:all-)?(?:small|petite)-caps\b/gi
const NATIVE_TRANSFORM = /\btextTransform\s*:\s*['"`]uppercase['"`]/g
const NATIVE_SMALL_CAPS = /\bfontVariant\s*:\s*\[[^\]]*['"`]small-caps['"`]/g
const APPLY = /@apply\b[^;}]*(?<![\w-])uppercase(?![\w-])/g
// `uppercase` with any variant prefix; `first-letter:uppercase` is sentence case and stays allowed.
const CLASS_TOKEN = /(?<=^|\s)(?:[^\s'"`]*:)?!?uppercase!?(?=\s|$)/g
const STRING = /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g
// A lone 'uppercase' literal is a class only where class names go (an attribute, a cn() argument, a
// conditional branch); elsewhere, such as an object key's value, it is data.
const CLASS_SLOT =
  /(?:\bclass(?:Name)?\s*=\s*\{?\s*|\b(?:cn|clsx|cva|twMerge|twJoin)\([^()]*?|(?:&&|\?|\s:|\|\|)\s*)$/

// Blanks comments outside strings so prose about casing is never read as code.
export function stripComments(text, { css = false } = {}) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quote) {
      out += char
      if (char === '\\') {
        out += text[++i] ?? ''
      } else if (char === quote || (char === '\n' && quote !== '`')) {
        quote = null
      }
    } else if (!css && char === '/' && text[i + 1] === '/' && text[i - 1] !== ':') {
      const end = text.indexOf('\n', i)
      i = end === -1 ? text.length : end - 1
    } else if (char === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      const comment = text.slice(i, end === -1 ? text.length : end + 2)
      out += comment.replace(/[^\n]/g, ' ')
      i = end === -1 ? text.length : end + 1
    } else if (char === '<' && text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4)
      const comment = text.slice(i, end === -1 ? text.length : end + 3)
      out += comment.replace(/[^\n]/g, ' ')
      i = end === -1 ? text.length : end + 2
    } else {
      if (char === "'" || char === '"' || char === '`') {
        quote = char
      }
      out += char
    }
  }
  return out
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length
}

/** `{ line, rule }` for each place a source file sets text in capitals. */
export function findAllCapsStyles(rel, text) {
  const code = stripComments(text, { css: rel.endsWith('.css') })
  const findings = []
  const report = (index, rule) => findings.push({ line: lineAt(code, index), rule })
  for (const [pattern, rule] of [
    [CSS_TRANSFORM, 'text-transform: uppercase'],
    [SMALL_CAPS, 'small-caps'],
    [NATIVE_TRANSFORM, "textTransform: 'uppercase'"],
    [NATIVE_SMALL_CAPS, "fontVariant: ['small-caps']"],
    [APPLY, '@apply uppercase']
  ]) {
    for (const match of code.matchAll(pattern)) {
      report(match.index, rule)
    }
  }
  if (rel.endsWith('.css')) {
    return findings
  }
  for (const match of code.matchAll(STRING)) {
    const body = match[0].slice(1, -1)
    for (const token of body.matchAll(CLASS_TOKEN)) {
      if (token[0].startsWith('first-letter:')) {
        continue
      }
      const lone = body.trim() === token[0]
      if (!lone || CLASS_SLOT.test(code.slice(Math.max(0, match.index - 200), match.index))) {
        report(match.index, `class ${token[0]}`)
      }
    }
  }
  return findings
}

function* catalogStrings(value, key = '') {
  if (typeof value === 'string') {
    yield [key, value]
  } else if (value && typeof value === 'object') {
    for (const [child, nested] of Object.entries(value)) {
      yield* catalogStrings(nested, key ? `${key}.${child}` : child)
    }
  }
}

export function collectAllCapsText(root = process.cwd()) {
  const findings = []
  const sources = readTrackedSources(
    root,
    SOURCE_ROOTS,
    (rel) => SOURCE_FILE.test(rel) && !NOT_UI.test(rel)
  )
  for (const [rel, text] of sources) {
    for (const { line, rule } of findAllCapsStyles(rel, text)) {
      findings.push(`${rel}:${line} ${rule}`)
    }
  }
  const catalogs = readTrackedSources(root, CATALOG_ROOTS, (rel) => rel.endsWith('.json'))
  for (const [rel, text] of catalogs) {
    for (const [key, value] of catalogStrings(JSON.parse(text))) {
      const words = findAllCapsWords(value)
      if (words.length > 0) {
        findings.push(`${rel} ${key}: ${words.join(', ')}`)
      }
    }
  }
  return { findings, scanned: sources.size + catalogs.size }
}

export function main(root = process.cwd()) {
  const { findings, scanned } = collectAllCapsText(root)
  if (findings.length > 0) {
    console.error(`All-caps text check failed with ${findings.length} finding(s):`)
    for (const finding of findings) {
      console.error(`- ${finding}`)
    }
    console.error(
      'Text is never set in all capitals. Write labels in sentence case and set them apart with weight: ' +
        'section headers `font-semibold`, badges `font-medium`, keeping their size and color (docs/STYLEGUIDE.md). ' +
        'An acronym written in capitals in every language goes in ALLOWED_WORDS in ' +
        'config/scripts/static-analysis/ui-text/check-all-caps-text.mjs.'
    )
    return 1
  }
  console.log(`All-caps text check passed (${scanned} files).`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
