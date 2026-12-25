// Overlays opened from an Activity item's popover: its images' viewer, its Waiting… and Snooze until
// dialogs, and a toast raised over them. The outer popover is a stand-in for Activity, drawn with
// Activity's popover props, so the item popover opens from inside a popover as in the app. Synthetic
// data only: an invented item, bot and wireframe images, read from data URLs.
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell } from 'lucide-react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotItemBody } from '@/components/bots/items/BotItemView'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Toaster } from '@/components/ui/sonner'
import { ActivityInboxRow } from './ActivityInboxRow'
import { ActivityInboxBotItemPopoverFrame } from './ActivityInboxBotItemPopover'

const NOW = Date.now()

// A wireframe of a chat window with its switcher in one of three places.
const wireframe = (label: string, switcher: { x: number; y: number; w: number; h: number }) =>
  `data:image/svg+xml,${encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760">',
      '<rect width="1200" height="760" fill="#f8fafc"/>',
      '<rect width="1200" height="56" fill="#1e293b"/>',
      '<rect x="0" y="56" width="240" height="704" fill="#e2e8f0"/>',
      '<rect x="280" y="96" width="560" height="64" rx="12" fill="#ffffff"/>',
      '<rect x="280" y="184" width="680" height="96" rx="12" fill="#ffffff"/>',
      '<rect x="280" y="620" width="880" height="96" rx="16" fill="#ffffff" stroke="#cbd5e1"/>',
      `<rect x="${switcher.x}" y="${switcher.y}" width="${switcher.w}" height="${switcher.h}" rx="10" fill="#3b82f6"/>`,
      `<text x="600" y="420" font-family="sans-serif" font-size="44" text-anchor="middle" fill="#334155">${label}</text>`,
      '</svg>'
    ].join('')
  )}`

const IMAGES = [
  {
    path: wireframe('p1 · switcher in the title bar', { x: 480, y: 12, w: 240, h: 32 }),
    name: 'p1-title-bar.png',
    bytes: 48_211
  },
  {
    path: wireframe('p2 · switcher in the right panel', { x: 980, y: 72, w: 196, h: 40 }),
    name: 'p2-right-panel.png',
    bytes: 51_904
  },
  {
    path: wireframe('p3 · switcher above the composer', { x: 280, y: 572, w: 220, h: 36 }),
    name: 'p3-above-composer.png',
    bytes: 46_377
  }
]

const item = makeTestBotItem(2910, {
  title: 'Chat switcher placement · round 2',
  description:
    'Three placements for the chat switcher, drawn as wireframes. Pick one, or say what to change before round 3.',
  status: 'needs_you',
  createdAt: NOW - 3_600_000,
  lastActivityAt: NOW - 60_000
})

// Earlier rounds, so the popover scrolls and the wireframes sit below its fold.
const EARLIER = [
  'Started on the chat switcher. I will draw three placements and ask before building any of them.',
  'Round 1 wireframes are in the design folder: a title bar menu, a sidebar list and a command palette entry.',
  'You picked the title bar for round 1 and asked for a version closer to the composer.'
]

const events: BotItemEvent[] = [
  ...EARLIER.map((text, index): BotItemEvent => ({
    id: `e0-${index}`,
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-1' },
    data: { text },
    at: NOW - 7_200_000 + index * 600_000
  })),
  {
    id: 'e1',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-1' },
    data: {
      text: 'Round 1 notes are in. The title bar was too far from the composer, and the right panel hid the file list on narrow windows.'
    },
    at: NOW - 900_000
  },
  {
    id: 'e2',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-1' },
    data: {
      text: 'Round 2 wireframes: the switcher in the title bar, in the right panel, and above the composer.',
      images: IMAGES
    },
    at: NOW - 120_000
  },
  {
    id: 'e3',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-1' },
    data: {
      text: 'I lean towards p3: it stays next to where you type and needs no new chrome. p2 is the fallback if the composer gets crowded.'
    },
    at: NOW - 60_000
  }
]

const noop = (): void => {}

function ActivityWithItemPopover({ initialItemOpen }: { initialItemOpen: boolean }) {
  const [activityOpen, setActivityOpen] = useState(true)
  const [itemOpen, setItemOpen] = useState(initialItemOpen)
  return (
    <div className="flex h-[640px] bg-background text-foreground">
      <Popover open={activityOpen} onOpenChange={setActivityOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Activity">
            <Bell className="size-4" />
          </Button>
        </PopoverTrigger>
        {/* Activity's own popover props (ActivityFloatingPopover). */}
        <PopoverContent
          side="right"
          align="start"
          sideOffset={8}
          tone="activity"
          wheelScroll
          data-activity-floating-popover=""
          className="flex h-[min(560px,calc(100vh-32px))] max-h-[min(560px,calc(100vh-32px))] w-[340px] flex-col"
        >
          <div className="flex h-8 shrink-0 items-center border-b border-border/70 px-3">
            <span className="truncate text-[12.5px] font-semibold text-foreground">Activity</span>
          </div>
          <div role="list" className="p-1.5">
            <ActivityInboxBotItemPopoverFrame
              bot={fixtureCos}
              itemTitle={item.title}
              open={itemOpen}
              onOpenChange={setItemOpen}
              onOpenInBot={noop}
              renderAnchor={(controlsId, anchorRef) => (
                <ActivityInboxRow
                  ref={anchorRef}
                  rowKey="item:fixture"
                  avatar={<BotAvatar bot={fixtureCos} className="size-4" />}
                  title={fixtureCos.name}
                  timestamp={NOW - 60_000}
                  line={item.title}
                  status="needs_you"
                  statusLabel="Needs you"
                  context="#2910 · Pick a placement"
                  selected={itemOpen}
                  popupExpanded={itemOpen}
                  popupControlsId={controlsId}
                  onOpen={() => setItemOpen((open) => !open)}
                />
              )}
            >
              {(commentRef) => <ItemBody item={item} commentRef={commentRef} />}
            </ActivityInboxBotItemPopoverFrame>
          </div>
        </PopoverContent>
      </Popover>
      {/* The app portals its toaster to <body> (App.tsx). */}
      {createPortal(<Toaster closeButton />, document.body)}
    </div>
  )
}

function ItemBody({
  item,
  commentRef
}: {
  item: BotItem
  commentRef: React.ComponentProps<typeof BotItemBody>['commentRef']
}) {
  return (
    <BotItemBody
      bot={fixtureCos}
      item={item}
      commentRef={commentRef}
      view={{
        item,
        events,
        eventsRead: true,
        hasEarlier: false,
        failed: false,
        deleted: false,
        loadEarlier: noop,
        retry: noop
      }}
    />
  )
}

/** Activity open with the item's popover beside it, scrolled to the wireframes. */
export const itemPopoverWithImages = defineFixture({
  width: 720,
  render: () => <ActivityWithItemPopover initialItemOpen />
})

/** Activity open, the item not yet opened: a row press opens its popover. */
export const activityOnly = defineFixture({
  width: 720,
  render: () => <ActivityWithItemPopover initialItemOpen={false} />
})
