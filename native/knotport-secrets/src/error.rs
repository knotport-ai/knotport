use std::fmt;
use thiserror::Error;
use zeroize::{Zeroize, ZeroizeOnDrop};

/// 32-byte symmetric key material that zeroizes on drop and never leaks in Debug output.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SecretKey([u8; 32]);

impl SecretKey {
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    pub fn try_from_slice(slice: &[u8]) -> Result<Self, SecretError> {
        if slice.len() != 32 {
            return Err(SecretError::InvalidKeyLength {
                expected: 32,
                actual: slice.len(),
            });
        }
        let mut buf = [0u8; 32];
        buf.copy_from_slice(slice);
        Ok(Self(buf))
    }

    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

impl fmt::Debug for SecretKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretKey([REDACTED])")
    }
}

impl PartialEq for SecretKey {
    fn eq(&self, other: &Self) -> bool {
        // Constant-time equality over all 32 bytes.
        let mut diff = 0u8;
        for (a, b) in self.0.iter().zip(other.0.iter()) {
            diff |= a ^ b;
        }
        diff == 0
    }
}

impl Eq for SecretKey {}

/// UTF-8 secret string that zeroizes on drop and never leaks in Debug or Display output.
#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn expose_secret(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SecretString([REDACTED])")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

/// Typed errors that never carry key bytes, passwords, or plaintext secret values.
#[derive(Debug, Error)]
pub enum SecretError {
    #[error("invalid secret envelope")]
    InvalidEnvelope,

    #[error("invalid key length: expected {expected} bytes, got {actual}")]
    InvalidKeyLength { expected: usize, actual: usize },

    #[error("secret encryption failed")]
    EncryptionFailed,

    #[error("secret decryption failed")]
    DecryptionFailed,

    #[error("invalid PKCS#7 padding in v10 secret")]
    InvalidPadding,

    #[error("decrypted secret is not valid UTF-8")]
    InvalidUtf8,

    #[error("unsupported secret cipher format")]
    UnsupportedCipherFormat,

    #[error("keychain backend unavailable: {0}")]
    KeychainUnavailable(String),

    #[error("keychain entry not found for service '{service}' and account '{account}'")]
    KeychainNotFound { service: String, account: String },

    #[error("keychain operation failed: {0}")]
    KeychainError(String),

    #[error("round-trip verification failed before atomic swap")]
    VerificationMismatch,

    #[error("invalid credential file format: {0}")]
    InvalidFormat(String),

    #[error("filesystem I/O error: {0}")]
    Io(#[from] std::io::Error),
}
