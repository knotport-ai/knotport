import { useTranslate, type Translate } from '@/i18n/use-translate'

const GROUP_HEADINGS = {
  commands: (t: Translate) => t('components.native-chat.composer.commands', 'Commands'),
  skills: (t: Translate) => t('components.native-chat.composer.skills', 'Skills'),
  agents: (t: Translate) => t('components.native-chat.composer.agents', 'Agents'),
  recent: (t: Translate) => t('components.native-chat.composer.recent', 'Recent'),
  bots: (t: Translate) => t('components.native-chat.composer.bots', 'Bots'),
  files: (t: Translate) => t('components.native-chat.composer.files', 'Files'),
  chat: (t: Translate) => t('components.native-chat.composer.palette.groupChat', 'Chat'),
  mode: (t: Translate) => t('components.native-chat.composer.palette.groupMode', 'Mode'),
  tools: (t: Translate) =>
    t('components.native-chat.composer.palette.groupTools', 'Account and Tools'),
  more: (t: Translate) => t('components.native-chat.composer.palette.groupMore', 'More'),
  thisChat: (t: Translate) =>
    t('components.native-chat.composer.palette.groupThisChat', 'This Chat'),
  thisGroup: (t: Translate) =>
    t('components.native-chat.composer.palette.groupThisGroup', 'This Group'),
  discussBetween: (t: Translate) =>
    t('components.native-chat.composer.palette.groupDiscussBetween', 'Discuss Between')
}

export type PickerGroupHeadingKind = keyof typeof GROUP_HEADINGS

/** A group's heading in the `/` and `@` menus. */
export function PickerGroupHeading({ kind }: { kind: PickerGroupHeadingKind }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-picker-row=""
      className="flex h-6 items-center px-2.25 text-2xs font-medium text-muted-foreground [&:not(:first-child)]:mt-1"
    >
      {GROUP_HEADINGS[kind](t)}
    </div>
  )
}
