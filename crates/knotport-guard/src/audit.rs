#![forbid(unsafe_code)]

use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

use crate::canonical::{sha256_hex, to_canonical_json_string};

pub const GENESIS_PREV_HASH: &str =
    "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Debug, Error)]
pub enum AuditError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON serialization error at line {line}: {message}")]
    Json { line: usize, message: String },
    #[error("audit chain broken at line {line}: {reason}")]
    ChainBroken { line: usize, reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditEvent {
    pub seq: u64,
    pub timestamp: i64,
    pub event_type: String,
    pub actor: String,
    pub decision: String,
    #[serde(default)]
    pub detail: Value,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditEntry {
    pub event: AuditEvent,
    pub prev_hash: String,
    pub entry_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditVerificationReport {
    pub valid: bool,
    pub entry_count: usize,
    pub head_hash: String,
}

pub fn compute_entry_hash(prev_hash: &str, event: &AuditEvent) -> Result<String, AuditError> {
    let canonical = to_canonical_json_string(event).map_err(|e| AuditError::Json {
        line: 0,
        message: e.to_string(),
    })?;
    let mut preimage = Vec::with_capacity(prev_hash.len() + 1 + canonical.len());
    preimage.extend_from_slice(prev_hash.as_bytes());
    preimage.push(b'|');
    preimage.extend_from_slice(canonical.as_bytes());
    Ok(sha256_hex(&preimage))
}

/// Appends a single hash-chained event to a JSONL audit log file.
pub fn append_entry(
    path: &Path,
    timestamp: i64,
    event_type: impl Into<String>,
    actor: impl Into<String>,
    decision: impl Into<String>,
    detail: Value,
) -> Result<AuditEntry, AuditError> {
    let (next_seq, prev_hash) = read_chain_head(path)?;
    let event = AuditEvent {
        seq: next_seq,
        timestamp,
        event_type: event_type.into(),
        actor: actor.into(),
        decision: decision.into(),
        detail,
    };
    let entry_hash = compute_entry_hash(&prev_hash, &event)?;
    let entry = AuditEntry {
        event,
        prev_hash,
        entry_hash,
    };

    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    let line = serde_json::to_string(&entry).map_err(|e| AuditError::Json {
        line: next_seq as usize + 1,
        message: e.to_string(),
    })?;
    writeln!(file, "{line}")?;
    file.flush()?;
    Ok(entry)
}

fn read_chain_head(path: &Path) -> Result<(u64, String), AuditError> {
    if !path.exists() {
        return Ok((0, GENESIS_PREV_HASH.to_string()));
    }
    let file = File::open(path)?;
    let reader = BufReader::new(file);
    let mut last_line: Option<(usize, String)> = None;
    for (idx, line_res) in reader.lines().enumerate() {
        let line = line_res?;
        if !line.trim().is_empty() {
            last_line = Some((idx + 1, line));
        }
    }
    match last_line {
        None => Ok((0, GENESIS_PREV_HASH.to_string())),
        Some((line_no, raw)) => {
            let entry: AuditEntry = serde_json::from_str(&raw).map_err(|e| AuditError::Json {
                line: line_no,
                message: e.to_string(),
            })?;
            Ok((entry.event.seq + 1, entry.entry_hash))
        }
    }
}

/// Verifies the entire JSONL hash chain from genesis to head.
/// Detects modification, deletion, insertion, or reordering of any entry.
pub fn verify_chain(path: &Path) -> Result<AuditVerificationReport, AuditError> {
    let file = File::open(path)?;
    let reader = BufReader::new(file);

    let mut expected_prev = GENESIS_PREV_HASH.to_string();
    let mut expected_seq = 0u64;
    let mut count = 0usize;

    for (idx, line_res) in reader.lines().enumerate() {
        let line_no = idx + 1;
        let line = line_res?;
        if line.trim().is_empty() {
            continue;
        }
        let entry: AuditEntry = serde_json::from_str(&line).map_err(|e| AuditError::Json {
            line: line_no,
            message: e.to_string(),
        })?;

        if entry.event.seq != expected_seq {
            return Err(AuditError::ChainBroken {
                line: line_no,
                reason: format!(
                    "sequence mismatch: expected {}, got {}",
                    expected_seq, entry.event.seq
                ),
            });
        }
        if entry.prev_hash != expected_prev {
            return Err(AuditError::ChainBroken {
                line: line_no,
                reason: format!(
                    "prev_hash mismatch: expected {}, got {}",
                    expected_prev, entry.prev_hash
                ),
            });
        }

        let recomputed = compute_entry_hash(&entry.prev_hash, &entry.event)?;
        if entry.entry_hash != recomputed {
            return Err(AuditError::ChainBroken {
                line: line_no,
                reason: format!(
                    "entry_hash mismatch: expected {}, got {}",
                    recomputed, entry.entry_hash
                ),
            });
        }

        expected_prev = entry.entry_hash;
        expected_seq += 1;
        count += 1;
    }

    Ok(AuditVerificationReport {
        valid: true,
        entry_count: count,
        head_hash: expected_prev,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn append_and_verify_valid_chain_and_detect_tampering() {
        let dir = tempdir().expect("tempdir");
        let log_path = dir.path().join("audit.jsonl");

        append_entry(
            &log_path,
            1_700_000_001,
            "exec_check",
            "bot_dev",
            "allow_silently",
            json!({"cmd": "git status"}),
        )
        .expect("append 1");
        append_entry(
            &log_path,
            1_700_000_002,
            "egress_block",
            "bot_dev",
            "deny",
            json!({"domain": "evil.com"}),
        )
        .expect("append 2");
        append_entry(
            &log_path,
            1_700_000_003,
            "exec_check",
            "bot_dev",
            "require_owner_approval",
            json!({"rule": "git-force-push"}),
        )
        .expect("append 3");

        let report = verify_chain(&log_path).expect("valid chain");
        assert!(report.valid);
        assert_eq!(report.entry_count, 3);

        // Tamper with line 2 decision
        let raw = std::fs::read_to_string(&log_path).expect("read");
        let tampered = raw.replacen("\"deny\"", "\"allow\"", 1);
        std::fs::write(&log_path, tampered).expect("write tampered");
        assert!(matches!(
            verify_chain(&log_path),
            Err(AuditError::ChainBroken { line: 2, .. })
        ));

        // Delete line 1 (truncation/deletion attack)
        let lines: Vec<&str> = raw.lines().collect();
        std::fs::write(&log_path, format!("{}\n{}\n", lines[1], lines[2])).expect("write deleted");
        assert!(matches!(
            verify_chain(&log_path),
            Err(AuditError::ChainBroken { line: 1, .. })
        ));
    }
}
