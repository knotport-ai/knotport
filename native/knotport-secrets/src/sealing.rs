use aes_gcm::{
    aead::{AeadInOut, KeyInit},
    Aes256Gcm, Nonce, Tag,
};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use zeroize::Zeroize;

use crate::error::{SecretError, SecretKey};

/// Wire-compatible magic prefix matching `src/main/knotportd/credentials/knotportd-secret-sealing.ts`.
pub const V2_MAGIC: [u8; 4] = [0x00, 0x4f, 0x48, 0x01];
pub const V2_IV_BYTES: usize = 12;
pub const V2_TAG_BYTES: usize = 16;
pub const V2_HEADER_BYTES: usize = V2_MAGIC.len() + V2_IV_BYTES + V2_TAG_BYTES;
pub const MASTER_KEY_BYTES: usize = 32;

const KEY_INFO: &[u8] = b"knotport-headless-secret-store/v1";
const KEY_CHECK_MESSAGE: &[u8] = b"knotport-headless-secret-store/check";

type HmacSha256 = Hmac<Sha256>;

/// Returns true if `bytes` starts with the v2 AES-256-GCM envelope magic header and has minimum header length.
pub fn is_v2_envelope(bytes: &[u8]) -> bool {
    bytes.len() >= V2_HEADER_BYTES && bytes[..V2_MAGIC.len()] == V2_MAGIC
}

/// Returns true if `bytes` starts with the 4-byte v2 magic prefix.
pub fn has_v2_magic(bytes: &[u8]) -> bool {
    bytes.len() >= V2_MAGIC.len() && bytes[..V2_MAGIC.len()] == V2_MAGIC
}

/// Derives a 32-byte host-bound sealing key via HKDF-SHA256, matching `deriveKnotportdSealingKey`.
pub fn derive_host_bound_sealing_key(
    master_key: &[u8],
    host_binding: &str,
) -> Result<SecretKey, SecretError> {
    if master_key.len() != MASTER_KEY_BYTES {
        return Err(SecretError::InvalidKeyLength {
            expected: MASTER_KEY_BYTES,
            actual: master_key.len(),
        });
    }
    let salt = if host_binding.is_empty() {
        None
    } else {
        Some(host_binding.as_bytes())
    };
    let hk = Hkdf::<Sha256>::new(salt, master_key);
    let mut okm = [0u8; MASTER_KEY_BYTES];
    hk.expand(KEY_INFO, &mut okm)
        .map_err(|_| SecretError::EncryptionFailed)?;
    let key = SecretKey::from_bytes(okm);
    okm.zeroize();
    Ok(key)
}

/// Computes the hex HMAC-SHA256 key verification digest, matching `knotportdSealingKeyCheck`.
pub fn sealing_key_check(key: &[u8]) -> Result<String, SecretError> {
    if key.len() != MASTER_KEY_BYTES {
        return Err(SecretError::InvalidKeyLength {
            expected: MASTER_KEY_BYTES,
            actual: key.len(),
        });
    }
    let mut mac = HmacSha256::new_from_slice(key).map_err(|_| SecretError::EncryptionFailed)?;
    mac.update(KEY_CHECK_MESSAGE);
    let result = mac.finalize().into_bytes();
    let mut hex = String::with_capacity(result.len() * 2);
    for byte in result {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    Ok(hex)
}

/// Seals `plaintext` into the v2 AES-256-GCM wire envelope: `[MAGIC (4) | IV (12) | TAG (16) | BODY]`.
pub fn seal_v2(key: &[u8], plaintext: &str) -> Result<Vec<u8>, SecretError> {
    let mut iv = [0u8; V2_IV_BYTES];
    getrandom::fill(&mut iv).map_err(|_| SecretError::EncryptionFailed)?;
    seal_v2_with_nonce(key, plaintext, &iv)
}

/// Deterministic helper for tests and golden vectors using an explicit 12-byte nonce.
pub fn seal_v2_with_nonce(
    key: &[u8],
    plaintext: &str,
    iv: &[u8; V2_IV_BYTES],
) -> Result<Vec<u8>, SecretError> {
    if key.len() != MASTER_KEY_BYTES {
        return Err(SecretError::InvalidKeyLength {
            expected: MASTER_KEY_BYTES,
            actual: key.len(),
        });
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| SecretError::EncryptionFailed)?;
    let nonce = Nonce::from(*iv);
    let mut body = plaintext.as_bytes().to_vec();
    let tag = cipher
        .encrypt_inout_detached(&nonce, &V2_MAGIC, (&mut body[..]).into())
        .map_err(|_| {
            body.zeroize();
            SecretError::EncryptionFailed
        })?;

    let mut out = Vec::with_capacity(V2_HEADER_BYTES + body.len());
    out.extend_from_slice(&V2_MAGIC);
    out.extend_from_slice(iv);
    out.extend_from_slice(tag.as_slice());
    out.extend_from_slice(&body);
    Ok(out)
}

/// Opens a v2 AES-256-GCM envelope sealed by Rust or Node `sealKnotportdSecret`.
pub fn open_v2(key: &[u8], sealed: &[u8]) -> Result<String, SecretError> {
    if key.len() != MASTER_KEY_BYTES {
        return Err(SecretError::InvalidKeyLength {
            expected: MASTER_KEY_BYTES,
            actual: key.len(),
        });
    }
    if !is_v2_envelope(sealed) {
        return Err(SecretError::InvalidEnvelope);
    }

    let iv_start = V2_MAGIC.len();
    let tag_start = iv_start + V2_IV_BYTES;
    let body_start = V2_HEADER_BYTES;

    let mut iv = [0u8; V2_IV_BYTES];
    iv.copy_from_slice(&sealed[iv_start..tag_start]);
    let mut tag_bytes = [0u8; V2_TAG_BYTES];
    tag_bytes.copy_from_slice(&sealed[tag_start..body_start]);

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| SecretError::DecryptionFailed)?;
    let nonce = Nonce::from(iv);
    let tag = Tag::from(tag_bytes);

    let mut buffer = sealed[body_start..].to_vec();
    cipher
        .decrypt_inout_detached(&nonce, &V2_MAGIC, (&mut buffer[..]).into(), &tag)
        .map_err(|_| {
            buffer.zeroize();
            SecretError::DecryptionFailed
        })?;

    String::from_utf8(buffer).map_err(|err| {
        let mut raw = err.into_bytes();
        raw.zeroize();
        SecretError::InvalidUtf8
    })
}
