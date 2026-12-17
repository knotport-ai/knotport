//! The profile's shadow ledger has its own WAL. A mutation and its replay record
//! commit together. No wall clock, heartbeat or controller change frees a slot.
use knotport_resource::identity::{self, Identity, Liveness, Observation};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{path::Path, time::Duration};
use thiserror::Error;

const VERSION: i64 = 3;
const WINDOW: i64 = 8192;
const SCHEMA: &str = "
CREATE TABLE controllers(generation INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL);
CREATE TABLE leases(
    id TEXT PRIMARY KEY, resource TEXT NOT NULL, kind TEXT NOT NULL, slot TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('active','released','departed','ambiguous','expired')),
    payload TEXT NOT NULL CHECK(json_valid(payload))
);
CREATE UNIQUE INDEX claimed ON leases(resource,kind,slot) WHERE state IN ('active','ambiguous');
CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL);
PRAGMA user_version=1;";
const UPGRADE: &str = "
ALTER TABLE events ADD COLUMN kind TEXT NOT NULL DEFAULT 'snapshot';
CREATE TABLE ledger_identity(id TEXT NOT NULL);
INSERT INTO ledger_identity VALUES(lower(hex(randomblob(16))));
PRAGMA user_version=2;";

const SUPERVISION: &str = "
ALTER TABLE ledger_identity ADD COLUMN cursor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ledger_identity ADD COLUMN resynced INTEGER NOT NULL DEFAULT 0;
CREATE TABLE totals(active INTEGER NOT NULL, ambiguous INTEGER NOT NULL, departed INTEGER NOT NULL);
INSERT INTO totals SELECT count(*) FILTER(WHERE state='active'),
    count(*) FILTER(WHERE state='ambiguous'), count(*) FILTER(WHERE state='departed') FROM leases;
CREATE TRIGGER add_lease AFTER INSERT ON leases BEGIN
    UPDATE totals SET active=active+(NEW.state='active'),
        ambiguous=ambiguous+(NEW.state='ambiguous'), departed=departed+(NEW.state='departed');
END;
CREATE TRIGGER change_lease AFTER UPDATE OF state ON leases WHEN OLD.state<>NEW.state BEGIN
    UPDATE totals SET active=active+(NEW.state='active')-(OLD.state='active'),
        ambiguous=ambiguous+(NEW.state='ambiguous')-(OLD.state='ambiguous'),
        departed=departed+(NEW.state='departed')-(OLD.state='departed');
END;
CREATE INDEX verifiable ON leases(id) WHERE state IN ('active','ambiguous')
    AND json_type(payload,'$.identity')='object';
PRAGMA user_version=3;";

#[derive(Debug, Error)]
pub enum Error {
    #[error("unsupported_schema")]
    Schema,
    #[error("ledger_changed")]
    LedgerChanged,
    #[error("invalid_request")]
    Invalid,
    #[error("stale_generation")]
    Stale,
    #[error("lease_conflict")]
    Conflict,
    #[error("cursor_out_of_range")]
    Cursor,
    #[error("ledger_unavailable")]
    Sql(#[from] rusqlite::Error),
    #[error("invalid_payload")]
    Payload(#[from] serde_json::Error),
}
type Result<T> = std::result::Result<T, Error>;

#[derive(Serialize, Deserialize, Clone, Debug, Eq, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reservation {
    pub id: String,
    pub task: String,
    pub owner: String,
    pub resource: String,
    pub slot: String,
    pub kind: String,
    pub pid: Option<i32>,
    pub metadata: Value,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Active,
    Released,
    Departed,
    Ambiguous,
    Expired,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Lease {
    pub reservation: Reservation,
    pub identity: Option<Identity>,
    pub generation: i64,
    pub heartbeat: i64,
    pub state: State,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
}

#[derive(Serialize, Debug)]
pub struct Event {
    pub kind: String,
    pub seq: i64,
    pub lease: Lease,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(
    tag = "op",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Mutation {
    AcquireLease { reservation: Reservation },
    RenewLease { id: String, heartbeat: i64 },
    ReleaseLease { id: String },
    ReconcileLeases { after: Option<String> },
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fence {
    pub ledger_id: String,
    pub controller: String,
    pub generation: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub ledger_id: String,
    pub generation: i64,
    pub cursor: i64,
    pub resynced: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(skip)]
    pub leases: Vec<Lease>,
    pub ledger_id: String,
    pub seq: i64,
    pub active: i64,
    pub ambiguous: i64,
    pub departed: i64,
    pub next: Option<String>,
}

#[derive(Debug)]
pub struct Receipt {
    pub changed: usize,
    pub next: Option<String>,
}

pub struct Ledger {
    db: Connection,
    pub id: String,
}

impl Ledger {
    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open_with_flags(
            path,
            OpenFlags::default() | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(Duration::from_secs(2))?;
        let version = |conn: &Connection| {
            conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
        };
        if !(0..=VERSION).contains(&version(&db)?) {
            return Err(Error::Schema);
        }
        let mode: String = db.query_row("PRAGMA journal_mode=WAL", [], |row| row.get(0))?;
        if mode != "wal" {
            return Err(Error::Schema);
        }
        db.execute_batch("PRAGMA synchronous=FULL; PRAGMA journal_size_limit=8388608;")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = version(&tx)?;
        if !(0..=VERSION).contains(&current) {
            return Err(Error::Schema);
        }
        if current == 0 {
            tx.execute_batch(SCHEMA)?;
        }
        if current < 2 {
            tx.execute_batch(UPGRADE)?;
        }
        if current < 3 {
            tx.execute_batch(SUPERVISION)?;
        }
        let id = tx.query_row("SELECT id FROM ledger_identity", [], |row| row.get(0))?;
        tx.commit()?;
        Ok(Self { db, id })
    }

    /// A client chooses one random ID per runtime, reusing it on every reconnect.
    /// A delayed retry by a fenced controller must never mint a fresh generation.
    pub fn claim(&mut self, controller: &str) -> Result<Claim> {
        if controller.is_empty() || controller.len() > 128 {
            return Err(Error::Invalid);
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing = tx
            .query_row(
                "SELECT generation FROM controllers WHERE id=?",
                [controller],
                |r| r.get(0),
            )
            .optional()?;
        let generation = if let Some(generation) = existing {
            check_generation(&tx, controller, generation)?;
            generation
        } else {
            tx.execute("INSERT INTO controllers(id) VALUES(?)", [controller])?;
            tx.last_insert_rowid()
        };
        let claim = tx.query_row("SELECT id,cursor,resynced FROM ledger_identity", [], |r| {
            Ok(Claim {
                ledger_id: r.get(0)?,
                generation,
                cursor: r.get(1)?,
                resynced: r.get(2)?,
            })
        })?;
        tx.commit()?;
        Ok(claim)
    }

    pub fn seq(&self) -> Result<i64> {
        head(&self.db)
    }

    pub fn checkpoint(&mut self, fence: &Fence, seq: i64, gap: bool) -> Result<()> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        check_fence(&tx, fence)?;
        let changed = tx.execute(
            "UPDATE ledger_identity SET cursor=?1, resynced=resynced OR ?2
            WHERE cursor<=?1 AND ?1<=(SELECT IFNULL(MAX(seq),0) FROM events)",
            params![seq, gap],
        )?;
        if changed != 1 {
            return Err(Error::Cursor);
        }
        tx.commit()?;
        Ok(())
    }

    pub fn replay(&self, after: i64, ledger_id: Option<&str>) -> Result<Vec<Event>> {
        self.read_batch(after, ledger_id, || {})
    }

    fn read_batch(
        &self,
        after: i64,
        ledger_id: Option<&str>,
        between_reads: impl FnOnce(),
    ) -> Result<Vec<Event>> {
        if after < 0 || (after != 0 && ledger_id.is_none()) {
            return Err(Error::Cursor);
        }
        let tx = self.db.unchecked_transaction()?;
        let mut events = Vec::new();
        {
            let mut query = tx
                .prepare("SELECT seq,payload,kind FROM events WHERE seq>? ORDER BY seq LIMIT 64")?;
            let mut rows = query.query([after])?;
            let mut previous = after;
            while let Some(row) = rows.next()? {
                let seq = row.get(0)?;
                if previous.checked_add(1) != Some(seq) {
                    return Err(Error::Cursor);
                }
                previous = seq;
                events.push(Event {
                    kind: row.get(2)?,
                    seq,
                    lease: serde_json::from_str(&row.get::<_, String>(1)?)?,
                });
            }
        }
        between_reads();
        if let Some(id) = ledger_id {
            check_id(&tx, id)?;
        }
        if events.is_empty() && after != head(&tx)? {
            return Err(Error::Cursor);
        }
        tx.commit()?;
        Ok(events)
    }

    /// Return only the requested dispatches for shadow comparison. Administrative
    /// reads may instead walk the ledger by primary key, with a bounded page size.
    pub fn snapshot(&self, ids: Option<&[String]>, after: Option<&str>) -> Result<Snapshot> {
        self.read_snapshot(ids, after, || {})
    }

    fn read_snapshot(
        &self,
        ids: Option<&[String]>,
        after: Option<&str>,
        between_reads: impl FnOnce(),
    ) -> Result<Snapshot> {
        let tx = self.db.unchecked_transaction()?;
        let mut leases = if let Some(ids) = ids {
            if ids.len() > 128 || after.is_some() {
                return Err(Error::Invalid);
            }
            read_leases(
                &tx,
                "SELECT payload FROM leases WHERE id IN (SELECT value FROM json_each(?))",
                [serde_json::to_string(ids)?],
            )?
        } else {
            read_leases(
                &tx,
                "SELECT payload FROM leases WHERE id>? ORDER BY id LIMIT 129",
                [after.unwrap_or_default()],
            )?
        };
        let next = if leases.len() > 128 {
            leases.truncate(128);
            leases.last().map(|row| row.reservation.id.clone())
        } else {
            None
        };
        between_reads();
        let seq = head(&tx)?;
        let snapshot = tx.query_row(
            "SELECT id,active,ambiguous,departed FROM ledger_identity,totals",
            [],
            |r| {
                Ok(Snapshot {
                    ledger_id: r.get(0)?,
                    active: r.get(1)?,
                    ambiguous: r.get(2)?,
                    departed: r.get(3)?,
                    seq,
                    leases,
                    next,
                })
            },
        )?;
        tx.commit()?;
        Ok(snapshot)
    }

    pub fn mutate(&mut self, fence: &Fence, op: Mutation, now: u64) -> Result<Receipt> {
        self.apply(fence, op, now, identity::observe, identity::verify)
    }

    fn apply(
        &mut self,
        fence: &Fence,
        op: Mutation,
        now: u64,
        observe: impl Fn(i32) -> Observation<Identity>,
        probe: impl Fn(Option<Identity>) -> Liveness,
    ) -> Result<Receipt> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        check_fence(&tx, fence)?;
        let generation = fence.generation;
        let mut changes = Vec::new();
        let mut next = None;
        let kind;
        match op {
            Mutation::AcquireLease { reservation } => {
                let r = &reservation;
                if [&r.id, &r.owner, &r.task, &r.resource, &r.kind, &r.slot]
                    .iter()
                    .any(|s| s.is_empty() || s.len() > 4096)
                    || r.pid.is_some_and(|pid| pid <= 0)
                    || serde_json::to_vec(&reservation)?.len() > 16384
                {
                    return Err(Error::Invalid);
                }
                if let Some(mut lease) = lookup(&tx, &r.id)? {
                    kind = "adopted";
                    if lease.reservation != reservation {
                        return Err(Error::Conflict);
                    }
                    // Renew ownership of the exact reservation only. Never re-sample
                    // its birth on replay: the same PID could now belong to a stranger.
                    if lease.generation != generation
                        && matches!(lease.state, State::Active | State::Ambiguous)
                    {
                        lease.generation = generation;
                        lease.heartbeat = 0;
                        changes.push(lease);
                    }
                } else {
                    kind = "acquired";
                    let identity = match r.pid.map(observe) {
                        Some(Observation::Present(id)) => Some(id),
                        _ => None,
                    };
                    let state = match probe(identity) {
                        Liveness::Active if identity.is_some() => State::Active,
                        _ => State::Ambiguous,
                    };
                    changes.push(Lease {
                        reservation,
                        identity,
                        generation,
                        heartbeat: 0,
                        state,
                        created_at_ms: now,
                        updated_at_ms: now,
                    });
                }
            }
            Mutation::RenewLease { id, heartbeat } => {
                kind = "renewed";
                let mut lease = owned(&tx, &id, generation)?;
                if heartbeat <= 0 {
                    return Err(Error::Invalid);
                }
                if heartbeat > lease.heartbeat
                    && matches!(lease.state, State::Active | State::Ambiguous)
                {
                    lease.heartbeat = heartbeat;
                    changes.push(lease);
                }
            }
            Mutation::ReleaseLease { id } => {
                kind = "released";
                let mut lease = owned(&tx, &id, generation)?;
                if lease.state == State::Ambiguous
                    || (lease.state == State::Active && probe(lease.identity) != Liveness::Active)
                {
                    return Err(Error::Conflict);
                }
                if lease.state == State::Active {
                    lease.state = State::Released;
                    changes.push(lease);
                }
            }
            Mutation::ReconcileLeases { after } => {
                kind = "reconciled";
                // Bound both SQLite writer ownership and process probes. A client
                // continues with the last key under the same generation fence.
                let mut page=read_leases(
                    &tx,
                    "SELECT payload FROM leases INDEXED BY verifiable WHERE id>? AND state IN ('active','ambiguous')
                        AND json_type(payload,'$.identity')='object' ORDER BY id LIMIT 129",
                    [after.unwrap_or_default()],
                )?;
                if page.len() > 128 {
                    page.truncate(128);
                    next = page.last().map(|row| row.reservation.id.clone());
                }
                for mut lease in page {
                    let next = match lease
                        .identity
                        .filter(|id| id.valid())
                        .map(|id| probe(Some(id)))
                    {
                        Some(Liveness::Active) => State::Active,
                        Some(Liveness::Departed) => State::Departed,
                        _ => State::Ambiguous,
                    };
                    if next != lease.state {
                        lease.state = next;
                        changes.push(lease);
                    }
                }
            }
        }
        for lease in &mut changes {
            lease.updated_at_ms = now;
            record(&tx, lease, kind)?;
        }
        if !changes.is_empty() {
            tx.execute(
                "DELETE FROM events WHERE seq <= (SELECT MAX(seq) FROM events)-?",
                [WINDOW],
            )?;
        }
        tx.commit()?;
        Ok(Receipt {
            changed: changes.len(),
            next,
        })
    }
}

fn head(db: &Connection) -> Result<i64> {
    Ok(db.query_row("SELECT IFNULL(MAX(seq),0) FROM events", [], |r| r.get(0))?)
}

fn check_id(db: &Connection, id: &str) -> Result<()> {
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM ledger_identity WHERE id=?)",
        [id],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error::LedgerChanged);
    }
    Ok(())
}

fn check_fence(db: &Connection, fence: &Fence) -> Result<()> {
    check_id(db, &fence.ledger_id)?;
    check_generation(db, &fence.controller, fence.generation)
}

fn check_generation(db: &Connection, controller: &str, generation: i64) -> Result<()> {
    let valid: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM controllers WHERE generation=? AND id=?
            AND generation=(SELECT MAX(generation) FROM controllers))",
        params![generation, controller],
        |r| r.get(0),
    )?;
    if !valid {
        return Err(Error::Stale);
    }
    Ok(())
}

fn read_leases(db: &Connection, sql: &str, args: impl rusqlite::Params) -> Result<Vec<Lease>> {
    let mut stmt = db.prepare(sql)?;
    let rows = stmt.query_map(args, |r| r.get::<_, String>(0))?;
    rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
}

fn lookup(db: &Connection, id: &str) -> Result<Option<Lease>> {
    let value: Option<String> = db
        .query_row("SELECT payload FROM leases WHERE id=?", [id], |r| r.get(0))
        .optional()?;
    Ok(value.map(|s| serde_json::from_str(&s)).transpose()?)
}

fn owned(db: &Connection, id: &str, generation: i64) -> Result<Lease> {
    let lease = lookup(db, id)?.ok_or(Error::Conflict)?;
    if lease.generation != generation {
        return Err(Error::Stale);
    }
    Ok(lease)
}

fn record(db: &Connection, lease: &Lease, kind: &str) -> Result<()> {
    let data = serde_json::to_string(lease)?;
    let r = &lease.reservation;
    db.execute(
        "INSERT INTO leases(id,resource,kind,slot,state,payload) VALUES(?,?,?,?,json_extract(?5,'$.state'),?5)
        ON CONFLICT(id) DO UPDATE SET state=excluded.state,payload=excluded.payload",
        params![r.id, r.resource, r.kind, r.slot, data],
    )
    .map_err(|err| {
        if err.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
            Error::Conflict
        } else {
            err.into()
        }
    })?;
    db.execute(
        "INSERT INTO events(payload,kind) VALUES(?,?)",
        params![data, kind],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests;
