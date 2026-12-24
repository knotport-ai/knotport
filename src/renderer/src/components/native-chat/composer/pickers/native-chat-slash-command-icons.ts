// One monochrome line icon per `/` row, so the palette reads by shape before words.
import type { LucideIcon } from 'lucide-react'
import {
  AtSign,
  ChartColumnIncreasing,
  Cube,
  Eraser,
  FileText,
  Gauge,
  GitFork,
  Hammer,
  History,
  ListChecks,
  ListTodo,
  LockKeyhole,
  LockKeyholeOpen,
  MessageSquarePlus,
  Messages,
  NotebookText,
  Package,
  Plug,
  Shrink,
  SquareSlash,
  Target,
  UserPlus
} from '@/components/icons/motion-line-icons'

/** The palette's icon size and stroke: 16 px at 1.6, as the `@` menu's file icons read. */
export const SLASH_COMMAND_ICON_CLASS = 'size-4 shrink-0'
export const SLASH_COMMAND_ICON_STROKE = 1.6

const ICONS: Readonly<Record<string, LucideIcon>> = {
  side: MessageSquarePlus,
  btw: MessageSquarePlus,
  fork: GitFork,
  resume: History,
  sessions: History,
  clear: Eraser,
  new: Eraser,
  compact: Shrink,
  plan: ListTodo,
  default: Hammer,
  model: Cube,
  models: Cube,
  switch: Cube,
  effort: Gauge,
  goal: Target,
  usage: ChartColumnIncreasing,
  status: ChartColumnIncreasing,
  context: ChartColumnIncreasing,
  mcp: Plug,
  mcps: Plug,
  plugins: Plug,
  tools: Plug,
  hooks: Plug,
  skills: Package,
  // People and group chats.
  ask: AtSign,
  delegate: ListChecks,
  discuss: Messages,
  summarize: NotebookText,
  doc: FileText,
  invite: UserPlus,
  private: LockKeyhole,
  'private-leave': LockKeyholeOpen
}

export function slashCommandIcon(name: string): LucideIcon {
  return ICONS[name] ?? SquareSlash
}

export const SkillCommandIcon = Package
