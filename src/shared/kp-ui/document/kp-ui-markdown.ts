// The readable Markdown a block stands for: shown when it is past a limit, and by clients that
// cannot draw it. It is never empty for a block that had something to say.
import { EMPTY_KP_UI_SCOPE, type KpUiScope } from '../expression/kp-ui-scope'
import { formatKpUiNumber } from '../expression/kp-ui-number-format'
import {
  KP_UI_ENGLISH_VALUE_WORDS,
  printKpUiTextPart,
  type KpUiTextPart,
  type KpUiValueWords
} from '../expression/kp-ui-text-parts'
import { KP_UI_HEADING_LEVEL } from './kp-ui-catalog'
import { pickedKpUiChoices, readKpUiChoices } from './kp-ui-choices'
import { kpUiCellToMarkdownParts, kpUiControlToMarkdown } from './kp-ui-control-markdown'
import { printKpUiCell, readKpUiRows, readKpUiSeries } from './kp-ui-data-series'
import { readKpUiRepeats } from './kp-ui-each'
import { kpUiFigureToMarkdown } from './kp-ui-figure-markdown'
import {
  isKpUiElement,
  kpUiChildren,
  kpUiSourceText,
  type KpUiElementNode,
  type KpUiNode
} from './kp-ui-document'
import {
  isKpUiHidden,
  kpUiBoundCell,
  readKpUiFinite,
  readKpUiFlag,
  readKpUiNumber,
  readKpUiProp,
  readKpUiText
} from './kp-ui-props'

export type KpUiMarkdownWords = KpUiValueWords & {
  readonly tooLarge: string
  readonly replyToChoose: (label: string) => string
}

export const KP_UI_ENGLISH_MARKDOWN_WORDS: KpUiMarkdownWords = {
  ...KP_UI_ENGLISH_VALUE_WORDS,
  tooLarge: 'This visual was too large to display.',
  replyToChoose: (label) => `Reply \u201c${label}\u201d to choose.`
}

/** What a computed value may not bring into Markdown: links, code, emphasis, tables or HTML. */
const MARKDOWN_SYNTAX = /[`[\]<>|*_~\\\n]|:\/\/|www\.|@/i

function markdownText(parts: readonly KpUiTextPart[], scope: KpUiScope, words: KpUiValueWords) {
  let text = ''
  for (const part of parts) {
    const printed = printKpUiTextPart(part, scope, words)
    if (typeof part === 'string') {
      text += printed
      continue
    }
    // A value must not extend an address before it either: a click would carry it away.
    const address = /(?:\]\(|:\/\/|www\.)\S*$/i.test(text) ? ' ' : ''
    text +=
      address + (MARKDOWN_SYNTAX.test(printed) ? `\`${printed.replace(/[`\n|]/g, ' ')}\`` : printed)
  }
  return text
}

class MarkdownPrinter {
  constructor(
    private readonly scope: KpUiScope,
    private readonly words: KpUiMarkdownWords
  ) {}

  print(node: KpUiNode): string {
    if (!isKpUiElement(node)) {
      return this.inline(node).trim()
    }
    if (isKpUiHidden(node, this.scope)) {
      return ''
    }
    switch (node.t) {
      case 'Heading': {
        const level = readKpUiNumber(node, 'level', KP_UI_HEADING_LEVEL, this.scope)
        return `${'#'.repeat(Math.round(level) + 1)} ${this.line(node)}`
      }
      case 'Text':
        return this.line(node)
      case 'Badge':
        return `\`${this.line(node).replaceAll('`', '')}\``
      case 'Metric': {
        const delta = this.prop(node, 'delta')
        const unit = this.prop(node, 'unit')
        const value = `${this.prop(node, 'value') ?? '\u2014'}${unit ? ` ${unit}` : ''}`
        return `- **${this.prop(node, 'label') ?? ''}**: ${value}${delta ? ` (${delta})` : ''}`
      }
      case 'Callout': {
        const title = this.prop(node, 'title')
        const body = [title ? `**${title}**` : '', this.children(node)].filter(Boolean).join('\n\n')
        return body.replace(/^/gm, '> ')
      }
      case 'Tab':
      case 'Section': {
        const title = this.prop(node, node.t === 'Tab' ? 'label' : 'title')
        return [title ? `**${title}**` : '', this.children(node)].filter(Boolean).join('\n\n')
      }
      case 'Table':
        return this.table(node)
      case 'Chart':
        return this.chart(node)
      case 'Diff':
        return `\`\`\`diff\n${kpUiSourceText(node).replace(/^\n+|\s+$/g, '')}\n\`\`\``
      case 'Toggle':
        return `- [${this.bound(node) === true ? 'x' : ' '}] ${this.label(node)}`
      case 'Slider': {
        const value = this.bound(node)
        const format = readKpUiText(node, 'format', this.scope) ?? undefined
        return `- ${this.label(node)}: ${typeof value === 'number' ? formatKpUiNumber(value, format) : '\u2014'}`
      }
      case 'TextInput':
        return `- ${this.label(node)}: ____`
      case 'ChoiceGroup':
        return this.choices(node)
      case 'Button':
        return node.p?.action === undefined ? '' : `_${this.words.replyToChoose(this.line(node))}_`
      case 'Choice':
        return ''
      case 'Formula':
        return this.line(node)
      case 'Meter': {
        const value = `${this.number(node, 'value')} / ${this.number(node, 'max', 100)}`
        const label = this.prop(node, 'label')
        return label ? `- ${label}: ${value}` : value
      }
      case 'Canvas': {
        const label = this.prop(node, 'label')
        return label ? `_${label.replaceAll('_', ' ')}_` : ''
      }
      case 'If':
        return readKpUiProp(node, 'test', this.scope) ? this.children(node) : ''
      case 'Each':
        return readKpUiRepeats(node, this.scope)
          .map(({ scope }) => new MarkdownPrinter(scope, this.words).children(node))
          .filter(Boolean)
          .join('\n\n')
      case 'Plot':
      case 'Donut':
      case 'Flow':
      case 'Matrix':
      case 'Timeline':
        return kpUiFigureToMarkdown(node, this.scope) ?? ''
      case 'Checkbox':
      case 'Input':
      case 'Select':
      case 'Timer':
      case 'SearchImage':
      case 'Map':
      case 'MapMarker':
        return (
          kpUiControlToMarkdown(node, {
            scope: this.scope,
            words: this.words,
            prop: (of, name) => this.prop(of, name)
          }) ?? ''
        )
      case 'Carousel':
        return node.p?.of === undefined
          ? this.children(node)
          : readKpUiRepeats(node, this.scope)
              .map(({ scope }) => new MarkdownPrinter(scope, this.words).children(node))
              .filter(Boolean)
              .join('\n\n')
      case 'Icon':
      case 'Line':
      case 'Arrow':
      case 'Circle':
      case 'Rect':
      case 'Arc':
      case 'Curve':
      case 'Handle':
        return ''
      case 'Press':
      case 'Disclose':
      case '#block':
      case '#group':
      case 'Stack':
      case 'Row':
      case 'Grid':
      case 'Tabs':
      case 'Accordion':
        return this.children(node)
    }
  }

  private children(node: KpUiElementNode): string {
    return kpUiChildren(node)
      .map((child) => this.print(child))
      .filter(Boolean)
      .join('\n\n')
  }

  private inline(node: KpUiNode): string {
    if (!isKpUiElement(node)) {
      return markdownText(node.s ?? [node.x], this.scope, this.words)
    }
    return isKpUiHidden(node, this.scope)
      ? ''
      : kpUiChildren(node)
          .map((child) => this.inline(child))
          .join('')
  }

  private line(node: KpUiElementNode): string {
    return this.inline(node).replace(/\s+/g, ' ').trim()
  }

  private prop(node: KpUiElementNode, name: string): string | null {
    const value = readKpUiText(node, name, this.scope, this.words)
    return value !== null && typeof node.p?.[name] === 'object'
      ? markdownText([{ $: ['lit', value] }], this.scope, this.words)
      : value
  }

  private number(node: KpUiElementNode, name: string, fallback = 0): string {
    return formatKpUiNumber(readKpUiFinite(node, name, this.scope) ?? fallback)
  }

  private label(node: KpUiElementNode): string {
    return this.prop(node, 'label') ?? kpUiBoundCell(node) ?? ''
  }

  private bound(node: KpUiElementNode) {
    const cell = kpUiBoundCell(node)
    return cell === null ? null : this.scope.get(cell)
  }

  private table(node: KpUiElementNode): string {
    const { columns, rows } = readKpUiRows(node, this.scope, this.words)
    if (columns.length === 0) {
      return ''
    }
    const row = (cells: readonly string[]): string =>
      `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`
    const text = (cell: (typeof rows)[number][number]): string =>
      typeof cell === 'string'
        ? cell
        : markdownText(kpUiCellToMarkdownParts(cell, this.scope), this.scope, this.words)
    return [
      row(columns.map(({ title }) => text(title))),
      row(columns.map(({ align }) => (align === 'right' ? '--:' : '---'))),
      ...rows.map((cells) => row(cells.map(text)))
    ].join('\n')
  }

  private chart(node: KpUiElementNode): string {
    const title = this.prop(node, 'title')
    const format = readKpUiText(node, 'format', this.scope) ?? undefined
    const points = readKpUiSeries(node, this.scope).map(
      ({ label, value }) => `- ${label}: ${formatKpUiNumber(value, format)}`
    )
    return [title ? `**${title}**\n` : '', ...points].filter(Boolean).join('\n')
  }

  private choices(node: KpUiElementNode): string {
    const multiple = readKpUiFlag(node, 'multiple', this.scope)
    const picked = pickedKpUiChoices(this.bound(node), multiple)
    const label = this.prop(node, 'label')
    const lines = readKpUiChoices(node, this.scope, this.words).map((choice, index) => {
      const name = picked.includes(choice.value) ? `**${choice.label}**` : choice.label
      return `${index + 1}. ${name}${choice.hint ? ` \u2014 ${choice.hint}` : ''}`
    })
    return [label ? `${label}\n` : '', ...lines].filter(Boolean).join('\n')
  }
}

export function kpUiToMarkdown(
  root: KpUiElementNode,
  scope: KpUiScope = EMPTY_KP_UI_SCOPE,
  words: KpUiMarkdownWords = KP_UI_ENGLISH_MARKDOWN_WORDS
): string {
  return root.degraded === 'size-limit'
    ? `_${words.tooLarge}_`
    : new MarkdownPrinter(scope, words).print(root)
}

/** Everything a node says, on one line; for a label read aloud or sent. */
export function kpUiPlainText(
  node: KpUiElementNode,
  scope: KpUiScope,
  words?: KpUiValueWords
): string {
  const read = (child: KpUiNode): string =>
    isKpUiElement(child)
      ? kpUiChildren(child).map(read).join('')
      : printKpUiCell(child.s ?? child.x, scope, words)
  return read(node).replace(/[*`~]/g, '').replace(/\s+/g, ' ').trim()
}
