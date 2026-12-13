use std::fmt;
use std::sync::RwLock;

use crate::electron_v10::{has_v10_prefix, seal_v10, unseal_v10};
use crate::error::{SecretError, SecretKey};
use crate::keychain::{
    electron_safe_storage_service, load_or_create_vault_master_key, load_vault_master_key,
    KeychainBackend, DEFAULT_APP_NAME, VAULT_MASTER_KEY_SERVICE,
};
use crate::sealing::{derive_host_bound_sealing_key, has_v2_magic, open_v2, seal_v2};

pub const DISABLE_V2_MIGRATION_ENV: &str = "KNOTPORT_DISABLE_SECRETS_V2_MIGRATION";

/// Returns true when `KNOTPORT_DISABLE_SECRETS_V2_MIGRATION=1` is set in the environment.
pub fn is_v2_migration_disabled_by_env() -> bool {
    std::env::var(DISABLE_V2_MIGRATION_ENV)
        .map(|val| val.trim() == "1")
        .unwrap_or(false)
}

#[derive(Clone)]
pub struct SecretStoreConfig {
    pub app_name: String,
    pub vault_service: String,
    pub vault_account: String,
    pub safe_storage_service: String,
    pub safe_storage_account: String,
    /// Optional host binding; when set, derives v2 key via HKDF-SHA256 (`knotportd-secret-sealing` compatible).
    pub host_binding: Option<String>,
    /// Extra 32-byte keys tried during v2 decryption (e.g., host-bound `knotportd` keys alongside Keychain master key).
    pub additional_v2_keys: Vec<SecretKey>,
    /// When true, `encrypt_string` preserves legacy `v10` format instead of writing v2 AES-256-GCM.
    pub disable_v2_migration: bool,
}

impl Default for SecretStoreConfig {
    fn default() -> Self {
        Self::for_app(DEFAULT_APP_NAME)
    }
}

impl SecretStoreConfig {
    pub fn for_app(app_name: impl Into<String>) -> Self {
        let app_name = app_name.into();
        let safe_storage_service = electron_safe_storage_service(&app_name);
        Self {
            vault_service: VAULT_MASTER_KEY_SERVICE.to_string(),
            vault_account: app_name.clone(),
            safe_storage_service,
            safe_storage_account: app_name.clone(),
            app_name,
            host_binding: None,
            additional_v2_keys: Vec::new(),
            disable_v2_migration: is_v2_migration_disabled_by_env(),
        }
    }

    pub fn with_host_binding(mut self, host_binding: impl Into<String>) -> Self {
        self.host_binding = Some(host_binding.into());
        self
    }

    pub fn with_disable_v2_migration(mut self, disabled: bool) -> Self {
        self.disable_v2_migration = disabled;
        self
    }

    pub fn with_additional_v2_key(mut self, key: SecretKey) -> Self {
        self.additional_v2_keys.push(key);
        self
    }
}

impl fmt::Debug for SecretStoreConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretStoreConfig")
            .field("app_name", &self.app_name)
            .field("vault_service", &self.vault_service)
            .field("vault_account", &self.vault_account)
            .field("safe_storage_service", &self.safe_storage_service)
            .field("safe_storage_account", &self.safe_storage_account)
            .field("has_host_binding", &self.host_binding.is_some())
            .field("additional_v2_key_count", &self.additional_v2_keys.len())
            .field("disable_v2_migration", &self.disable_v2_migration)
            .finish()
    }
}

/// Unified bi-directional secret store: writes v2 AES-256-GCM (unless disabled) and reads both v2 and Electron `v10`.
pub struct DualFormatSecretStore<B: KeychainBackend> {
    backend: B,
    config: SecretStoreConfig,
    cached_master_key: RwLock<Option<SecretKey>>,
}

impl<B: KeychainBackend> fmt::Debug for DualFormatSecretStore<B> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let cached = self
            .cached_master_key
            .read()
            .map(|guard| guard.is_some())
            .unwrap_or(false);
        f.debug_struct("DualFormatSecretStore")
            .field("config", &self.config)
            .field("has_cached_master_key", &cached)
            .finish()
    }
}

impl<B: KeychainBackend> DualFormatSecretStore<B> {
    pub fn new(backend: B) -> Self {
        Self::with_config(backend, SecretStoreConfig::default())
    }

    pub fn with_config(backend: B, config: SecretStoreConfig) -> Self {
        Self {
            backend,
            config,
            cached_master_key: RwLock::new(None),
        }
    }

    pub fn with_master_key(backend: B, config: SecretStoreConfig, master_key: SecretKey) -> Self {
        Self {
            backend,
            config,
            cached_master_key: RwLock::new(Some(master_key)),
        }
    }

    pub fn backend(&self) -> &B {
        &self.backend
    }

    pub fn config(&self) -> &SecretStoreConfig {
        &self.config
    }

    pub fn is_v2_migration_disabled(&self) -> bool {
        self.config.disable_v2_migration
    }

    /// Encrypts `plaintext` into v2 AES-256-GCM (`V2_MAGIC`), or legacy `v10` when v2 migration is disabled.
    pub fn encrypt_string(&self, plaintext: &str) -> Result<Vec<u8>, SecretError> {
        if self.config.disable_v2_migration {
            let password = self.load_safe_storage_password()?;
            return seal_v10(password.expose_secret(), plaintext);
        }
        let sealing_key = self.resolve_primary_v2_sealing_key(true)?;
        seal_v2(sealing_key.as_bytes(), plaintext)
    }

    /// Decrypts either a v2 AES-256-GCM envelope (`V2_MAGIC`) or a legacy Electron macOS `v10` blob.
    pub fn decrypt_string(&self, cipher: &[u8]) -> Result<String, SecretError> {
        if has_v2_magic(cipher) {
            return self.decrypt_v2(cipher);
        }
        if has_v10_prefix(cipher) {
            let password = self.load_safe_storage_password()?;
            return unseal_v10(password.expose_secret(), cipher);
        }
        Err(SecretError::UnsupportedCipherFormat)
    }

    fn decrypt_v2(&self, cipher: &[u8]) -> Result<String, SecretError> {
        let mut candidates = Vec::new();
        if let Some(master) = self.load_master_key_if_present()? {
            if let Some(binding) = &self.config.host_binding {
                candidates.push(derive_host_bound_sealing_key(master.as_bytes(), binding)?);
            }
            candidates.push(master);
        }
        candidates.extend(self.config.additional_v2_keys.iter().cloned());

        if candidates.is_empty() {
            return Err(SecretError::KeychainNotFound {
                service: self.config.vault_service.clone(),
                account: self.config.vault_account.clone(),
            });
        }

        let mut last_error = SecretError::DecryptionFailed;
        for key in &candidates {
            match open_v2(key.as_bytes(), cipher) {
                Ok(plaintext) => return Ok(plaintext),
                Err(err) => last_error = err,
            }
        }
        Err(last_error)
    }

    fn load_master_key_if_present(&self) -> Result<Option<SecretKey>, SecretError> {
        if let Ok(guard) = self.cached_master_key.read() {
            if let Some(key) = guard.as_ref() {
                return Ok(Some(key.clone()));
            }
        }
        let loaded = load_vault_master_key(
            &self.backend,
            &self.config.vault_service,
            &self.config.vault_account,
        )?;
        if let Some(ref key) = loaded {
            if let Ok(mut guard) = self.cached_master_key.write() {
                *guard = Some(key.clone());
            }
        }
        Ok(loaded)
    }

    fn resolve_primary_v2_sealing_key(
        &self,
        create_if_missing: bool,
    ) -> Result<SecretKey, SecretError> {
        let master = if let Some(existing) = self.load_master_key_if_present()? {
            existing
        } else if create_if_missing {
            let created = load_or_create_vault_master_key(
                &self.backend,
                &self.config.vault_service,
                &self.config.vault_account,
            )?;
            if let Ok(mut guard) = self.cached_master_key.write() {
                *guard = Some(created.clone());
            }
            created
        } else {
            return Err(SecretError::KeychainNotFound {
                service: self.config.vault_service.clone(),
                account: self.config.vault_account.clone(),
            });
        };

        if let Some(binding) = &self.config.host_binding {
            derive_host_bound_sealing_key(master.as_bytes(), binding)
        } else {
            Ok(master)
        }
    }

    fn load_safe_storage_password(&self) -> Result<crate::error::SecretString, SecretError> {
        self.backend
            .get_generic_password(
                &self.config.safe_storage_service,
                &self.config.safe_storage_account,
            )?
            .ok_or_else(|| SecretError::KeychainNotFound {
                service: self.config.safe_storage_service.clone(),
                account: self.config.safe_storage_account.clone(),
            })
    }
}
