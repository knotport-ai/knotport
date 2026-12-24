import {
  isKpUiCellName,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiFlag, readKpUiProp } from '../../../../../shared/kp-ui/document/kp-ui-props'
import {
  isKpUiRecord,
  type KpUiValue
} from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { extendKpUiScope, type KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import { useKpUiBlockScope } from './kp-ui-block-context'

/** What a `set` changes, with the names an event adds, such as where the pointer is. */
export function readKpUiChanges(
  node: KpUiElementNode,
  scope: KpUiScope,
  event?: Readonly<Record<string, KpUiValue>>
): Record<string, KpUiValue> {
  const changes = readKpUiProp(node, 'set', event ? extendKpUiScope(scope, event) : scope)
  return isKpUiRecord(changes)
    ? Object.fromEntries(Object.entries(changes).filter(([name]) => isKpUiCellName(name)))
    : {}
}

/** What pressing a Button or a Press does: change cells here, tell the Bot, or both. */
export function useKpUiPress(node: KpUiElementNode): {
  press: () => void
  disabled: boolean
  /** Tells this one apart from the same button repeated for another item. */
  key: string
} {
  const { scope, set, path, decision, decide } = useKpUiBlockScope()
  const key = `${node.id}${path}`
  const tells = node.p?.action !== undefined
  return {
    key,
    disabled:
      readKpUiFlag(node, 'disabled', scope) || decision !== null || (tells && decide === null),
    press: () => {
      set(readKpUiChanges(node, scope))
      if (tells) {
        decide?.(node, key, scope)
      }
    }
  }
}
