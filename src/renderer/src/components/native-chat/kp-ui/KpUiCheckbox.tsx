import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/class-names'
import { isKpUiChecked } from '../../../../../shared/kp-ui/document/kp-ui-control-markdown'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { isKpUiList } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import { KpUiControlLabel } from './KpUiControlLabel'
import { readKpUiChanges } from './use-kp-ui-press'

/**
 * A tick for one thing: a cell that is true, an item in the list a cell holds, or `checked` shown
 * as it is with `set` to change it, as a to-do in a list does.
 */
export function KpUiCheckbox({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision, set } = useKpUiBlockScope()
  const [held, setHeld] = useKpUiCell(node)
  const id = useId()
  const checked = isKpUiChecked(node, scope)
  const toggle = (next: boolean): void => {
    if (node.p?.checked === undefined && node.p?.value !== undefined) {
      const item = readKpUiProp(node, 'value', scope)
      const items = isKpUiList(held) ? held : []
      setHeld(
        next
          ? [...items.filter((entry) => entry !== item), item]
          : items.filter((entry) => entry !== item)
      )
    } else if (node.p?.checked === undefined) {
      setHeld(next)
    }
    if (node.p?.set !== undefined) {
      set(readKpUiChanges(node, scope, { checked: next }))
    }
  }
  return (
    <div data-kp-ui="Checkbox" className="flex min-w-0 items-start gap-2.5">
      <Checkbox
        id={id}
        checked={checked}
        settled={decision !== null}
        surface="soft"
        className="mt-px"
        onCheckedChange={(state) => toggle(state === true)}
      />
      <div
        className={cn(
          'min-w-0',
          checked && node.p?.set !== undefined && 'text-chat-foreground-faint'
        )}
      >
        <KpUiControlLabel
          htmlFor={id}
          label={readKpUiText(node, 'label', scope, words) ?? kpUiBoundCell(node)}
          hint={readKpUiText(node, 'hint', scope, words)}
        />
      </div>
    </div>
  )
}
