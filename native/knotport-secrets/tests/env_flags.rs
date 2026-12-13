use std::fs;
use std::sync::Mutex;

use knotport_secrets::{
    backup_path_for, electron_safe_storage_service, encode_master_key_base64, is_v10_blob,
    is_v2_envelope, maybe_restore_v10_backups_from_env, migrate_credential_directory, seal_v10,
    DualFormatSecretStore, InMemoryKeychain, MigrationOptions, SecretKey, SecretStoreConfig,
    DEFAULT_APP_NAME, DISABLE_V2_MIGRATION_ENV, RESTORE_V10_SECRETS_ENV, VAULT_MASTER_KEY_SERVICE,
};
use tempfile::TempDir;

static ENV_LOCK: Mutex<()> = Mutex::new(());

#[test]
fn env_flags_control_disable_migration_and_v10_rollback() {
    let _guard = ENV_LOCK.lock().expect("env lock");
    let dir = TempDir::new().expect("temp dir");
    let safe_password = "env-flag-test-password";
    let master_key = SecretKey::from_bytes([0x33u8; 32]);
    let safe_service = electron_safe_storage_service(DEFAULT_APP_NAME);

    let file = dir.path().join("linear-token.enc");
    let orig_v10 = seal_v10(safe_password, "env-flag-secret").expect("seal v10");
    fs::write(&file, &orig_v10).expect("write v10");

    // 1. KNOTPORT_DISABLE_SECRETS_V2_MIGRATION=1 disables both store v2 writes and directory migration.
    std::env::set_var(DISABLE_V2_MIGRATION_ENV, "1");
    std::env::remove_var(RESTORE_V10_SECRETS_ENV);

    let make_store = || {
        let keychain = InMemoryKeychain::new()
            .with_entry(&safe_service, DEFAULT_APP_NAME, safe_password)
            .with_entry(
                VAULT_MASTER_KEY_SERVICE,
                DEFAULT_APP_NAME,
                encode_master_key_base64(&master_key).expose_secret(),
            );
        DualFormatSecretStore::with_config(keychain, SecretStoreConfig::for_app(DEFAULT_APP_NAME))
    };

    let disabled_store = make_store();
    assert!(disabled_store.is_v2_migration_disabled());
    let encrypted_when_disabled = disabled_store
        .encrypt_string("legacy-stay")
        .expect("encrypt when disabled");
    assert!(is_v10_blob(&encrypted_when_disabled));

    let disabled_report =
        migrate_credential_directory(dir.path(), &disabled_store, &MigrationOptions::default())
            .expect("disabled migrate");
    assert!(disabled_report.disabled);
    assert_eq!(disabled_report.migrated, 0);
    assert!(!backup_path_for(&file).exists());
    assert_eq!(fs::read(&file).expect("read unchanged"), orig_v10);

    // 2. Unset disable flag -> migration succeeds and produces v2 + backup.
    std::env::remove_var(DISABLE_V2_MIGRATION_ENV);

    let enabled_store = make_store();
    assert!(!enabled_store.is_v2_migration_disabled());
    let report =
        migrate_credential_directory(dir.path(), &enabled_store, &MigrationOptions::default())
            .expect("enabled migrate");
    assert_eq!(report.migrated, 1);
    assert!(is_v2_envelope(&fs::read(&file).expect("read migrated")));
    assert_eq!(
        fs::read(backup_path_for(&file)).expect("read backup"),
        orig_v10
    );

    // 3. Without KNOTPORT_RESTORE_V10_SECRETS=1, maybe_restore is a no-op.
    assert!(maybe_restore_v10_backups_from_env(dir.path())
        .expect("no-op restore")
        .is_none());

    // 4. With KNOTPORT_RESTORE_V10_SECRETS=1, maybe_restore deterministically restores exact v10 bytes.
    std::env::set_var(RESTORE_V10_SECRETS_ENV, "1");
    let rollback = maybe_restore_v10_backups_from_env(dir.path())
        .expect("env restore")
        .expect("expected rollback report");
    assert_eq!(rollback.restored, 1);
    assert_eq!(rollback.failed, 0);
    assert_eq!(fs::read(&file).expect("read restored"), orig_v10);

    // Clean up env vars.
    std::env::remove_var(DISABLE_V2_MIGRATION_ENV);
    std::env::remove_var(RESTORE_V10_SECRETS_ENV);
}
