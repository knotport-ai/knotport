use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine};
use knotport_secrets::{
    backup_path_for, derive_host_bound_sealing_key, derive_v10_key, electron_safe_storage_service,
    encode_master_key_base64, is_v10_blob, is_v2_envelope, migrate_credential_directory, open_v2,
    restore_v10_backups, seal_v10, seal_v2, seal_v2_with_nonce, sealing_key_check, unseal_v10,
    DualFormatSecretStore, InMemoryKeychain, KeychainBackend, MigrationOptions, SecretError,
    SecretKey, SecretStoreConfig, SecretString, DEFAULT_APP_NAME, V2_MAGIC,
    VAULT_MASTER_KEY_SERVICE,
};
use tempfile::TempDir;

fn from_hex(hex: &str) -> Vec<u8> {
    assert!(hex.len().is_multiple_of(2));
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("valid hex"))
        .collect()
}

fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

#[test]
fn v2_aes_gcm_and_hkdf_match_node_knotportd_golden_vectors_byte_for_byte() {
    let master_bytes = from_hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    let iv_vec = from_hex("a1a2a3a4a5a6a7a8a9aaabac");
    let mut iv = [0u8; 12];
    iv.copy_from_slice(&iv_vec);

    let derived_empty = derive_host_bound_sealing_key(&master_bytes, "").expect("empty hkdf");
    assert_eq!(
        to_hex(derived_empty.as_bytes()),
        "656057daddc9f2dfd0d8e71bc7c868688e38d87af393dfe80398e5e66c16e236"
    );

    let derived_host =
        derive_host_bound_sealing_key(&master_bytes, "machine-host-42").expect("host hkdf");
    assert_eq!(
        to_hex(derived_host.as_bytes()),
        "e0563cb20a066b8eba43815ac260fc8b2ae889e36b9f7ee840f37cead220a10c"
    );

    let check = sealing_key_check(derived_host.as_bytes()).expect("hmac check");
    assert_eq!(
        check,
        "a757bea3b70d48777260f216941323360c8b6766fc1f9e1ad8a96005311dcf44"
    );

    let plaintext = "fixture-v2-payload-------◇△🚀";
    let expected_v2_hex = "004f4801a1a2a3a4a5a6a7a8a9aaabac8883bae3e732ad698a05c8db1e1b10269d39d22c217106c4e3192f2d1d5f0f16c40cc6c65264a4c3b23b0ba250441a7507a2e6";
    let sealed = seal_v2_with_nonce(derived_host.as_bytes(), plaintext, &iv).expect("seal v2");
    assert_eq!(to_hex(&sealed), expected_v2_hex);
    assert!(is_v2_envelope(&sealed));

    let opened = open_v2(derived_host.as_bytes(), &from_hex(expected_v2_hex)).expect("open v2");
    assert_eq!(opened, plaintext);

    // A tampered tag or wrong key must fail authentication. Reject invalid magic separately.
    let mut tampered = sealed.clone();
    tampered[20] ^= 0xff;
    assert!(matches!(
        open_v2(derived_host.as_bytes(), &tampered),
        Err(SecretError::DecryptionFailed)
    ));
    let mut tampered_magic = sealed.clone();
    tampered_magic[3] ^= 0x01;
    assert!(matches!(
        open_v2(derived_host.as_bytes(), &tampered_magic),
        Err(SecretError::InvalidEnvelope)
    ));
    assert!(matches!(
        open_v2(derived_empty.as_bytes(), &sealed),
        Err(SecretError::DecryptionFailed)
    ));
}

#[test]
fn electron_v10_pbkdf2_aes_128_cbc_matches_node_golden_vector_byte_for_byte() {
    let password = "fixture-unlock-◇△";
    let plaintext = "fixture-v10-payload------◇△🚀";

    let key = derive_v10_key(password);
    assert_eq!(to_hex(&key), "014cd193143c83f2b69009f9e6f6152c");

    let expected_v10_hex = "76313065514ac12db8c024fd227fc3bef5814ec47154ff0cb470388afb0b12fb699622cab1c8757066c1ea72f4b11499a40f75";
    let sealed = seal_v10(password, plaintext).expect("seal v10");
    assert_eq!(to_hex(&sealed), expected_v10_hex);
    assert!(is_v10_blob(&sealed));

    let unsealed = unseal_v10(password, &from_hex(expected_v10_hex)).expect("unseal v10");
    assert_eq!(unsealed, plaintext);

    // Wrong password, truncated blobs, and invalid prefixes must fail cleanly.
    assert!(unseal_v10("different-fixture-△", &sealed).is_err());
    assert!(matches!(
        unseal_v10(password, b"v10short"),
        Err(SecretError::InvalidEnvelope)
    ));
    assert!(matches!(
        unseal_v10(
            password,
            b"v11\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"
        ),
        Err(SecretError::InvalidEnvelope)
    ));
}

#[test]
fn dual_format_secret_store_reads_v10_and_v2_and_preserves_safe_storage_entry() {
    let safe_storage_password = "fixture-legacy-pass-◇";
    let safe_service = electron_safe_storage_service(DEFAULT_APP_NAME);
    let keychain =
        InMemoryKeychain::new().with_entry(&safe_service, DEFAULT_APP_NAME, safe_storage_password);

    let host_bound_key =
        derive_host_bound_sealing_key(&[0x5au8; 32], "daemon-host-1").expect("derive host key");
    let config = SecretStoreConfig::for_app(DEFAULT_APP_NAME)
        .with_disable_v2_migration(false)
        .with_additional_v2_key(host_bound_key.clone());
    let store = DualFormatSecretStore::with_config(keychain, config);

    // Encrypt creates v2 Vault Master Key in keychain and writes v2 envelope.
    let v2_blob = store.encrypt_string("fixture-v2-α-◇").expect("encrypt v2");
    assert_eq!(&v2_blob[..4], &V2_MAGIC);
    assert_eq!(
        store.decrypt_string(&v2_blob).expect("decrypt v2"),
        "fixture-v2-α-◇"
    );

    // Legacy v10 blob decrypts transparently via Safe Storage password.
    let v10_blob = seal_v10(safe_storage_password, "fixture-v10-β-△").expect("seal v10");
    assert_eq!(
        store.decrypt_string(&v10_blob).expect("decrypt v10"),
        "fixture-v10-β-△"
    );

    // Additional host-bound knotportd v2 envelope decrypts transparently too.
    let host_sealed =
        seal_v2(host_bound_key.as_bytes(), "fixture-daemon-γ-□").expect("seal host v2");
    assert_eq!(
        store.decrypt_string(&host_sealed).expect("decrypt host v2"),
        "fixture-daemon-γ-□"
    );

    // Both Keychain entries coexist; Electron Safe Storage is NEVER deleted.
    assert!(store.backend().contains(&safe_service, DEFAULT_APP_NAME));
    assert!(store
        .backend()
        .contains(VAULT_MASTER_KEY_SERVICE, DEFAULT_APP_NAME));

    // When v2 migration is disabled, encrypt_string writes legacy v10 format.
    let disabled_store = DualFormatSecretStore::with_config(
        InMemoryKeychain::new().with_entry(&safe_service, DEFAULT_APP_NAME, safe_storage_password),
        SecretStoreConfig::for_app(DEFAULT_APP_NAME).with_disable_v2_migration(true),
    );
    let legacy_out = disabled_store
        .encrypt_string("stay-on-v10")
        .expect("encrypt disabled");
    assert!(is_v10_blob(&legacy_out));
    assert_eq!(
        disabled_store
            .decrypt_string(&legacy_out)
            .expect("decrypt legacy"),
        "stay-on-v10"
    );
}

#[test]
fn atomic_directory_migration_verifies_round_trip_enforces_0600_and_rolls_back_deterministically() {
    let dir = TempDir::new().expect("temp dir");
    let safe_password = "fixture-migrate-pass-△";
    let master_key = SecretKey::from_bytes([0x42u8; 32]);
    let safe_service = electron_safe_storage_service(DEFAULT_APP_NAME);

    let keychain = InMemoryKeychain::new()
        .with_entry(&safe_service, DEFAULT_APP_NAME, safe_password)
        .with_entry(
            VAULT_MASTER_KEY_SERVICE,
            DEFAULT_APP_NAME,
            encode_master_key_base64(&master_key).expose_secret(),
        );
    let store = DualFormatSecretStore::with_config(
        keychain,
        SecretStoreConfig::for_app(DEFAULT_APP_NAME).with_disable_v2_migration(false),
    );

    // 1. Raw .enc credentials (Linear, Bitbucket, OpenAI speech).
    let linear_path = dir.path().join("linear-token.enc");
    let linear_secret = "fixture-migrate-------◇△🚀";
    let linear_v10 = seal_v10(safe_password, linear_secret).expect("seal linear");
    fs::write(&linear_path, &linear_v10).expect("write linear");

    let ws_dir = dir.path().join("linear-tokens");
    fs::create_dir_all(&ws_dir).expect("mkdir linear-tokens");
    let ws_path = ws_dir.join("workspace-1.enc");
    let ws_secret = "fixture-line-◇\nline-△";
    let ws_v10 = seal_v10(safe_password, ws_secret).expect("seal ws");
    fs::write(&ws_path, &ws_v10).expect("write ws");

    // 2. Prefixed `<prefix>encrypted:<base64>` envelopes.
    let prefixed_cases = [
        (
            "zcode-plan-api-key.enc",
            "knotport-zcode-plan-api-key:v1:",
            "fixture-one-◇",
        ),
        (
            "minimax-cookie.enc",
            "knotport-minimax-cookie:v1:",
            "cookie=fixture-△; theme=dark",
        ),
        (
            "minimax-api-key.enc",
            "knotport-minimax-api-key:v1:",
            "fixture-two-△",
        ),
        (
            "deepseek-api-key.enc",
            "knotport-deepseek-api-key:v1:",
            "fixture-three-□",
        ),
        (
            "opencode-go-api-key.enc",
            "knotport-opencode-go-api-key:v1:",
            "fixture-four-◇",
        ),
        (
            "composio-api-key.enc",
            "knotport-composio-api-key:v1:",
            "fixture-five-△",
        ),
        (
            "openai-compatible-speech-provider.enc",
            "knotport-openai-compatible-speech:v1:",
            "fixture-six-□",
        ),
        (
            "openai-dots-api-key.enc",
            "knotport-openai-dots-api-key:v1:",
            "fixture-seven-◇",
        ),
    ];
    let mut original_prefixed = Vec::new();
    for (file, prefix, secret) in prefixed_cases {
        let p = dir.path().join(file);
        let blob = seal_v10(safe_password, secret).expect("seal prefixed");
        let content = format!("{prefix}encrypted:{}", BASE64_STANDARD.encode(&blob));
        fs::write(&p, content.as_bytes()).expect("write prefixed");
        original_prefixed.push((p, prefix, secret, content.into_bytes()));
    }

    // 3. Cloud profile session JSON + legacy OpenAI speech JSON.
    let session_path = dir
        .path()
        .join("profiles")
        .join("default")
        .join("account-session.json.enc");
    fs::create_dir_all(session_path.parent().expect("parent")).expect("mkdir profiles");
    let session_json_plaintext = r#"{"accessToken":"fixture-session-◇","refreshToken":"fixture-renewal-△","expiresAt":9999999999}"#;
    let session_v10 = seal_v10(safe_password, session_json_plaintext).expect("seal session");
    let session_doc = serde_json::json!({
        "version": 1,
        "format": "electron-safe-storage-v1",
        "savedAt": 1700000000000i64,
        "ciphertext": BASE64_STANDARD.encode(&session_v10),
    });
    let session_orig = serde_json::to_vec_pretty(&session_doc).expect("serialize session");
    fs::write(&session_path, &session_orig).expect("write session");

    let speech_json_path = dir.path().join("openai-speech-token.enc");
    let speech_secret = "fixture-speech-◇△🚀";
    let speech_v10 = seal_v10(safe_password, speech_secret).expect("seal speech json");
    let speech_doc = serde_json::json!({
        "encryptedKeyBase64": BASE64_STANDARD.encode(&speech_v10),
    });
    let speech_orig = serde_json::to_vec_pretty(&speech_doc).expect("serialize speech");
    fs::write(&speech_json_path, &speech_orig).expect("write speech");

    // 4. Already-v2 file and unrelated plaintext file.
    let already_v2_path = dir.path().join("already-v2.enc");
    let already_v2_bytes = store
        .encrypt_string("already-migrated")
        .expect("seal already v2");
    fs::write(&already_v2_path, &already_v2_bytes).expect("write already v2");

    let note_path = dir.path().join("readme.txt");
    fs::write(&note_path, b"not a credential").expect("write note");

    // Run disabled migration first -> strict no-op!
    let disabled_report = migrate_credential_directory(
        dir.path(),
        &store,
        &MigrationOptions::default().with_disable_v2_migration(true),
    )
    .expect("disabled migration");
    assert!(disabled_report.disabled);
    assert_eq!(disabled_report.migrated, 0);
    assert!(!backup_path_for(&linear_path).exists());
    assert_eq!(fs::read(&linear_path).expect("read linear"), linear_v10);

    // Run real migration.
    let report = migrate_credential_directory(
        dir.path(),
        &store,
        &MigrationOptions::default().with_disable_v2_migration(false),
    )
    .expect("migration");
    assert!(!report.disabled);
    assert_eq!(report.failed, 0);
    assert_eq!(report.migrated, 12); // 2 raw + 8 prefixed + 2 JSON
    assert_eq!(report.backed_up, 12);
    assert_eq!(report.skipped_already_v2, 1);
    assert_eq!(report.skipped_non_v10, 1);

    // Verify raw files migrated to v2, decrypt back identically, backups hold exact v10 bytes, and modes are 0o600.
    let migrated_linear = fs::read(&linear_path).expect("read migrated linear");
    assert!(is_v2_envelope(&migrated_linear));
    assert_eq!(
        store
            .decrypt_string(&migrated_linear)
            .expect("decrypt linear"),
        linear_secret
    );
    let linear_bak = backup_path_for(&linear_path);
    assert_eq!(fs::read(&linear_bak).expect("read linear bak"), linear_v10);

    #[cfg(unix)]
    {
        assert_eq!(
            fs::metadata(&linear_path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert_eq!(
            fs::metadata(&linear_bak).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    // Verify all 8 prefixed envelopes migrated to v2 and decrypt cleanly.
    for (p, prefix, secret, orig) in &original_prefixed {
        let migrated = fs::read_to_string(p).expect("read prefixed migrated");
        let tag = format!("{prefix}encrypted:");
        assert!(migrated.starts_with(&tag));
        let payload = BASE64_STANDARD
            .decode(migrated.strip_prefix(&tag).unwrap())
            .expect("decode b64");
        assert!(is_v2_envelope(&payload));
        assert_eq!(
            store.decrypt_string(&payload).expect("decrypt prefixed"),
            *secret
        );
        let bak = backup_path_for(p);
        assert_eq!(&fs::read(&bak).expect("read prefixed bak"), orig);
        #[cfg(unix)]
        {
            assert_eq!(fs::metadata(p).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(
                fs::metadata(&bak).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    // Verify JSON session & speech files migrated to v2 while keeping Electron-compatible format tag.
    let migrated_session: serde_json::Value =
        serde_json::from_slice(&fs::read(&session_path).unwrap()).unwrap();
    assert_eq!(migrated_session["format"], "electron-safe-storage-v1");
    let session_cipher = BASE64_STANDARD
        .decode(migrated_session["ciphertext"].as_str().unwrap())
        .unwrap();
    assert!(is_v2_envelope(&session_cipher));
    assert_eq!(
        store.decrypt_string(&session_cipher).unwrap(),
        session_json_plaintext
    );

    let migrated_speech: serde_json::Value =
        serde_json::from_slice(&fs::read(&speech_json_path).unwrap()).unwrap();
    let speech_cipher = BASE64_STANDARD
        .decode(migrated_speech["encryptedKeyBase64"].as_str().unwrap())
        .unwrap();
    assert!(is_v2_envelope(&speech_cipher));
    assert_eq!(store.decrypt_string(&speech_cipher).unwrap(), speech_secret);

    // Re-running migration must be idempotent and never clobber existing backups.
    let rerun = migrate_credential_directory(
        dir.path(),
        &store,
        &MigrationOptions::default().with_disable_v2_migration(false),
    )
    .expect("rerun");
    assert_eq!(rerun.migrated, 0);
    assert_eq!(rerun.skipped_already_v2, 13);
    assert_eq!(fs::read(&linear_bak).expect("bak preserved"), linear_v10);

    // Even if a file is manually overwritten with a newer v10 blob, re-migration preserves the original backup!
    let newer_v10 = seal_v10(safe_password, "newer-value").expect("seal newer");
    fs::write(&linear_path, &newer_v10).expect("write newer");
    let rerun2 = migrate_credential_directory(
        dir.path(),
        &store,
        &MigrationOptions::default().with_disable_v2_migration(false),
    )
    .expect("rerun2");
    assert_eq!(rerun2.migrated, 1);
    assert_eq!(rerun2.preserved_existing_backups, 1);
    assert_eq!(
        fs::read(&linear_bak).expect("original bak still intact"),
        linear_v10
    );

    // Deterministic rollback restores exact original pre-migration bytes with 0o600 permissions.
    let rollback = restore_v10_backups(dir.path()).expect("rollback");
    assert_eq!(rollback.failed, 0);
    assert_eq!(rollback.restored, 12);
    assert_eq!(fs::read(&linear_path).expect("restored linear"), linear_v10);
    assert_eq!(fs::read(&ws_path).expect("restored ws"), ws_v10);
    assert_eq!(
        fs::read(&session_path).expect("restored session"),
        session_orig
    );
    assert_eq!(
        fs::read(&speech_json_path).expect("restored speech"),
        speech_orig
    );
    for (p, _, _, orig) in &original_prefixed {
        assert_eq!(&fs::read(p).expect("restored prefixed"), orig);
        #[cfg(unix)]
        assert_eq!(fs::metadata(p).unwrap().permissions().mode() & 0o777, 0o600);
    }
}

#[test]
fn errors_and_debug_output_never_leak_plaintext_secrets_or_keys() {
    let secret_token = "fixture-redaction-◇△🚀";
    let safe_password = "fixture-redaction-password-△□";
    let raw_key_bytes = [0xab; 32];
    let raw_key_b64 = BASE64_STANDARD.encode(raw_key_bytes);

    let key = SecretKey::from_bytes(raw_key_bytes);
    let secret_str = SecretString::new(secret_token);
    let keychain = InMemoryKeychain::new()
        .with_entry("Knotport Safe Storage", "Knotport", safe_password)
        .with_entry("Knotport Vault Master Key", "Knotport", &raw_key_b64);
    let store = DualFormatSecretStore::with_config(
        keychain,
        SecretStoreConfig::for_app("Knotport").with_disable_v2_migration(false),
    );

    let debug_outputs = vec![
        format!("{key:?}"),
        format!("{secret_str:?}"),
        format!("{secret_str}"),
        format!("{store:?}"),
        format!("{:?}", store.backend()),
        format!("{:?}", store.config()),
    ];

    for output in &debug_outputs {
        assert!(!output.contains(secret_token), "secret leaked in: {output}");
        assert!(
            !output.contains(safe_password),
            "password leaked in: {output}"
        );
        assert!(!output.contains(&raw_key_b64), "key leaked in: {output}");
    }

    // Wrong-key decrypt errors also never leak plaintext or key material.
    let v2 = seal_v2(&raw_key_bytes, secret_token).expect("seal v2");
    let err_v2 = open_v2(&[0xcd; 32], &v2).expect_err("wrong key must fail");
    let v10 = seal_v10(safe_password, secret_token).expect("seal v10");
    let err_v10 = unseal_v10("different-fixture-□", &v10).expect_err("wrong pw must fail");

    for msg in [
        format!("{err_v2}"),
        format!("{err_v2:?}"),
        format!("{err_v10}"),
        format!("{err_v10:?}"),
    ] {
        assert!(!msg.contains(secret_token), "secret leaked in error: {msg}");
        assert!(
            !msg.contains(safe_password),
            "password leaked in error: {msg}"
        );
        assert!(!msg.contains(&raw_key_b64), "key leaked in error: {msg}");
    }

    // Verify InMemoryKeychain still returns the entry when explicitly requested via trait.
    assert_eq!(
        store
            .backend()
            .get_generic_password("Knotport Safe Storage", "Knotport")
            .unwrap()
            .unwrap()
            .expose_secret(),
        safe_password
    );
}
