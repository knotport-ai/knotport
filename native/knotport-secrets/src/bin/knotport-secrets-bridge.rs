use std::io::{self, Read};
use std::path::PathBuf;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use knotport_secrets::{
    decode_master_key_base64, derive_host_bound_sealing_key, electron_safe_storage_service,
    migrate_credential_directory, open_v2, restore_v10_backups, seal_v10, seal_v2,
    sealing_key_check, unseal_v10, DualFormatSecretStore, InMemoryKeychain, MigrationOptions,
    SecretStoreConfig, DEFAULT_APP_NAME, VAULT_MASTER_KEY_SERVICE,
};
use serde::{Deserialize, Serialize};

/// Cross-language JSON bridge using strictly in-memory key material (never touches real OS Keychain).
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "kebab-case")]
enum Request {
    DeriveHostKey {
        master_key_base64: String,
        host_binding: String,
    },
    SealV2 {
        key_base64: String,
        plaintext: String,
    },
    OpenV2 {
        key_base64: String,
        ciphertext_base64: String,
    },
    SealV10 {
        password: String,
        plaintext: String,
    },
    UnsealV10 {
        password: String,
        ciphertext_base64: String,
    },
    MigrateV10ToV2 {
        safe_storage_password: String,
        vault_master_key_base64: String,
        ciphertext_base64: String,
        host_binding: Option<String>,
    },
    MigrateDir {
        dir: String,
        safe_storage_password: String,
        vault_master_key_base64: String,
        disable_v2_migration: Option<bool>,
    },
    RestoreDir {
        dir: String,
    },
}

#[derive(Serialize)]
struct Response {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn handle(req: Request) -> Result<serde_json::Value, String> {
    match req {
        Request::DeriveHostKey {
            master_key_base64,
            host_binding,
        } => {
            let master = decode_master_key_base64(&master_key_base64).map_err(|e| e.to_string())?;
            let derived = derive_host_bound_sealing_key(master.as_bytes(), &host_binding)
                .map_err(|e| e.to_string())?;
            let check = sealing_key_check(derived.as_bytes()).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "key_base64": BASE64_STANDARD.encode(derived.as_bytes()),
                "check": check,
            }))
        }
        Request::SealV2 {
            key_base64,
            plaintext,
        } => {
            let key = decode_master_key_base64(&key_base64).map_err(|e| e.to_string())?;
            let sealed = seal_v2(key.as_bytes(), &plaintext).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "ciphertext_base64": BASE64_STANDARD.encode(&sealed),
            }))
        }
        Request::OpenV2 {
            key_base64,
            ciphertext_base64,
        } => {
            let key = decode_master_key_base64(&key_base64).map_err(|e| e.to_string())?;
            let cipher = BASE64_STANDARD
                .decode(ciphertext_base64.trim())
                .map_err(|_| "invalid base64".to_string())?;
            let plaintext = open_v2(key.as_bytes(), &cipher).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({ "plaintext": plaintext }))
        }
        Request::SealV10 {
            password,
            plaintext,
        } => {
            let sealed = seal_v10(&password, &plaintext).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({
                "ciphertext_base64": BASE64_STANDARD.encode(&sealed),
            }))
        }
        Request::UnsealV10 {
            password,
            ciphertext_base64,
        } => {
            let cipher = BASE64_STANDARD
                .decode(ciphertext_base64.trim())
                .map_err(|_| "invalid base64".to_string())?;
            let plaintext = unseal_v10(&password, &cipher).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({ "plaintext": plaintext }))
        }
        Request::MigrateV10ToV2 {
            safe_storage_password,
            vault_master_key_base64,
            ciphertext_base64,
            host_binding,
        } => {
            let keychain = InMemoryKeychain::new()
                .with_entry(
                    electron_safe_storage_service(DEFAULT_APP_NAME),
                    DEFAULT_APP_NAME,
                    safe_storage_password,
                )
                .with_entry(
                    VAULT_MASTER_KEY_SERVICE,
                    DEFAULT_APP_NAME,
                    vault_master_key_base64,
                );
            let mut config =
                SecretStoreConfig::for_app(DEFAULT_APP_NAME).with_disable_v2_migration(false);
            if let Some(binding) = host_binding {
                config = config.with_host_binding(binding);
            }
            let store = DualFormatSecretStore::with_config(keychain, config);
            let cipher = BASE64_STANDARD
                .decode(ciphertext_base64.trim())
                .map_err(|_| "invalid base64".to_string())?;
            let plaintext = store.decrypt_string(&cipher).map_err(|e| e.to_string())?;
            let v2 = store
                .encrypt_string(&plaintext)
                .map_err(|e| e.to_string())?;
            let verified = store.decrypt_string(&v2).map_err(|e| e.to_string())?;
            if verified != plaintext {
                return Err("round-trip verification mismatch".to_string());
            }
            Ok(serde_json::json!({
                "ciphertext_base64": BASE64_STANDARD.encode(&v2),
            }))
        }
        Request::MigrateDir {
            dir,
            safe_storage_password,
            vault_master_key_base64,
            disable_v2_migration,
        } => {
            let keychain = InMemoryKeychain::new()
                .with_entry(
                    electron_safe_storage_service(DEFAULT_APP_NAME),
                    DEFAULT_APP_NAME,
                    safe_storage_password,
                )
                .with_entry(
                    VAULT_MASTER_KEY_SERVICE,
                    DEFAULT_APP_NAME,
                    vault_master_key_base64,
                );
            let disabled = disable_v2_migration.unwrap_or(false);
            let config =
                SecretStoreConfig::for_app(DEFAULT_APP_NAME).with_disable_v2_migration(disabled);
            let store = DualFormatSecretStore::with_config(keychain, config);
            let options = MigrationOptions::default().with_disable_v2_migration(disabled);
            let report = migrate_credential_directory(&PathBuf::from(dir), &store, &options)
                .map_err(|e| e.to_string())?;
            serde_json::to_value(report).map_err(|e| e.to_string())
        }
        Request::RestoreDir { dir } => {
            let report = restore_v10_backups(&PathBuf::from(dir)).map_err(|e| e.to_string())?;
            serde_json::to_value(report).map_err(|e| e.to_string())
        }
    }
}

fn main() {
    let mut input = String::new();
    if let Err(err) = io::stdin().read_to_string(&mut input) {
        let resp = Response {
            ok: false,
            result: None,
            error: Some(err.to_string()),
        };
        println!("{}", serde_json::to_string(&resp).unwrap_or_default());
        std::process::exit(1);
    }
    let response = match serde_json::from_str::<Request>(&input) {
        Ok(req) => match handle(req) {
            Ok(result) => Response {
                ok: true,
                result: Some(result),
                error: None,
            },
            Err(err) => Response {
                ok: false,
                result: None,
                error: Some(err),
            },
        },
        Err(err) => Response {
            ok: false,
            result: None,
            error: Some(format!("invalid request json: {err}")),
        },
    };
    println!("{}", serde_json::to_string(&response).unwrap_or_default());
    if !response.ok {
        std::process::exit(1);
    }
}
