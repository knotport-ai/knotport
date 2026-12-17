use super::*;
use identity::classify;
use Mutation::*;
use Observation::*;

const ID: Identity = Identity {
    pid: 77,
    start_sec: 100,
    start_usec: 3,
    pgid: 77,
};

fn acquire(id: &str) -> Mutation {
    AcquireLease {
        reservation: Reservation {
            id: id.into(),
            task: "task".into(),
            owner: "worker".into(),
            resource: "workspace".into(),
            kind: "worker".into(),
            slot: "slot".into(),
            pid: Some(ID.pid),
            metadata: Value::Null,
        },
    }
}

fn fence(db: &Ledger, generation: i64) -> Fence {
    Fence {
        ledger_id: db.id.clone(),
        controller: if generation == 1 {
            "one".into()
        } else {
            "two".into()
        },
        generation,
    }
}

fn apply(db: &mut Ledger, generation: i64, op: Mutation, live: Liveness) -> Result<usize> {
    db.apply(&fence(db, generation), op, 42, |_| Present(ID), |_| live)
        .map(|receipt| receipt.changed)
}

#[test]
fn recovery_matrix_1000() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let mut launches = 0;
    let mut delivered = 0;
    let mut committed = 0;
    let mut protected = 0;
    for i in 0..1000 {
        let path = root.path().canonicalize()?.join(format!("case-{i}"));
        if i % 2 == 0 {
            Connection::open(&path)?.execute_batch(SCHEMA)?;
        }
        let mut db = Ledger::open(&path)?;
        assert_eq!(db.claim("one")?.generation, 1);
        let live = Liveness::Active;
        if i % 2 == 0 {
            // Fail the journal insert after writing the lease, before the receipt.
            db.db.execute_batch("CREATE TEMP TRIGGER crash BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'injected'); END;")?;
            assert!(apply(&mut db, 1, acquire("a"), live).is_err());
            assert!(db.snapshot(None, None)?.leases.is_empty());
        } else {
            apply(&mut db, 1, acquire("a"), live)?;
        }
        // Lose the reply, including any indication of whether the transaction committed.
        drop(db);
        let mut db = Ledger::open(&path)?;
        assert_eq!(db.claim("one")?.generation, 1);
        apply(&mut db, 1, acquire("a"), live)?;
        assert_eq!(apply(&mut db, 1, acquire("a"), live)?, 0);
        let heartbeat = RenewLease {
            id: "a".into(),
            heartbeat: 1,
        };
        assert_eq!(apply(&mut db, 1, heartbeat.clone(), live)?, 1);
        assert_eq!(apply(&mut db, 1, heartbeat.clone(), live)?, 0);
        let cursor = i % 3;
        let first = db.replay(0, Some(&db.id))?;
        delivered += first.iter().take(cursor as usize).count();
        let mut other = Ledger::open(&path)?;
        assert_eq!(other.claim("two")?.generation, 2);
        assert!(matches!(db.claim("one"), Err(Error::Stale)));
        let release = ReleaseLease { id: "a".into() };
        for op in [
            acquire("b"),
            heartbeat,
            release.clone(),
            ReconcileLeases { after: None },
        ] {
            assert!(matches!(apply(&mut db, 1, op, live), Err(Error::Stale)));
        }
        assert!(matches!(
            apply(&mut other, 2, acquire("b"), live),
            Err(Error::Conflict)
        ));
        assert_eq!(apply(&mut other, 2, acquire("a"), live)?, 1);
        let reused = Present(Identity {
            start_usec: 4,
            pgid: 99,
            ..ID
        });
        let evidence = match i % 5 {
            0 => classify(ID, reused, Absent),
            1 => classify(ID, Absent, Absent),
            2 => classify(ID, Denied, Absent),
            3 => classify(ID, Absent, Present(())),
            _ => classify(ID, reused, Unknown),
        };
        assert_eq!(
            apply(&mut other, 2, ReconcileLeases { after: None }, evidence)?,
            1
        );
        assert_eq!(
            apply(&mut other, 2, ReconcileLeases { after: None }, evidence)?,
            0
        );
        if i % 5 >= 2 {
            assert!(matches!(
                apply(&mut other, 2, release, live),
                Err(Error::Conflict)
            ));
            assert!(matches!(
                apply(&mut other, 2, acquire("b"), live),
                Err(Error::Conflict)
            ));
            assert_eq!(db.snapshot(None, None)?.leases[0].state, State::Ambiguous);
            protected += 1;
        } else {
            assert_eq!(db.snapshot(None, None)?.leases[0].state, State::Departed);
        }
        drop(other);
        drop(db);
        let db = Ledger::open(&path)?;
        let tail = db.replay(cursor, Some(&db.id))?;
        assert_eq!(
            tail.iter().map(|e| e.seq).collect::<Vec<_>>(),
            ((cursor + 1)..=4).collect::<Vec<_>>()
        );
        let kinds = first
            .iter()
            .take(cursor as usize)
            .chain(&tail)
            .map(|event| event.kind.as_str())
            .collect::<Vec<_>>();
        assert_eq!(kinds, ["acquired", "renewed", "adopted", "reconciled"]);
        launches += kinds.iter().filter(|kind| **kind == "acquired").count();
        delivered += tail.len();
        committed += db.seq()?;
        assert!(db.replay(4, Some(&db.id))?.is_empty());
    }
    assert_eq!(
        (launches, delivered, committed, protected),
        (1000, 4000, 4000, 600)
    );
    Ok(())
}

#[test]
fn retention_release_and_future_schema_fences(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("ledger");
    let mut db = Ledger::open(&path)?;
    db.claim("one")?;
    apply(&mut db, 1, acquire("a"), Liveness::Active)?;
    let op = ReleaseLease { id: "a".into() };
    assert!(matches!(
        apply(&mut db, 1, op.clone(), Liveness::Ambiguous),
        Err(Error::Conflict)
    ));
    assert_eq!(apply(&mut db, 1, op.clone(), Liveness::Active)?, 1);
    assert_eq!(apply(&mut db, 1, op, Liveness::Active)?, 0);
    assert_eq!(apply(&mut db, 1, acquire("a"), Liveness::Active)?, 0);
    db.db.execute(
        "WITH RECURSIVE copies(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM copies WHERE n<?)
        INSERT INTO events(payload) SELECT payload FROM leases,copies",
        [WINDOW],
    )?;
    apply(&mut db, 1, acquire("b"), Liveness::Active)?;
    assert!(matches!(db.replay(2, Some(&db.id)), Err(Error::Cursor)));
    assert_eq!(db.replay(3, Some(&db.id))?[0].seq, 4);
    assert!(matches!(
        db.replay(WINDOW + 4, Some(&db.id)),
        Err(Error::Cursor)
    ));
    db.db.execute_batch("PRAGMA user_version=99")?;
    drop(db);
    assert!(matches!(Ledger::open(&path), Err(Error::Schema)));
    assert_eq!(
        Connection::open(path)?.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?,
        99
    );
    Ok(())
}

#[test]
fn upgrade_preserves_old_events_and_protects_missing_identity(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("ledger");
    let legacy = Connection::open(&path)?;
    legacy.execute_batch(SCHEMA)?;
    let AcquireLease { reservation } = acquire("a") else {
        unreachable!()
    };
    let lease = Lease {
        reservation,
        identity: None,
        generation: 1,
        heartbeat: 0,
        state: State::Ambiguous,
        created_at_ms: 1,
        updated_at_ms: 1,
    };
    let payload = serde_json::to_string(&lease)?;
    legacy.execute(
        "INSERT INTO leases VALUES('a','workspace','worker','slot','ambiguous',?)",
        [&payload],
    )?;
    legacy.execute("INSERT INTO events(payload) VALUES(?)", [payload])?;
    drop(legacy);
    let mut db = Ledger::open(&path)?;
    assert_eq!(db.replay(0, Some(&db.id))?[0].lease, lease);
    assert_eq!(db.claim("one")?.generation, 1);
    assert_eq!(
        apply(
            &mut db,
            1,
            ReconcileLeases { after: None },
            Liveness::Departed
        )?,
        0
    );
    assert_eq!(db.snapshot(None, None)?.leases, [lease]);
    assert_eq!(db.seq()?, 1);
    Ok(())
}

#[test]
fn snapshot_and_empty_replay_pin_their_wal_boundary(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    use std::sync::Barrier;
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("wal");
    let reader = Ledger::open(&path)?;
    let mut writer = Ledger::open(&path)?;
    writer.claim("one")?;
    // Each barrier pair is scoped to one call so a failing assertion between
    // the two observations cannot leave the writer blocked on the next test.
    let mut commit = |op| {
        let barrier = Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                barrier.wait();
                let result = apply(&mut writer, 1, op, Liveness::Active);
                barrier.wait();
                assert_eq!(result.expect("concurrent commit"), 1);
            });
            barrier.wait();
            barrier.wait();
        });
    };
    let before = reader.read_snapshot(None, None, || commit(acquire("a")))?;
    assert!(before.leases.is_empty());
    assert_eq!((before.seq, before.active), (0, 0));
    assert_eq!(
        reader.replay(before.seq, Some(&before.ledger_id))?[0].seq,
        1
    );
    let snapshot = reader.snapshot(None, None)?;
    assert_eq!(
        (snapshot.leases.len(), snapshot.active, snapshot.seq),
        (1, 1, 1)
    );
    assert!(reader
        .read_batch(1, Some(&reader.id), || commit(RenewLease {
            id: "a".into(),
            heartbeat: 1
        }))?
        .is_empty());
    assert_eq!(reader.replay(1, Some(&reader.id))?[0].seq, 2);
    Ok(())
}

#[test]
fn recreated_database_rejects_old_fence_and_resume(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("ledger");
    let mut db = Ledger::open(&path)?;
    db.claim("one")?;
    apply(&mut db, 1, acquire("a"), Liveness::Active)?;
    let old = fence(&db, 1);
    drop(db);
    std::fs::rename(&path, path.with_extension("previous"))?;
    let mut db = Ledger::open(&path)?;
    assert_eq!(db.claim("one")?.generation, 1);
    assert_eq!(db.claim("one")?.generation, 1);
    apply(&mut db, 1, acquire("a"), Liveness::Active)?;
    for op in [
        acquire("a"),
        RenewLease {
            id: "a".into(),
            heartbeat: 99,
        },
        ReleaseLease { id: "a".into() },
        ReconcileLeases { after: None },
    ] {
        assert!(matches!(db.mutate(&old, op, 1), Err(Error::LedgerChanged)));
    }
    assert!(matches!(
        db.checkpoint(&old, 1, true),
        Err(Error::LedgerChanged)
    ));
    assert!(matches!(
        db.replay(1, Some(&old.ledger_id)),
        Err(Error::LedgerChanged)
    ));
    assert!(matches!(db.replay(1, None), Err(Error::Cursor)));
    assert_eq!(db.claim("one")?.cursor, 0);
    assert_eq!(db.snapshot(None, None)?.leases[0].heartbeat, 0);
    Ok(())
}

#[test]
fn checkpoint_is_monotonic_fenced_and_gap_survives_restart(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("ledger");
    let mut old = Ledger::open(&path)?;
    old.claim("one")?;
    apply(&mut old, 1, acquire("a"), Liveness::Active)?;
    let mut new = Ledger::open(&path)?;
    new.claim("two")?;
    new.checkpoint(&fence(&new, 2), 1, true)?;
    assert!(matches!(
        old.checkpoint(&fence(&old, 1), 0, false),
        Err(Error::Stale)
    ));
    assert!(matches!(
        new.checkpoint(&fence(&new, 2), 0, false),
        Err(Error::Cursor)
    ));
    assert!(matches!(
        new.checkpoint(&fence(&new, 2), 2, false),
        Err(Error::Cursor)
    ));
    drop(old);
    drop(new);
    let claim = Ledger::open(&path)?.claim("three")?;
    assert_eq!((claim.cursor, claim.resynced), (1, true));
    Ok(())
}

#[test]
fn large_history_is_counted_without_loading_payloads(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let mut db = Ledger::open(&root.path().canonicalize()?.join("ledger"))?;
    db.claim("one")?;
    apply(&mut db, 1, acquire("a"), Liveness::Active)?;
    // Non-lease JSON makes an accidental full payload scan fail.
    db.db.execute_batch("WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<10000)
       INSERT INTO leases SELECT n,'r','worker',n,CASE n%2 WHEN 0 THEN 'departed' ELSE 'ambiguous' END,'{}' FROM numbers;")?;
    let page = db.snapshot(Some(&["a".into()]), None)?;
    assert_eq!(
        (
            page.active,
            page.departed,
            page.ambiguous,
            page.leases.len()
        ),
        (1, 5000, 5000, 1)
    );
    assert_eq!(
        apply(
            &mut db,
            1,
            ReconcileLeases { after: None },
            Liveness::Departed
        )?,
        1
    );
    let summary = db.snapshot(Some(&[]), None)?;
    assert_eq!(
        (summary.active, summary.departed, summary.ambiguous),
        (0, 5001, 5000)
    );
    Ok(())
}

#[test]
fn reconciliation_pages_release_the_writer_and_recheck_ownership(
) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = tempfile::tempdir()?;
    let path = root.path().canonicalize()?.join("ledger");
    let mut db = Ledger::open(&path)?;
    db.claim("one")?;
    apply(&mut db, 1, acquire("a"), Liveness::Active)?;
    db.db.execute_batch(
        "WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<150)
        INSERT INTO leases SELECT printf('b%03d',n),'workspace','worker',n,'active',
        json_set(payload,'$.reservation.id',printf('b%03d',n),'$.reservation.slot',CAST(n AS TEXT))
        FROM numbers,leases WHERE id='a';",
    )?;
    let receipt = db.apply(
        &fence(&db, 1),
        ReconcileLeases { after: None },
        42,
        |_| Present(ID),
        |_| Liveness::Departed,
    )?;
    assert_eq!(receipt.changed, 128);
    let after = receipt.next;
    assert!(after.is_some());
    let mut second = Ledger::open(&path)?;
    second.claim("two")?;
    assert!(matches!(
        db.mutate(
            &fence(&db, 1),
            ReconcileLeases {
                after: after.clone()
            },
            43
        ),
        Err(Error::Stale)
    ));
    assert_eq!(
        apply(
            &mut second,
            2,
            ReconcileLeases { after },
            Liveness::Departed
        )?,
        23
    );
    assert_eq!(second.snapshot(Some(&[]), None)?.departed, 151);
    Ok(())
}
