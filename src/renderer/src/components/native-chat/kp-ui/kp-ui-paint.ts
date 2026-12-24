import { resolveKpUiChoice } from '../../../../../shared/kp-ui/document/kp-ui-choice-words'
import {
  KP_UI_PAINTS,
  type KpUiPaint
} from '../../../../../shared/kp-ui/document/kp-ui-drawing-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiProp } from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'

/** `percent` of the text colour over the canvas: a neutral that follows every theme. */
export function kpUiInk(percent: number): string {
  return `color-mix(in srgb, var(--foreground) ${percent}%, var(--chat-canvas))`
}

const PAINTS: Readonly<Record<KpUiPaint, string>> = {
  ink: 'var(--chat-foreground)',
  muted: kpUiInk(38),
  faint: 'var(--chat-foreground-faint)',
  line: kpUiInk(11),
  // Drawn on a panel, so it must stand out from the panel's own 3.5%.
  surface: kpUiInk(10),
  control: kpUiInk(17),
  canvas: 'var(--chat-canvas)',
  accent: 'var(--color-theme-accent)',
  neutral: kpUiInk(38),
  success: 'var(--status-success)',
  warning: 'var(--status-warning)',
  danger: 'var(--destructive)',
  info: 'var(--kp-blue)',
  blue: 'var(--kp-blue)',
  green: 'var(--kp-green)',
  amber: 'var(--kp-amber)',
  violet: 'var(--kp-violet)',
  pink: 'var(--kp-pink)',
  none: 'none'
}

export function kpUiPaintColor(paint: KpUiPaint): string {
  return PAINTS[paint]
}

/** The colour a prop names; null when it names none. Nothing but these names is ever a colour. */
export function readKpUiPaint(
  node: KpUiElementNode,
  name: string,
  scope: KpUiScope
): KpUiPaint | null {
  const value = readKpUiProp(node, name, scope)
  return typeof value === 'string' ? (resolveKpUiChoice(KP_UI_PAINTS, value) ?? null) : null
}
