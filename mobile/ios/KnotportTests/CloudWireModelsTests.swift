import Foundation
import Testing
@testable import Knotport

@Suite("Cloud Wire Contracts")
struct CloudWireModelsTests {
    @Test("Decodes /v2/chat bootstrap payload with unified group and Bot members")
    func decodeBootstrapPayload() throws {
        let json = """
        {
          "protocol_version": 2,
          "conversations": [
            {
              "id": "0193a600-1122-7000-8abc-001122334455",
              "kind": "group",
              "version": 2,
              "created_by_account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
              "origin": "native",
              "group_title": "Release planning",
              "group_avatar_asset": null,
              "speaking_mode": "when_mentioned",
              "closed_at": null,
              "closed_by_account_id": null,
              "latest_message_sequence": 4,
              "created_at": "2026-12-07T22:00:00.000000Z",
              "updated_at": "2026-12-07T22:04:00.000000Z",
              "members": [
                {
                  "account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
                  "display_name": "Alex",
                  "avatar_url": "knotport-avatar://dicebear-js-11.2.0/glass/seedAlex?version=1",
                  "role": "owner",
                  "membership_state": "active",
                  "version": 1,
                  "last_delivered_sequence": 4,
                  "last_read_sequence": 4,
                  "read_outbox_sequence": 0,
                  "joined_at": "2026-12-07T22:00:00.000000Z",
                  "left_at": null
                }
              ],
              "bot_members": [
                {
                  "bot_id": "bot_remember_anything",
                  "owner_account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
                  "invited_by_account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
                  "display_name": "Remember anything",
                  "avatar_descriptor": {
                    "source": "generated",
                    "style": "gaze-3d",
                    "seed": "remember-seed",
                    "renderer_version": "dicebear-js-11.2.0",
                    "uploaded_asset": null,
                    "version": 1
                  },
                  "agent_kind": "claude",
                  "access_scope": "participant_conversations",
                  "mentionable_by": "members",
                  "speaking_mode": "conversation",
                  "membership_state": "active",
                  "version": 1,
                  "host_online": true,
                  "joined_at": "2026-12-07T22:00:00.000000Z",
                  "left_at": null
                }
              ],
              "preferences": {
                "conversation_id": "0193a600-1122-7000-8abc-001122334455",
                "account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
                "version": 1,
                "pinned_at": null,
                "marked_unread_at": null,
                "muted_until": null
              }
            }
          ],
          "latest_messages": [
            {
              "id": "0193a601-2200-7000-9001-aabbccddeeff",
              "client_message_id": "550e8400-e29b-41d4-a716-446655440000",
              "conversation_id": "0193a600-1122-7000-8abc-001122334455",
              "conversation_sequence": 4,
              "sender_account_id": "acct_c7ac0007bc5341eb8a4fa2e4430b6aec",
              "sender_kind": "person",
              "sender_bot_id": null,
              "kind": "text",
              "body": "Hey @Remember anything, summarize our checklist",
              "body_format": "plain",
              "reply_to_message_id": null,
              "mentions": [
                { "kind": "bot", "bot_id": "bot_remember_anything", "label": "Remember anything" }
              ],
              "version": 1,
              "created_at": "2026-12-07T22:04:00.000000Z",
              "edited_at": null,
              "deleted_at": null
            }
          ],
          "next_cursor": "v2.payload.sig",
          "last_stream_seq": 14,
          "server_time": "2026-12-07T22:10:00.000000Z"
        }
        """

        let bootstrap = try JSONDecoder().decode(WireBootstrapResponse.self, from: Data(json.utf8))
        #expect(bootstrap.protocolVersion == 2)
        #expect(bootstrap.nextCursor == "v2.payload.sig")
        #expect(bootstrap.lastStreamSeq == 14)
        #expect(bootstrap.conversations.count == 1)
        #expect(bootstrap.conversations[0].kind == .group)
        #expect(bootstrap.conversations[0].botMembers.count == 1)
        #expect(bootstrap.conversations[0].botMembers[0].mentionableBy == .members)
        #expect(bootstrap.latestMessages[0].mentions.first?.botId == "bot_remember_anything")
    }

    @Test("Decodes server error envelopes including bootstrap_required and sanitizes internal RPC errors")
    func decodeErrorEnvelope() {
        let cursorExpired = Data("""
        {
          "error": {
            "code": "SYNC_CURSOR_EXPIRED",
            "message": "Cursor expired",
            "details": { "bootstrap_required": true }
          }
        }
        """.utf8)

        let err = CloudAPIClient.decodeServerError(statusCode: 409, headers: [:], body: cursorExpired)
        #expect(err.code == "SYNC_CURSOR_EXPIRED")
        #expect(err.bootstrapRequired)
        #expect(CloudSyncReloadPolicy.requiresFullReload(err))

        let rpcLeak = Data("""
        {
          "error": {
            "code": "METHOD_NOT_FOUND",
            "message": "ucp.checkout.quote failed in JSON-RPC handler"
          }
        }
        """.utf8)
        let sanitizedErr = CloudAPIClient.decodeServerError(statusCode: 502, headers: [:], body: rpcLeak)
        #expect(!sanitizedErr.message.contains("ucp."))
        #expect(!sanitizedErr.message.localizedCaseInsensitiveContains("json-rpc"))
    }
}
