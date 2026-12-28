// What each tag gives to a copied selection. Every tag states its own, so a new one cannot slip a
// reading, a status line or a control's words into what someone pastes elsewhere.
import type { KpUiTag } from './kp-ui-catalog'

export type KpUiCopyPolicy =
  /** Its words are the author's, and copy as they are drawn. */
  | 'content'
  /** A control named in the author's words: the name copies, its state and hint do not. */
  | 'label-only'
  /** A control or a figure, whose drawn words are readings and not prose. */
  | 'skip'

export const KP_UI_COPY_POLICIES: Readonly<Record<KpUiTag, KpUiCopyPolicy>> = {
  Stack: 'content',
  Row: 'content',
  Grid: 'content',
  Tabs: 'content',
  Tab: 'content',
  Accordion: 'content',
  Section: 'content',
  Heading: 'content',
  Text: 'content',
  Metric: 'content',
  Badge: 'content',
  Callout: 'content',
  Table: 'content',
  Diff: 'content',
  Press: 'content',
  Disclose: 'content',
  Formula: 'content',
  If: 'content',
  Each: 'content',
  Carousel: 'content',
  Toggle: 'label-only',
  Checkbox: 'label-only',
  Button: 'skip',
  Slider: 'skip',
  TextInput: 'skip',
  Input: 'skip',
  Select: 'skip',
  ChoiceGroup: 'skip',
  Choice: 'skip',
  Timer: 'skip',
  Chart: 'skip',
  Canvas: 'skip',
  Line: 'skip',
  Arrow: 'skip',
  Circle: 'skip',
  Rect: 'skip',
  Arc: 'skip',
  Curve: 'skip',
  Handle: 'skip',
  Plot: 'skip',
  Donut: 'skip',
  Flow: 'skip',
  Matrix: 'skip',
  Timeline: 'skip',
  Meter: 'skip',
  Icon: 'skip',
  SearchImage: 'skip',
  Map: 'skip',
  MapMarker: 'skip'
}

/** The policy of a drawn tag; a name this table does not hold gives nothing. */
export function kpUiCopyPolicy(tag: string): KpUiCopyPolicy {
  const policies: Readonly<Record<string, KpUiCopyPolicy | undefined>> = KP_UI_COPY_POLICIES
  return (Object.hasOwn(policies, tag) ? policies[tag] : undefined) ?? 'skip'
}
