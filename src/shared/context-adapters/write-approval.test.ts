import { describe, expect, it } from 'vitest'
import { writeActionSummary } from './write-action-summary'
import { writeApprovalDetails } from './write-approval-details'

const english = (_key: string, text: string): string => text

describe('writeActionSummary', () => {
  it('says what a write does in words the owner can judge', () => {
    expect(
      writeActionSummary('google.gmail.sendMessage', {
        to: ['sam@example.com', 'ann@example.com', 'lee@example.com'],
        subject: 'Launch\n plan'
      })
    ).toBe('Send an email "Launch plan" to sam@example.com and 2 more')
    expect(
      writeActionSummary('github.addIssueComment', { repo: 'owner/repo', number: 7, body: 'LGTM' })
    ).toBe('Comment on owner/repo#7: "LGTM"')
    expect(writeActionSummary('google.docs.replace', { pairs: [{}] })).toBe(
      'Replace 1 passage in a Google Doc'
    )
  })

  it('keeps a long text to one line and leaves an unknown method to its caller', () => {
    const summary = writeActionSummary('linear.issueAddComment', { body: 'word '.repeat(100) })
    expect(summary?.length).toBeLessThan(120)
    expect(writeActionSummary('some.method', {})).toBeNull()
  })
})

describe('writeApprovalDetails', () => {
  it('leads with what a person decides by and still shows every other argument', () => {
    const details = writeApprovalDetails(
      {
        accountId: 'me@example.com',
        payload: {},
        replay: {
          method: 'google.gmail.sendMessage',
          params: { replyAll: true, body: 'Hi', subject: 'Plan', to: ['a@example.com'], cc: [] }
        }
      },
      english
    )
    expect(details.map(({ label, value }) => [label, value])).toEqual([
      ['To', 'a@example.com'],
      ['Subject', 'Plan'],
      ['Message', 'Hi'],
      ['Account', 'me@example.com'],
      ['Reply all', 'true']
    ])
  })

  it('names the repository, not the local checkout, and opens a connector post', () => {
    expect(
      writeApprovalDetails(
        {
          payload: { repo: 'owner/repo' },
          replay: { method: 'github.createIssue', params: { repo: 'id:42', title: 'Bug' } }
        },
        english
      ).map((detail) => detail.value)
    ).toEqual(['Bug', 'owner/repo'])
    expect(
      writeApprovalDetails(
        {
          payload: {},
          replay: {
            method: 'connector.act',
            params: { sessionId: 's', verb: 'post', args: { text: 'Shipped', postId: 'x' } }
          }
        },
        english
      ).map(({ label, value }) => [label, value])
    ).toEqual([
      ['Message', 'Shipped'],
      ['Verb', 'post']
    ])
  })
})
