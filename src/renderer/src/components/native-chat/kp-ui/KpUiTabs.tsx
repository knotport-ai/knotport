import { createContext, useContext, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  kpUiChildElements,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { isKpUiHidden, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-expression-evaluator'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'

const ShownTabContext = createContext<string | null>(null)

/** What picking a tab puts in its group's cell. */
function tabValue(tab: KpUiElementNode, scope: KpUiScope): string {
  return readKpUiText(tab, 'value', scope) ?? readKpUiText(tab, 'label', scope) ?? tab.id
}

export function KpUiTabs({
  node,
  children
}: {
  node: KpUiElementNode
  children: ReactNode
}): React.JSX.Element {
  const { scope, words } = useKpUiBlockScope()
  const [picked, pick] = useKpUiCell(node)
  const tabs = kpUiChildElements(node, 'Tab').filter((tab) => !isKpUiHidden(tab, scope))
  const shown = tabs.find((tab) => tabValue(tab, scope) === String(picked)) ?? tabs.at(0) ?? null
  return (
    <Tabs
      data-kp-ui="Tabs"
      value={shown?.id ?? ''}
      onValueChange={(id) => {
        const next = tabs.find((tab) => tab.id === id)
        if (next) {
          pick(tabValue(next, scope))
        }
      }}
      className="min-w-0"
    >
      <TabsList variant="tonal" size="segmented" className="max-w-full overflow-x-auto">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id}>
            {readKpUiText(tab, 'label', scope, words) ?? tabValue(tab, scope)}
          </TabsTrigger>
        ))}
      </TabsList>
      {/* The panels share one cell, as tall as the tallest, so switching never moves the reply. */}
      <div className="mt-1 grid min-w-0 grid-cols-1">
        <ShownTabContext.Provider value={shown?.id ?? null}>{children}</ShownTabContext.Provider>
      </div>
    </Tabs>
  )
}

export function KpUiTab({
  node,
  children
}: {
  node: KpUiElementNode
  children: ReactNode
}): React.JSX.Element {
  const shown = useContext(ShownTabContext) === node.id
  return (
    <TabsContent
      data-kp-ui="Tab"
      value={node.id}
      forceMount
      inert={!shown}
      className="col-start-1 row-start-1 min-w-0 data-[state=inactive]:invisible"
    >
      {/* A chart takes up the height a taller panel leaves; everything else keeps its own. */}
      <div className="flex h-full min-w-0 flex-col gap-3 [&>:not(figure)]:flex-none">
        {children}
      </div>
    </TabsContent>
  )
}
