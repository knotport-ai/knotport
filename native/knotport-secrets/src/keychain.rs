use std::collections::HashMap;
use std::fmt;
use std::sync::RwLock;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use zeroize::Zeroize;

use crate::error::{SecretError, SecretKey, SecretString};
use crate::sealing::MASTER_KEY_BYTES;

pub const DEFAULT_APP_NAME: &str = "Knotport";
pub const VAULT_MASTER_KEY_SERVICE: &str = "Knotport Vault Master Key";

/// Returns Electron's macOS Keychain service name (`"<AppName> Safe Storage"`).
pub fn electron_safe_storage_service(app_name: &str) -> String {
    format!("{app_name} Safe Storage")
}

/// Pluggable generic-password keychain provider.
///
/// Intentionally omits deletion so `"<AppName> Safe Storage"` is never removed during migration.
pub trait KeychainBackend: Send + Sync {
    fn get_generic_password(
        &self,
        service: &str,
        account: &str,
    ) -> Result<Option<SecretString>, SecretError>;

    fn set_generic_password(
        &self,
        service: &str,
        account: &str,
        password: &str,
    ) -> Result<(), SecretError>;
}

/// Deterministic in-memory keychain backend for unit and integration tests.
#[derive(Default)]
pub struct InMemoryKeychain {
    entries: RwLock<HashMap<(String, String), SecretString>>,
}

impl InMemoryKeychain {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_entry(
        self,
        service: impl Into<String>,
        account: impl Into<String>,
        password: impl Into<String>,
    ) -> Self {
        if let Ok(mut guard) = self.entries.write() {
            guard.insert(
                (service.into(), account.into()),
                SecretString::new(password),
            );
        }
        self
    }

    pub fn contains(&self, service: &str, account: &str) -> bool {
        self.entries
            .read()
            .map(|guard| guard.contains_key(&(service.to_string(), account.to_string())))
            .unwrap_or(false)
    }

    pub fn len(&self) -> usize {
        self.entries.read().map(|guard| guard.len()).unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl fmt::Debug for InMemoryKeychain {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let count = self.len();
        f.debug_struct("InMemoryKeychain")
            .field("entry_count", &count)
            .finish()
    }
}

impl KeychainBackend for InMemoryKeychain {
    fn get_generic_password(
        &self,
        service: &str,
        account: &str,
    ) -> Result<Option<SecretString>, SecretError> {
        let guard = self
            .entries
            .read()
            .map_err(|_| SecretError::KeychainError("in-memory keychain lock poisoned".into()))?;
        Ok(guard
            .get(&(service.to_string(), account.to_string()))
            .cloned())
    }

    fn set_generic_password(
        &self,
        service: &str,
        account: &str,
        password: &str,
    ) -> Result<(), SecretError> {
        let mut guard = self
            .entries
            .write()
            .map_err(|_| SecretError::KeychainError("in-memory keychain lock poisoned".into()))?;
        guard.insert(
            (service.to_string(), account.to_string()),
            SecretString::new(password),
        );
        Ok(())
    }
}

/// Native macOS Login Keychain backend via `Security.framework`.
///
/// Reads `"<AppName> Safe Storage"` for `v10` fallback and reads/writes `"Knotport Vault Master Key"`.
/// Never deletes `"<AppName> Safe Storage"` so Electron rollback always works.
#[derive(Debug, Default, Clone, Copy)]
pub struct MacOsKeychain;

impl MacOsKeychain {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(target_os = "macos")]
impl KeychainBackend for MacOsKeychain {
    fn get_generic_password(
        &self,
        service: &str,
        account: &str,
    ) -> Result<Option<SecretString>, SecretError> {
        const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
        match security_framework::passwords::get_generic_password(service, account) {
            Ok(mut bytes) => {
                let text = String::from_utf8(bytes.clone()).map_err(|_| {
                    bytes.zeroize();
                    SecretError::InvalidUtf8
                })?;
                bytes.zeroize();
                let trimmed = text.trim().to_string();
                Ok(Some(SecretString::new(trimmed)))
            }
            Err(err) if err.code() == ERR_SEC_ITEM_NOT_FOUND => Ok(None),
            Err(err) => Err(SecretError::KeychainError(format!(
                "Security.framework error code {}",
                err.code()
            ))),
        }
    }

    fn set_generic_password(
        &self,
        service: &str,
        account: &str,
        password: &str,
    ) -> Result<(), SecretError> {
        security_framework::passwords::set_generic_password(service, account, password.as_bytes())
            .map_err(|err| {
                SecretError::KeychainError(format!(
                    "Security.framework write error code {}",
                    err.code()
                ))
            })
    }
}

#[cfg(not(target_os = "macos"))]
impl KeychainBackend for MacOsKeychain {
    fn get_generic_password(
        &self,
        _service: &str,
        _account: &str,
    ) -> Result<Option<SecretString>, SecretError> {
        Err(SecretError::KeychainUnavailable(
            "MacOsKeychain is only available on macOS".into(),
        ))
    }

    fn set_generic_password(
        &self,
        _service: &str,
        _account: &str,
        _password: &str,
    ) -> Result<(), SecretError> {
        Err(SecretError::KeychainUnavailable(
            "MacOsKeychain is only available on macOS".into(),
        ))
    }
}

/// Decodes a base64-encoded 32-byte Vault Master Key.
pub fn decode_master_key_base64(encoded: &str) -> Result<SecretKey, SecretError> {
    let mut raw =
        BASE64_STANDARD
            .decode(encoded.trim())
            .map_err(|_| SecretError::InvalidKeyLength {
                expected: MASTER_KEY_BYTES,
                actual: 0,
            })?;
    let key = SecretKey::try_from_slice(&raw);
    raw.zeroize();
    key
}

/// Encodes a 32-byte Vault Master Key as standard base64.
pub fn encode_master_key_base64(key: &SecretKey) -> SecretString {
    SecretString::new(BASE64_STANDARD.encode(key.as_bytes()))
}

/// Loads the 32-byte Vault Master Key from `backend` without creating one if absent.
pub fn load_vault_master_key(
    backend: &dyn KeychainBackend,
    service: &str,
    account: &str,
) -> Result<Option<SecretKey>, SecretError> {
    match backend.get_generic_password(service, account)? {
        Some(encoded) => Ok(Some(decode_master_key_base64(encoded.expose_secret())?)),
        None => Ok(None),
    }
}

/// Loads the 32-byte Vault Master Key or generates and stores a fresh CSPRNG key in `backend`.
pub fn load_or_create_vault_master_key(
    backend: &dyn KeychainBackend,
    service: &str,
    account: &str,
) -> Result<SecretKey, SecretError> {
    if let Some(existing) = load_vault_master_key(backend, service, account)? {
        return Ok(existing);
    }
    let mut bytes = [0u8; MASTER_KEY_BYTES];
    getrandom::fill(&mut bytes).map_err(|_| SecretError::EncryptionFailed)?;
    let key = SecretKey::from_bytes(bytes);
    bytes.zeroize();
    let encoded = encode_master_key_base64(&key);
    backend.set_generic_password(service, account, encoded.expose_secret())?;
    Ok(key)
}
