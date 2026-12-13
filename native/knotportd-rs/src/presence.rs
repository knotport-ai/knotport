use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const SUBJECT_LIMIT: usize = 2_048;
const ACTIVITY_LIMIT: usize = 32;
const SUBSCRIPTION_LIMIT: usize = 32;
const BATCH_LIMIT: usize = 64;
pub(crate) const REQUEST_LIMIT: usize = 64 * 1024;
const DEBOUNCE: u64 = 150;
const HOLD: u64 = 300;
const LISTEN_TTL: u64 = 1_200;
const FRAME_INTERVAL: u64 = 200;
const ACK_TIMEOUT: u64 = 30_000;

#[derive(Clone, Debug, Deserialize, Serialize, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub(crate) struct Subject(String);

#[derive(Clone, Debug, Deserialize, Serialize, Eq, Hash, Ord, PartialEq, PartialOrd)]
struct ActivityId(String);

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, Eq, PartialEq, PartialOrd, Ord)]
pub(crate) struct Revision(u64);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Chat,
    Group,
    Watch,
    Search,
    Read,
    Inspect,
    DelegateResearch,
    Respond,
    Edit,
    Command,
    Workflow,
    DelegateWork,
    OtherTool,
    Question,
    Approval,
    OwnerApproval,
}

#[derive(Clone, Copy, Debug, Serialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Lane {
    Listen,
    Research,
    Do,
    WaitForYou,
}

impl Kind {
    fn lane(self) -> Lane {
        match self {
            Self::Chat | Self::Group | Self::Watch => Lane::Listen,
            Self::Search | Self::Read | Self::Inspect | Self::DelegateResearch => Lane::Research,
            Self::Respond
            | Self::Edit
            | Self::Command
            | Self::Workflow
            | Self::DelegateWork
            | Self::OtherTool => Lane::Do,
            Self::Question | Self::Approval | Self::OwnerApproval => Lane::WaitForYou,
        }
    }

    fn transient(self) -> bool {
        matches!(self, Self::Chat | Self::Group)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Source {
    ChatMessage,
    GroupMessage,
    Provider,
    BackgroundTask,
    SubagentResult,
}

#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Activity {
    id: ActivityId,
    kind: Kind,
    source: Source,
    started_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_ref: Option<String>,
}

impl Activity {
    fn valid(&self) -> bool {
        valid_key(&self.id.0)
            && self.started_at_ms <= 9_007_199_254_740_991
            && self.request_ref.as_ref().is_none_or(|reference| {
                self.kind.lane() == Lane::WaitForYou && valid_key(reference)
            })
    }
}

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 128 && key.bytes().all(|byte| byte.is_ascii_graphic())
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Observation {
    Activity {
        activity: Activity,
    },
    Settled {
        id: ActivityId,
        #[serde(default = "default_terminal")]
        terminal: bool,
    },
    SourceReset {
        active: Vec<Activity>,
    },
}

fn default_terminal() -> bool {
    true
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Event {
    sequence: u64,
    payload: Observation,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "op",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Request {
    #[serde(rename = "presence-ingest")]
    Ingest {
        id: u64,
        subject: Subject,
        generation: u64,
        events: Vec<Event>,
    },
    #[serde(rename = "presence-subscribe")]
    Subscribe { id: u64, subjects: Vec<Subject> },
    #[serde(rename = "presence-snapshot")]
    Snapshot { id: u64, subjects: Vec<Subject> },
    #[serde(rename = "presence-ack")]
    Ack {
        id: u64,
        subscription_id: u64,
        epoch: String,
        revision: Revision,
    },
    #[serde(rename = "presence-unsubscribe")]
    Unsubscribe { id: u64, subscription_id: u64 },
}

#[derive(Clone, Copy, Debug)]
enum Error {
    InvalidInput,
    StaleRevision,
    Overloaded,
    UnknownSubscription,
}

impl Error {
    fn code(self) -> &'static str {
        match self {
            Self::InvalidInput => "invalid_input",
            Self::StaleRevision => "stale_revision",
            Self::Overloaded => "overloaded",
            Self::UnknownSubscription => "unknown_subscription",
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Time {
    mono: u64,
    wall: u64,
}

pub(crate) trait Clock {
    fn now(&self) -> Time;
}

pub(crate) struct SystemClock(Instant);

impl Clock for SystemClock {
    fn now(&self) -> Time {
        Time {
            mono: millis(self.0.elapsed()),
            wall: millis(
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default(),
            ),
        }
    }
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

#[derive(Clone, Default)]
struct Session {
    generation: u64,
    sequence: u64,
    updated: u64,
    stale: bool,
    entries: HashMap<ActivityId, Entry>,
    settled: HashMap<ActivityId, u64>,
}

#[derive(Clone)]
struct Entry {
    activity: Activity,
    updated: u64,
    visible_at: u64,
    expires_at: Option<u64>,
    ended: Option<u64>,
}

impl Entry {
    fn new(activity: Activity, time: Time) -> Self {
        let wait = activity.kind.lane() == Lane::WaitForYou;
        Self {
            visible_at: time.mono + if wait { 0 } else { DEBOUNCE },
            expires_at: activity.kind.transient().then_some(time.mono + LISTEN_TTL),
            updated: time.wall,
            activity,
            ended: None,
        }
    }

    fn deadline(&self, now: u64) -> Option<u64> {
        if self.visible_at > now {
            Some(self.visible_at)
        } else {
            self.expires_at
        }
    }
}

impl Session {
    fn apply(&mut self, payload: Observation, time: Time) -> Result<(), Error> {
        match payload {
            Observation::Activity { activity } => {
                if !activity.valid() {
                    return Err(Error::InvalidInput);
                }
                if self.settled.contains_key(&activity.id) {
                    return Ok(());
                }
                if let Some(current) = self.entries.get_mut(&activity.id) {
                    if current.ended.is_some() {
                        *current = Entry::new(activity, time);
                        self.updated = time.wall;
                    } else if current.activity != activity {
                        current.activity = activity;
                        current.updated = time.wall;
                        self.updated = time.wall;
                    }
                } else {
                    if self.entries.len() == ACTIVITY_LIMIT {
                        let oldest = self
                            .entries
                            .values()
                            .filter(|entry| entry.ended.is_some())
                            .min_by_key(|entry| (entry.ended, &entry.activity.id))
                            .map(|entry| entry.activity.id.clone())
                            .ok_or(Error::Overloaded)?;
                        self.entries.remove(&oldest);
                    }
                    self.entries
                        .insert(activity.id.clone(), Entry::new(activity, time));
                    self.updated = time.wall;
                }
            }
            Observation::Settled { id, terminal } => {
                if !valid_key(&id.0) {
                    return Err(Error::InvalidInput);
                }
                if terminal {
                    if self.settled.len() == ACTIVITY_LIMIT && !self.settled.contains_key(&id) {
                        if let Some(oldest) = self
                            .settled
                            .iter()
                            .min_by_key(|(id, at)| (**at, *id))
                            .map(|(id, _)| id.clone())
                        {
                            self.settled.remove(&oldest);
                        }
                    }
                    self.settled.insert(id.clone(), time.mono);
                }
                if let Some(entry) = self.entries.get_mut(&id) {
                    if entry.ended.is_none() {
                        entry.ended = Some(time.wall);
                        entry.updated = time.wall;
                        entry.expires_at = Some(
                            if entry.visible_at > time.mono
                                || entry.activity.kind.lane() == Lane::WaitForYou
                            {
                                time.mono
                            } else {
                                time.mono + HOLD
                            },
                        );
                        self.updated = time.wall;
                    }
                }
            }
            Observation::SourceReset { active } => {
                if active.len() > ACTIVITY_LIMIT || active.iter().any(|activity| !activity.valid())
                {
                    return Err(Error::InvalidInput);
                }
                self.entries.clear();
                self.settled.clear();
                for activity in active {
                    let id = activity.id.clone();
                    let mut entry = Entry::new(activity, time);
                    entry.visible_at = time.mono;
                    if self.entries.insert(id, entry).is_some() {
                        return Err(Error::InvalidInput);
                    }
                }
                self.stale = false;
                self.updated = time.wall;
            }
        }
        Ok(())
    }

    fn snapshot(&self, subject: &Subject, now: u64) -> Snapshot {
        let lanes = [Lane::Listen, Lane::Research, Lane::Do, Lane::WaitForYou]
            .into_iter()
            .filter_map(|kind| {
                let mut activities: Vec<_> = self
                    .entries
                    .values()
                    .filter(|entry| {
                        entry.visible_at <= now
                            && entry.expires_at.is_none_or(|end| end > now)
                            && entry.activity.kind.lane() == kind
                    })
                    .map(Entry::view)
                    .collect();
                activities.sort_unstable_by(|a, b| {
                    (b.salience.score, b.updated_at_ms)
                        .cmp(&(a.salience.score, a.updated_at_ms))
                        .then_with(|| a.activity.id.cmp(&b.activity.id))
                });
                (!activities.is_empty()).then_some(LaneView { kind, activities })
            })
            .collect();
        Snapshot {
            subject: subject.clone(),
            availability: if self.stale {
                Availability::Stale
            } else {
                Availability::Live
            },
            updated_at_ms: self.updated,
            lanes,
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct ActivityView {
    #[serde(flatten)]
    activity: Activity,
    updated_at_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at_ms: Option<u64>,
    salience: Salience,
}

impl Entry {
    fn view(&self) -> ActivityView {
        ActivityView {
            activity: self.activity.clone(),
            updated_at_ms: self.updated,
            ended_at_ms: self.ended,
            salience: match self.activity.kind.lane() {
                Lane::Listen if self.activity.kind.transient() => Salience {
                    score: 100,
                    reason: Reason::DirectAddress,
                },
                Lane::WaitForYou => Salience {
                    score: 90,
                    reason: Reason::ObservedActivity,
                },
                _ => Salience {
                    score: 50,
                    reason: Reason::ObservedActivity,
                },
            },
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Reason {
    DirectAddress,
    ObservedActivity,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
struct Salience {
    score: u8,
    reason: Reason,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Availability {
    Live,
    Stale,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
struct LaneView {
    kind: Lane,
    activities: Vec<ActivityView>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    subject: Subject,
    availability: Availability,
    updated_at_ms: u64,
    lanes: Vec<LaneView>,
}

struct Subscription {
    subjects: Vec<Subject>,
    baseline: Vec<Snapshot>,
    revision: Revision,
    credit: bool,
    sent: u64,
    dirty: bool,
}

pub(crate) struct Presence<C = SystemClock> {
    clock: C,
    epoch: String,
    sessions: HashMap<Subject, Session>,
    subscriptions: HashMap<u64, Subscription>,
    deadlines: BTreeSet<(u64, Subject)>,
    session_deadlines: HashMap<Subject, u64>,
    next_subscription: u64,
    revision: Revision,
}

impl Presence<SystemClock> {
    pub(crate) fn start() -> Self {
        let clock = SystemClock(Instant::now());
        let epoch = format!("{}-{}", std::process::id(), clock.now().wall);
        Self::new(clock, epoch)
    }
}

impl<C: Clock> Presence<C> {
    fn new(clock: C, epoch: String) -> Self {
        Self {
            clock,
            epoch,
            sessions: HashMap::new(),
            subscriptions: HashMap::new(),
            deadlines: BTreeSet::new(),
            session_deadlines: HashMap::new(),
            next_subscription: 1,
            revision: Revision::default(),
        }
    }

    pub(crate) fn handle(&mut self, request: Request) -> Value {
        self.expire(self.clock.now());
        let (id, result) = match request {
            Request::Ingest {
                id,
                subject,
                generation,
                events,
            } => (id, self.ingest(subject, generation, events)),
            Request::Subscribe { id, subjects } => (id, self.subscribe(subjects)),
            Request::Snapshot { id, subjects } => (
                id,
                validate_subjects(&subjects).map(|()| {
                    self.full(
                        &self.snapshots(&subjects, self.clock.now().mono),
                        self.revision,
                    )
                }),
            ),
            Request::Ack {
                id,
                subscription_id,
                epoch,
                revision,
            } => (id, self.ack(subscription_id, &epoch, revision)),
            Request::Unsubscribe {
                id,
                subscription_id,
            } => {
                self.subscriptions.remove(&subscription_id);
                (id, Ok(json!({"closed": true})))
            }
        };
        match result {
            Ok(value) => json!({"id": id, "ok": true, "result": value}),
            Err(error) => {
                json!({"id": id, "ok": false, "error": error.code(), "errorCode": error.code()})
            }
        }
    }

    fn ingest(
        &mut self,
        subject: Subject,
        generation: u64,
        events: Vec<Event>,
    ) -> Result<Value, Error> {
        if !valid_key(&subject.0)
            || generation == 0
            || events.is_empty()
            || events.len() > BATCH_LIMIT
            || events
                .iter()
                .any(|event| event.sequence == 0 || event.sequence > 9_007_199_254_740_991)
        {
            return Err(Error::InvalidInput);
        }
        let time = self.clock.now();
        let mut session = self.sessions.get(&subject).cloned().unwrap_or_default();
        if generation < session.generation {
            return Err(Error::StaleRevision);
        }
        let replacing = generation != session.generation;
        if replacing && !matches!(&events[0].payload, Observation::SourceReset { .. }) {
            return Ok(json!({"acceptedThrough": 0, "resyncRequired": true}));
        }
        if replacing {
            session = Session {
                generation,
                ..Session::default()
            };
        }
        let accepted_at_start = session.sequence;
        let mut changed = replacing;
        for event in events {
            if event.sequence <= session.sequence {
                continue;
            }
            let reset = matches!(&event.payload, Observation::SourceReset { .. });
            if !reset && (session.stale || event.sequence != session.sequence + 1) {
                if let Some(old) = self.sessions.get_mut(&subject) {
                    old.stale = true;
                    self.mark_changed(&subject);
                }
                return Ok(json!({"acceptedThrough": accepted_at_start, "resyncRequired": true}));
            }
            changed |= !matches!(&event.payload, Observation::Activity { activity }
                if session.entries.get(&activity.id).is_some_and(|entry| entry.activity == *activity));
            session.apply(event.payload, time)?;
            session.sequence = event.sequence;
        }
        if !self.sessions.contains_key(&subject) && self.sessions.len() == SUBJECT_LIMIT {
            let evict = self
                .sessions
                .iter()
                .filter(|(key, row)| {
                    row.entries.is_empty()
                        && !self
                            .subscriptions
                            .values()
                            .any(|sub| sub.subjects.contains(key))
                })
                .min_by_key(|(key, row)| (row.updated, *key))
                .map(|(key, _)| key.clone())
                .ok_or(Error::Overloaded)?;
            self.sessions.remove(&evict);
            self.schedule(&evict, time.mono);
        }
        let sequence = session.sequence;
        self.sessions.insert(subject.clone(), session);
        if changed {
            self.mark_changed(&subject);
        }
        self.schedule(&subject, time.mono);
        Ok(json!({"acceptedThrough": sequence, "resyncRequired": false}))
    }

    fn subscribe(&mut self, subjects: Vec<Subject>) -> Result<Value, Error> {
        validate_subjects(&subjects)?;
        if self.subscriptions.len() == SUBSCRIPTION_LIMIT {
            return Err(Error::Overloaded);
        }
        let now = self.clock.now().mono;
        let baseline = self.snapshots(&subjects, now);
        let id = self.next_subscription;
        self.next_subscription += 1;
        let full = self.full(&baseline, self.revision);
        self.subscriptions.insert(
            id,
            Subscription {
                subjects,
                baseline,
                revision: self.revision,
                credit: false,
                sent: now,
                dirty: false,
            },
        );
        Ok(json!({"subscriptionId": id, "frame": full}))
    }

    fn ack(&mut self, id: u64, epoch: &str, revision: Revision) -> Result<Value, Error> {
        if epoch != self.epoch {
            return Err(Error::StaleRevision);
        }
        let sub = self
            .subscriptions
            .get_mut(&id)
            .ok_or(Error::UnknownSubscription)?;
        if revision > sub.revision {
            return Err(Error::InvalidInput);
        }
        if revision == sub.revision {
            sub.credit = true;
        }
        Ok(json!({"acknowledgedRevision": revision}))
    }

    fn snapshots(&self, subjects: &[Subject], now: u64) -> Vec<Snapshot> {
        let empty = Session::default();
        subjects
            .iter()
            .map(|subject| {
                self.sessions
                    .get(subject)
                    .unwrap_or(&empty)
                    .snapshot(subject, now)
            })
            .collect()
    }

    fn full(&self, subjects: &[Snapshot], revision: Revision) -> Value {
        json!({"kind": "full", "epoch": self.epoch, "revision": revision, "subjects": subjects})
    }

    fn mark_changed(&mut self, subject: &Subject) {
        self.revision.0 += 1;
        for sub in self
            .subscriptions
            .values_mut()
            .filter(|sub| sub.subjects.contains(subject))
        {
            sub.dirty = true;
        }
    }

    fn schedule(&mut self, subject: &Subject, now: u64) {
        if let Some(old) = self.session_deadlines.remove(subject) {
            self.deadlines.remove(&(old, subject.clone()));
        }
        if let Some(next) = self.sessions.get(subject).and_then(|session| {
            session
                .entries
                .values()
                .filter_map(|entry| entry.deadline(now))
                .min()
        }) {
            self.deadlines.insert((next, subject.clone()));
            self.session_deadlines.insert(subject.clone(), next);
        }
    }

    fn expire(&mut self, time: Time) {
        while self
            .deadlines
            .first()
            .is_some_and(|(at, _)| *at <= time.mono)
        {
            let Some((_, subject)) = self.deadlines.pop_first() else {
                break;
            };
            if let Some(session) = self.sessions.get_mut(&subject) {
                session
                    .entries
                    .retain(|_, entry| entry.expires_at.is_none_or(|end| end > time.mono));
                self.mark_changed(&subject);
            }
            self.schedule(&subject, time.mono);
        }
        self.subscriptions
            .retain(|_, sub| sub.credit || time.mono.saturating_sub(sub.sent) < ACK_TIMEOUT);
    }

    pub(crate) fn next_wake(&self) -> Option<Duration> {
        let time = self.clock.now();
        self.deadlines
            .first()
            .map(|(at, _)| *at)
            .into_iter()
            .chain(self.subscriptions.values().filter_map(|sub| {
                if !sub.credit {
                    Some(sub.sent + ACK_TIMEOUT)
                } else if sub.dirty {
                    Some((sub.sent + FRAME_INTERVAL).max(time.mono + 10))
                } else {
                    None
                }
            }))
            .min()
            .map(|at| Duration::from_millis(at.saturating_sub(time.mono)))
    }

    pub(crate) fn publish(&mut self, mut send: impl FnMut(Value) -> bool) {
        let time = self.clock.now();
        self.expire(time);
        let ready: Vec<_> = self
            .subscriptions
            .iter()
            .filter(|(_, sub)| {
                sub.credit && sub.dirty && time.mono.saturating_sub(sub.sent) >= FRAME_INTERVAL
            })
            .map(|(&id, _)| id)
            .collect();
        for id in ready {
            let Some(sub) = self.subscriptions.get(&id) else {
                continue;
            };
            let snapshots = self.snapshots(&sub.subjects, time.mono);
            let upsert: Vec<_> = snapshots
                .iter()
                .zip(&sub.baseline)
                .filter_map(|(new, old)| (new != old).then_some(new))
                .collect();
            if !upsert.is_empty()
                && !send(
                    json!({"event": "presence.update", "subscriptionId": id, "frame": {
                        "kind": "delta", "epoch": self.epoch, "baseRevision": sub.revision,
                        "revision": self.revision, "upsert": upsert, "remove": []
                    }}),
                )
            {
                break;
            }
            if let Some(sub) = self.subscriptions.get_mut(&id) {
                sub.dirty = false;
                if !upsert.is_empty() {
                    sub.baseline = snapshots;
                    sub.sent = time.mono;
                    sub.revision = self.revision;
                    sub.credit = false;
                }
            }
        }
    }
}

fn validate_subjects(subjects: &[Subject]) -> Result<(), Error> {
    if subjects.is_empty()
        || subjects.len() > ACTIVITY_LIMIT
        || subjects.iter().any(|subject| !valid_key(&subject.0))
        || subjects.iter().collect::<BTreeSet<_>>().len() != subjects.len()
    {
        return Err(Error::InvalidInput);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[derive(Default)]
    struct FakeClock(Cell<u64>);

    impl Clock for FakeClock {
        fn now(&self) -> Time {
            Time {
                mono: self.0.get(),
                wall: 1000 + self.0.get(),
            }
        }
    }

    fn request(presence: &mut Presence<FakeClock>, value: Value) -> Value {
        presence.handle(serde_json::from_value(value).unwrap())
    }

    fn ingest(presence: &mut Presence<FakeClock>, events: Value) -> Value {
        request(
            presence,
            json!({"id": 1, "op": "presence-ingest", "subject": "session", "generation": 1, "events": events}),
        )
    }

    fn snapshot(presence: &mut Presence<FakeClock>) -> Value {
        request(
            presence,
            json!({"id": 2, "op": "presence-snapshot", "subjects": ["session"]}),
        )["result"]["subjects"][0]
            .clone()
    }

    fn activity(sequence: u64, id: &str, kind: &str) -> Value {
        json!({"sequence": sequence, "payload": {"kind": "activity", "activity": {"id": id, "kind": kind, "source": "provider", "startedAtMs": 1000}}})
    }

    fn reset(presence: &mut Presence<FakeClock>) {
        assert_eq!(
            ingest(
                presence,
                json!([{"sequence": 1, "payload": {"kind": "source_reset", "active": []}}])
            )["ok"],
            true
        );
    }

    #[test]
    fn human_wait_is_immediate_and_settled_activity_stays_settled_after_expiry() {
        let mut presence = Presence::new(FakeClock::default(), "test".into());
        reset(&mut presence);
        ingest(
            &mut presence,
            json!([
                activity(2, "read", "read"),
                activity(3, "approve", "approval"),
                activity(4, "run", "command")
            ]),
        );
        assert_eq!(snapshot(&mut presence)["lanes"][0]["kind"], "wait_for_you");
        presence.clock.0.set(150);
        assert_eq!(
            snapshot(&mut presence)["lanes"].as_array().unwrap().len(),
            3
        );
        ingest(
            &mut presence,
            json!([{"sequence": 5, "payload": {"kind": "settled", "id": "read"}}]),
        );
        presence.clock.0.set(451);
        ingest(&mut presence, json!([activity(6, "read", "read")]));
        presence.clock.0.set(751);
        let view = snapshot(&mut presence);
        assert_eq!(view["lanes"][0]["kind"], "do");
        assert_eq!(view["lanes"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn incomplete_batch_cannot_change_the_roster_until_reset() {
        let mut presence = Presence::new(FakeClock::default(), "test".into());
        reset(&mut presence);
        let result = ingest(
            &mut presence,
            json!([
                activity(2, "read", "read"),
                activity(4, "approve", "approval")
            ]),
        );
        assert_eq!(
            result["result"],
            json!({"acceptedThrough": 1, "resyncRequired": true})
        );
        presence.clock.0.set(200);
        assert_eq!(snapshot(&mut presence)["availability"], "stale");
        assert_eq!(snapshot(&mut presence)["lanes"], json!([]));
        ingest(
            &mut presence,
            json!([{"sequence": 5, "payload": {"kind": "source_reset", "active": []}}]),
        );
        assert_eq!(snapshot(&mut presence)["availability"], "live");
    }

    #[test]
    fn blocked_subscriber_receives_one_coalesced_delta_from_its_acknowledged_revision() {
        let mut presence = Presence::new(FakeClock::default(), "test".into());
        reset(&mut presence);
        let opened = request(
            &mut presence,
            json!({"id": 3, "op": "presence-subscribe", "subjects": ["session"]}),
        );
        let initial = &opened["result"]["frame"]["revision"];
        ingest(
            &mut presence,
            json!([activity(2, "read", "read"), activity(3, "edit", "edit")]),
        );
        presence.clock.0.set(199);
        presence.publish(|_| panic!("uncredited subscriber received a frame"));
        request(
            &mut presence,
            json!({"id": 4, "op": "presence-ack", "subscriptionId": 1, "epoch": "test", "revision": initial}),
        );
        presence.publish(|_| panic!("rate limit did not hold"));
        presence.clock.0.set(200);
        let mut observed = vec![];
        presence.publish(|frame| {
            observed.push(frame);
            true
        });
        assert_eq!(observed.len(), 1);
        assert_eq!(&observed[0]["frame"]["baseRevision"], initial);
        assert_eq!(
            observed[0]["frame"]["upsert"][0]["lanes"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }
}
