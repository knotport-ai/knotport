import { describe, expect, it } from 'vitest'
import {
  accountProfilePatchBody,
  contactPermissionsBody,
  contactRemarkBody,
  contactRequestBody,
  parseAccount,
  parseAccountProfile,
  parseContactPermissions,
  parseContactProfile,
  parseContactRemark,
  parseContactRequests,
  parseContacts,
  parsePermissionsDetailsList,
  parsePresence,
  parseSentContactRequest,
  parseServiceError,
  peopleErrorOf
} from './people-wire'
import { AccountIdSchema } from './people'

// Payloads as the sync service serializes them: each struct's fields, its skipped empty options, and
// the values its own tests use. Generated avatar markers carry renderer, style, seed and version.
const MARKER = 'knotport-avatar://dicebear-rust-10.6.0-styles-10.5.0/lorelei/account_seed?version=1'
const UPLOADED = 'knotport-avatar://uploaded/ava_0123456789abcdef0123456789abcdef'

function defaultAgent(owner: string): object {
  return {
    agentId: `cloud-agent:${owner}`,
    displayName: 'Agent',
    avatarUrl: null,
    avatar: {
      entityType: 'agent',
      entityId: `cloud-agent:${owner}`,
      source: 'generated',
      style: 'thumbs',
      seed: `default-agent-${owner}`,
      rendererVersion: 'dicebear-rust-10.6.0-styles-10.5.0',
      uploadedAsset: null,
      version: 1,
      updatedAt: '2026-12-01T10:00:00+00:00'
    }
  }
}

// A request's counterpart is built from the account row, with an empty createdAt.
function counterpart(accountId: string, knotportId: string, displayName: string | null): object {
  return {
    accountId,
    knotportId,
    displayName,
    avatarUrl: MARKER.replace('account_seed', `${knotportId}_seed`),
    defaultAgent: defaultAgent(accountId),
    nodeId: null,
    createdAt: '',
    locked: false,
    supportTicketEnabled: false
  }
}

describe('people wire', () => {
  it('tells a service without remarks from a remark that is unset', () => {
    const row = { accountId: 'acct_riya', displayName: 'Riya', createdAt: '2026-12-06T09:15:02Z' }
    const remarkOf = (fields: object) => {
      const [{ person, since, ...remark }] = parseContacts({ contacts: [{ ...row, ...fields }] })
      expect(person.name).toBe('Riya')
      expect(since).toBe(row.createdAt)
      return remark
    }
    expect(remarkOf({})).toEqual({})
    expect(remarkOf({ remark: null, remarkUpdatedAt: null })).toEqual({
      remark: null,
      remarkUpdatedAt: null
    })
    const stored = { remark: 'Climbing partner', remarkUpdatedAt: '2026-12-21T08:00:00Z' }
    expect(remarkOf(stored)).toEqual(stored)
    expect(parseContactRemark({ accountId: 'acct_riya', ...stored })).toEqual({
      accountId: 'acct_riya',
      ...stored
    })
    // The service refuses a body with a missing or unknown key.
    const write = { remark: null, onlyIfUnset: false, note: 'private' }
    expect(contactRemarkBody(write)).toEqual({ remark: null, onlyIfUnset: false })
  })

  it('lists people from contacts, never the service support row or a malformed one', () => {
    const contacts = parseContacts({
      contacts: [
        {
          contactId: 'cloud-system:knotport-support',
          contactKind: 'system_agent',
          accountId: 'acct_support',
          displayName: 'Support',
          subtitle: 'Help',
          avatarUrl: null,
          nodeId: null,
          createdAt: '2026-01-01T00:00:00+00:00',
          locked: true,
          targetCloudAgentId: 'agent_support',
          supportTicketEnabled: true
        },
        {
          accountId: 'acct_riya',
          knotportId: 'riya',
          displayName: 'Riya',
          about: 'Reads a lot',
          avatarUrl: MARKER,
          defaultAgent: defaultAgent('acct_riya'),
          nodeId: null,
          createdAt: '2026-12-06T09:15:02.123456+00:00',
          locked: false,
          supportTicketEnabled: false
        },
        {
          accountId: 'acct_priya',
          knotportId: '123456789',
          displayName: null,
          avatarUrl: UPLOADED,
          defaultAgent: defaultAgent('acct_priya'),
          nodeId: null,
          createdAt: '2026-12-06T10:00:00+00:00',
          locked: false,
          supportTicketEnabled: false
        },
        {
          accountId: 'acct_old',
          knotportId: '987654321',
          displayName: 'Old account',
          avatarUrl: null,
          nodeId: null,
          createdAt: '2026-12-06T11:00:00+00:00',
          locked: false,
          supportTicketEnabled: false
        },
        { displayName: 'No account id', createdAt: '2026-12-06T12:00:00+00:00' }
      ]
    })

    expect(contacts).toEqual([
      {
        person: {
          kind: 'person',
          id: 'acct_riya',
          knotportId: 'riya',
          name: 'Riya',
          about: 'Reads a lot',
          avatar: { source: 'generated', seed: 'account_seed' }
        },
        since: '2026-12-06T09:15:02.123456+00:00'
      },
      {
        person: {
          kind: 'person',
          id: 'acct_priya',
          knotportId: '123456789',
          name: '123456789',
          avatar: { source: 'uploaded', uploadedAsset: UPLOADED }
        },
        since: '2026-12-06T10:00:00+00:00'
      },
      {
        // No stored seed: the account id, as the service backfilled it, never the name.
        person: {
          kind: 'person',
          id: 'acct_old',
          knotportId: '987654321',
          name: 'Old account',
          avatar: { source: 'generated', seed: 'acct_old' }
        },
        since: '2026-12-06T11:00:00+00:00'
      }
    ])
  })

  it('reads pending requests, the request just sent, and one the other side had already sent', () => {
    expect(
      parseContactRequests({
        requests: [
          {
            requestId: 'req_0f5c2a7d9b8e4c1f8a6d3b2e1c0f9a8b',
            fromAccountId: 'acct_mina',
            toAccountId: 'acct_shu',
            status: 'pending',
            direction: 'incoming',
            message: '  Hi, it is Mina from the reading group  ',
            createdAt: '2026-12-07T08:00:00.5+00:00',
            decidedAt: null,
            counterpart: counterpart('acct_mina', 'mina', 'Mina')
          },
          {
            requestId: 'req_1a2b3c4d5e6f40718293a4b5c6d7e8f9',
            fromAccountId: 'acct_shu',
            toAccountId: 'acct_sam',
            status: 'pending',
            direction: 'outgoing',
            message: null,
            createdAt: '2026-12-07T07:00:00+00:00',
            decidedAt: null,
            counterpart: counterpart('acct_sam', 'sam', null)
          },
          {
            requestId: 'req_no_counterpart',
            fromAccountId: 'acct_gone',
            toAccountId: 'acct_shu',
            status: 'pending',
            direction: 'incoming',
            message: null,
            createdAt: '2026-12-07T06:00:00+00:00',
            decidedAt: null,
            counterpart: null
          }
        ]
      })
    ).toEqual([
      {
        id: 'req_0f5c2a7d9b8e4c1f8a6d3b2e1c0f9a8b',
        direction: 'incoming',
        person: {
          kind: 'person',
          id: 'acct_mina',
          knotportId: 'mina',
          name: 'Mina',
          avatar: { source: 'generated', seed: 'mina_seed' }
        },
        note: 'Hi, it is Mina from the reading group',
        sentAt: '2026-12-07T08:00:00.5+00:00'
      },
      {
        id: 'req_1a2b3c4d5e6f40718293a4b5c6d7e8f9',
        direction: 'outgoing',
        person: {
          kind: 'person',
          id: 'acct_sam',
          knotportId: 'sam',
          name: 'sam',
          avatar: { source: 'generated', seed: 'sam_seed' }
        },
        note: null,
        sentAt: '2026-12-07T07:00:00+00:00'
      }
    ])

    expect(
      parseSentContactRequest({
        request: {
          requestId: 'req_1a2b3c4d5e6f40718293a4b5c6d7e8f9',
          fromAccountId: 'acct_shu',
          toAccountId: 'acct_sam',
          status: 'pending',
          direction: 'outgoing',
          message: 'From the meetup',
          createdAt: '2026-12-07T07:00:00+00:00',
          decidedAt: null,
          counterpart: counterpart('acct_sam', 'sam', 'Sam')
        }
      })
    ).toEqual({
      kind: 'requested',
      request: {
        id: 'req_1a2b3c4d5e6f40718293a4b5c6d7e8f9',
        direction: 'outgoing',
        person: {
          kind: 'person',
          id: 'acct_sam',
          knotportId: 'sam',
          name: 'Sam',
          avatar: { source: 'generated', seed: 'sam_seed' }
        },
        note: 'From the meetup',
        sentAt: '2026-12-07T07:00:00+00:00'
      }
    })

    expect(
      parseSentContactRequest({
        request: {
          requestId: 'req_0f5c2a7d9b8e4c1f8a6d3b2e1c0f9a8b',
          fromAccountId: 'acct_mina',
          toAccountId: 'acct_shu',
          status: 'accepted',
          direction: 'incoming',
          message: null,
          createdAt: '2026-12-07T08:01:00+00:00',
          decidedAt: '2026-12-07T08:01:00+00:00',
          counterpart: counterpart('acct_mina', 'mina', 'Mina')
        },
        helloMessage: {
          messageId: '7d1f8b0e-0c55-4c8e-9b0a-5f0c2d9e4a11',
          fromAccountId: 'acct_shu',
          toAccountId: 'acct_mina',
          body: 'Hi! Thanks for adding me.',
          sessionId: 'session:direct-person:acct_mina:acct_shu',
          createdAt: '2026-12-07T08:01:00+00:00',
          deliveredAt: null,
          readAt: null,
          direction: 'outgoing',
          attachments: []
        }
      })
    ).toEqual({ kind: 'contacts' })
  })

  it('reads presence for you and each contact', () => {
    expect(
      parsePresence({
        accounts: [
          {
            accountId: 'acct_shu',
            status: 'online',
            updatedAt: '2026-12-07T09:00:00+00:00',
            lastSeenAt: null,
            desktopOnline: true,
            desktopLastSeenAt: null
          },
          {
            accountId: 'acct_riya',
            status: 'offline',
            updatedAt: '2026-12-07T09:00:00+00:00',
            lastSeenAt: '2026-12-07T08:59:12.5+00:00',
            desktopOnline: false,
            desktopLastSeenAt: '2026-12-07T08:59:12.5+00:00'
          },
          {
            accountId: 'acct_new',
            status: 'offline',
            updatedAt: '2026-12-07T09:00:00+00:00',
            lastSeenAt: null,
            desktopOnline: false,
            desktopLastSeenAt: null
          },
          { accountId: 'acct_bad', status: 'away' }
        ]
      })
    ).toEqual({
      acct_shu: { status: 'online' },
      acct_riya: { status: 'offline', lastSeenAt: '2026-12-07T08:59:12.5+00:00' },
      acct_new: { status: 'offline', lastSeenAt: null }
    })
  })

  it('reads and writes contact permissions with only the keys the service accepts', () => {
    expect(
      parseContactPermissions({
        accountId: 'acct_riya',
        agentAccess: true,
        cardAccess: true,
        updatedAt: null
      })
    ).toEqual({ person: 'acct_riya', agentAccess: true, cardAccess: true })
    expect(
      parseContactPermissions({
        accountId: 'acct_riya',
        agentAccess: false,
        cardAccess: true,
        updatedAt: '2026-12-07T09:01:02.345678Z'
      })
    ).toEqual({ person: 'acct_riya', agentAccess: false, cardAccess: true })
    expect(contactPermissionsBody(false)).toStrictEqual({ agentAccess: false })
    expect(contactPermissionsBody({ cardAccess: false })).toStrictEqual({ cardAccess: false })
    expect(
      parsePermissionsDetailsList({
        people: [
          { accountId: 'acct_riya', agentAccess: true, cardAccess: false },
          { accountId: 'acct_sam', agentAccess: false, cardAccess: true }
        ]
      })
    ).toEqual({
      agentAccess: { acct_riya: true, acct_sam: false },
      cardAccess: { acct_riya: false, acct_sam: true }
    })

    const sam = AccountIdSchema.parse('acct_sam')
    expect(contactRequestBody(sam, '  From the meetup ')).toStrictEqual({
      peerAccountId: 'acct_sam',
      message: 'From the meetup'
    })
    expect(contactRequestBody(sam, '   ')).toStrictEqual({
      peerAccountId: 'acct_sam',
      message: null
    })
  })

  it('parses contact profile details and gates profileCard by cardAccess', () => {
    const allowed = parseContactProfile({
      accountId: 'acct_riya',
      knotportId: 'riya',
      displayName: 'Riya',
      avatarUrl: MARKER,
      about: 'Building distributed tools.',
      location: 'San Francisco',
      timeZone: 'America/Los_Angeles',
      website: 'https://riya.dev',
      isContact: true,
      isSelf: false,
      cardAccess: true,
      profileCard: {
        headline: 'Distributed Systems Lead',
        bio: 'Working on agent orchestration.',
        focusAreas: ['Rust', 'Agents', 'rust'],
        workingStyle: ['Async first'],
        cardDesign: 'ocean',
        cardIcon: 'rocket',
        builtBy: 'agent'
      }
    })
    expect(allowed.cardAccess).toBe(true)
    expect(allowed.location).toBe('San Francisco')
    expect(allowed.profileCard).toEqual({
      headline: 'Distributed Systems Lead',
      bio: 'Working on agent orchestration.',
      focusAreas: ['Rust', 'Agents'],
      workingStyle: ['Async first'],
      cardDesign: 'ocean',
      cardIcon: 'rocket',
      builtBy: 'agent'
    })

    const privateCard = parseContactProfile({
      accountId: 'acct_riya',
      knotportId: 'riya',
      displayName: 'Riya',
      avatarUrl: MARKER,
      isContact: true,
      isSelf: false,
      cardAccess: false,
      profileCard: {
        headline: 'Should never surface',
        bio: 'Private'
      }
    })
    expect(privateCard.cardAccess).toBe(false)
    expect(privateCard.profileCard).toBeNull()
  })

  it('strips private notes and .md source filenames from cloud profileCard uploads and parsed contact cards', () => {
    const patchBody = accountProfilePatchBody({
      profileCard: {
        headline: 'AI Systems Researcher',
        bio: 'Building portable agent memory.',
        focusAreas: ['AI agent memory', 'Runs', 'Phase 0'],
        workingStyle: ['Async first'],
        workingOnGroups: [
          {
            id: 'ai-agent-memory',
            label: 'AI agent memory',
            category: 'working_on',
            colorToken: 'cyan',
            firstSeen: '2026-10-26',
            lastSeen: '2026-12-09',
            notes: [
              {
                text: 'Private local journal entry that must never be uploaded.',
                sourceFile: 'system-reminder-linked-sessions-now-rippling-cat.md',
                date: '2026-12-09'
              }
            ]
          },
          {
            id: 'past-work',
            label: 'Distributed KV storage',
            category: 'earlier',
            colorToken: 'amber',
            notes: [
              {
                text: 'Older owner-only timeline entry.',
                sourceFile: 'MEMORY.md'
              }
            ]
          }
        ],
        cardDesign: 'work',
        cardIcon: null,
        builtBy: 'agent'
      }
    })

    const serialized = JSON.stringify(patchBody)
    expect(serialized).not.toContain('Private local journal entry')
    expect(serialized).not.toContain('system-reminder-linked-sessions-now-rippling-cat.md')
    expect(serialized).not.toContain('MEMORY.md')
    expect(serialized).not.toContain('Distributed KV storage')
    expect(serialized).not.toContain('Phase 0')
    expect(serialized).toContain('AI agent memory')

    // Even if a server payload contains legacy notes from an older client, parseContactProfile strips them.
    const parsedContact = parseContactProfile({
      accountId: 'acct_riya',
      knotportId: 'riya',
      displayName: 'Riya',
      avatarUrl: MARKER,
      isContact: true,
      isSelf: false,
      cardAccess: true,
      profileCard: {
        headline: 'AI Systems Researcher',
        bio: 'Building portable agent memory.',
        workingOnGroups: [
          {
            id: 'ai-agent-memory',
            label: 'AI agent memory',
            category: 'working_on',
            colorToken: 'cyan',
            notes: [
              {
                text: 'Legacy leaked note that must never render to contacts.',
                sourceFile: 'MEMORY.md',
                date: '2026-12-09'
              }
            ]
          }
        ],
        cardDesign: 'work',
        cardIcon: null
      }
    })
    expect(parsedContact.profileCard?.workingOnGroups).toEqual([
      {
        id: 'ai-agent-memory',
        label: 'AI agent memory',
        category: 'working_on',
        colorToken: 'cyan',
        notes: []
      }
    ])
  })

  it('reads your own account and another account found by its Knotport ID', () => {
    expect(
      parseAccount({
        accountId: 'acct_shu',
        knotportId: 'shu',
        displayName: 'Shu',
        primaryEmail: 'shu@example.com',
        avatarUrl: MARKER,
        avatar: {
          entityType: 'account',
          entityId: 'acct_shu',
          source: 'generated',
          style: 'lorelei',
          seed: 'account_seed',
          rendererVersion: 'dicebear-rust-10.6.0-styles-10.5.0',
          uploadedAsset: null,
          version: 1,
          updatedAt: '2026-12-01T10:00:00+00:00'
        },
        defaultAgent: defaultAgent('acct_shu'),
        nodeId: null,
        passwordSet: false,
        primaryEmailVerified: true,
        about: null,
        location: null,
        timeZone: null,
        website: null,
        birthday: null,
        accountNumber: '123456789',
        knotportIdChangeAvailableAt: null
      })
    ).toEqual({
      kind: 'person',
      id: 'acct_shu',
      knotportId: 'shu',
      name: 'Shu',
      avatar: { source: 'generated', seed: 'account_seed' }
    })
    expect(
      parseAccount({
        accountId: 'acct_riya',
        knotportId: '123456789',
        displayName: '  ',
        avatarUrl: 'data:image/png;base64,iVBORw0KGgo=',
        defaultAgent: defaultAgent('acct_riya'),
        nodeId: null,
        about: null,
        location: null,
        timeZone: null,
        website: null,
        isContact: false,
        isSelf: false
      })
    ).toEqual({
      kind: 'person',
      id: 'acct_riya',
      knotportId: '123456789',
      name: '123456789',
      avatar: { source: 'uploaded', uploadedAsset: 'data:image/png;base64,iVBORw0KGgo=' }
    })
    expect(() => parseAccount({ knotportId: 'riya' })).toThrow()
  })

  it('maps the service error codes callers branch on', () => {
    expect(
      parseServiceError({ errorCode: 'already_contact', message: 'You are already contacts.' })
    ).toEqual({ code: 'already_contact', retryAfterSeconds: null })
    expect(
      parseServiceError({
        errorCode: 'rate_limited',
        message: 'Too many attempts. Try again in 42 seconds.',
        retryAfterSeconds: 42
      })
    ).toEqual({ code: 'rate_limited', retryAfterSeconds: 42 })
    expect(parseServiceError('<html>Bad gateway</html>')).toEqual({
      code: null,
      retryAfterSeconds: null
    })

    expect(peopleErrorOf(429, 'rate_limited', 42)).toEqual({
      kind: 'rate-limited',
      retryAfterSeconds: 42
    })
    expect(peopleErrorOf(400, 'self_contact', null)).toEqual({ kind: 'refused', reason: 'self' })
    expect(peopleErrorOf(409, 'blocked_account', null)).toEqual({
      kind: 'refused',
      reason: 'you-blocked'
    })
    expect(peopleErrorOf(403, 'contact_request_unavailable', null)).toEqual({
      kind: 'refused',
      reason: 'unavailable'
    })
    expect(peopleErrorOf(404, 'account_missing', null)).toEqual({ kind: 'not-found' })
    expect(peopleErrorOf(502, null, null)).toEqual({ kind: 'unreachable' })
  })

  it('serializes avatar mutations into the server action wire shape with expectedVersion', () => {
    expect(
      accountProfilePatchBody({
        avatarMutation: {
          mode: 'generated',
          style: 'glass',
          seed: '  glass-abc123  ',
          expectedVersion: 0
        }
      })
    ).toEqual({
      avatarMutation: { action: 'regenerate', seed: 'glass-abc123', expectedVersion: 0 }
    })

    expect(
      accountProfilePatchBody({
        avatarMutation: {
          mode: 'uploaded',
          uploadedAsset: '  data:image/webp;base64,UklGRh4AAABXRUJQVlA4  ',
          expectedVersion: 4
        }
      })
    ).toEqual({
      avatarMutation: {
        action: 'upload',
        uploadedAsset: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
        expectedVersion: 4
      }
    })

    expect(
      accountProfilePatchBody({
        avatarMutation: { mode: 'remove_upload', expectedVersion: 5 }
      })
    ).toEqual({
      avatarMutation: { action: 'remove_upload', expectedVersion: 5 }
    })
  })

  it('parses avatar.version from GET/PATCH /v1/cloud/auth/me responses', () => {
    expect(
      parseAccountProfile({
        accountId: 'acct_shu',
        knotportId: 'shu',
        displayName: 'Shu',
        avatar: {
          source: 'generated',
          style: 'glass',
          seed: 'glass-seed-1',
          version: 0
        }
      }).avatar
    ).toEqual({
      source: 'generated',
      style: 'glass',
      seed: 'glass-seed-1',
      version: 0
    })

    expect(
      parseAccountProfile({
        accountId: 'acct_shu',
        knotportId: 'shu',
        displayName: 'Shu',
        avatar: {
          source: 'uploaded',
          uploadedAsset: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
          version: 7
        }
      }).avatar
    ).toEqual({
      source: 'uploaded',
      uploadedAsset: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
      version: 7
    })

    expect(
      parseAccountProfile({
        accountId: 'acct_shu',
        knotportId: 'shu',
        displayName: 'Shu',
        avatarUrl: 'knotport-avatar://dicebear-js-11.2.0/glass/marker_seed?version=3'
      }).avatar
    ).toEqual({
      source: 'generated',
      style: 'glass',
      seed: 'marker_seed',
      version: 3
    })
  })
})
