import type { ComponentType, ReactNode } from 'react'
import {
  isKpUiElement,
  kpUiChildren,
  type KpUiElementNode,
  type KpUiElementType,
  type KpUiNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import { isKpUiHidden } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiAccordion, KpUiSection } from './KpUiAccordion'
import { KpUiButton } from './KpUiButton'
import { KpUiCanvas } from './KpUiCanvas'
import { KpUiCarousel } from './KpUiCarousel'
import { KpUiChart } from './KpUiChart'
import { KpUiCheckbox } from './KpUiCheckbox'
import { KpUiChoiceGroup } from './KpUiChoiceGroup'
import { KpUiDiff } from './KpUiDiff'
import { KpUiDonut } from './KpUiDonut'
import { KpUiFlow } from './KpUiFlow'
import { KpUiFormula } from './KpUiFormula'
import { KpUiIcon } from './KpUiIcon'
import { KpUiInput } from './KpUiInput'
import { KpUiDisclose, KpUiEach, KpUiIf, KpUiPress } from './KpUiLogic'
import { KpUiMap } from './KpUiMap'
import { KpUiMatrix } from './KpUiMatrix'
import { KpUiMeter } from './KpUiMeter'
import { KpUiPlot } from './KpUiPlot'
import { KpUiSearchImage } from './KpUiSearchImage'
import { KpUiSelect } from './KpUiSelect'
import { KpUiShapes } from './KpUiShapes'
import { KpUiTimeline } from './KpUiTimeline'
import { KpUiTimer } from './KpUiTimer'
import { KpUiGrid, KpUiRow, KpUiStack } from './KpUiLayout'
import { KpUiSlider } from './KpUiSlider'
import { KpUiTable } from './KpUiTable'
import { KpUiTab, KpUiTabs } from './KpUiTabs'
import { KpUiInlineText } from './KpUiInlineText'
import { KpUiBadge, KpUiCallout, KpUiHeading, KpUiMetric, KpUiText } from './KpUiText'
import { KpUiTextInput } from './KpUiTextInput'
import { KpUiToggle } from './KpUiToggle'

type NodeView<Props = object> = ComponentType<{ node: KpUiElementNode } & Props>

function isInline(node: KpUiNode): boolean {
  return node.t === '#text' || node.t === 'Badge' || node.t === 'Icon'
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

/** What stands among words. A condition or a list there adds words, not paragraphs. */
function KpUiInlineChildren({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  return (
    <>
      {kpUiChildren(node).map((child) => {
        if (!isKpUiElement(child) || (child.t !== 'If' && child.t !== 'Each')) {
          return <KpUiElement key={child.id} node={child} />
        }
        const Logic = child.t === 'If' ? KpUiIf : KpUiEach
        return isKpUiHidden(child, scope) ? null : (
          <Logic key={child.id} node={child}>
            <KpUiInlineChildren node={child} />
          </Logic>
        )
      })}
    </>
  )
}

const CONTAINERS: Partial<Record<KpUiElementType, NodeView<{ children: ReactNode }>>> = {
  Stack: KpUiStack,
  Row: KpUiRow,
  Grid: KpUiGrid,
  Tabs: KpUiTabs,
  Tab: KpUiTab,
  Accordion: KpUiAccordion,
  Section: KpUiSection,
  Callout: KpUiCallout,
  Press: KpUiPress,
  Disclose: KpUiDisclose,
  If: KpUiIf,
  Each: KpUiEach
}
const PHRASES: Partial<Record<KpUiElementType, NodeView<{ children: ReactNode }>>> = {
  Heading: KpUiHeading,
  Text: KpUiText,
  Badge: KpUiBadge,
  Button: KpUiButton
}
/** What draws itself. A shape is drawn by its Canvas, a Choice by its group, a MapMarker by its Map. */
const LEAVES: Partial<Record<KpUiElementType, NodeView>> = {
  Metric: KpUiMetric,
  Table: KpUiTable,
  Chart: KpUiChart,
  Diff: KpUiDiff,
  Formula: KpUiFormula,
  Icon: KpUiIcon,
  Meter: KpUiMeter,
  Toggle: KpUiToggle,
  Slider: KpUiSlider,
  TextInput: KpUiTextInput,
  ChoiceGroup: KpUiChoiceGroup,
  Plot: KpUiPlot,
  Donut: KpUiDonut,
  Flow: KpUiFlow,
  Matrix: KpUiMatrix,
  Timeline: KpUiTimeline,
  Checkbox: KpUiCheckbox,
  Input: KpUiInput,
  Select: KpUiSelect,
  Timer: KpUiTimer,
  SearchImage: KpUiSearchImage,
  Map: KpUiMap
}

function KpUiElement({ node }: { node: KpUiNode }): React.JSX.Element | null {
  const { scope } = useKpUiBlockScope()
  if (!isKpUiElement(node)) {
    return <KpUiInlineText parts={node.s ?? [node.x]} />
  }
  if (isKpUiHidden(node, scope)) {
    return null
  }
  if (node.t === '#block' || node.t === '#group') {
    return <KpUiChildren node={node} />
  }
  if (node.t === 'Canvas') {
    return (
      <KpUiCanvas node={node}>
        <KpUiShapes node={node} />
      </KpUiCanvas>
    )
  }
  if (node.t === 'Carousel') {
    // Written out one by one, each card is its own slide; with `of`, the children are one card.
    const slides =
      node.p?.of === undefined
        ? kpUiChildren(node)
            .filter(isKpUiElement)
            .map((child) => <KpUiElement key={child.id} node={child} />)
        : []
    return (
      <KpUiCarousel node={node} slides={slides}>
        <KpUiChildren node={node} />
      </KpUiCarousel>
    )
  }
  const Container = CONTAINERS[node.t]
  if (Container) {
    return (
      <Container node={node}>
        <KpUiChildren node={node} />
      </Container>
    )
  }
  const Phrase = PHRASES[node.t]
  if (Phrase) {
    return (
      <Phrase node={node}>
        <KpUiInlineChildren node={node} />
      </Phrase>
    )
  }
  const Leaf = LEAVES[node.t]
  return Leaf ? <Leaf node={node} /> : null
}
