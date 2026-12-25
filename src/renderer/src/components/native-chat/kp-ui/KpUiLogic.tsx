import { useId, useMemo, type ReactNode } from 'react'
import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/class-names'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiRepeats } from '../../../../../shared/kp-ui/document/kp-ui-each'
import {
  readKpUiFlag,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'
import { KpUiBlockContext, useKpUiBlockScope } from './kp-ui-block-context'
import { useKpUiPress } from './use-kp-ui-press'

type Props = { node: KpUiElementNode; children: ReactNode }

export function KpUiIf({ node, children }: Props): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  return readKpUiProp(node, 'test', scope) ? <>{children}</> : null
}

/** Draws its children with one item's names in scope, under a path no other item shares. */
export function KpUiRepeatScope({
  name,
  scope,
  children
}: {
  name: string
  scope: KpUiScope
  children: ReactNode
}): React.JSX.Element {
  const block = useKpUiBlockScope()
  const value = useMemo(
    () => ({ ...block, scope, path: `${block.path}/${name}` }),
    [block, scope, name]
  )
  return <KpUiBlockContext.Provider value={value}>{children}</KpUiBlockContext.Provider>
}

/** Draws its children once for each item, with the item under its name. */
export function KpUiEach({ node, children }: Props): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  return (
    <>
      {readKpUiRepeats(node, scope).map((repeat) => (
        <KpUiRepeatScope key={repeat.key} name={repeat.key} scope={repeat.scope}>
          {children}
        </KpUiRepeatScope>
      ))}
    </>
  )
}

export function KpUiDisclose({ node, children }: Props): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  return (
    <Collapse open={readKpUiFlag(node, 'open', scope)} keepMounted>
      <div data-kp-ui="Disclose" className="flex min-w-0 flex-col gap-2.5">
        {children}
      </div>
    </Collapse>
  )
}

/** Its content, pressed as a whole. Several beside each other read as one choice. */
export function KpUiPress({ node, children }: Props): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const { press, disabled } = useKpUiPress(node)
  const contentId = useId()
  const picks = node.p?.on !== undefined
  const on = readKpUiFlag(node, 'on', scope)
  const label = readKpUiText(node, 'label', scope, words)
  return (
    <div
      data-kp-ui="Press"
      className={cn(
        'relative min-w-0 flex-1 rounded-xl p-3 transition-colors',
        on ? 'bg-(--kp-wash)' : 'bg-(--kp-lift)',
        !on && !disabled && 'hover:bg-foreground/7',
        decision !== null && !on && 'opacity-60'
      )}
    >
      {/* Beside its content rather than around it, so a control inside still works. */}
      <button
        type="button"
        data-kp-ui-press
        aria-pressed={picks ? on : undefined}
        aria-label={label ?? undefined}
        aria-labelledby={label ? undefined : contentId}
        disabled={disabled}
        onClick={press}
        className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      />
      <div
        id={contentId}
        className="pointer-events-none relative flex min-w-0 flex-col gap-1.5 [&_:is(a,button,input,textarea,[role=slider])]:pointer-events-auto"
      >
        {children}
      </div>
    </div>
  )
}
