import { defineFixture } from '@/component-fixtures/component-fixture'
import type { SmartEllipsisMode } from '../../../../shared/text/middle-ellipsis'
import { SmartTruncate } from './smart-truncate'

const SAMPLES: { mode: SmartEllipsisMode; texts: string[] }[] = [
  {
    mode: 'middle',
    texts: [
      'Quarterly planning notes for the harbor team (final) 2.pdf',
      'Garden 🌿 sketches 👩‍👩‍👧‍👦 for Zoë'
    ]
  },
  {
    mode: 'path',
    texts: [
      'packages/harbor/src/components/tide-table/TideTableHeader.tsx',
      'feature/harbor/shorten-long-tide-labels-204',
      'docs/readme.md'
    ]
  },
  {
    mode: 'url',
    texts: [
      'https://github.com/example/harbor-lights/pull/204',
      'https://docs.example.com/guides/getting-started/install?ref=welcome',
      'https://example.com'
    ]
  },
  {
    mode: 'email',
    texts: ['marina.delacroix@northern-harbor-lights.example.com', 'kim@example.com']
  }
]
const WIDTHS = [360, 220, 130]

/** Every way of shortening a line, at three widths. */
export const modes = defineFixture({
  width: 820,
  render: () => (
    <div className="flex flex-col gap-4 bg-background p-4 text-sm text-foreground">
      {SAMPLES.map(({ mode, texts }) => (
        <section key={mode} className="flex flex-col gap-1.5">
          <h2 className="text-xs text-muted-foreground">{mode}</h2>
          {texts.map((text) => (
            <div key={text} className="flex gap-6">
              {WIDTHS.map((width) => (
                <div key={width} className="shrink-0" style={{ width }}>
                  <SmartTruncate mode={mode} text={text} />
                </div>
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  )
})
