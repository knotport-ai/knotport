// The tree a block compiler grows. It only appends, and hands out the same node object until that
// node or something under it changes, so a renderer can skip whatever kept its identity.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import { parseKpUiTextParts } from '../expression/kp-ui-text-parts'
import type {
  KpUiDegradedReason,
  KpUiElementNode,
  KpUiElementType,
  KpUiNode,
  KpUiProp,
  KpUiTextNode
} from '../document/kp-ui-document'
import { isKpUiTag, kpUiTagSpec } from '../document/kp-ui-catalog'
import { parseKpUiGridData } from '../document/kp-ui-grid-data'
import { parseKpUiRichCell } from './kp-ui-rich-cells'

type TextDraft = {
  readonly kind: 'text'
  readonly id: string
  readonly parent: ElementDraft
  text: string
  node: KpUiTextNode | null
}

export type ElementDraft = {
  readonly kind: 'element'
  readonly id: string
  readonly type: KpUiElementType
  /** The name it was written with, which its closing tag repeats. */
  readonly name: string
  readonly parent: ElementDraft | null
  readonly props: Readonly<Record<string, KpUiProp>>
  readonly children: (TextDraft | ElementDraft)[]
  /** A script or style body: neither run nor shown. */
  readonly discardsText: boolean
  open: boolean
  node: KpUiElementNode | null
}

function touch(draft: TextDraft | ElementDraft): void {
  draft.node = null
  for (let above = draft.parent; above !== null; above = above.parent) {
    above.node = null
  }
}

/** Line breaks that only lay out the source. A space on one line still separates two badges. */
function isLayoutSpace(text: string): boolean {
  return text.trim() === '' && (text === '' || text.includes('\n'))
}

function toTextNode({ id, text, parent }: TextDraft): KpUiTextNode {
  if (isKpUiTag(parent.type) && kpUiTagSpec(parent.type).raw) {
    return { id, t: '#text', x: text }
  }
  const parts = parseKpUiTextParts(text)
  return parts.every((part) => typeof part === 'string')
    ? { id, t: '#text', x: parts.join('') }
    : { id, t: '#text', x: text, s: parts }
}

function toNode(draft: TextDraft | ElementDraft): KpUiNode {
  if (draft.kind === 'text') {
    draft.node ??= toTextNode(draft)
    return draft.node
  }
  return toElementNode(draft)
}

function toElementNode(draft: ElementDraft, degraded?: KpUiDegradedReason): KpUiElementNode {
  if (draft.node) {
    return draft.node
  }
  const { id, type, props, children, open } = draft
  const holdsGrid = type === 'Table' || type === 'Chart'
  const grid = holdsGrid
    ? parseKpUiGridData(
        children.map((child) => (child.kind === 'text' ? child.text : '')).join(''),
        open,
        type === 'Table' ? parseKpUiRichCell : undefined
      )
    : null
  const shown = holdsGrid
    ? []
    : children.filter((child) => child.kind === 'element' || !isLayoutSpace(child.text))
  draft.node = {
    id,
    t: type,
    ...(Object.keys(props).length > 0 ? { p: props } : {}),
    ...(shown.length > 0 ? { c: shown.map(toNode) } : {}),
    ...(grid ? { g: grid } : {}),
    ...(open ? { open: true } : {}),
    ...(degraded ? { degraded } : {})
  }
  return draft.node
}

export class KpUiBlockTree {
  /** Closing tags the source left out: at its end, or by closing an outer tag first. */
  impliedClosings = 0
  elements = 0
  private degradedReason: KpUiDegradedReason | null = null
  private root: ElementDraft
  private stack: ElementDraft[]

  constructor(private readonly id: string) {
    this.root = this.newRoot()
    this.stack = [this.root]
  }

  private newRoot(): ElementDraft {
    return {
      kind: 'element',
      id: this.id,
      type: '#block',
      name: '#block',
      parent: null,
      props: {},
      children: [],
      discardsText: false,
      open: true,
      node: null
    }
  }

  get current(): ElementDraft {
    return this.stack.at(-1) ?? this.root
  }

  get degraded(): KpUiDegradedReason | null {
    return this.degradedReason
  }

  degrade(reason: KpUiDegradedReason): void {
    this.degradedReason ??= reason
    this.root.node = null
  }

  /** Forgets everything built so far, for a block that is too large to keep. */
  discard(reason: KpUiDegradedReason): void {
    this.root = this.newRoot()
    this.stack = [this.root]
    this.degradedReason = reason
  }

  snapshot(): KpUiElementNode {
    return toElementNode(this.root, this.degradedReason ?? undefined)
  }

  appendText(text: string): void {
    const parent = this.current
    if (!text || parent.discardsText) {
      return
    }
    const last = parent.children.at(-1)
    if (last?.kind === 'text') {
      last.text += text
      touch(last)
      return
    }
    const draft: TextDraft = {
      kind: 'text',
      id: `${parent.id}.${parent.children.length}`,
      parent,
      text,
      node: null
    }
    parent.children.push(draft)
    touch(draft)
  }

  appendElement(
    type: KpUiElementType,
    name: string,
    props: Readonly<Record<string, KpUiProp>>,
    { open, discardsText = false }: { open: boolean; discardsText?: boolean }
  ): ElementDraft | null {
    if (this.elements >= KP_UI_LIMITS.nodesPerBlock) {
      this.degrade('node-limit')
      return null
    }
    // The root is on the stack too. Deeper than this is no layout anyone meant.
    if (open && this.stack.length > KP_UI_LIMITS.depth) {
      this.degrade('depth-limit')
      return null
    }
    this.elements += 1
    const parent = this.current
    const draft: ElementDraft = {
      kind: 'element',
      id: `${parent.id}.${parent.children.length}`,
      type,
      name,
      parent,
      props,
      children: [],
      discardsText,
      open,
      node: null
    }
    parent.children.push(draft)
    if (open) {
      this.stack.push(draft)
    }
    touch(draft)
    return draft
  }

  /** The nearest open element that matches, looking outward. */
  findOpen(matches: (draft: ElementDraft) => boolean): ElementDraft | null {
    return this.stack.slice(1).findLast(matches) ?? null
  }

  /** Closes `draft` and everything still open inside it. */
  close(draft: ElementDraft): void {
    const index = this.stack.indexOf(draft)
    if (index > 0) {
      this.impliedClosings += this.stack.length - 1 - index
      this.closeFrom(index)
    }
  }

  /** Closes everything open inside `draft`, but not `draft` itself. */
  closeInside(draft: ElementDraft): void {
    const index = this.stack.indexOf(draft)
    this.impliedClosings += this.stack.length - 1 - index
    this.closeFrom(index + 1)
  }

  closeAll(): void {
    this.closeInside(this.root)
    this.root.open = false
    touch(this.root)
  }

  private closeFrom(index: number): void {
    for (const draft of this.stack.splice(index)) {
      draft.open = false
      touch(draft)
    }
  }
}
