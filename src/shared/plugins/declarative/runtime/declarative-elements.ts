/** JSX element factory for the guest `knotport` module. Elements are plain data until rendered. */

export const KNOTPORT_ELEMENT = Symbol.for('knotport.declarative.element')
export const Fragment = Symbol.for('knotport.declarative.fragment')

export type KnotportProps = Record<string, unknown>
/** Loosely typed on purpose: author-facing prop types live in the published `knotport` typings. */
export type KnotportComponent = (props: KnotportProps) => unknown
export type KnotportElementType = string | typeof Fragment | KnotportComponent

export type KnotportElement = {
  readonly $$typeof: typeof KNOTPORT_ELEMENT
  readonly type: KnotportElementType
  readonly props: KnotportProps
  readonly key: string | undefined
}

export function isKnotportElement(value: unknown): value is KnotportElement {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$$typeof' in value &&
    value.$$typeof === KNOTPORT_ELEMENT
  )
}

function createElement(
  type: KnotportElementType,
  props: KnotportProps,
  key: unknown
): KnotportElement {
  return Object.freeze({
    $$typeof: KNOTPORT_ELEMENT,
    type,
    props,
    key: key === undefined || key === null ? undefined : String(key)
  })
}

/** Automatic runtime (`jsx`/`jsxs`/`jsxDEV`): children arrive inside `props`. */
export function jsx(
  type: KnotportElementType,
  props: KnotportProps | null,
  key?: unknown
): KnotportElement {
  const { key: propKey, ...rest } = props ?? {}
  return createElement(type, rest, key ?? propKey)
}

/** Classic runtime (`h`, `jsxFactory`): children arrive as trailing arguments. */
export function h(
  type: KnotportElementType,
  props: KnotportProps | null,
  ...children: unknown[]
): KnotportElement {
  const { key, ...rest } = props ?? {}
  if (children.length > 0) {
    rest.children = children.length === 1 ? children[0] : children
  }
  return createElement(type, rest, key)
}
