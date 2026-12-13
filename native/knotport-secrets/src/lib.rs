pub mod electron_v10;
pub mod error;
pub mod keychain;
pub mod migration;
pub mod sealing;
pub mod store;

pub use electron_v10::{
    derive_v10_key, has_v10_prefix, is_v10_blob, seal_v10, unseal_v10, V10_ITERATIONS, V10_IV,
    V10_KEY_BYTES, V10_PREFIX, V10_SALT,
};
pub use error::{SecretError, SecretKey, SecretString};
pub use keychain::{
    decode_master_key_base64, electron_safe_storage_service, encode_master_key_base64,
    load_or_create_vault_master_key, load_vault_master_key, InMemoryKeychain, KeychainBackend,
    MacOsKeychain, DEFAULT_APP_NAME, VAULT_MASTER_KEY_SERVICE,
};
pub use migration::{
    backup_path_for, is_v10_restore_requested_by_env, maybe_restore_v10_backups_from_env,
    migrate_credential_directory, migrate_credential_file, restore_v10_backups,
    FileMigrationStatus, MigrationOptions, MigrationReport, RollbackReport,
    RESTORE_V10_SECRETS_ENV, V10_BACKUP_SUFFIX,
};
pub use sealing::{
    derive_host_bound_sealing_key, has_v2_magic, is_v2_envelope, open_v2, seal_v2,
    seal_v2_with_nonce, sealing_key_check, MASTER_KEY_BYTES, V2_HEADER_BYTES, V2_IV_BYTES,
    V2_MAGIC, V2_TAG_BYTES,
};
pub use store::{
    is_v2_migration_disabled_by_env, DualFormatSecretStore, SecretStoreConfig,
    DISABLE_V2_MIGRATION_ENV,
};
