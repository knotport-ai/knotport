import { useId } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  pickedKpUiChoices,
  readKpUiChoices
} from '../../../../../shared/kp-ui/document/kp-ui-choices'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import { keepKpUiCellKind } from './KpUiChoiceGroup'

/** One pick from a list too long to lay out, folded into a menu. */
export function KpUiSelect({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const labelId = useId()
  const label = readKpUiText(node, 'label', scope, words)
  const choices = readKpUiChoices(node, scope, words)
  const [picked = ''] = pickedKpUiChoices(value, false)
  const known = choices.some((choice) => choice.value === picked)
  return (
    <div data-kp-ui="Select" className="flex min-w-40 flex-1 flex-col gap-1.5">
      {label ? (
        <span id={labelId} className="font-medium [overflow-wrap:anywhere]">
          {label}
        </span>
      ) : null}
      <Select
        value={known ? picked : ''}
        disabled={decision !== null}
        onValueChange={(next) => setValue(keepKpUiCellKind(next, value))}
      >
        <SelectTrigger
          size="sm"
          surface="soft"
          aria-labelledby={label ? labelId : undefined}
          className="w-full min-w-0"
        >
          <SelectValue placeholder={readKpUiText(node, 'placeholder', scope, words) ?? '\u2014'} />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-72">
          {choices.map((choice) => (
            <SelectItem
              key={choice.value}
              value={choice.value}
              description={choice.hint ?? undefined}
            >
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
