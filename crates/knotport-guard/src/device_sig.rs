#![forbid(unsafe_code)]

use std::collections::{BTreeMap, HashMap};

use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::Zeroizing;

use crate::canonical::sha256_hex;

pub const DEFAULT_REPLAY_WINDOW_SECS: i64 = 300;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DeviceSigError {
    #[error("signer device is not in pinned owner device keyset: {0}")]
    UnknownDevice(String),
    #[error("invalid public key for device {device_id}: {reason}")]
    InvalidPublicKey { device_id: String, reason: String },
    #[error("invalid signature encoding: {0}")]
    InvalidSignatureEncoding(String),
    #[error("signature verification failed")]
    InvalidSignature,
    #[error("command timestamp {timestamp} outside allowed replay window relative to {now}")]
    TimestampOutOfWindow { timestamp: i64, now: i64 },
    #[error("nonce is empty")]
    EmptyNonce,
    #[error("replay detected for device {device_id} nonce {nonce}")]
    ReplayDetected { device_id: String, nonce: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignedRemoteCommand {
    pub command_id: String,
    pub account_id: String,
    pub signer_device_id: String,
    pub timestamp: i64,
    pub nonce: String,
    pub payload: String,
    /// Hex-encoded 64-byte Ed25519 signature over canonical envelope.
    pub signature: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VerifiedCommand {
    pub valid: bool,
    pub command_id: String,
    pub account_id: String,
    pub signer_device_id: String,
    pub payload_sha256: String,
}

#[derive(Debug, Default)]
pub struct NonceCache {
    seen: HashMap<(String, String), i64>,
}

impl NonceCache {
    pub fn new() -> Self {
        Self {
            seen: HashMap::new(),
        }
    }

    pub fn insert_seen(&mut self, device_id: String, nonce: String, timestamp: i64) {
        self.seen.insert((device_id, nonce), timestamp);
    }

    pub fn contains(&self, device_id: &str, nonce: &str) -> bool {
        self.seen
            .contains_key(&(device_id.to_string(), nonce.to_string()))
    }

    pub fn prune(&mut self, now: i64, window_secs: i64) {
        self.seen
            .retain(|_, ts| (now - *ts).abs() <= window_secs.saturating_mul(2));
    }
}

/// Builds the canonical signing message:
/// `v1\0<command_id>\0<account_id>\0<signer_device_id>\0<timestamp>\0<nonce>\0<sha256(payload)>`
pub fn canonical_command_envelope(cmd: &SignedRemoteCommand) -> (Vec<u8>, String) {
    let payload_hash = sha256_hex(cmd.payload.as_bytes());
    let msg = format!(
        "v1\0{}\0{}\0{}\0{}\0{}\0{}",
        cmd.command_id,
        cmd.account_id,
        cmd.signer_device_id,
        cmd.timestamp,
        cmd.nonce,
        payload_hash
    );
    (msg.into_bytes(), payload_hash)
}

pub fn sign_remote_command(
    mut cmd: SignedRemoteCommand,
    signing_key_hex: &str,
) -> Result<SignedRemoteCommand, DeviceSigError> {
    let raw = Zeroizing::new(
        hex::decode(signing_key_hex.trim())
            .map_err(|e| DeviceSigError::InvalidSignatureEncoding(e.to_string()))?,
    );
    let key_bytes: [u8; 32] = raw
        .as_slice()
        .try_into()
        .map_err(|_| DeviceSigError::InvalidSignatureEncoding("expected 32-byte key".into()))?;
    let signing = SigningKey::from_bytes(&key_bytes);
    let (envelope, _) = canonical_command_envelope(&cmd);
    let sig = signing.sign(&envelope);
    cmd.signature = hex::encode(sig.to_bytes());
    Ok(cmd)
}

/// Verifies an Ed25519-signed remote command against locally pinned owner device public keys,
/// enforcing a strict replay window (default <= 300s) and nonce uniqueness.
pub fn verify_remote_command(
    cmd: &SignedRemoteCommand,
    pinned_device_keys_hex: &BTreeMap<String, String>,
    now: i64,
    replay_window_secs: i64,
    nonce_cache: &mut NonceCache,
) -> Result<VerifiedCommand, DeviceSigError> {
    if cmd.nonce.trim().is_empty() {
        return Err(DeviceSigError::EmptyNonce);
    }

    let pub_hex = pinned_device_keys_hex
        .get(&cmd.signer_device_id)
        .ok_or_else(|| DeviceSigError::UnknownDevice(cmd.signer_device_id.clone()))?;

    let pub_raw = hex::decode(pub_hex.trim()).map_err(|e| DeviceSigError::InvalidPublicKey {
        device_id: cmd.signer_device_id.clone(),
        reason: e.to_string(),
    })?;
    let pub_bytes: [u8; 32] =
        pub_raw
            .as_slice()
            .try_into()
            .map_err(|_| DeviceSigError::InvalidPublicKey {
                device_id: cmd.signer_device_id.clone(),
                reason: "expected 32-byte Ed25519 public key".into(),
            })?;
    let verifying_key =
        VerifyingKey::from_bytes(&pub_bytes).map_err(|e| DeviceSigError::InvalidPublicKey {
            device_id: cmd.signer_device_id.clone(),
            reason: e.to_string(),
        })?;

    let window = replay_window_secs.clamp(0, DEFAULT_REPLAY_WINDOW_SECS);
    if (now - cmd.timestamp).abs() > window {
        return Err(DeviceSigError::TimestampOutOfWindow {
            timestamp: cmd.timestamp,
            now,
        });
    }

    if nonce_cache.contains(&cmd.signer_device_id, &cmd.nonce) {
        return Err(DeviceSigError::ReplayDetected {
            device_id: cmd.signer_device_id.clone(),
            nonce: cmd.nonce.clone(),
        });
    }

    let sig_raw = hex::decode(cmd.signature.trim())
        .map_err(|e| DeviceSigError::InvalidSignatureEncoding(e.to_string()))?;
    let sig_bytes: [u8; 64] = sig_raw.as_slice().try_into().map_err(|_| {
        DeviceSigError::InvalidSignatureEncoding("expected 64-byte signature".into())
    })?;
    let sig = Signature::from_bytes(&sig_bytes);

    let (envelope, payload_sha256) = canonical_command_envelope(cmd);
    verifying_key
        .verify(&envelope, &sig)
        .map_err(|_| DeviceSigError::InvalidSignature)?;

    // Record nonce only after signature succeeds to prevent unauthenticated cache flooding.
    nonce_cache.prune(now, window);
    nonce_cache.insert_seen(
        cmd.signer_device_id.clone(),
        cmd.nonce.clone(),
        cmd.timestamp,
    );

    Ok(VerifiedCommand {
        valid: true,
        command_id: cmd.command_id.clone(),
        account_id: cmd.account_id.clone(),
        signer_device_id: cmd.signer_device_id.clone(),
        payload_sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capability::RootKeyPair;

    fn make_signed(key: &RootKeyPair, timestamp: i64, nonce: &str) -> SignedRemoteCommand {
        let base = SignedRemoteCommand {
            command_id: "cmd_01".into(),
            account_id: "acct_owner".into(),
            signer_device_id: "dev_macbook".into(),
            timestamp,
            nonce: nonce.into(),
            payload: r#"{"action":"approve","request_id":"req_9"}"#.into(),
            signature: String::new(),
        };
        sign_remote_command(base, &key.secret_hex()).expect("sign")
    }

    #[test]
    fn verifies_valid_command_and_rejects_replay() {
        let device_key = RootKeyPair::generate();
        let mut pinned = BTreeMap::new();
        pinned.insert("dev_macbook".into(), device_key.public_key_hex());

        let cmd = make_signed(&device_key, 1_700_000_000, "nonce_abc123");
        let mut cache = NonceCache::new();

        let ok = verify_remote_command(
            &cmd,
            &pinned,
            1_700_000_050,
            DEFAULT_REPLAY_WINDOW_SECS,
            &mut cache,
        )
        .expect("valid signature");
        assert!(ok.valid);

        let replay = verify_remote_command(
            &cmd,
            &pinned,
            1_700_000_055,
            DEFAULT_REPLAY_WINDOW_SECS,
            &mut cache,
        )
        .unwrap_err();
        assert_eq!(
            replay,
            DeviceSigError::ReplayDetected {
                device_id: "dev_macbook".into(),
                nonce: "nonce_abc123".into(),
            }
        );
    }

    #[test]
    fn rejects_stale_tampered_or_unpinned_device() {
        let device_key = RootKeyPair::generate();
        let rogue_key = RootKeyPair::generate();
        let mut pinned = BTreeMap::new();
        pinned.insert("dev_macbook".into(), device_key.public_key_hex());

        let mut cache = NonceCache::new();

        // Stale timestamp (> 300s)
        let stale = make_signed(&device_key, 1_700_000_000, "n1");
        assert!(matches!(
            verify_remote_command(&stale, &pinned, 1_700_000_301, 300, &mut cache),
            Err(DeviceSigError::TimestampOutOfWindow { .. })
        ));

        // Tampered payload
        let mut tampered = make_signed(&device_key, 1_700_000_000, "n2");
        tampered.payload = r#"{"action":"host_admin"}"#.into();
        assert_eq!(
            verify_remote_command(&tampered, &pinned, 1_700_000_010, 300, &mut cache),
            Err(DeviceSigError::InvalidSignature)
        );

        // Signed by rogue key pretending to be pinned device
        let forged = make_signed(&rogue_key, 1_700_000_000, "n3");
        assert_eq!(
            verify_remote_command(&forged, &pinned, 1_700_000_010, 300, &mut cache),
            Err(DeviceSigError::InvalidSignature)
        );

        // Unknown device ID
        let mut unknown = make_signed(&device_key, 1_700_000_000, "n4");
        unknown.signer_device_id = "dev_iphone_unpinned".into();
        assert_eq!(
            verify_remote_command(&unknown, &pinned, 1_700_000_010, 300, &mut cache),
            Err(DeviceSigError::UnknownDevice("dev_iphone_unpinned".into()))
        );
    }
}
