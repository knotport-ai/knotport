#![forbid(unsafe_code)]

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, Verifier, VerifyingKey};
use rand::rngs::OsRng;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::canonical::{sha256_bytes, to_canonical_json_string};

const TOKEN_PREFIX: &str = "kpg1.";
const AUTHORITY_DOMAIN: &[u8] = b"knotport-guard:cap:v1:authority\0";
const ATTENUATION_DOMAIN: &[u8] = b"knotport-guard:cap:v1:attenuation\0";
const SEAL_DOMAIN: &[u8] = b"knotport-guard:cap:v1:seal\0";

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CapabilityError {
    #[error("invalid token encoding: {0}")]
    InvalidEncoding(String),
    #[error("invalid cryptographic key or signature: {0}")]
    InvalidCrypto(String),
    #[error("invalid signature on block {0}")]
    InvalidSignature(usize),
    #[error("token chain tail proof mismatch (possible block stripping or tampering)")]
    TailProofMismatch,
    #[error("token is sealed and cannot be attenuated further")]
    TokenSealed,
    #[error("token has been revoked: {0}")]
    Revoked(String),
    #[error("token has invalid time window (issued_at={issued_at}, expires_at={expires_at})")]
    InvalidTimeRange { issued_at: i64, expires_at: i64 },
    #[error("token is not yet valid (now={now}, issued_at={issued_at})")]
    NotYetValid { now: i64, issued_at: i64 },
    #[error("token has expired (now={now}, expires_at={expires_at})")]
    Expired { now: i64, expires_at: i64 },
    #[error("attenuation depth {depth} exceeds max_depth {max_depth}")]
    MaxDepthExceeded { depth: usize, max_depth: u8 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PrincipalKind {
    Bot,
    Worker,
    Automation,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActsFor {
    Owner,
    NonOwner,
}

/// Monotonically ordered sandbox profiles: ConfinedChat < ReadOnly < WorkspaceYolo < HostAdmin.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SandboxProfile {
    ConfinedChat,
    ReadOnly,
    WorkspaceYolo,
    HostAdmin,
}

/// Monotonically ordered connector access: Off < Read < AskOnWrite < AutoWrite.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectorAccess {
    Off,
    Read,
    AskOnWrite,
    AutoWrite,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConnectorGrant {
    pub access: ConnectorAccess,
    #[serde(default)]
    pub allowed_repos: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthorityBlock {
    #[serde(default = "default_token_id")]
    pub token_id: String,
    pub principal_kind: PrincipalKind,
    pub bot_id: String,
    pub session_id: String,
    pub acts_for: ActsFor,
    pub profile: SandboxProfile,
    #[serde(default)]
    pub tainted: bool,
    #[serde(default)]
    pub writable_roots: Vec<PathBuf>,
    #[serde(default)]
    pub readable_roots: Vec<PathBuf>,
    #[serde(default)]
    pub connectors: BTreeMap<String, ConnectorGrant>,
    #[serde(default)]
    pub allowed_egress_domains: Vec<String>,
    #[serde(default)]
    pub allowed_mcp_servers: Vec<String>,
    #[serde(default = "default_max_depth")]
    pub max_depth: u8,
    pub issued_at: i64,
    pub expires_at: i64,
}

fn default_token_id() -> String {
    let mut bytes = [0u8; 16];
    rand::RngCore::fill_bytes(&mut OsRng, &mut bytes);
    format!("tok_{}", hex::encode(bytes))
}

fn default_max_depth() -> u8 {
    8
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AttenuationBlock {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_profile: Option<SandboxProfile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub writable_roots: Option<Vec<PathBuf>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readable_roots: Option<Vec<PathBuf>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connectors: Option<BTreeMap<String, ConnectorGrant>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_egress_domains: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allowed_mcp_servers: Option<Vec<String>>,
    #[serde(default)]
    pub force_tainted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_expires_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_depth: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EffectiveEnvelope {
    pub token_id: String,
    pub principal_kind: PrincipalKind,
    pub bot_id: String,
    pub session_id: String,
    pub acts_for: ActsFor,
    pub profile: SandboxProfile,
    pub tainted: bool,
    pub writable_roots: Vec<PathBuf>,
    pub readable_roots: Vec<PathBuf>,
    pub connectors: BTreeMap<String, ConnectorGrant>,
    pub allowed_egress_domains: Vec<String>,
    pub allowed_mcp_servers: Vec<String>,
    pub max_depth: u8,
    pub remaining_depth: u8,
    pub attenuation_count: usize,
    pub issued_at: i64,
    pub expires_at: i64,
}

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct RootKeyPair {
    secret: [u8; 32],
    #[zeroize(skip)]
    public: VerifyingKey,
}

impl RootKeyPair {
    pub fn generate() -> Self {
        let signing = SigningKey::generate(&mut OsRng);
        let public = signing.verifying_key();
        let secret = signing.to_bytes();
        Self { secret, public }
    }

    pub fn from_secret_bytes(bytes: [u8; 32]) -> Self {
        let signing = SigningKey::from_bytes(&bytes);
        let public = signing.verifying_key();
        Self {
            secret: bytes,
            public,
        }
    }

    pub fn from_secret_hex(hex_str: &str) -> Result<Self, CapabilityError> {
        let raw = Zeroizing::new(
            hex::decode(hex_str.trim())
                .map_err(|e| CapabilityError::InvalidCrypto(e.to_string()))?,
        );
        let bytes: [u8; 32] = raw.as_slice().try_into().map_err(|_| {
            CapabilityError::InvalidCrypto("expected 32-byte Ed25519 secret".into())
        })?;
        Ok(Self::from_secret_bytes(bytes))
    }

    pub fn secret_hex(&self) -> Zeroizing<String> {
        Zeroizing::new(hex::encode(self.secret))
    }

    pub fn verifying_key(&self) -> VerifyingKey {
        self.public
    }

    pub fn public_key_hex(&self) -> String {
        hex::encode(self.public.to_bytes())
    }

    fn signing_key(&self) -> SigningKey {
        SigningKey::from_bytes(&self.secret)
    }
}

pub fn parse_verifying_key_hex(hex_str: &str) -> Result<VerifyingKey, CapabilityError> {
    let raw =
        hex::decode(hex_str.trim()).map_err(|e| CapabilityError::InvalidCrypto(e.to_string()))?;
    let bytes: [u8; 32] = raw.as_slice().try_into().map_err(|_| {
        CapabilityError::InvalidCrypto("expected 32-byte Ed25519 public key".into())
    })?;
    VerifyingKey::from_bytes(&bytes).map_err(|e| CapabilityError::InvalidCrypto(e.to_string()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SignedAuthority {
    block: AuthorityBlock,
    next_pub_key: String,
    signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SignedAttenuation {
    block: AttenuationBlock,
    next_pub_key: String,
    signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
enum TailProof {
    /// Ephemeral private key matching the final block's `next_pub_key` so holders can attenuate offline.
    DelegationSecret(String),
    /// Final seal signature over the last block's signature, preventing any further attenuation.
    SealedSignature(String),
}

impl Zeroize for TailProof {
    fn zeroize(&mut self) {
        match self {
            TailProof::DelegationSecret(s) => s.zeroize(),
            TailProof::SealedSignature(s) => s.zeroize(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilityToken {
    version: u8,
    authority: SignedAuthority,
    attenuations: Vec<SignedAttenuation>,
    tail: TailProof,
}

impl Drop for CapabilityToken {
    fn drop(&mut self) {
        self.tail.zeroize();
    }
}

impl CapabilityToken {
    /// Issues a new root-signed capability token with an ephemeral delegation key.
    pub fn issue(
        authority_block: AuthorityBlock,
        root_key: &RootKeyPair,
    ) -> Result<Self, CapabilityError> {
        if authority_block.issued_at > authority_block.expires_at {
            return Err(CapabilityError::InvalidTimeRange {
                issued_at: authority_block.issued_at,
                expires_at: authority_block.expires_at,
            });
        }

        let next_signing = SigningKey::generate(&mut OsRng);
        let next_pub_bytes = next_signing.verifying_key().to_bytes();
        let next_secret = Zeroizing::new(next_signing.to_bytes());

        let block_json = to_canonical_json_string(&authority_block)
            .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?;
        let digest = authority_signing_digest(block_json.as_bytes(), &next_pub_bytes);
        let sig = root_key.signing_key().sign(&digest);

        Ok(Self {
            version: 1,
            authority: SignedAuthority {
                block: authority_block,
                next_pub_key: hex::encode(next_pub_bytes),
                signature: hex::encode(sig.to_bytes()),
            },
            attenuations: Vec::new(),
            tail: TailProof::DelegationSecret(hex::encode(next_secret.as_slice())),
        })
    }

    /// Offline monotonic attenuation: appends a cryptographically chained restriction block
    /// using the current tail ephemeral key, then replaces it with a fresh ephemeral key.
    pub fn attenuate(&self, attenuation: AttenuationBlock) -> Result<Self, CapabilityError> {
        let current_secret_hex = match &self.tail {
            TailProof::DelegationSecret(s) => s,
            TailProof::SealedSignature(_) => return Err(CapabilityError::TokenSealed),
        };

        let current_secret_bytes = decode_fixed_32_zeroized(current_secret_hex)?;
        let current_signing = SigningKey::from_bytes(&current_secret_bytes);

        let expected_pub_hex = self
            .attenuations
            .last()
            .map(|a| a.next_pub_key.as_str())
            .unwrap_or(&self.authority.next_pub_key);
        let expected_pub = parse_verifying_key_hex(expected_pub_hex)?;
        if current_signing.verifying_key() != expected_pub {
            return Err(CapabilityError::TailProofMismatch);
        }

        let prev_sig_hex = self
            .attenuations
            .last()
            .map(|a| a.signature.as_str())
            .unwrap_or(&self.authority.signature);
        let prev_sig_bytes = decode_fixed_64(prev_sig_hex)?;

        let next_signing = SigningKey::generate(&mut OsRng);
        let next_pub_bytes = next_signing.verifying_key().to_bytes();
        let next_secret = Zeroizing::new(next_signing.to_bytes());

        let block_json = to_canonical_json_string(&attenuation)
            .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?;
        let digest =
            attenuation_signing_digest(&prev_sig_bytes, block_json.as_bytes(), &next_pub_bytes);
        let sig = current_signing.sign(&digest);

        let mut new_attenuations = self.attenuations.clone();
        new_attenuations.push(SignedAttenuation {
            block: attenuation,
            next_pub_key: hex::encode(next_pub_bytes),
            signature: hex::encode(sig.to_bytes()),
        });

        Ok(Self {
            version: self.version,
            authority: self.authority.clone(),
            attenuations: new_attenuations,
            tail: TailProof::DelegationSecret(hex::encode(next_secret.as_slice())),
        })
    }

    /// Seals the token so no further attenuations can be appended while preserving offline verification.
    pub fn seal(&self) -> Result<Self, CapabilityError> {
        let current_secret_hex = match &self.tail {
            TailProof::DelegationSecret(s) => s,
            TailProof::SealedSignature(_) => return Ok(self.clone()),
        };

        let current_secret_bytes = decode_fixed_32_zeroized(current_secret_hex)?;
        let current_signing = SigningKey::from_bytes(&current_secret_bytes);

        let last_sig_hex = self
            .attenuations
            .last()
            .map(|a| a.signature.as_str())
            .unwrap_or(&self.authority.signature);
        let last_sig_bytes = decode_fixed_64(last_sig_hex)?;

        let digest = seal_signing_digest(&last_sig_bytes);
        let seal_sig = current_signing.sign(&digest);

        Ok(Self {
            version: self.version,
            authority: self.authority.clone(),
            attenuations: self.attenuations.clone(),
            tail: TailProof::SealedSignature(hex::encode(seal_sig.to_bytes())),
        })
    }

    /// Verifies the full signature chain, tail proof, revocation list, time window, and depth,
    /// returning the monotonically intersected `EffectiveEnvelope`.
    pub fn verify(
        &self,
        root_pub: &VerifyingKey,
        now: i64,
        revoked_ids: &BTreeSet<String>,
    ) -> Result<EffectiveEnvelope, CapabilityError> {
        if self.version != 1 {
            return Err(CapabilityError::InvalidEncoding(format!(
                "unsupported token version {}",
                self.version
            )));
        }

        // 1. Verify Authority block signature against root public key.
        let auth_next_pub = parse_verifying_key_hex(&self.authority.next_pub_key)?;
        let auth_sig_bytes = decode_fixed_64(&self.authority.signature)?;
        let auth_sig = Signature::from_bytes(&auth_sig_bytes);
        let auth_json = to_canonical_json_string(&self.authority.block)
            .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?;
        let auth_digest = authority_signing_digest(auth_json.as_bytes(), &auth_next_pub.to_bytes());
        root_pub
            .verify(&auth_digest, &auth_sig)
            .map_err(|_| CapabilityError::InvalidSignature(0))?;

        // 2. Verify each chained Attenuation block signature.
        let mut expected_signer_pub = auth_next_pub;
        let mut prev_sig_bytes = auth_sig_bytes;

        for (idx, att) in self.attenuations.iter().enumerate() {
            let next_pub = parse_verifying_key_hex(&att.next_pub_key)?;
            let sig_bytes = decode_fixed_64(&att.signature)?;
            let sig = Signature::from_bytes(&sig_bytes);
            let att_json = to_canonical_json_string(&att.block)
                .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?;
            let digest = attenuation_signing_digest(
                &prev_sig_bytes,
                att_json.as_bytes(),
                &next_pub.to_bytes(),
            );
            expected_signer_pub
                .verify(&digest, &sig)
                .map_err(|_| CapabilityError::InvalidSignature(idx + 1))?;

            expected_signer_pub = next_pub;
            prev_sig_bytes = sig_bytes;
        }

        // 3. Verify cryptographic tail proof (defeats block stripping).
        match &self.tail {
            TailProof::DelegationSecret(secret_hex) => {
                let secret_bytes = decode_fixed_32_zeroized(secret_hex)?;
                let tail_signing = SigningKey::from_bytes(&secret_bytes);
                if tail_signing.verifying_key() != expected_signer_pub {
                    return Err(CapabilityError::TailProofMismatch);
                }
            }
            TailProof::SealedSignature(seal_hex) => {
                let seal_bytes = decode_fixed_64(seal_hex)?;
                let seal_sig = Signature::from_bytes(&seal_bytes);
                let digest = seal_signing_digest(&prev_sig_bytes);
                expected_signer_pub
                    .verify(&digest, &seal_sig)
                    .map_err(|_| CapabilityError::TailProofMismatch)?;
            }
        }

        // 4. Revocation check.
        let auth = &self.authority.block;
        if revoked_ids.contains(&auth.token_id) {
            return Err(CapabilityError::Revoked(auth.token_id.clone()));
        }

        // 5. Monotonic intersection of Authority + all Attenuation blocks.
        let mut profile = auth.profile;
        let mut tainted = auth.tainted;
        let mut writable_roots = normalize_paths(&auth.writable_roots);
        let mut readable_roots = normalize_paths(&auth.readable_roots);
        let mut connectors = auth.connectors.clone();
        let mut allowed_egress_domains = normalize_domains(&auth.allowed_egress_domains);
        let mut allowed_mcp_servers = normalize_strings(&auth.allowed_mcp_servers);
        let mut expires_at = auth.expires_at;
        let mut max_depth = auth.max_depth;

        for (idx, att) in self.attenuations.iter().enumerate() {
            let step = idx + 1;
            if step > max_depth as usize {
                return Err(CapabilityError::MaxDepthExceeded {
                    depth: step,
                    max_depth,
                });
            }
            let b = &att.block;
            if let Some(cap_profile) = b.max_profile {
                profile = profile.min(cap_profile);
            }
            if b.force_tainted {
                tainted = true;
            }
            if let Some(ref next_writable) = b.writable_roots {
                writable_roots =
                    intersect_path_sets(&writable_roots, &normalize_paths(next_writable));
            }
            if let Some(ref next_readable) = b.readable_roots {
                readable_roots =
                    intersect_path_sets(&readable_roots, &normalize_paths(next_readable));
            }
            if let Some(ref next_connectors) = b.connectors {
                connectors = intersect_connectors(&connectors, next_connectors);
            }
            if let Some(ref next_domains) = b.allowed_egress_domains {
                allowed_egress_domains =
                    intersect_domains(&allowed_egress_domains, &normalize_domains(next_domains));
            }
            if let Some(ref next_mcp) = b.allowed_mcp_servers {
                allowed_mcp_servers =
                    intersect_string_sets(&allowed_mcp_servers, &normalize_strings(next_mcp));
            }
            if let Some(cap_exp) = b.max_expires_at {
                expires_at = expires_at.min(cap_exp);
            }
            if let Some(cap_depth) = b.max_depth {
                max_depth = max_depth.min(cap_depth);
            }
        }

        if self.attenuations.len() > max_depth as usize {
            return Err(CapabilityError::MaxDepthExceeded {
                depth: self.attenuations.len(),
                max_depth,
            });
        }

        // 6. Time window validation against effective expiration.
        if auth.issued_at > expires_at {
            return Err(CapabilityError::InvalidTimeRange {
                issued_at: auth.issued_at,
                expires_at,
            });
        }
        if now < auth.issued_at {
            return Err(CapabilityError::NotYetValid {
                now,
                issued_at: auth.issued_at,
            });
        }
        if now >= expires_at {
            return Err(CapabilityError::Expired { now, expires_at });
        }

        let remaining_depth = max_depth.saturating_sub(self.attenuations.len() as u8);

        Ok(EffectiveEnvelope {
            token_id: auth.token_id.clone(),
            principal_kind: auth.principal_kind,
            bot_id: auth.bot_id.clone(),
            session_id: auth.session_id.clone(),
            acts_for: auth.acts_for,
            profile,
            tainted,
            writable_roots,
            readable_roots,
            connectors,
            allowed_egress_domains,
            allowed_mcp_servers,
            max_depth,
            remaining_depth,
            attenuation_count: self.attenuations.len(),
            issued_at: auth.issued_at,
            expires_at,
        })
    }

    pub fn token_id(&self) -> &str {
        &self.authority.block.token_id
    }

    pub fn encode(&self) -> Result<String, CapabilityError> {
        let json = serde_json::to_vec(self)
            .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?;
        Ok(format!("{}{}", TOKEN_PREFIX, URL_SAFE_NO_PAD.encode(json)))
    }

    pub fn decode(encoded: &str) -> Result<Self, CapabilityError> {
        let trimmed = encoded.trim();
        let b64 = trimmed.strip_prefix(TOKEN_PREFIX).unwrap_or(trimmed);
        let bytes = Zeroizing::new(
            URL_SAFE_NO_PAD
                .decode(b64)
                .map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))?,
        );
        serde_json::from_slice(&bytes).map_err(|e| CapabilityError::InvalidEncoding(e.to_string()))
    }
}

fn authority_signing_digest(block_json: &[u8], next_pub: &[u8; 32]) -> [u8; 32] {
    let block_hash = sha256_bytes(block_json);
    let mut buf = Vec::with_capacity(AUTHORITY_DOMAIN.len() + 32 + 32);
    buf.extend_from_slice(AUTHORITY_DOMAIN);
    buf.extend_from_slice(&block_hash);
    buf.extend_from_slice(next_pub);
    sha256_bytes(&buf)
}

fn attenuation_signing_digest(
    prev_sig: &[u8; 64],
    block_json: &[u8],
    next_pub: &[u8; 32],
) -> [u8; 32] {
    let block_hash = sha256_bytes(block_json);
    let mut buf = Vec::with_capacity(ATTENUATION_DOMAIN.len() + 64 + 32 + 32);
    buf.extend_from_slice(ATTENUATION_DOMAIN);
    buf.extend_from_slice(prev_sig);
    buf.extend_from_slice(&block_hash);
    buf.extend_from_slice(next_pub);
    sha256_bytes(&buf)
}

fn seal_signing_digest(last_sig: &[u8; 64]) -> [u8; 32] {
    let mut buf = Vec::with_capacity(SEAL_DOMAIN.len() + 64);
    buf.extend_from_slice(SEAL_DOMAIN);
    buf.extend_from_slice(last_sig);
    sha256_bytes(&buf)
}

fn decode_fixed_32_zeroized(hex_str: &str) -> Result<Zeroizing<[u8; 32]>, CapabilityError> {
    let raw = Zeroizing::new(
        hex::decode(hex_str.trim()).map_err(|e| CapabilityError::InvalidCrypto(e.to_string()))?,
    );
    let arr: [u8; 32] = raw
        .as_slice()
        .try_into()
        .map_err(|_| CapabilityError::InvalidCrypto("expected 32-byte key".into()))?;
    Ok(Zeroizing::new(arr))
}

fn decode_fixed_64(hex_str: &str) -> Result<[u8; 64], CapabilityError> {
    let raw =
        hex::decode(hex_str.trim()).map_err(|e| CapabilityError::InvalidCrypto(e.to_string()))?;
    raw.as_slice()
        .try_into()
        .map_err(|_| CapabilityError::InvalidCrypto("expected 64-byte signature".into()))
}

pub fn lexical_normalize_path(path: &Path) -> PathBuf {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(p) => normalized.push(p.as_os_str()),
            Component::RootDir => normalized.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                if !normalized.pop() && !normalized.is_absolute() {
                    normalized.push("..");
                }
            }
            Component::Normal(part) => normalized.push(part),
        }
    }
    normalized
}

fn normalize_paths(paths: &[PathBuf]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for p in paths {
        let norm = lexical_normalize_path(p);
        if !out.contains(&norm) {
            out.push(norm);
        }
    }
    out
}

/// Exact set intersection over filesystem subtree prefixes.
/// A restriction can only narrow or preserve existing roots; it can never expand them.
fn intersect_path_sets(parent: &[PathBuf], restriction: &[PathBuf]) -> Vec<PathBuf> {
    let mut result = Vec::new();
    for p in parent {
        for r in restriction {
            if r.starts_with(p) {
                if !result.contains(r) {
                    result.push(r.clone());
                }
            } else if p.starts_with(r) && !result.contains(p) {
                result.push(p.clone());
            }
        }
    }
    result
}

fn normalize_domains(domains: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for d in domains {
        let norm = d.trim().trim_end_matches('.').to_ascii_lowercase();
        if !norm.is_empty() && !out.contains(&norm) {
            out.push(norm);
        }
    }
    out
}

fn domain_covered_by(candidate: &str, pattern: &str) -> bool {
    if pattern == "*" || candidate == pattern {
        return true;
    }
    if let Some(suffix) = pattern.strip_prefix("*.") {
        if let Some(cand_suffix) = candidate.strip_prefix("*.") {
            return cand_suffix == suffix || cand_suffix.ends_with(&format!(".{suffix}"));
        }
        return candidate.ends_with(&format!(".{suffix}"));
    }
    false
}

fn intersect_domains(parent: &[String], restriction: &[String]) -> Vec<String> {
    let mut result = Vec::new();
    for p in parent {
        for r in restriction {
            if domain_covered_by(r, p) {
                if !result.contains(r) {
                    result.push(r.clone());
                }
            } else if domain_covered_by(p, r) && !result.contains(p) {
                result.push(p.clone());
            }
        }
    }
    result
}

fn normalize_strings(items: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for s in items {
        let trimmed = s.trim().to_string();
        if !trimmed.is_empty() && !out.contains(&trimmed) {
            out.push(trimmed);
        }
    }
    out
}

fn intersect_string_sets(parent: &[String], restriction: &[String]) -> Vec<String> {
    let mut result = Vec::new();
    for p in parent {
        for r in restriction {
            if p == "*" {
                if !result.contains(r) {
                    result.push(r.clone());
                }
            } else if (r == "*" || p == r) && !result.contains(p) {
                result.push(p.clone());
            }
        }
    }
    result
}

fn intersect_connectors(
    parent: &BTreeMap<String, ConnectorGrant>,
    restriction: &BTreeMap<String, ConnectorGrant>,
) -> BTreeMap<String, ConnectorGrant> {
    let mut out = BTreeMap::new();
    for (name, p_grant) in parent {
        if let Some(r_grant) = restriction.get(name) {
            let access = p_grant.access.min(r_grant.access);
            if access != ConnectorAccess::Off {
                let allowed_repos = intersect_string_sets(
                    &normalize_strings(&p_grant.allowed_repos),
                    &normalize_strings(&r_grant.allowed_repos),
                );
                out.insert(
                    name.clone(),
                    ConnectorGrant {
                        access,
                        allowed_repos,
                    },
                );
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_authority() -> AuthorityBlock {
        let mut connectors = BTreeMap::new();
        connectors.insert(
            "github".to_string(),
            ConnectorGrant {
                access: ConnectorAccess::AutoWrite,
                allowed_repos: vec!["knotport/app".into(), "knotport/docs".into()],
            },
        );
        connectors.insert(
            "slack".to_string(),
            ConnectorGrant {
                access: ConnectorAccess::AskOnWrite,
                allowed_repos: vec!["*".into()],
            },
        );

        AuthorityBlock {
            token_id: "tok_test_001".into(),
            principal_kind: PrincipalKind::Bot,
            bot_id: "bot_dev".into(),
            session_id: "sess_123".into(),
            acts_for: ActsFor::Owner,
            profile: SandboxProfile::WorkspaceYolo,
            tainted: false,
            writable_roots: vec![PathBuf::from("/workspace/repo")],
            readable_roots: vec![PathBuf::from("/workspace"), PathBuf::from("/opt/tools")],
            connectors,
            allowed_egress_domains: vec!["github.com".into(), "*.npmjs.org".into()],
            allowed_mcp_servers: vec!["fs".into(), "git".into(), "docs".into()],
            max_depth: 3,
            issued_at: 1_700_000_000,
            expires_at: 1_700_003_600,
        }
    }

    #[test]
    fn issue_attenuate_verify_monotonic() {
        let root = RootKeyPair::generate();
        let token = CapabilityToken::issue(sample_authority(), &root).expect("issue");

        let mut restricted_connectors = BTreeMap::new();
        restricted_connectors.insert(
            "github".to_string(),
            ConnectorGrant {
                access: ConnectorAccess::Read,
                allowed_repos: vec!["knotport/app".into(), "evil/other".into()],
            },
        );
        restricted_connectors.insert(
            "aws".to_string(),
            ConnectorGrant {
                access: ConnectorAccess::AutoWrite,
                allowed_repos: vec!["*".into()],
            },
        );

        let att = AttenuationBlock {
            max_profile: Some(SandboxProfile::ReadOnly),
            writable_roots: Some(vec![
                PathBuf::from("/workspace/repo/src"),
                PathBuf::from("/etc"),
            ]),
            readable_roots: Some(vec![PathBuf::from("/workspace/repo")]),
            connectors: Some(restricted_connectors),
            allowed_egress_domains: Some(vec!["registry.npmjs.org".into(), "evil.com".into()]),
            allowed_mcp_servers: Some(vec!["git".into(), "shell".into()]),
            force_tainted: true,
            max_expires_at: Some(1_700_001_000),
            max_depth: None,
        };

        let attenuated = token.attenuate(att).expect("attenuate");
        let encoded = attenuated.encode().expect("encode");
        let decoded = CapabilityToken::decode(&encoded).expect("decode");

        let env = decoded
            .verify(&root.verifying_key(), 1_700_000_500, &BTreeSet::new())
            .expect("verify");

        assert_eq!(env.profile, SandboxProfile::ReadOnly);
        assert!(env.tainted);
        assert_eq!(
            env.writable_roots,
            vec![PathBuf::from("/workspace/repo/src")]
        );
        assert_eq!(env.readable_roots, vec![PathBuf::from("/workspace/repo")]);
        assert_eq!(
            env.allowed_egress_domains,
            vec!["registry.npmjs.org".to_string()]
        );
        assert_eq!(env.allowed_mcp_servers, vec!["git".to_string()]);
        assert_eq!(env.expires_at, 1_700_001_000);
        assert_eq!(env.connectors.len(), 1);
        assert_eq!(env.connectors["github"].access, ConnectorAccess::Read);
        assert_eq!(env.connectors["github"].allowed_repos, vec!["knotport/app"]);
        assert!(!env.connectors.contains_key("aws"));
    }

    #[test]
    fn attenuation_cannot_escalate_privileges() {
        let root = RootKeyPair::generate();
        let mut auth = sample_authority();
        auth.profile = SandboxProfile::ReadOnly;
        auth.tainted = true;

        let token = CapabilityToken::issue(auth, &root).expect("issue");
        let escalated = token
            .attenuate(AttenuationBlock {
                max_profile: Some(SandboxProfile::HostAdmin),
                writable_roots: Some(vec![PathBuf::from("/")]),
                force_tainted: false,
                max_expires_at: Some(9_999_999_999),
                ..Default::default()
            })
            .expect("attenuate");

        let env = escalated
            .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
            .expect("verify");

        assert_eq!(env.profile, SandboxProfile::ReadOnly);
        assert!(env.tainted);
        assert_eq!(env.writable_roots, vec![PathBuf::from("/workspace/repo")]);
        assert_eq!(env.expires_at, 1_700_003_600);
    }

    #[test]
    fn stripping_attenuation_block_fails_cryptographically() {
        let root = RootKeyPair::generate();
        let token = CapabilityToken::issue(sample_authority(), &root).expect("issue");
        let mut attenuated = token
            .attenuate(AttenuationBlock {
                max_profile: Some(SandboxProfile::ConfinedChat),
                force_tainted: true,
                ..Default::default()
            })
            .expect("attenuate");

        // Attacker strips the attenuation block while keeping the tail key they received.
        attenuated.attenuations.clear();
        let err = attenuated
            .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
            .expect_err("stripped token must fail");
        assert_eq!(err, CapabilityError::TailProofMismatch);
    }

    #[test]
    fn tampering_authority_or_attenuation_fails() {
        let root = RootKeyPair::generate();
        let token = CapabilityToken::issue(sample_authority(), &root).expect("issue");
        let mut tampered = token.clone();
        tampered.authority.block.profile = SandboxProfile::HostAdmin;
        assert_eq!(
            tampered
                .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
                .unwrap_err(),
            CapabilityError::InvalidSignature(0)
        );

        let mut att_tampered = token
            .attenuate(AttenuationBlock {
                force_tainted: true,
                ..Default::default()
            })
            .expect("attenuate");
        att_tampered.attenuations[0].block.force_tainted = false;
        assert_eq!(
            att_tampered
                .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
                .unwrap_err(),
            CapabilityError::InvalidSignature(1)
        );
    }

    #[test]
    fn revoked_expired_and_wrong_root_fail_closed() {
        let root = RootKeyPair::generate();
        let other_root = RootKeyPair::generate();
        let token = CapabilityToken::issue(sample_authority(), &root).expect("issue");

        assert_eq!(
            token
                .verify(&other_root.verifying_key(), 1_700_000_100, &BTreeSet::new())
                .unwrap_err(),
            CapabilityError::InvalidSignature(0)
        );

        let mut revoked = BTreeSet::new();
        revoked.insert("tok_test_001".to_string());
        assert_eq!(
            token
                .verify(&root.verifying_key(), 1_700_000_100, &revoked)
                .unwrap_err(),
            CapabilityError::Revoked("tok_test_001".into())
        );

        assert!(matches!(
            token
                .verify(&root.verifying_key(), 1_700_003_600, &BTreeSet::new())
                .unwrap_err(),
            CapabilityError::Expired { .. }
        ));
    }

    #[test]
    fn sealed_token_verifies_but_cannot_attenuate() {
        let root = RootKeyPair::generate();
        let token = CapabilityToken::issue(sample_authority(), &root).expect("issue");
        let sealed = token.seal().expect("seal");
        assert!(sealed
            .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
            .is_ok());
        assert_eq!(
            sealed.attenuate(AttenuationBlock::default()).unwrap_err(),
            CapabilityError::TokenSealed
        );
    }

    #[test]
    fn max_depth_enforced() {
        let root = RootKeyPair::generate();
        let mut auth = sample_authority();
        auth.max_depth = 1;
        let t0 = CapabilityToken::issue(auth, &root).expect("issue");
        let t1 = t0.attenuate(AttenuationBlock::default()).expect("att1");
        assert!(t1
            .verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
            .is_ok());
        let t2 = t1.attenuate(AttenuationBlock::default()).expect("att2");
        assert_eq!(
            t2.verify(&root.verifying_key(), 1_700_000_100, &BTreeSet::new())
                .unwrap_err(),
            CapabilityError::MaxDepthExceeded {
                depth: 2,
                max_depth: 1
            }
        );
    }
}
