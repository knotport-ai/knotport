// The pull requests a bot's words name: never an issue, an example in code, or a repository nobody knows.
import { describe, expect, it } from 'vitest'
import lifecycleCases from '../i18n/locales/bot-item-lifecycle-cases-zh.json'
import { botItemPrRefsInText, botItemPrRefsRead } from './bot-item-pr-refs'

const zh = lifecycleCases.botItemLifecycleCases

describe('botItemPrRefsRead', () => {
  it('finds each pull request once, by link or ref, and nothing else', () => {
    expect(
      botItemPrRefsInText(
        'Opened https://github.com/acme/app/pull/12 (acme/app#12), see acme/app#13.',
        'branch fix/flaky-test, file src/app#1.ts'
      )
    ).toEqual(['acme/app#12', 'acme/app#13'])
    expect(botItemPrRefsInText('Issue #12 and https://github.com/acme/app/issues/3')).toEqual([])
  })

  it('leaves out references marked as issues and keeps the pull request beside them', () => {
    expect(botItemPrRefsInText(zh.issueMarkedDelivery)).toEqual(['fixture-labs/workbench#56'])
    expect(
      botItemPrRefsInText(
        'Opened fixture-labs/workbench#56; tracks issue fixture-labs/workbench#55 and https://github.com/fixture-labs/workbench/issues/55.'
      )
    ).toEqual(['fixture-labs/workbench#56'])
  })

  it('leaves out an issue its own link names, however the label before it is written', () => {
    expect(botItemPrRefsInText(zh.issueLinkedDelivery)).toEqual(['fixture-labs/workbench#56'])
    expect(
      botItemPrRefsInText(
        '[fixture-labs/workbench#55](https://github.com/fixture-labs/workbench/issues/55) and fixture-labs/workbench#56'
      )
    ).toEqual(['fixture-labs/workbench#56'])
    expect(
      botItemPrRefsRead(
        ['See [workbench#55](https://github.com/fixture-labs/workbench/issues/55).'],
        { repos: ['fixture-labs/workbench'] }
      ).refs
    ).toEqual([])
    for (const label of [...zh.issueLabels, '**Issue:** fixture-labs/workbench#55']) {
      expect(botItemPrRefsInText(`${label}\nPR fixture-labs/workbench#56`)).toEqual([
        'fixture-labs/workbench#56'
      ])
    }
    // A pull request linked as one stays one beside an issue link.
    expect(
      botItemPrRefsInText(
        '[the fix](https://github.com/fixture-labs/workbench/pull/56) for https://github.com/fixture-labs/workbench/issues/55'
      )
    ).toEqual(['fixture-labs/workbench#56'])
  })

  it('reads no pull request inside fenced or inline code', () => {
    expect(
      botItemPrRefsInText(
        'Usage:\n```\nknotport bot item link 4 pr:example/project#123\n```\nand `other/repo#9` too.'
      )
    ).toEqual([])
  })

  it('resolves a repository named alone by the repositories the bot already links', () => {
    expect(
      botItemPrRefsRead([zh.mobileDelivery], {
        repos: ['fixture-labs/workbench', 'fixture-labs/workbench-mobile']
      })
    ).toEqual({ refs: ['fixture-labs/workbench-mobile#9'], unresolved: [] })
    expect(
      botItemPrRefsRead(['Opened workbench-mobile#9.'], { repos: ['fixture-labs/workbench'] }).refs
    ).toEqual(['fixture-labs/workbench-mobile#9'])
  })

  it('leaves a repository it cannot place unresolved, for the bot to link itself', () => {
    expect(botItemPrRefsRead([zh.mobileDelivery])).toEqual({
      refs: [],
      unresolved: ['workbench-mobile #9']
    })
    expect(
      botItemPrRefsRead([zh.mobileDelivery], { repos: ['acme/app', 'other/tool'] }).unresolved
    ).toEqual(['workbench-mobile #9'])
  })
})
