import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode,
  type KpUiNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { isKpUiHidden } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiAccordion, KpUiSection } from './KpUiAccordion'
import { KpUiButton } from './KpUiButton'
import { KpUiChart } from './KpUiChart'
import { KpUiChoiceGroup } from './KpUiChoiceGroup'
import { KpUiDiff } from './KpUiDiff'
import { KpUiGrid, KpUiRow, KpUiStack } from './KpUiLayout'
import { KpUiSlider } from './KpUiSlider'
import { KpUiTable } from './KpUiTable'
import { KpUiTab, KpUiTabs } from './KpUiTabs'
import { KpUiInlineText } from './KpUiInlineText'
import { KpUiBadge, KpUiCallout, KpUiHeading, KpUiMetric, KpUiText } from './KpUiText'
import { KpUiTextInput } from './KpUiTextInput'
import { KpUiToggle } from './KpUiToggle'

function isInline(node: KpUiNode): boolean {
  return node.t === '#text' || node.t === 'Badge'
}

function isBlank(node: KpUiNode): boolean {
  return !isKpUiElement(node) && !node.s && node.x.trim() === ''
}

/** Text written straight into a container is a paragraph, with the badges among its words. */
function paragraphsOf(nodes: readonly KpUiNode[]): (KpUiNode | readonly KpUiNode[])[] {
  const result: (KpUiNode | readonly KpUiNode[])[] = []
  for (let at = 0; at < nodes.length;) {
    const ahead = nodes.slice(at).findIndex((node) => !isInline(node))
    const end = ahead === -1 ? nodes.length : at + ahead
    const run = nodes.slice(at, end)
    if (run.some((node) => node.t === '#text' && !isBlank(node))) {
      result.push(run)
    } else {
      result.push(...run.filter((node) => !isBlank(node)))
    }
    const next = nodes[end]
    if (next) {
      result.push(next)
    }
    at = end + 1
  }
  return result
}

export function KpUiChildren({ node }: { node: KpUiElementNode }): React.JSX.Element {
  return (
    <>
      {paragraphsOf(kpUiChildren(node)).map((child) =>
        'id' in child ? (
          <KpUiElement key={child.id} node={child} />
        ) : (
          <p key={child[0]?.id} className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">
            {child.map((part) => (
              <KpUiElement key={part.id} node={part} />
            ))}
          </p>
        )
      )}
    </>
  )
}

function KpUiInlineChildren({ node }: { node: KpUiElementNode }): React.JSX.Element {
  return (
    <>
      {kpUiChildren(node).map((child) => (
        <KpUiElement key={child.id} node={child} />
      ))}
    </>
  )
}

function KpUiElement({ node }: { node: KpUiNode }): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  if (!isKpUiElement(node)) {
    return <KpUiInlineText parts={node.s ?? [node.x]} />
  }
  if (isKpUiHidden(node, scope)) {
    return null
  }
  switch (node.t) {
    case 'Stack':
      return (
        <KpUiStack node={node}>
          <KpUiChildren node={node} />
        </KpUiStack>
      )
    case 'Row':
      return (
        <KpUiRow node={node}>
          <KpUiChildren node={node} />
        </KpUiRow>
      )
    case 'Grid':
      return (
        <KpUiGrid node={node}>
          <KpUiChildren node={node} />
        </KpUiGrid>
      )
    case 'Tabs':
      return (
        <KpUiTabs node={node}>
          <KpUiChildren node={node} />
        </KpUiTabs>
      )
    case 'Tab':
      return (
        <KpUiTab node={node}>
          <KpUiChildren node={node} />
        </KpUiTab>
      )
    case 'Accordion':
      return (
        <KpUiAccordion>
          <KpUiChildren node={node} />
        </KpUiAccordion>
      )
    case 'Section':
      return (
        <KpUiSection node={node}>
          <KpUiChildren node={node} />
        </KpUiSection>
      )
    case 'Callout':
      return (
        <KpUiCallout node={node}>
          <KpUiChildren node={node} />
        </KpUiCallout>
      )
    case 'Heading':
      return (
        <KpUiHeading node={node}>
          <KpUiInlineChildren node={node} />
        </KpUiHeading>
      )
    case 'Text':
      return (
        <KpUiText node={node}>
          <KpUiInlineChildren node={node} />
        </KpUiText>
      )
    case 'Badge':
      return (
        <KpUiBadge node={node}>
          <KpUiInlineChildren node={node} />
        </KpUiBadge>
      )
    case 'Button':
      return (
        <KpUiButton node={node}>
          <KpUiInlineChildren node={node} />
        </KpUiButton>
      )
    case 'Metric':
      return <KpUiMetric node={node} />
    case 'Table':
      return <KpUiTable node={node} />
    case 'Chart':
      return <KpUiChart node={node} />
    case 'Diff':
      return <KpUiDiff node={node} />
    case 'Toggle':
      return <KpUiToggle node={node} />
    case 'Slider':
      return <KpUiSlider node={node} />
    case 'TextInput':
      return <KpUiTextInput node={node} />
    case 'ChoiceGroup':
      return <KpUiChoiceGroup node={node} />
    // Its group draws it.
    case 'Choice':
      return null
    case '#block':
    case '#group':
      return <KpUiChildren node={node} />
  }
}
