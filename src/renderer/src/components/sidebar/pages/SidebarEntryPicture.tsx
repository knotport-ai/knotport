import React from 'react'
import { cn } from '@/lib/class-names'
import { BotAvatar } from '@/components/bots/BotAvatar'
import {
  BotGroupMosaic,
  groupMosaicBots,
  groupMosaicPeople
} from '@/components/bots/BotGroupMosaic'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import { botGroupMemberBots } from '../../../../../shared/bots/bot-sidebar-entries'
import type { SidebarDirectoryEntry } from './sidebar-directory'

/** An entry's picture as its row draws it. */
export function SidebarEntryPicture({
  entry,
  className
}: {
  entry: SidebarDirectoryEntry
  /** Its size and corner radius. */
  className: string
}): React.JSX.Element {
  const picture = cn('block shrink-0', className)
  switch (entry.kind) {
    case 'bot':
      return <BotAvatar bot={entry.bot} className={picture} />
    case 'person':
      return (
        <PersonAvatar face={entry.contact.face} name={entry.contact.name} className={picture} />
      )
    case 'group':
      return (
        <BotGroupMosaic
          members={groupMosaicBots(entry.group.botMembers, entry.bots)}
          people={groupMosaicPeople(entry.group.members)}
          imageUrl={entry.group.groupAvatarAsset}
          className={cn('grid', className)}
        />
      )
    case 'room':
      return (
        <BotGroupMosaic
          members={botGroupMemberBots(entry.group, entry.bots)}
          className={cn('grid', className)}
        />
      )
  }
}
