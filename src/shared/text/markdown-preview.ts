import { stripInternalTurnXml } from '../agent-status/presentation/internal-turn-xml'
import { withoutKpUiBlocks } from '../kp-ui/kp-ui-preview'
import { isQuietBotResult, quietBotResultText } from '../bot-quiet-result'
import { decodeHtmlEntities } from './html-entities'
import { stripMarkdownLinksAndImages, stripUnclosedLeadingBracket } from './markdown-preview-links'
import { sliceAtCodeUnitLimit } from './surrogate-safe-text-slice'

export type FormatPlainTextPreviewOptions = {
  /** Maximum UTF-16 code units including the trailing ellipsis when truncated. */
  maxLength?: number
}

// Runtime control-char placeholders protect code spans and escaped chars without literals in bundles.
const OPEN = String.fromCharCode(1)
const CLOSE = String.fromCharCode(2)
const PLACEHOLDER = new RegExp(`${OPEN}(\\d+)${CLOSE}`, 'g')
const DELIMITERS = new RegExp(`[${OPEN}${CLOSE}]`, 'g')

const INTERNAL_BLOCKS = [
  /<frozen_turn_identity\b[^>]*>[\s\S]*?<\/frozen_turn_identity>/gi,
  /<SYSTEM_MESSAGE\b[^>]*>[\s\S]*?<\/SYSTEM_MESSAGE>/gi,
  /<owner_private_guidance\b[^>]*>[\s\S]*?<\/owner_private_guidance>/gi,
  /<system[-_]reminder\b[^>]*>[\s\S]*?<\/system[-_]reminder>/gi
] as const
const UNCLOSED_INTERNAL = /^<(?:SYSTEM_MESSAGE|owner_private_guidance)\b[^>]*>[\s\S]*$/i
const USER_REQUEST_TAG = /<\/?USER_REQUEST\b[^>]*>/gi
const CLOSING_INTERNAL_TAG =
  /<\/(?:frozen_turn_identity|SYSTEM_MESSAGE|owner_private_guidance|system[-_]reminder)>/gi

const VISUAL_DIRECTIVE = /::knotport-visual\{([^}]*)(?:\}|$)/g
const WEBHOOK_DIRECTIVE = /::knotport-webhook\{[^}]*(?:\}|$)/g
const LEGACY_IDEA_DIRECTIVE = /::knotport-idea\{([^}]*)(?:\}|$)/g
const DIRECTIVE_TITLE_ATTR = /\btitle="([^"]*)"/
const DIRECTIVE_TEXT_ATTR = /\btext="([^"]*)"/

const FENCE_OPEN_LINE = /^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/
const FENCE_CLOSE_LINE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/
const INLINE_FLATTENED_FENCE = /(`{3,}|~{3,})(?:[A-Za-z0-9_+#.-]+[ \t]+)?([^`~\n]+?)\1/g
const LEADING_UNCLOSED_FENCE = /^[ \t]{0,3}(?:`{3,}|~{3,})(?:[A-Za-z0-9_+#.-]+(?:[ \t]+|$))?/
const TRAILING_ORPHAN_FENCE = /(?:`{3,}|~{3,})[ \t]*$/

const SKIPPED_BLOCK_LINE =
  /^[ \t]{0,3}(?:(?:[-*_][ \t]*){3,}|\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t]*:?-{2,}:?[ \t]*\|?|\|[\s:|-]+\|)[ \t]*$/
const BLOCK_QUOTE_PREFIX = /^[ \t]{0,3}(?:>[ \t]?)+/
const HEADING_PREFIX = /^[ \t]{0,3}#{1,6}(?:[ \t]+|$)/
const COLLAPSED_HEADING = /(?<=\s)#{2,6}[ \t]+/g
const TRAILING_HEADING_HASHES = /[ \t]+#+[ \t]*$/
const LIST_PREFIX = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/

const MULTI_BACKTICK_SPAN = /(`{2,})([^`\n]+?)\1/g
const SINGLE_BACKTICK_SPAN = /`([^`\n]+)`/g
const UNCLOSED_BACKTICK_TAIL = /`([^`\n]*)$/
const BACKSLASH_ESCAPE = /\\([\\`*_{}[\]()#+\-.!>~|])/g

const AUTOLINK_HTTP = /<(https?:\/\/[^\s<>]+)>/gi
const AUTOLINK_MAILTO = /<mailto:([^\s<>]+)>/gi
const HTML_COMMENT = /<!--[\s\S]*?-->/g
const HTML_IMG_ALT = /<img\b[^>]*\balt=(?:"([^"]*)"|'([^']*)')[^>]*\/?>/gi
const HTML_BR_TAG = /<br\s*\/?>/gi
const HTML_TAG = /<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/g

const INLINE_PAIRS: readonly [RegExp, string][] = [
  [/\*\*\*([^*\n]+?)\*\*\*/g, '$1'],
  [/(^|[^A-Za-z0-9_])___([^_\n]+?)___(?=[^A-Za-z0-9_]|$)/g, '$1$2'],
  [/\*\*([^*\n]+?)\*\*/g, '$1'],
  [/(^|[^A-Za-z0-9_])__([^_\n]+?)__(?=[^A-Za-z0-9_]|$)/g, '$1$2'],
  [/~~([^~\n]+?)~~/g, '$1'],
  [/(^|[^A-Za-z0-9*])\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*(?=[^A-Za-z0-9*]|$)/g, '$1$2'],
  [/(^|[^A-Za-z0-9_])_([^_\s\n](?:[^_\n]*?[^_\s\n])?)_(?=[^A-Za-z0-9_]|$)/g, '$1$2']
]
const ORPHAN_OPEN_MARKER = /(^|[\s(["'\u2014\u2013:\u00b7-])(?:\*{2,3}|~~)(?=\S)/g
const ORPHAN_CLOSE_MARKER = /(\S)(?:\*{2,3}|~~)(?=[ \t]*(?:\u2026|\.{3})?$)/g
const ORPHAN_OPEN_DOUBLE_UNDER =
  /(^|[\s(["'\u2014\u2013:\u00b7-])__(?=\S+[\s\u2026]|[^_\s]+\.{3}$)/g
const STANDALONE_MARKER = /^(?:\*{1,3}|_{1,3}|~~|`+)$/

function stripInternalEnvelopes(raw: string): string {
  // Unwrap <USER_REQUEST> first so stripInternalTurnXml's underscore-tag rule does not drop its body.
  let text = stripInternalTurnXml(raw.replace(USER_REQUEST_TAG, '').trim())
  if (!text) {
    return ''
  }
  for (const pattern of INTERNAL_BLOCKS) {
    text = text.replace(pattern, '')
  }
  text = text.replace(CLOSING_INTERNAL_TAG, '').trim()
  if (!text || UNCLOSED_INTERNAL.test(text)) {
    return ''
  }
  text = stripInternalTurnXml(text)
  if (
    !text ||
    isQuietBotResult(text) ||
    text.split('\n').every((line) => !line.trim() || isQuietBotResult(line))
  ) {
    return ''
  }
  const cleaned = quietBotResultText(text).trim()
  return !cleaned || isQuietBotResult(cleaned) ? '' : cleaned
}

function stripBlockPrefixes(line: string): string {
  let current = line
  for (let pass = 0; pass < 4; pass++) {
    const next = BLOCK_QUOTE_PREFIX.test(current)
      ? current.replace(BLOCK_QUOTE_PREFIX, '')
      : HEADING_PREFIX.test(current)
        ? current.replace(HEADING_PREFIX, '').replace(TRAILING_HEADING_HASHES, '')
        : LIST_PREFIX.test(current)
          ? current.replace(LIST_PREFIX, '')
          : current
    if (next === current) {
      break
    }
    current = next
  }
  return current
}

function stripLeadingOrphanEmphasis(line: string): string {
  const trimmed = line.trim()
  if (
    trimmed.startsWith('__') &&
    trimmed.length > 2 &&
    !trimmed.startsWith('__ ') &&
    (/\s/.test(trimmed) || /(?:\u2026|\.{3})$/.test(trimmed))
  ) {
    return trimmed.slice(2)
  }
  if (
    (trimmed.startsWith('*') || trimmed.startsWith('_')) &&
    trimmed.length > 1 &&
    trimmed[1] !== ' ' &&
    /\s/.test(trimmed) &&
    !trimmed.includes(trimmed[0]!, 1)
  ) {
    return trimmed.slice(1)
  }
  return line
}

function stripInlineMarkdown(rawLine: string): string {
  const placeholders: string[] = []
  const hold = (value: string): string => `${OPEN}${placeholders.push(value) - 1}${CLOSE}`

  // Protect flattened fences, inline code spans, and backslash escapes before stripping syntax.
  let line = rawLine
    .replace(DELIMITERS, '')
    .replace(INLINE_FLATTENED_FENCE, (_, _fence: string, code: string) => hold(code.trim()))
    .replace(LEADING_UNCLOSED_FENCE, '')
    .replace(TRAILING_ORPHAN_FENCE, '')
    .replace(MULTI_BACKTICK_SPAN, (_, _ticks: string, code: string) => hold(code.trim()))
    .replace(SINGLE_BACKTICK_SPAN, (_, code: string) => hold(code))
    .replace(BACKSLASH_ESCAPE, (_, char: string) => hold(char))

  if (line.includes('`')) {
    line = line.replace(UNCLOSED_BACKTICK_TAIL, (_, tail: string) => hold(tail)).replace(/`+/g, '')
  }

  line = line
    .replace(
      VISUAL_DIRECTIVE,
      (_, attrs: string) => DIRECTIVE_TITLE_ATTR.exec(attrs)?.[1]?.trim() ?? ''
    )
    .replace(WEBHOOK_DIRECTIVE, '')
    .replace(
      LEGACY_IDEA_DIRECTIVE,
      (_, attrs: string) => DIRECTIVE_TEXT_ATTR.exec(attrs)?.[1]?.trim() ?? ''
    )
    .replace(COLLAPSED_HEADING, '')
    .replace(AUTOLINK_HTTP, '$1')
    .replace(AUTOLINK_MAILTO, '$1')
    .replace(HTML_COMMENT, '')
    .replace(HTML_IMG_ALT, (_, d: string | undefined, s: string | undefined) => d ?? s ?? '')
    .replace(HTML_BR_TAG, ' ')
    .replace(HTML_TAG, '')

  line = stripMarkdownLinksAndImages(line)

  for (let pass = 0; pass < 3; pass++) {
    let next = line
    for (const [pattern, replacement] of INLINE_PAIRS) {
      next = next.replace(pattern, replacement)
    }
    if (next === line) {
      break
    }
    line = next
  }

  line = line
    .replace(ORPHAN_OPEN_MARKER, '$1')
    .replace(ORPHAN_CLOSE_MARKER, '$1')
    .replace(ORPHAN_OPEN_DOUBLE_UNDER, '$1')

  line = stripLeadingOrphanEmphasis(stripUnclosedLeadingBracket(stripLeadingOrphanEmphasis(line)))

  if (STANDALONE_MARKER.test(line.trim())) {
    return ''
  }

  // Decode HTML entities before restoring code spans so entities inside code stay literal.
  return decodeHtmlEntities(line).replace(
    PLACEHOLDER,
    (_, index: string) => placeholders[Number(index)] ?? ''
  )
}

function isPureFenceOpener(line: string, hasFollowingLines: boolean): string | null {
  const match = FENCE_OPEN_LINE.exec(line)
  if (!match) {
    return null
  }
  const fence = match[1]!
  const info = match[2]!.trim()
  return (fence[0] === '`' && info.includes('`')) || (!hasFollowingLines && info.includes(' '))
    ? null
    : fence
}

function formatTableRow(line: string): string {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => stripInlineMarkdown(cell.trim()).trim())
    .filter(Boolean)
    .join(' ')
}

/**
 * Converts raw Markdown and Knotport internal directives into clean, single-line plain text
 * suitable for sidebar subtitles, message previews, notification bodies, quotes, and search hits.
 */
export function formatPlainTextPreview(
  raw: string | null | undefined,
  options?: FormatPlainTextPreviewOptions
): string {
  const envelopeStripped = raw
    ? withoutKpUiBlocks(stripInternalEnvelopes(raw.replace(/\r\n?|\u2028|\u2029/g, '\n')))
    : ''
  if (!envelopeStripped) {
    return ''
  }

  const lines = envelopeStripped.split('\n')
  const parts: string[] = []
  let activeFence: string | null = null

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]!
    const trimmed = rawLine.trim()
    if (activeFence) {
      const closeMatch = FENCE_CLOSE_LINE.exec(rawLine)
      if (
        closeMatch &&
        closeMatch[1]![0] === activeFence[0] &&
        closeMatch[1]!.length >= activeFence.length
      ) {
        activeFence = null
      } else if (trimmed) {
        parts.push(trimmed)
      }
      continue
    }
    const fenceOpen = trimmed ? isPureFenceOpener(rawLine, i < lines.length - 1) : null
    if (fenceOpen) {
      activeFence = fenceOpen
      continue
    }
    if (!trimmed || SKIPPED_BLOCK_LINE.test(rawLine)) {
      continue
    }
    const plain = trimmed.startsWith('|')
      ? formatTableRow(rawLine)
      : (() => {
          const withoutBlock = stripBlockPrefixes(rawLine)
          return withoutBlock.trim() ? stripInlineMarkdown(withoutBlock).trim() : ''
        })()
    if (plain) {
      parts.push(plain)
    }
  }

  const collapsed = parts.join(' ').replace(/\s+/g, ' ').trim()
  const maxLength = options?.maxLength
  if (!collapsed || maxLength === undefined) {
    return collapsed
  }
  if (maxLength <= 0) {
    return ''
  }
  if (collapsed.length <= maxLength) {
    return collapsed
  }
  return maxLength === 1
    ? '\u2026'
    : `${sliceAtCodeUnitLimit(collapsed, maxLength - 1).trimEnd()}\u2026`
}
