use aes::Aes128;
use cipher::{block_padding::Pkcs7, BlockModeDecrypt, BlockModeEncrypt, KeyIvInit};
use pbkdf2::pbkdf2_hmac;
use sha1::Sha1;
use zeroize::Zeroize;

use crate::error::SecretError;

/// Chromium/Electron macOS safeStorage prefix.
pub const V10_PREFIX: &[u8] = b"v10";
pub const V10_SALT: &[u8] = b"saltysalt";
pub const V10_ITERATIONS: u32 = 1003;
pub const V10_KEY_BYTES: usize = 16;
pub const V10_BLOCK_BYTES: usize = 16;
pub const V10_IV: [u8; 16] = [0x20u8; 16];

type Aes128CbcEnc = cbc::Encryptor<Aes128>;
type Aes128CbcDec = cbc::Decryptor<Aes128>;

/// Returns true if `bytes` begins with `b"v10"` and has at least one full AES block.
pub fn is_v10_blob(bytes: &[u8]) -> bool {
    if !bytes.starts_with(V10_PREFIX) {
        return false;
    }
    let body_len = bytes.len() - V10_PREFIX.len();
    body_len >= V10_BLOCK_BYTES && body_len.is_multiple_of(V10_BLOCK_BYTES)
}

/// Returns true if `bytes` begins with `b"v10"`.
pub fn has_v10_prefix(bytes: &[u8]) -> bool {
    bytes.starts_with(V10_PREFIX)
}

/// Derives the 16-byte AES-128-CBC key matching Chromium's `os_crypt_mac.mm`.
pub fn derive_v10_key(password: &str) -> [u8; V10_KEY_BYTES] {
    let mut key = [0u8; V10_KEY_BYTES];
    pbkdf2_hmac::<Sha1>(password.as_bytes(), V10_SALT, V10_ITERATIONS, &mut key);
    key
}

/// Unseals a macOS Electron `safeStorage` `v10` blob using the Keychain Safe Storage password.
pub fn unseal_v10(password: &str, cipher: &[u8]) -> Result<String, SecretError> {
    if !is_v10_blob(cipher) {
        return Err(SecretError::InvalidEnvelope);
    }

    let mut key = derive_v10_key(password);
    let decryptor = Aes128CbcDec::new_from_slices(&key, &V10_IV).map_err(|_| {
        key.zeroize();
        SecretError::DecryptionFailed
    })?;
    key.zeroize();

    let mut buf = cipher[V10_PREFIX.len()..].to_vec();
    let plain_len = match decryptor.decrypt_padded::<Pkcs7>(&mut buf) {
        Ok(plain) => plain.len(),
        Err(_) => {
            buf.zeroize();
            return Err(SecretError::InvalidPadding);
        }
    };
    buf.truncate(plain_len);

    String::from_utf8(buf).map_err(|err| {
        let mut raw = err.into_bytes();
        raw.zeroize();
        SecretError::InvalidUtf8
    })
}

/// Seals `plaintext` in macOS Electron `safeStorage` `v10` format (for rollback fallback and cross-runtime tests).
pub fn seal_v10(password: &str, plaintext: &str) -> Result<Vec<u8>, SecretError> {
    let mut key = derive_v10_key(password);
    let encryptor = Aes128CbcEnc::new_from_slices(&key, &V10_IV).map_err(|_| {
        key.zeroize();
        SecretError::EncryptionFailed
    })?;
    key.zeroize();

    let mut ciphertext = encryptor.encrypt_padded_vec::<Pkcs7>(plaintext.as_bytes());
    let mut out = Vec::with_capacity(V10_PREFIX.len() + ciphertext.len());
    out.extend_from_slice(V10_PREFIX);
    out.append(&mut ciphertext);
    Ok(out)
}
