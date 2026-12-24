import { createElement } from 'react'
import {
  ArrowRight,
  Bell,
  Bot,
  Check,
  Clock,
  Cloud,
  Database,
  Eye,
  FileText,
  FlaskConical,
  Folder,
  GitPullRequest,
  Globe,
  Info,
  Laptop,
  Lock,
  MessageSquare,
  Minus,
  Plus,
  Server,
  ShieldCheck,
  Smartphone,
  Star,
  Store,
  Terminal,
  TriangleAlert,
  User,
  X,
  Zap,
  type LucideIcon,
  type LucideProps
} from 'lucide-react'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { KP_UI_SIZES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import { readKpUiChoice, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { kpUiPaintColor, readKpUiPaint } from './kp-ui-paint'

const ICONS: ReadonlyMap<string, LucideIcon> = new Map([
  ['phone', Smartphone],
  ['laptop', Laptop],
  ['mac', Laptop],
  ['computer', Laptop],
  ['cloud', Cloud],
  ['server', Server],
  ['database', Database],
  ['bot', Bot],
  ['message', MessageSquare],
  ['chat', MessageSquare],
  ['bell', Bell],
  ['check', Check],
  ['x', X],
  ['alert', TriangleAlert],
  ['warning', TriangleAlert],
  ['info', Info],
  ['shield', ShieldCheck],
  ['flask', FlaskConical],
  ['clock', Clock],
  ['arrow', ArrowRight],
  ['terminal', Terminal],
  ['git', GitPullRequest],
  ['file', FileText],
  ['folder', Folder],
  ['code', Terminal],
  ['user', User],
  ['store', Store],
  ['globe', Globe],
  ['plus', Plus],
  ['minus', Minus],
  ['eye', Eye],
  ['lock', Lock],
  ['star', Star],
  ['zap', Zap]
])
const SIZES = { sm: 13, md: 15, lg: 19 }

/** The icon a word stands for, or nothing for a word outside the set. */
export function KpUiGlyph({
  name,
  ...props
}: Omit<LucideProps, 'name'> & { name: string | null }): React.JSX.Element | null {
  const icon = ICONS.get(name?.toLowerCase() ?? '')
  return icon ? createElement(icon, props) : null
}

export function KpUiIcon({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope } = useKpUiBlockScope()
  const tone = readKpUiPaint(node, 'tone', scope)
  return (
    <KpUiGlyph
      name={readKpUiText(node, 'name', scope)}
      aria-hidden
      data-kp-ui="Icon"
      className="shrink-0"
      size={SIZES[readKpUiChoice(node, 'size', KP_UI_SIZES, scope)]}
      strokeWidth={1.75}
      color={tone ? kpUiPaintColor(tone) : 'currentColor'}
    />
  )
}
