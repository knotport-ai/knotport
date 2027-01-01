import { describe, expect, it } from 'vitest'
import { reportsToldBy, wordsOf, type ReportWords } from './bot-worker-report-words'

const report = (
  messageId: string,
  named: string,
  text: string,
  beside: string | null = null
): ReportWords => ({ messageId, named, report: text, beside })

const PAPER = report('paper', 'Check the paper', 'Sections 4.2 and 5.1 are over length.')
const MENU = report('menu', 'Check the lunch menu', 'One link on the dessert page is broken.')
const LONG = report(
  'long',
  'Survey retrieval methods',
  `Dense encoders lead on short questions while sparse indexes keep winning for rare entities.
   Hybrid ranking closes most gaps; latency doubles. Tables cover twelve benchmarks and four corpora,
   with ablations for chunk length, negatives, distillation and pooling. Page counts should drop.`
)

describe('a turn that had only reports', () => {
  it('told of its one report whatever it said', () => {
    expect(reportsToldBy('Fine.', [PAPER])).toEqual(['paper'])
  })

  it('told of those of several its words are about, and of none it only may be about', () => {
    expect(reportsToldBy('All good.', [PAPER, MENU])).toEqual([])
    expect(reportsToldBy('The dessert link is broken.', [PAPER, MENU])).toEqual(['menu'])
    expect(
      reportsToldBy('The paper runs long, and the menu has a broken link.', [PAPER, MENU])
    ).toEqual(['paper', 'menu'])
  })

  it('told of none of several in a language they share no word with', () => {
    expect(reportsToldBy('甜品页有一个链接坏了。', [PAPER, MENU])).toEqual([])
    // What reads the same in both still tells.
    expect(reportsToldBy('4.2 节和 5.1 节超出页数。', [PAPER, MENU])).toEqual(['paper'])
  })

  it('never takes a word two reports share for either', () => {
    const one = report('one', 'Check chapter one of the thesis', 'Intro reads well.')
    const two = report('two', 'Check chapter two of the thesis', 'Proof missing.')
    expect(reportsToldBy('The thesis chapter: proof missing.', [one, two])).toEqual(['two'])
    expect(reportsToldBy('The thesis chapters look good.', [one, two])).toEqual([])
  })

  it('never takes a lone number for more than chance', () => {
    const figures = report('figures', 'Check the figures', 'Figure 3 is blurred.')
    expect(reportsToldBy('Room 3 at noon.', [figures, PAPER])).toEqual([])
    expect(reportsToldBy('Figure 3 needs another look.', [figures, PAPER])).toEqual(['figures'])
  })

  it('reads text written without spaces', () => {
    const paper = report('paper', '检查论文格式', '第四节超出页数限制。')
    const menu = report('menu', '检查午餐菜单', '甜品链接失效。')
    expect(reportsToldBy('论文格式没问题，只是第四节超出页数。', [paper, menu])).toEqual(['paper'])
    expect(wordsOf('报告 完成')).toEqual(new Set())
  })
})

describe('a turn that was asked something else too', () => {
  const beside = (one: ReportWords, asked: string): ReportWords => ({ ...one, beside: asked })

  it('told of a report only when the words are about it', () => {
    expect(reportsToldBy('At noon.', [beside(PAPER, 'When is lunch?')])).toEqual([])
    expect(reportsToldBy('It is done, all fine.', [beside(PAPER, 'How is the paper?')])).toEqual([])
    expect(
      reportsToldBy('Noon. Sections 4.2 and 5.1 run long.', [beside(PAPER, 'When is lunch?')])
    ).toEqual(['paper'])
  })

  it('never takes what was asked, or its echo, for word of the report', () => {
    const asked = beside(PAPER, 'When is the paper check due?')
    expect(reportsToldBy('The paper check is due on Friday.', [asked])).toEqual([])
    expect(reportsToldBy('Friday. The paper has two sections over length.', [asked])).toEqual([
      'paper'
    ])
  })

  it('needs more than a chance word of a long report', () => {
    const asked = beside(LONG, 'Which hotel should I book?')
    expect(reportsToldBy('The one by the station; its page is short.', [asked])).toEqual([])
    expect(reportsToldBy('Hybrid ranking wins, but latency doubles.', [asked])).toEqual(['long'])
  })
})
