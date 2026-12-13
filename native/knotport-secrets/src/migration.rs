use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::electron_v10::is_v10_blob;
use crate::error::SecretError;
use crate::keychain::KeychainBackend;
use crate::sealing::is_v2_envelope;
use crate::store::{is_v2_migration_disabled_by_env, DualFormatSecretStore};

pub const RESTORE_V10_SECRETS_ENV: &str = "KNOTPORT_RESTORE_V10_SECRETS";
pub const V10_BACKUP_SUFFIX: &str = ".pre-tauri-v10.bak";
const DEFAULT_MAX_FILE_BYTES: usize = 4 * 1024 * 1024;
const CLOUD_SESSION_ELECTRON_FORMAT: &str = "electron-safe-storage-v1";

/// Returns true when `KNOTPORT_RESTORE_V10_SECRETS=1` is set in the environment.
pub fn is_v10_restore_requested_by_env() -> bool {
    std::env::var(RESTORE_V10_SECRETS_ENV)
        .map(|val| val.trim() == "1")
        .unwrap_or(false)
}

#[derive(Debug, Clone)]
pub struct MigrationOptions {
    pub disable_v2_migration: bool,
    pub max_file_bytes: usize,
}

impl Default for MigrationOptions {
    fn default() -> Self {
        Self {
            disable_v2_migration: is_v2_migration_disabled_by_env(),
            max_file_bytes: DEFAULT_MAX_FILE_BYTES,
        }
    }
}

impl MigrationOptions {
    pub fn with_disable_v2_migration(mut self, disabled: bool) -> Self {
        self.disable_v2_migration = disabled;
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum FileMigrationStatus {
    Migrated,
    SkippedAlreadyV2,
    SkippedNonV10,
    Disabled,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MigrationReport {
    pub disabled: bool,
    pub migrated: usize,
    pub backed_up: usize,
    pub preserved_existing_backups: usize,
    pub skipped_already_v2: usize,
    pub skipped_non_v10: usize,
    pub failed: usize,
    pub migrated_files: Vec<String>,
    pub failed_files: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RollbackReport {
    pub restored: usize,
    pub failed: usize,
    pub restored_files: Vec<String>,
    pub failed_files: Vec<String>,
}

/// Computes the deterministic `.pre-tauri-v10.bak` backup path for `target`.
pub fn backup_path_for(target: &Path) -> PathBuf {
    let mut os_str = target.as_os_str().to_os_string();
    os_str.push(V10_BACKUP_SUFFIX);
    PathBuf::from(os_str)
}

/// Migrates all eligible `v10` credential files under `root_dir` to v2 AES-256-GCM.
pub fn migrate_credential_directory<B: KeychainBackend>(
    root_dir: &Path,
    store: &DualFormatSecretStore<B>,
    options: &MigrationOptions,
) -> Result<MigrationReport, SecretError> {
    if options.disable_v2_migration || store.is_v2_migration_disabled() {
        return Ok(MigrationReport {
            disabled: true,
            ..MigrationReport::default()
        });
    }

    let mut report = MigrationReport::default();
    if !root_dir.exists() {
        return Ok(report);
    }

    let mut files = Vec::new();
    collect_candidate_files(root_dir, &mut files)?;
    files.sort();

    for path in files {
        let backup_existed = backup_path_for(&path).exists();
        match migrate_credential_file(&path, store, options) {
            Ok(FileMigrationStatus::Migrated) => {
                report.migrated += 1;
                if backup_existed {
                    report.preserved_existing_backups += 1;
                } else {
                    report.backed_up += 1;
                }
                report.migrated_files.push(path.display().to_string());
            }
            Ok(FileMigrationStatus::SkippedAlreadyV2) => {
                report.skipped_already_v2 += 1;
            }
            Ok(FileMigrationStatus::SkippedNonV10) => {
                report.skipped_non_v10 += 1;
            }
            Ok(FileMigrationStatus::Disabled) => {
                report.disabled = true;
            }
            Err(_) => {
                report.failed += 1;
                report.failed_files.push(path.display().to_string());
            }
        }
    }

    Ok(report)
}

/// Migrates a single credential file from Electron `v10` to v2 AES-256-GCM with atomic backup and verification.
pub fn migrate_credential_file<B: KeychainBackend>(
    path: &Path,
    store: &DualFormatSecretStore<B>,
    options: &MigrationOptions,
) -> Result<FileMigrationStatus, SecretError> {
    if options.disable_v2_migration || store.is_v2_migration_disabled() {
        return Ok(FileMigrationStatus::Disabled);
    }

    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || meta.len() as usize > options.max_file_bytes {
        return Ok(FileMigrationStatus::SkippedNonV10);
    }

    let original = fs::read(path)?;
    if original.is_empty() {
        return Ok(FileMigrationStatus::SkippedNonV10);
    }

    let transformed = match transform_credential_bytes(path, &original, store)? {
        TransformOutcome::Migrated(new_bytes) => new_bytes,
        TransformOutcome::AlreadyV2 => return Ok(FileMigrationStatus::SkippedAlreadyV2),
        TransformOutcome::NotV10 => return Ok(FileMigrationStatus::SkippedNonV10),
    };

    // Preserve any existing backup so repeated runs never clobber the original pre-migration v10 bytes.
    let backup = backup_path_for(path);
    if !backup.exists() {
        write_file_atomic_0600(&backup, &original)?;
    }

    write_file_atomic_0600(path, &transformed)?;
    Ok(FileMigrationStatus::Migrated)
}

/// Restores all `.pre-tauri-v10.bak` backups under `root_dir` atomically with `0o600` permissions.
pub fn restore_v10_backups(root_dir: &Path) -> Result<RollbackReport, SecretError> {
    let mut report = RollbackReport::default();
    if !root_dir.exists() {
        return Ok(report);
    }

    let mut backups = Vec::new();
    collect_backup_files(root_dir, &mut backups)?;
    backups.sort();

    for backup in backups {
        let Some(target) = target_path_from_backup(&backup) else {
            report.failed += 1;
            report.failed_files.push(backup.display().to_string());
            continue;
        };

        let result = (|| -> Result<(), SecretError> {
            let expected = fs::read(&backup)?;
            write_file_atomic_0600(&target, &expected)?;
            let actual = fs::read(&target)?;
            if actual != expected {
                return Err(SecretError::VerificationMismatch);
            }
            verify_file_mode_0600(&target)?;
            Ok(())
        })();

        match result {
            Ok(()) => {
                report.restored += 1;
                report.restored_files.push(target.display().to_string());
            }
            Err(_) => {
                report.failed += 1;
                report.failed_files.push(target.display().to_string());
            }
        }
    }

    Ok(report)
}

/// Executes `restore_v10_backups(root_dir)` only when `KNOTPORT_RESTORE_V10_SECRETS=1` is set.
pub fn maybe_restore_v10_backups_from_env(
    root_dir: &Path,
) -> Result<Option<RollbackReport>, SecretError> {
    if !is_v10_restore_requested_by_env() {
        return Ok(None);
    }
    Ok(Some(restore_v10_backups(root_dir)?))
}

enum TransformOutcome {
    Migrated(Vec<u8>),
    AlreadyV2,
    NotV10,
}

fn transform_credential_bytes<B: KeychainBackend>(
    path: &Path,
    original: &[u8],
    store: &DualFormatSecretStore<B>,
) -> Result<TransformOutcome, SecretError> {
    // 1. Prefixed `<prefix>encrypted:<base64>` envelopes (e.g. DeepSeek, MiniMax, Zcode, OpenCode, Composio, Speech).
    if let Ok(text) = std::str::from_utf8(original) {
        if let Some((prefix, b64_payload)) = parse_prefixed_encrypted_envelope(text) {
            let payload = BASE64_STANDARD.decode(b64_payload.trim()).map_err(|_| {
                SecretError::InvalidFormat("invalid base64 envelope payload".into())
            })?;
            if is_v2_envelope(&payload) {
                return Ok(TransformOutcome::AlreadyV2);
            }
            if !is_v10_blob(&payload) {
                return Ok(TransformOutcome::NotV10);
            }
            let re_sealed = reseal_and_verify(&payload, store)?;
            let rebuilt = format!("{prefix}encrypted:{}", BASE64_STANDARD.encode(&re_sealed));
            return Ok(TransformOutcome::Migrated(rebuilt.into_bytes()));
        }

        // 2. JSON credential blobs (cloud profile sessions and legacy OpenAI speech JSON).
        let trimmed = text.trim_start();
        if trimmed.starts_with('{') {
            if let Ok(mut value) = serde_json::from_str::<Value>(text) {
                match transform_json_credential(&mut value, store)? {
                    TransformOutcomeSimple::Migrated => {
                        let serialized = serde_json::to_vec_pretty(&value).map_err(|_| {
                            SecretError::InvalidFormat("failed to serialize JSON credential".into())
                        })?;
                        return Ok(TransformOutcome::Migrated(serialized));
                    }
                    TransformOutcomeSimple::AlreadyV2 => return Ok(TransformOutcome::AlreadyV2),
                    TransformOutcomeSimple::NotV10 => return Ok(TransformOutcome::NotV10),
                }
            }
        }
    }

    // 3. Raw `.enc` binary payloads (Linear, Bitbucket, OpenAI speech).
    let is_enc_file = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("enc"))
        .unwrap_or(false);
    if !is_enc_file {
        return Ok(TransformOutcome::NotV10);
    }

    if is_v2_envelope(original) {
        return Ok(TransformOutcome::AlreadyV2);
    }
    if !is_v10_blob(original) {
        return Ok(TransformOutcome::NotV10);
    }

    let re_sealed = reseal_and_verify(original, store)?;
    Ok(TransformOutcome::Migrated(re_sealed))
}

fn transform_json_credential<B: KeychainBackend>(
    value: &mut Value,
    store: &DualFormatSecretStore<B>,
) -> Result<TransformOutcomeSimple, SecretError> {
    let Some(obj) = value.as_object_mut() else {
        return Ok(TransformOutcomeSimple::NotV10);
    };

    // Case A: Cloud session (`{ version: 1, format: "electron-safe-storage-v1", ciphertext: "<base64>" }`).
    let is_electron_session = obj
        .get("format")
        .and_then(Value::as_str)
        .map(|f| f == CLOUD_SESSION_ELECTRON_FORMAT)
        .unwrap_or(false);
    if is_electron_session {
        if let Some(ciphertext_b64) = obj.get("ciphertext").and_then(Value::as_str) {
            let payload = BASE64_STANDARD.decode(ciphertext_b64.trim()).map_err(|_| {
                SecretError::InvalidFormat("invalid session ciphertext base64".into())
            })?;
            if is_v2_envelope(&payload) {
                return Ok(TransformOutcomeSimple::AlreadyV2);
            }
            if !is_v10_blob(&payload) {
                return Ok(TransformOutcomeSimple::NotV10);
            }
            let re_sealed = reseal_and_verify(&payload, store)?;
            obj.insert(
                "ciphertext".to_string(),
                Value::String(BASE64_STANDARD.encode(&re_sealed)),
            );
            return Ok(TransformOutcomeSimple::Migrated);
        }
    }

    // Case B: Legacy OpenAI speech JSON (`{ encryptedKeyBase64: "<base64>" }`).
    if let Some(key_b64) = obj.get("encryptedKeyBase64").and_then(Value::as_str) {
        let payload = BASE64_STANDARD
            .decode(key_b64.trim())
            .map_err(|_| SecretError::InvalidFormat("invalid encryptedKeyBase64".into()))?;
        if is_v2_envelope(&payload) {
            return Ok(TransformOutcomeSimple::AlreadyV2);
        }
        if !is_v10_blob(&payload) {
            return Ok(TransformOutcomeSimple::NotV10);
        }
        let re_sealed = reseal_and_verify(&payload, store)?;
        obj.insert(
            "encryptedKeyBase64".to_string(),
            Value::String(BASE64_STANDARD.encode(&re_sealed)),
        );
        return Ok(TransformOutcomeSimple::Migrated);
    }

    Ok(TransformOutcomeSimple::NotV10)
}

enum TransformOutcomeSimple {
    Migrated,
    AlreadyV2,
    NotV10,
}

/// Unseals `v10_payload`, re-seals into v2 AES-256-GCM, and verifies `decrypt(re_sealed) == plaintext` before returning.
fn reseal_and_verify<B: KeychainBackend>(
    v10_payload: &[u8],
    store: &DualFormatSecretStore<B>,
) -> Result<Vec<u8>, SecretError> {
    let original_plaintext = store.decrypt_string(v10_payload)?;
    let re_sealed = store.encrypt_string(&original_plaintext)?;
    if !is_v2_envelope(&re_sealed) {
        return Err(SecretError::VerificationMismatch);
    }
    let round_trip = store.decrypt_string(&re_sealed)?;
    if round_trip != original_plaintext {
        return Err(SecretError::VerificationMismatch);
    }
    Ok(re_sealed)
}

/// Parses `<prefix>encrypted:<base64>` where `<prefix>` is optional or colon-terminated ASCII (e.g. `knotport-*:v1:`).
fn parse_prefixed_encrypted_envelope(text: &str) -> Option<(&str, &str)> {
    const MARKER: &str = "encrypted:";
    let idx = text.find(MARKER)?;
    let prefix = &text[..idx];
    // Allow either bare `encrypted:<base64>` or structured `<prefix>:encrypted:<base64>`.
    if !prefix.is_empty()
        && (!prefix.ends_with(':')
            || !prefix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':')))
    {
        return None;
    }
    let rest = &text[idx + MARKER.len()..];
    if rest.trim().is_empty() {
        return None;
    }
    Some((prefix, rest))
}

fn collect_candidate_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), SecretError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            collect_candidate_files(&path, out)?;
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.ends_with(V10_BACKUP_SUFFIX)
            || name.contains(".v2-migrate.")
            || name.starts_with("knotportd-secret-store-")
        {
            continue;
        }
        out.push(path);
    }
    Ok(())
}

fn collect_backup_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), SecretError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            collect_backup_files(&path, out)?;
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.ends_with(V10_BACKUP_SUFFIX) {
                out.push(path);
            }
        }
    }
    Ok(())
}

fn target_path_from_backup(backup: &Path) -> Option<PathBuf> {
    let name = backup.file_name()?.to_str()?;
    let target_name = name.strip_suffix(V10_BACKUP_SUFFIX)?;
    if target_name.is_empty() {
        return None;
    }
    Some(backup.with_file_name(target_name))
}

fn write_file_atomic_0600(target: &Path, bytes: &[u8]) -> Result<(), SecretError> {
    let parent = target
        .parent()
        .ok_or_else(|| SecretError::InvalidFormat("target path has no parent directory".into()))?;
    fs::create_dir_all(parent)?;

    let mut nonce = [0u8; 8];
    getrandom::fill(&mut nonce).map_err(|_| SecretError::EncryptionFailed)?;
    let mut suffix = String::with_capacity(16);
    for b in nonce {
        use std::fmt::Write;
        let _ = write!(&mut suffix, "{b:02x}");
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("secret");
    let temp_path = parent.join(format!(".{file_name}.v2-migrate.{suffix}.tmp"));

    let write_result = (|| -> Result<(), SecretError> {
        let mut file = create_secure_temp_file(&temp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        enforce_mode_0600(&temp_path)?;
        fs::rename(&temp_path, target)?;
        enforce_mode_0600(target)?;
        best_effort_fsync_dir(parent);
        Ok(())
    })();

    if write_result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    write_result
}

fn create_secure_temp_file(path: &Path) -> Result<File, SecretError> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    Ok(opts.open(path)?)
}

fn enforce_mode_0600(path: &Path) -> Result<(), SecretError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

fn verify_file_mode_0600(path: &Path) -> Result<(), SecretError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(path)?.permissions().mode() & 0o777;
        if mode != 0o600 {
            return Err(SecretError::InvalidFormat(format!(
                "expected 0o600 permissions, got 0o{mode:o}"
            )));
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

fn best_effort_fsync_dir(dir: &Path) {
    #[cfg(unix)]
    {
        if let Ok(handle) = File::open(dir) {
            let _ = handle.sync_all();
        }
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
    }
}
