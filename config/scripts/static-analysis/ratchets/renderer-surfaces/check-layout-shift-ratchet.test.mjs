import { describe, expect, it } from 'vitest'
import {
  countFolders,
  formatBaseline,
  parseBaseline,
  pruneBaseline,
  raisedPatterns
} from './check-layout-shift-ratchet.mjs'
import { countPatterns } from './layout-shift-patterns.mjs'

const count = (source, file = 'components/bots/Panel.tsx') => countPatterns(file, source)
const settings = (source) => count(source, 'components/settings/Pane.tsx')

describe('busy-label-swap', () => {
  const swaps = (source) => count(source)['busy-label-swap'] ?? 0

  it('finds a label, a spinner or both that a button only draws while busy', () => {
    expect(
      [
        "<Button>{saving ? 'Saving…' : 'Save'}</Button>",
        "<Button>{saving ? t('a.b', 'Saving the file...') : t('a.c', 'Save')}</Button>",
        '<Button>{saving ? <Loader2 className="animate-spin" /> : null}Save</Button>',
        '<button>{saving && <LoadingSpinner />}Save</button>',
        '<AlertDialog.CancelButton><span>{a ? <><LoadingSpinner /> Stopping…</> : b}</span></AlertDialog.CancelButton>',
        '<Button><span className="[&_svg]:size-3">{saving ? <LoadingSpinner /> : null}</span>Save</Button>'
      ].map(swaps)
    ).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('counts a nested choice once', () => {
    expect(swaps("<Button>{a ? 'Saving…' : b ? 'Checking…' : 'Save'}</Button>")).toBe(1)
  })

  it('leaves alone what keeps its width', () => {
    expect(
      [
        '<Button>{saving ? <LoadingSpinner /> : done ? <Check /> : <RefreshCw />}</Button>',
        "<Button busy={saving} busyLabel={first ? 'Creating…' : 'Saving…'}>Save</Button>",
        "<Button><SwapLabel options={{}} />{open ? 'Remove…' : 'Add…'}</Button>",
        "<Button><BusyButtonLabel busy={a}>{b ? 'Saving…' : 'Save'}</BusyButtonLabel></Button>",
        "<p>{saving ? 'Saving…' : 'Saved'}</p>",
        "<Button onClick={() => toast(ok ? 'Saving…' : 'Failed')}>Save</Button>",
        // One icon for another, and a box that keeps its size.
        '<Button>{busy ? <span className="flex"><LoadingSpinner /></span> : <Check />}Save</Button>',
        '<Button><span className="flex size-3">{saving ? <LoadingSpinner /> : null}</span>Save</Button>'
      ].map(swaps)
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('finds an icon that comes and goes beside the label', () => {
    expect(
      [
        '<Button>{found && (saving ? <SpinnerFrame>x</SpinnerFrame> : <Check />)}Save</Button>',
        '<Button>{waiting > 0 ? <LoaderCircle className="size-3" /> : null}Queue</Button>',
        '<Button>Send{!submitting && <CornerDownLeft />}</Button>',
        '<Button>{selected ? <Check /> : null}Blue</Button>',
        '<Button>{copied ? undefined : <Copy />}Copy</Button>',
        '<Button>{row.id === chosenId && <span className="ml-1"><Check /></span>}Blue</Button>'
      ].map(swaps)
    ).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('leaves alone an icon that moves nothing or never comes and goes', () => {
    expect(
      [
        // Laid over the button, or in one as wide as its row.
        '<Button>{unread ? <Dot className="absolute top-0 right-0" /> : null}Chat</Button>',
        '<button className="flex w-full">Blue{selected ? <Check className="ml-auto" /> : null}</button>',
        "const f = () => { const row = 'flex w-full'; return <button className={row}>Blue{selected && <Check />}</button> }",
        // What the button is, rather than the state it is in.
        '<Button>{external ? <ArrowUpRight /> : null}Docs</Button>',
        '<Button>{canOpen ? <ExternalLink /> : null}Docs</Button>',
        '<Button>{code === null ? null : <ExitCode code={code} />}Run</Button>'
      ].map(swaps)
    ).toEqual([0, 0, 0, 0, 0, 0])
  })

  it('trusts a set size only when the box has it in every state', () => {
    const box = (classes) =>
      swaps(
        `<Button><span className={${classes}}>{saving && <LoadingSpinner />}</span>Save</Button>`
      )
    expect(
      [
        "cn('flex', 'size-4')",
        "cn('flex', wide ? 'size-6' : 'size-4')",
        '`size-4 ${tone}`',
        "['flex', 'size-4'].join(' ')",
        "wide && 'size-4'",
        "cn('flex', wide ? 'size-4' : 'px-1')",
        "cn('flex', { 'size-4': wide })"
      ].map(box)
    ).toEqual([0, 0, 0, 0, 1, 1, 1])
  })

  it('does not take a parameter for the constant of the same name', () => {
    const list = (parameter) =>
      swaps(
        `const row = 'w-full'
         const List = () => rows.map((${parameter}) => <button className={row}>A{selected && <Check />}</button>)`
      )
    expect([list('item'), list('row'), list('{ row }')]).toEqual([0, 1, 1])
  })
})

describe('unreserved-active-weight', () => {
  const weights = (source) => count(source)['unreserved-active-weight'] ?? 0

  it('finds a weight that comes with a state', () => {
    expect(
      [
        "<b className={cn(active && 'font-semibold')} />",
        "<b className={selected ? 'font-medium text-foreground' : 'text-muted-foreground'} />",
        "<b className={row.id === chosenId ? 'font-medium' : ''} />",
        "<b className={unread ? 'font-bold' : active ? 'font-semibold' : 'font-normal'} />",
        '<b className="data-[state=active]:font-medium" />',
        "const TAB = cva('group-data-[size=header]/list:data-[state=active]:font-medium')"
      ].map(weights)
    ).toEqual([1, 1, 1, 1, 1, 1])
  })

  it('leaves alone a fixed weight, a variant and a reserved label', () => {
    expect(
      [
        '<b className="font-semibold dark:font-medium [&_strong]:font-semibold" />',
        "<b className={active ? 'font-medium text-foreground' : 'font-medium'} />",
        "<b className={compact ? 'text-xs' : 'font-medium'} />",
        "<b className={cn(variant === 'title' && 'font-semibold')} />",
        '<b className="data-[variant=create]:font-medium" />',
        "const Row = () => <b className={cn(active && 'font-semibold')}><WeightStableLabel>A</WeightStableLabel></b>",
        // As wide as the row or as its own box, whatever the weight.
        "<b className={cn('min-w-0 flex-1 truncate', active && 'font-semibold')} />",
        "<b className={cn('size-5 rounded-full', selected && 'font-semibold')} />",
        "<b className={active ? 'size-5 font-semibold' : 'size-5'} />",
        "<SidebarRowName className={cn('flex-1', active && 'font-semibold')}>A</SidebarRowName>"
      ].map(weights)
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('still finds one whose width or single line only some states set', () => {
    expect(
      [
        "<b className={cn('flex-1', open ? 'h-auto' : 'truncate', active && 'font-semibold')} />",
        "<b className={cn(wide && 'size-5', active && 'font-semibold')} />",
        "<b className={active ? 'size-5 font-semibold' : 'px-1'} />",
        "<SidebarRowName className={cn(active && 'font-semibold')}>A</SidebarRowName>"
      ].map(weights)
    ).toEqual([1, 1, 1, 1])
  })

  it('still finds one that fills its row but may wrap to another line', () => {
    expect(weights("<b className={cn('min-w-0 flex-1', active && 'font-semibold')} />")).toBe(1)
  })

  it('judges each component of a file on its own', () => {
    const row = (name, label) =>
      `function ${name}() { return <b className={cn(active && 'font-semibold')}>${label}</b> }`
    expect(
      weights(`${row('A', '<WeightStableLabel>A</WeightStableLabel>')}\n${row('B', 'B')}`)
    ).toBe(1)
  })
})

describe('unstable-shared-scroller', () => {
  const lanes = (source, file) => count(source, file)['unstable-shared-scroller'] ?? 0

  it('checks shared scrollers only, wherever the lane is reserved in the class list', () => {
    const scroller = '<div className="max-h-44 overflow-y-auto" />'
    expect(lanes(scroller, 'components/ui/dialog.tsx')).toBe(1)
    expect(lanes(scroller, 'components/settings/section-layout/SettingsGroup.tsx')).toBe(1)
    expect(lanes(scroller, 'components/bots/BotList.tsx')).toBe(0)
    expect(
      lanes(
        "<div className={cn('overflow-y-auto', tall && 'h-9', 'scroll-stable-both')} />",
        'components/ui/dialog.tsx'
      )
    ).toBe(0)
    expect(
      lanes('<div className="overflow-hidden overflow-x-auto" />', 'components/ui/table.tsx')
    ).toBe(0)
  })

  it('wants the lane whenever the box scrolls', () => {
    expect(
      [
        "<div className={cn('overflow-y-auto', tall && 'scroll-stable')} />",
        "<div className={tall ? 'overflow-y-auto scroll-stable' : 'overflow-hidden'} />",
        "<div className={cn(tall ? cn('overflow-y-auto', 'scroll-stable') : 'p-1')} />"
      ].map((source) => lanes(source, 'components/ui/dialog.tsx'))
    ).toEqual([1, 0, 0])
  })
})

describe('null-suspense-fallback', () => {
  it('finds Settings boundaries that draw nothing', () => {
    expect(settings('<Suspense fallback={null}><Pane /></Suspense>')).toEqual({
      'null-suspense-fallback': 1
    })
    expect(settings('<React.Suspense><Pane /></React.Suspense>')).toEqual({
      'null-suspense-fallback': 1
    })
    expect(settings('<Suspense fallback={<Skeleton />}><Pane /></Suspense>')).toEqual({})
    expect(count('<Suspense fallback={null}><Pane /></Suspense>')).toEqual({})
  })
})

describe('unsized-image', () => {
  const images = (source) => count(source)['unsized-image'] ?? 0

  it('finds an image that has no size of its own', () => {
    expect(images('<img src={src} alt="" />')).toBe(1)
    expect(images('<img src={src} alt="" className="max-h-32 max-w-full" />')).toBe(1)
    expect(images('<img src={src} alt="" className="h-auto w-full" />')).toBe(1)
  })

  it('accepts a size from attributes, classes, style or the caller', () => {
    expect(
      [
        '<img src={src} alt="" width={20} height={20} />',
        '<img src={src} alt="" className="size-5" />',
        '<img src={src} alt="" className={cn("h-5 w-8", a)} />',
        '<img src={src} alt="" className="absolute inset-0" />',
        '<img src={src} alt="" className="aspect-square w-full" />',
        '<img src={src} alt="" style={{ width: 20, height: 20 }} />',
        "<img src={src} alt='' className={cn('rounded-full', className)} />",
        "<img src={src} alt='' className={small ? 'size-4' : 'h-6 w-8'} />",
        "<img src={src} alt='' className={cn('absolute top-0', shown || 'invisible')} />"
      ].map(images)
    ).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('does not accept a size that only one state gives it', () => {
    expect(
      [
        "<img src={src} alt='' className={small ? 'size-4' : 'max-w-full'} />",
        "<img src={src} alt='' className={cn('h-5', wide && 'w-8')} />",
        "<img src={src} alt='' className={`w-full ${loaded ? '' : 'absolute inset-0'}`} />",
        "<img src={src} alt='' style={size ? { width: size.w, height: size.h } : undefined} />"
      ].map(images)
    ).toEqual([1, 1, 1, 1])
  })
})

describe('drifting-dialog', () => {
  const dialogs = (attributes, body) =>
    count(`<DialogContent ${attributes}>${body}</DialogContent>`)['drifting-dialog'] ?? 0
  const error = '{failure ? <DialogError title={failure} /> : null}'

  it('finds a centred dialog that can show an error', () => {
    expect(dialogs('size="form" className="sm:max-w-md"', error)).toBe(1)
    expect(dialogs('', '<p role="alert">{failure}</p>')).toBe(1)
  })

  it('finds an error whose role is an expression', () => {
    expect(
      [
        "<p role={'alert'}>{note}</p>",
        "<p role={failed ? 'alert' : 'status'}>{note}</p>",
        "<p role={(failed && 'alert') || undefined}>{note}</p>",
        "<p role={kind === 'alert' ? 'status' : undefined}>{note}</p>"
      ].map((body) => dialogs('', body))
    ).toEqual([1, 1, 1, 0])
  })

  it('takes a top edge or height as kept only when nothing turns it off', () => {
    expect(
      [
        'steadyTop={true}',
        "className={cn('h-[80vh]', wide && 'max-w-xl')}",
        'steadyTop={false}',
        'steadyTop={!failure}',
        "className={cn(tall && 'h-[80vh]')}",
        "className={tall ? 'h-[80vh]' : 'max-h-[80vh]'}"
      ].map((attributes) => dialogs(attributes, error))
    ).toEqual([0, 0, 1, 1, 1, 1])
  })

  it('leaves alone one that keeps its top edge, or has nothing to report', () => {
    expect(dialogs('size="form" steadyTop', error)).toBe(0)
    expect(dialogs('className="flex h-[80vh] flex-col"', error)).toBe(0)
    expect(dialogs('className="top-[2rem] translate-y-0"', error)).toBe(0)
    expect(dialogs('size="confirm"', '<p>{question}</p>')).toBe(0)
  })
})

describe('loading-from-true', () => {
  it('finds a Settings value that starts out loading', () => {
    expect(settings('const [loading, setLoading] = useState(true)')).toEqual({
      'loading-from-true': 1
    })
    expect(settings('const [isBusy, setIsBusy] = React.useState<boolean>(true)')).toEqual({
      'loading-from-true': 1
    })
    expect(settings('const [open, setOpen] = useState(true)')).toEqual({})
    expect(settings('const [loading, setLoading] = useState(false)')).toEqual({})
    expect(count('const [loading, setLoading] = useState(true)')).toEqual({})
  })
})

describe('the baseline', () => {
  const baseline = (rows) => parseBaseline(JSON.stringify({ 'busy-label-swap': rows }))
  const swaps = (counts) => Object.fromEntries(counts['busy-label-swap'])

  it('adds up the files of a folder, but not of the folders in it', () => {
    const counts = countFolders(
      baseline({ 'bots/A.tsx': 2, 'bots/B.tsx': 1, 'bots/items/C.tsx': 4 })
    )
    expect(swaps(counts)).toEqual({ bots: 3, 'bots/items': 4 })
  })

  it('is written sorted, without the folders that are done', () => {
    expect(JSON.parse(formatBaseline(baseline({ people: 2, bots: 1, stats: 0 })))).toEqual({
      'busy-label-swap': { bots: 1, people: 2 },
      'unreserved-active-weight': {},
      'unstable-shared-scroller': {},
      'null-suspense-fallback': {},
      'unsized-image': {},
      'drifting-dialog': {},
      'loading-from-true': {}
    })
  })

  it('only goes down when pruned', () => {
    const pruned = pruneBaseline(
      baseline({ bots: 3, people: 1 }),
      baseline({ bots: 1, people: 4, stats: 1 })
    )
    expect(swaps(pruned)).toEqual({ bots: 1, people: 1 })
  })

  it('may move a row with its folder, but not raise the total in the same change', () => {
    const before = baseline({ bots: 2 })
    expect(raisedPatterns(before, baseline({ teammates: 2 }))).toEqual([])
    expect(raisedPatterns(before, baseline({ bots: 2, people: 1 }))).toEqual(['busy-label-swap'])
  })
})
