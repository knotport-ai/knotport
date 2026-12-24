import { KP_UI_LIMITS } from '../kp-ui-limits'
import { isKpUiList, isKpUiLiteral, isKpUiRecord } from '../expression/kp-ui-expression'
import { extendKpUiScope, type KpUiScope } from '../expression/kp-ui-scope'
import { isKpUiElement, kpUiChildren, type KpUiElementNode } from './kp-ui-document'
import { readKpUiProp } from './kp-ui-props'

export type KpUiRepeat = { readonly key: string; readonly scope: KpUiScope }

/** What each scope with a budget has already spread out, so drawing again costs nothing. */
const REPEATS = new WeakMap<KpUiScope, WeakMap<KpUiElementNode, readonly KpUiRepeat[]>>()

function elementsIn(node: KpUiElementNode): number {
  return kpUiChildren(node).reduce(
    (total, child) => total + (isKpUiElement(child) ? elementsIn(child) : 0),
    1
  )
}

/** One scope for each item of an Each: the item under its name, and its position as `i`. */
export function readKpUiRepeats(node: KpUiElementNode, scope: KpUiScope): readonly KpUiRepeat[] {
  const known = REPEATS.get(scope)?.get(node)
  if (known) {
    return known
  }
  const list = readKpUiProp(node, 'of', scope)
  const items = isKpUiList(list) ? list : []
  const wanted = Math.min(items.length, KP_UI_LIMITS.tableRows)
  const shown = scope.budget?.takeItems(wanted, elementsIn(node)) ?? wanted
  const name = typeof node.p?.as === 'string' ? node.p.as : 'item'
  const seen = new Set<string>()
  const repeats = items.slice(0, shown).map((item, index): KpUiRepeat => {
    const id = isKpUiRecord(item) ? item.id : item
    const wantedKey = id !== undefined && id !== null && isKpUiLiteral(id) ? String(id) : ''
    const key = wantedKey === '' || seen.has(wantedKey) ? `${wantedKey}#${index}` : wantedKey
    seen.add(key)
    return { key, scope: extendKpUiScope(scope, { [name]: item, i: index }) }
  })
  if (scope.budget) {
    const byNode = REPEATS.get(scope) ?? new WeakMap<KpUiElementNode, readonly KpUiRepeat[]>()
    REPEATS.set(scope, byNode)
    byNode.set(node, repeats)
  }
  return repeats
}
