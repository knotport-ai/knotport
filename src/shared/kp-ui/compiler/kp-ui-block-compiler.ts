import { KP_UI_LIMITS } from '../kp-ui-limits'
import { findKpUiBraceEnd } from '../expression/kp-ui-text-parts'
import {
  isKpUiTag,
  kpUiPropSpec,
  kpUiTagSpec,
  resolveKpUiTag,
  type KpUiTag
} from '../document/kp-ui-catalog'
import type { KpUiBlock, KpUiProp } from '../document/kp-ui-document'
import { normalizeKpUiProp } from '../document/kp-ui-props'
import { KpUiBlockTree, type ElementDraft } from './kp-ui-block-tree'
import { KpUiDeclaredCells } from './kp-ui-declared-cells'
import { findKpUiTagEnd, parseKpUiAttributes } from './kp-ui-tag-source'

const DISCARDED_BODIES = new Set(['script', 'style'])
/** HTML tags that never have a closing tag, so must not swallow what follows them. */
const EMPTY_HTML_TAGS = new Set(['br', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr'])
const TAG_NAME = /^[A-Za-z][A-Za-z0-9]*/
const COMMENT_START = '<!--'
const COMMENT_END = '-->'

export type KpUiCompileIssues = {
  readonly droppedProps: number
  readonly unknownTags: number
  readonly impliedClosings: number
}

/** What was left out and where, for a checker to name; the first few of each block are kept. */
export type KpUiCompileNote =
  | { readonly kind: 'unknown-tag'; readonly name: string }
  | { readonly kind: 'dropped-prop'; readonly tag: string; readonly prop: string }

const KEPT_NOTES = 64

/**
 * Compiles one kp-ui block as it streams in. Each `push` costs time in proportion to what is new,
 * a control appears once its start tag is complete, and any cut of the source gives the same tree.
 */
export class KpUiBlockCompiler {
  private readonly tree: KpUiBlockTree
  private readonly cells = new KpUiDeclaredCells()
  /** What has arrived but cannot be read yet, such as half a tag. */
  private pending = ''
  private atLineStart = true
  private received = 0
  private droppedProps = 0
  private unknownTags = 0
  private readonly kept: KpUiCompileNote[] = []
  private ended = false
  private current: KpUiBlock | null = null

  constructor(index = 0) {
    this.tree = new KpUiBlockTree(`b${index}`)
    if (index >= KP_UI_LIMITS.blocksPerMessage) {
      this.tree.degrade('too-many-blocks')
    }
  }

  push(chunk: string): void {
    if (this.ended || !chunk) {
      return
    }
    this.received += chunk.length
    if (this.received > KP_UI_LIMITS.blockChars) {
      this.ended = true
      this.pending = ''
      this.cells.clear()
      this.tree.discard('size-limit')
      this.tree.closeAll()
    } else {
      this.pending += chunk
      this.scan(false)
    }
    this.current = null
  }

  end(): void {
    if (this.ended) {
      return
    }
    this.scan(true)
    this.ended = true
    this.tree.closeAll()
    if (this.tree.elements === 0 && !this.cells.hasState) {
      this.tree.degrade('no-elements')
    }
    this.current = null
  }

  /** The block as it stands. Unchanged nodes keep their identity from one snapshot to the next. */
  snapshot(): KpUiBlock {
    this.current ??= { root: this.tree.snapshot(), state: this.cells.list() }
    return this.current
  }

  get notes(): readonly KpUiCompileNote[] {
    return this.kept
  }

  private note(note: KpUiCompileNote): void {
    if (this.kept.length < KEPT_NOTES) {
      this.kept.push(note)
    }
  }

  get issues(): KpUiCompileIssues {
    return {
      droppedProps: this.droppedProps,
      unknownTags: this.unknownTags,
      impliedClosings: this.tree.impliedClosings
    }
  }

  private scan(final: boolean): void {
    while (this.pending) {
      const { type } = this.tree.current
      const raw = isKpUiTag(type) && kpUiTagSpec(type).raw === true
      const consumed = raw ? this.scanRaw(final) : this.scanMarkup(final)
      if (!consumed) {
        break
      }
    }
    if (final) {
      this.pending = ''
    }
  }

  /** Moves the first `length` characters out of `pending`, as text when they are to be shown. */
  private consume(length: number, asText: boolean): void {
    const taken = this.pending.slice(0, length)
    if (!taken) {
      return
    }
    if (asText) {
      this.tree.appendText(taken)
    }
    this.atLineStart = taken.endsWith('\n')
    this.pending = this.pending.slice(length)
  }

  private scanRaw(final: boolean): boolean {
    const draft = this.tree.current
    const closing = `</${draft.name}>`
    const at = this.pending.indexOf(closing)
    if (at !== -1) {
      this.consume(at, true)
      this.consume(closing.length, false)
      this.tree.close(draft)
      return true
    }
    let held = 0
    if (!final) {
      held = Math.min(closing.length - 1, this.pending.length)
      while (!this.pending.endsWith(closing.slice(0, held))) {
        held -= 1
      }
    }
    this.consume(this.pending.length - held, true)
    return false
  }

  /** Reads up to and including the next tag. False when the rest has to wait for more source. */
  private scanMarkup(final: boolean): boolean {
    const source = this.pending
    const special = /[<{\\`]/g
    for (let match = special.exec(source); match; match = special.exec(source)) {
      const at = match.index
      const next = source[at + 1]
      if (match[0] === '`') {
        const lineStart = at === 0 ? this.atLineStart : source[at - 1] === '\n'
        // The block's own closing fence, still arriving.
        if (!final && lineStart && /^`+$/.test(source.slice(at))) {
          this.consume(at, true)
          return false
        }
        continue
      }
      if (next === undefined && !final) {
        this.consume(at, true)
        return false
      }
      if (match[0] === '\\') {
        special.lastIndex = at + 2
        continue
      }
      if (match[0] === '{') {
        const end = findKpUiBraceEnd(source, at)
        if (end === 'pending') {
          this.consume(at, true)
          return false
        }
        special.lastIndex = end === 'literal' ? at + 1 : end + 1
        continue
      }
      const tag = this.readTagAt(at, final)
      if (tag !== 'text') {
        return tag === 'read'
      }
    }
    this.consume(source.length, true)
    return false
  }

  private readTagAt(at: number, final: boolean): 'read' | 'wait' | 'text' {
    const source = this.pending
    const ahead = source.slice(at, at + COMMENT_START.length)
    if (ahead === COMMENT_START) {
      const close = source.indexOf(COMMENT_END, at)
      this.consume(at, true)
      if (close === -1) {
        return 'wait'
      }
      this.consume(close - at + COMMENT_END.length, false)
      return 'read'
    }
    if (!final && COMMENT_START.startsWith(ahead)) {
      this.consume(at, true)
      return 'wait'
    }
    if (!/^<[A-Za-z/]/.test(ahead)) {
      return 'text'
    }
    const end = findKpUiTagEnd(source, at)
    if (end === 'literal') {
      return 'text'
    }
    this.consume(at, true)
    if (end === 'pending') {
      return 'wait'
    }
    const body = source.slice(at + 1, end.end).trim()
    this.consume(end.next - at, false)
    if (body.startsWith('/')) {
      this.closeTag(body.slice(1).trim())
    } else {
      this.openTag(body)
    }
    return 'read'
  }

  private closeTag(name: string): void {
    const type = resolveKpUiTag(name)?.[0]
    const draft = this.tree.findOpen((open) => open.name === name || open.type === type)
    if (draft) {
      this.tree.close(draft)
    }
  }

  private openTag(body: string): void {
    if (this.tree.findOpen((open) => open.discardsText)) {
      return
    }
    const closed = body.endsWith('/')
    const name = TAG_NAME.exec(body)?.[0] ?? ''
    const attributes = parseKpUiAttributes(body.slice(name.length, closed ? -1 : undefined))
    if (name === 'State' || name === 'Let') {
      const dropped = this.cells.declareState(attributes)
      this.droppedProps += dropped.length
      dropped.forEach((prop) => this.note({ kind: 'dropped-prop', tag: name, prop }))
      return
    }
    const resolved = resolveKpUiTag(name)
    const owner = resolved ? this.slotOwner(resolved[0]) : null
    if (!resolved || owner === 'missing') {
      this.openUnknownTag(name, closed)
      return
    }
    const [tag, preset] = resolved
    if (owner) {
      // A new Tab ends the Tab before it, as a list item does.
      this.tree.closeInside(owner)
    }
    const props = { ...preset, ...this.keptProps(tag, attributes) }
    const spec = kpUiTagSpec(tag)
    if (this.tree.appendElement(tag, name, props, { open: !closed && spec.empty !== true })) {
      this.cells.declareDefault(tag, props, owner?.props.bind)
    }
  }

  private slotOwner(tag: KpUiTag): ElementDraft | 'missing' | null {
    const { slotOf } = kpUiTagSpec(tag)
    if (slotOf === undefined) {
      return null
    }
    return this.tree.findOpen((open) => slotOf.includes(open.type)) ?? 'missing'
  }

  /** An unknown tag keeps its place and its children, so nothing the Bot wrote is lost. */
  private openUnknownTag(name: string, closed: boolean): void {
    this.unknownTags += 1
    this.note({ kind: 'unknown-tag', name })
    const lower = name.toLowerCase()
    if (closed || EMPTY_HTML_TAGS.has(lower)) {
      return
    }
    this.tree.appendElement(
      '#group',
      name,
      {},
      { open: true, discardsText: DISCARDED_BODIES.has(lower) }
    )
  }

  private keptProps(
    tag: KpUiTag,
    attributes: readonly (readonly [string, KpUiProp | undefined])[]
  ): Record<string, KpUiProp> {
    const kept: Record<string, KpUiProp> = {}
    for (const [name, prop] of attributes) {
      const spec = kpUiPropSpec(tag, name)
      const value = spec && prop !== undefined ? normalizeKpUiProp(spec, prop) : undefined
      if (value === undefined) {
        this.droppedProps += 1
        this.note({ kind: 'dropped-prop', tag, prop: name })
      } else {
        kept[name] = value
      }
    }
    return kept
  }
}

export function compileKpUiBlock(source: string, index = 0): KpUiBlock {
  const compiler = new KpUiBlockCompiler(index)
  compiler.push(source)
  compiler.end()
  return compiler.snapshot()
}
