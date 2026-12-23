import { Inbox, UserPlus } from '@/components/icons/motion-line-icons'
import {
  SidebarSectionHeader,
  type SidebarSectionFold
} from '@/components/sidebar/SidebarSectionHeader'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { PEOPLE_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { unreadMessageLabel } from '../../../../shared/notifications/unread-messages'
import { AddPersonPanel } from './AddPersonPanel'
import { peopleWaitingCount } from './nearby/nearby-view-model'
import { useNearby } from './nearby/use-nearby'
import { PeopleRequestsPanel } from './PeopleRequestsPanel'
import type { People } from './use-people'

export function PeopleSectionHeader({
  people,
  fold,
  opened,
  onRequestsChange,
  onAddChange
}: {
  people: People
  fold: SidebarSectionFold
  opened: 'requests' | 'add' | null
  onRequestsChange: (open: boolean) => void
  onAddChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { snapshot } = people
  const ready = snapshot.kind === 'ready' ? snapshot : null
  const nearby = useNearby(ready?.accountId ?? null)
  const waiting = peopleWaitingCount(snapshot, nearby?.view ?? null)
  const largeCount = waiting > 9
  const title = t('people.requests.title', 'Requests')
  const addLabel = t('people.add.title', 'Add a person')
  return (
    <Popover open={opened === 'requests'} onOpenChange={onRequestsChange}>
      {/* Anchor to the full header so resizing and translated labels cannot move the panel over chat. */}
      <PopoverAnchor asChild>
        <div className="@container/people flex shrink-0 flex-col">
          <SidebarSectionHeader
            title={t('people.section.title', 'People')}
            sectionId={PEOPLE_GROUP_KEY}
            fold={fold}
            actions={
              <>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant={waiting > 0 ? 'pending-request' : 'ghost'}
                    size="sidebar-request"
                    aria-label={
                      waiting
                        ? t('people.requests.waiting', 'Requests, {{count}} waiting', {
                            count: waiting
                          })
                        : title
                    }
                  >
                    <Inbox className={largeCount ? 'size-3' : 'size-3.5'} />
                    <span
                      className={largeCount ? 'min-w-0 truncate text-2xs' : 'min-w-0 truncate'}
                      title={title}
                    >
                      {title}
                    </span>
                    {waiting > 0 ? (
                      <span
                        data-people-requests-count=""
                        className="min-w-[17px] shrink-0 rounded-full bg-primary px-0.5 text-2xs leading-[17px] font-semibold text-primary-foreground tabular-nums"
                      >
                        {unreadMessageLabel(waiting)}
                      </span>
                    ) : null}
                  </Button>
                </PopoverTrigger>
                <Popover open={opened === 'add'} onOpenChange={onAddChange}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="ghost" size="icon-xs" aria-label={addLabel}>
                          <UserPlus className="size-3" />
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={6}>
                      {addLabel}
                    </TooltipContent>
                  </Tooltip>
                  <PopoverContent side="right" align="start" sideOffset={8} className="w-80">
                    <AddPersonPanel
                      people={people}
                      nearby={nearby}
                      onClose={() => onAddChange(false)}
                    />
                  </PopoverContent>
                </Popover>
              </>
            }
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="start"
        alignOffset={8}
        sideOffset={3}
        avoidCollisions={false}
        tone="requests"
        aria-label={title}
        wheelScroll
        className="max-h-[var(--radix-popover-content-available-height)] w-[min(276px,calc(var(--radix-popover-trigger-width)-16px))]"
        tabIndex={-1}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
        onCloseAutoFocus={(event) => {
          if (opened === 'add') {
            event.preventDefault()
          }
        }}
      >
        <PeopleRequestsPanel
          people={people}
          incoming={ready?.incoming ?? []}
          outgoing={ready?.outgoing ?? []}
          nearby={nearby}
          onClose={() => onRequestsChange(false)}
          onAdd={() => onAddChange(true)}
        />
      </PopoverContent>
    </Popover>
  )
}
