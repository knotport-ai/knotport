import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiFlag,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { printKpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-text-parts'
import { KP_UI_LIMITS } from '../../../../../shared/kp-ui/kp-ui-limits'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import { KpUiControlLabel } from './KpUiControlLabel'

export function KpUiTextInput({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const id = useId()
  const label = readKpUiText(node, 'label', scope, words)
  const placeholder = readKpUiText(node, 'placeholder', scope, words) ?? undefined
  const field = {
    id,
    placeholder,
    value: value === null ? '' : printKpUiValue(value, words),
    maxLength: KP_UI_LIMITS.stringChars,
    // Still there to read and copy once the block is decided.
    readOnly: decision !== null,
    'aria-label': label ? undefined : (placeholder ?? kpUiBoundCell(node) ?? undefined)
  }
  return (
    <div data-kp-ui="TextInput" className="flex min-w-52 flex-1 flex-col gap-1.5">
      {label ? <KpUiControlLabel htmlFor={id} label={label} /> : null}
      <div className="rounded-lg bg-foreground/6 px-3.5 focus-within:ring-2 focus-within:ring-ring">
        {readKpUiFlag(node, 'multiline', scope) ? (
          <div className="py-2">
            <Textarea
              {...field}
              variant="embedded"
              onChange={(event) => setValue(event.target.value)}
            />
          </div>
        ) : (
          <Input {...field} surface="embedded" onChange={(event) => setValue(event.target.value)} />
        )}
      </div>
    </div>
  )
}
