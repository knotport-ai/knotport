import { Copy, ExternalLink, Pencil, Trash2 } from 'lucide-react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { showPerfNotice } from '../perf-notices/perf-notice-toast'
import { NativeChatComposerNotices } from '../native-chat/composer/controls/NativeChatComposerNotices'
import { Button } from './button'
import { Card, CardDescription, CardTitle } from './card'
import { MENU_SURFACE_CLASS } from './menu-surface'
import { menuItemVariants, menuSeparatorVariants } from './menu-item'
import { NoticeCloseButton } from './notice-close-button'
import { Toaster } from './sonner'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'
import { cn } from '@/lib/class-names'

// Busy, colorful content behind the floating surfaces, so the blur and tint are visible.
const SWATCHES = ['#2563eb', '#db2777', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2']
const CODE = [
  "import { createServer } from 'node:http'",
  'const port = Number(process.env.PORT ?? 3000)',
  'export async function handle(req, res) {',
  '  const body = await readBody(req)',
  "  res.writeHead(200, { 'content-type': 'application/json' })",
  '  res.end(JSON.stringify({ ok: true, size: body.length }))',
  '}',
  'createServer(handle).listen(port)'
]

function BusyBackdrop(): React.JSX.Element {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden bg-background">
      <div className="grid grid-cols-6 gap-2 p-3">
        {Array.from({ length: 24 }, (_, index) => (
          <div
            key={index}
            className="h-16 rounded-lg"
            style={{ background: SWATCHES[(index * 5) % SWATCHES.length], opacity: 0.85 }}
          />
        ))}
      </div>
      <pre className="px-4 font-mono text-[13px] leading-6 text-foreground">
        {Array.from({ length: 3 }, () => CODE.join('\n')).join('\n')}
      </pre>
    </div>
  )
}

function ContextMenuReplica(): React.JSX.Element {
  const row = menuItemVariants({ density: 'default', menu: 'dropdown' })
  return (
    <div role="menu" className={cn(MENU_SURFACE_CLASS, 'w-52')}>
      <div role="menuitem" className={row}>
        <ExternalLink />
        Open in new tab
      </div>
      <div role="menuitem" className={cn(row, 'bg-black/8 dark:bg-white/14')}>
        <Copy />
        Copy path
      </div>
      <div role="menuitem" className={row}>
        <Pencil />
        Rename…
      </div>
      <div role="separator" className={menuSeparatorVariants({ density: 'default' })} />
      <div role="menuitem" data-variant="destructive" className={row}>
        <Trash2 />
        Delete
      </div>
    </div>
  )
}

// Built from the same Card primitives the corner cards use, inside the notice scope that sets their type.
function NotificationReplica(): React.JSX.Element {
  return (
    <div className="notification-card-stack w-[340px]">
      <Card size="notice" className="relative">
        <NoticeCloseButton label="Close" onClick={() => {}} />
        <div className="flex flex-col gap-1 px-3.5 pt-3.5">
          <CardTitle>Update ready</CardTitle>
          <CardDescription>
            Knotport 1.42 is downloaded. Restart to finish installing.
          </CardDescription>
        </div>
        <div className="flex gap-1.5 px-3.5 pt-2.5 pb-3.5">
          <Button size="sm">Restart</Button>
          <Button size="sm" variant="secondary">
            Later
          </Button>
        </div>
      </Card>
    </div>
  )
}

const COMPOSER_NOTICES = [
  { key: 'files', kind: 'attachment', text: '2 files will be attached to your next message.' },
  {
    key: 'host',
    kind: 'host',
    tone: 'warning',
    text: 'build-box is offline. Messages wait until it reconnects.'
  }
] as const

function Sheet(): React.JSX.Element {
  return (
    <div className="relative h-[560px] overflow-hidden">
      <BusyBackdrop />
      <div className="absolute top-6 left-6">
        <ContextMenuReplica />
      </div>
      <div className="absolute top-6 left-72">
        <NotificationReplica />
      </div>
      <div className="absolute top-[300px] left-6">
        <Tooltip open>
          <TooltipTrigger asChild>
            <span className="inline-block size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Copy the workspace path</TooltipContent>
        </Tooltip>
      </div>
      <div className="absolute top-[360px] left-6 w-[420px]">
        <NativeChatComposerNotices notices={COMPOSER_NOTICES} />
      </div>
      {/* Why transform: it makes this box the toaster's fixed-position frame, so the toast lands in the shot. */}
      <div className="absolute inset-0 [transform:translateZ(0)]">
        <Toaster closeButton toastOptions={{ className: 'font-sans text-sm' }} />
      </div>
    </div>
  )
}

export const sheet = defineFixture({
  width: 1000,
  setup: () => document.documentElement.removeAttribute('data-reduce-effects'),
  render: () => <Sheet />,
  // Why after paint: a toast raised before the Toaster subscribes is never shown.
  interact: async () => {
    showPerfNotice({ id: 'disk-almost-full' }, Date.now())
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
})

// The solid fallback: reduce-effects sets the same opaque tokens the no-backdrop-filter rule does.
export const sheetSolid = defineFixture({
  width: 1000,
  setup: () => document.documentElement.setAttribute('data-reduce-effects', ''),
  render: () => <Sheet />,
  interact: async () => {
    showPerfNotice({ id: 'disk-almost-full' }, Date.now())
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
})
