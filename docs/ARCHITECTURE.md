# Study Tracker — System Architecture

This architecture defines a **local-first, unidirectional, multi-window macOS study tracker** where a pure-Rust domain engine owns all invariants, SQLite is the single source of truth, and Tauri v2 acts strictly as an IPC bridge, window orchestrator, and macOS integration shell.

Every backlog item belongs to one of three tracks—**projects to make**, **skills to master**, or **topics to study/practice**—and can be staged into a dedicated **Today / Right Now Focus Window** whose ephemeral queue clears on clean app quit, unclean crash recovery, or local calendar day rollover without breaking CLI workflows or hiding active study timers.

---

## 1. Architectural Invariants & System Topology

The application runs as two cooperating OS processes inside a single macOS `.app` bundle, separated by a strict serialization boundary:

* **Rust Core Process (Authoritative):** Hosts the Tauri v2 runtime, Tokio async executor, blocking SQLite worker pool, `study-core` domain logic, multi-window lifecycle manager, and macOS native hooks (menu bar tray, Dock reopen, sleep/wake observer, native Save dialogs, notifications, global shortcuts).
* **WKWebView Renderer Windows (Untrusted View Layer):** Three coordinated windows backed by the same Rust core and explicitly scoped in Tauri v2 capabilities:
  * **Main Workspace Window (`main`):** Full backlog filtered by category (`project`, `skill`, `topic`), item detail, subtopic checklists, and global active-timer header.
  * **Focus Window (`focus`):** A dedicated, distraction-free window displaying only items or subtopics staged for **Right Now** or **Today**, an independent active-timer bar (always visible if a timer is running, even when the queue is empty), and instant subtopic checkoffs.
  * **History Window (`history`):** A dedicated window (opened from Settings or the menu bar tray) displaying recorded study sessions independently of backlog tasks, with logged-time summaries and filtering.

Neither window executes SQL, computes canonical aggregates, caches authoritative state across mutations, or supplies filesystem paths to Rust.

**Non-negotiable invariants:**

1. **Headless Core:** `study-core` has zero dependency on `tauri`, web APIs, or macOS frameworks. Every feature executes from `study-cli` or unit tests without launching a window.
2. **Lock-Atomic Monotonic Ordering:** `Connection`, `revision: u64`, and `last_data_version: i64` live together inside a single `parking_lot::Mutex<DbContext>`. Reads capture `revision` under the same lock as their query; writes increment `revision` strictly after `COMMIT` while still holding the lock, eliminating read/write revision races.
3. **Zero Stale Aggregates:** Effective completion, subtopic counts, session durations, overdue flags, and daily logged totals are derived at read time. No cached completion flags or redundant `duration_secs` columns exist.
4. **Deterministic Time & Timezone:** Domain logic receives UTC instants, local civil dates, and DST-safe local-midnight UTC bounds exclusively through an injected `Clock` trait—never calling system time directly.
5. **Strict Boundary Security:** Untrusted renderer code never passes arbitrary file paths to Rust; exports invoke the native macOS Save dialog from Rust, and both windows operate under explicit Tauri v2 capability ACLs.

---

## 2. Cargo Workspace & Module Boundaries

A Cargo workspace enforces compile-time separation between domain logic and delivery targets:

```text
study-tracker/
├── Cargo.toml                          # Workspace root & shared dependency versions
├── crates/
│   └── study-core/                     # Pure Rust domain + SQLite persistence engine
│       ├── migrations/                 # Embedded forward-only SQL (0001_init.sql, ...)
│       └── src/
│           ├── lib.rs                  # Public API surface
│           ├── clock.rs                # Clock trait (SystemClock + FixedClock + DST rules)
│           ├── error.rs                # CoreError enum (thiserror)
│           ├── domain/                 # ItemCategory, FocusBucket, UtcTimestamp, Patch<T>
│           ├── dto/                    # Read models & typed input patches (serde)
│           ├── db/
│           │   ├── mod.rs              # Connection bootstrap & PRAGMAs
│           │   ├── paths.rs            # Single canonical data/log/backup path resolver
│           │   ├── migrate.rs          # Forward-only runner + RAII ForeignKeyOffGuard
│           │   └── backup.rs           # Non-blocking query_only VACUUM INTO + atomic rename
│           ├── repo/                   # Parameterized queries (items, subtopics, focus, sessions)
│           └── service/                # Use-case orchestration, guards & transactions
└── apps/
    ├── study-cli/                      # Thin CLI over study-core (seed, stage, inspect, backup)
    └── study-desktop/
        ├── src/                        # Frontend UI (Main + Focus window entry points)
        └── src-tauri/
            ├── capabilities/
            │   └── default.json        # Explicit ACLs covering ["main", "focus", "history"]
            └── src/
                ├── main.rs             # Binary entry point
                ├── lib.rs              # Tauri builder, setup hydration, Exit & Reopen hooks
                ├── state.rs            # AppState + Mutex<DbContext> + watch channel
                ├── error.rs            # CoreError -> serializable ApiError adapter
                ├── windows.rs          # Main + Focus hide-on-close, Dock reopen, focus sync
                ├── commands/           # Thin async #[tauri::command] handlers
                ├── events.rs           # Typed event names, payloads & cross-domain dispatch
                └── os/                 # Menu bar tray, NSWorkspace wake observer, shortcuts
```

**Dependency direction (strict DAG):** `study-desktop` and `study-cli` both depend on `study-core`. Inside `study-core`, dependencies flow strictly downward: `service` -> `repo` -> `db` -> `domain` / `error`. `domain` imports nothing from `rusqlite`.

---

## 3. Complete Data Model (SQLite)

The schema separates three orthogonal concerns so backlog structure, ephemeral daily focus, and permanent study logs never corrupt one another:

1. **Backlog Layer:** `study_items` (`project`, `skill`, `topic`) and `subtopics` (ordered checklist children).
2. **Ephemeral Focus Layer:** `focus_queue` (items or individual subtopics staged for `'now'` or `'today'`).
3. **Execution Layer:** `study_sessions` (immutable start/end execution log and crash-safe active timer, decoupled from task deletion via `ON DELETE SET NULL` and saved item/subtopic snapshots).

```sql
-- 1. Backlog Parent Entity (Projects to Make, Skills to Master, Topics to Study/Practice)
CREATE TABLE study_items (
    id                  INTEGER PRIMARY KEY,
    title               TEXT NOT NULL CHECK (length(trim(title)) > 0),
    category            TEXT NOT NULL CHECK (category IN ('project', 'skill', 'topic')),
    priority            INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4), -- 1=low, 2=mid, 3=high, 4=urgent
    deadline            TEXT CHECK (
                            deadline IS NULL
                            OR deadline GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                        ),                                                           -- Civil date: YYYY-MM-DD
    notes               TEXT,
    manual_completed    INTEGER NOT NULL DEFAULT 0 CHECK (manual_completed IN (0, 1)), -- Used ONLY when 0 subtopics exist
    manual_completed_at TEXT CHECK (
                            manual_completed_at IS NULL
                            OR manual_completed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                        ),
    is_archived         INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
    created_at          TEXT NOT NULL CHECK (
                            created_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                        ),
    updated_at          TEXT NOT NULL CHECK (
                            updated_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                        ),
    CHECK (
        (manual_completed = 0 AND manual_completed_at IS NULL)
        OR
        (manual_completed = 1 AND manual_completed_at IS NOT NULL)
    )
);

-- 2. Subtopics (Checklist Children Under a Study Item)
CREATE TABLE subtopics (
    id           INTEGER PRIMARY KEY,
    item_id      INTEGER NOT NULL REFERENCES study_items(id) ON DELETE CASCADE,
    title        TEXT NOT NULL CHECK (length(trim(title)) > 0),
    is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
    completed_at TEXT CHECK (
                     completed_at IS NULL
                     OR completed_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                 ),
    sort_order   INTEGER NOT NULL DEFAULT 0,
    UNIQUE (id, item_id),
    CHECK (
        (is_completed = 0 AND completed_at IS NULL)
        OR
        (is_completed = 1 AND completed_at IS NOT NULL)
    )
);

-- 3. Ephemeral Focus Queue (Backing the "Today / Right Now" Window)
-- Cleared on clean app quit, unclean desktop crash recovery, or local calendar day rollover.
CREATE TABLE focus_queue (
    id            INTEGER PRIMARY KEY,
    selected_date TEXT NOT NULL CHECK (
                      selected_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                  ),                                                               -- Local civil date: YYYY-MM-DD
    item_id       INTEGER NOT NULL REFERENCES study_items(id) ON DELETE CASCADE,
    subtopic_id   INTEGER,                                                         -- NULL = whole item; non-NULL = specific subtopic
    bucket        TEXT NOT NULL DEFAULT 'today' CHECK (bucket IN ('now', 'today')),
    sort_order    INTEGER NOT NULL DEFAULT 0,
    added_at      TEXT NOT NULL CHECK (
                      added_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                  ),
    FOREIGN KEY (subtopic_id, item_id) REFERENCES subtopics(id, item_id) ON DELETE CASCADE
);

-- 4. Study Sessions (Immutable Execution Log & Live Timer State)
-- No stored duration_secs column: duration is strictly derived from (ended_at - started_at) in Rust.
-- Decoupled from task deletion via ON DELETE SET NULL + snapshot columns (migrated in 0002_decouple_sessions.sql).
CREATE TABLE study_sessions (
    id             INTEGER PRIMARY KEY,
    item_id        INTEGER REFERENCES study_items(id) ON DELETE SET NULL,
    item_title     TEXT NOT NULL CHECK (length(trim(item_title)) > 0),
    item_category  TEXT NOT NULL CHECK (item_category IN ('project', 'skill', 'topic')),
    subtopic_id    INTEGER REFERENCES subtopics(id) ON DELETE SET NULL,
    subtopic_title TEXT,
    started_at     TEXT NOT NULL CHECK (
                       started_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                   ),
    ended_at       TEXT CHECK (
                       ended_at IS NULL
                       OR ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                   ),
    notes          TEXT,
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- Integrity Triggers (Enforce immutable subtopic parent and session parent-child ownership)
CREATE TRIGGER trg_subtopics_immutable_parent
BEFORE UPDATE OF item_id ON subtopics
WHEN NEW.item_id != OLD.item_id
BEGIN
    SELECT RAISE(ABORT, 'subtopic cannot be moved to a different study_item');
END;

CREATE TRIGGER trg_sessions_subtopic_match_insert
BEFORE INSERT ON study_sessions
WHEN NEW.subtopic_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'subtopic_id does not belong to item_id')
    WHERE NEW.item_id IS NULL
       OR NOT EXISTS (
           SELECT 1 FROM subtopics WHERE id = NEW.subtopic_id AND item_id = NEW.item_id
       );
END;

CREATE TRIGGER trg_sessions_subtopic_match_update
BEFORE UPDATE OF item_id, subtopic_id ON study_sessions
WHEN NEW.subtopic_id IS NOT NULL AND NEW.item_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'subtopic_id does not belong to item_id')
    WHERE NOT EXISTS (
        SELECT 1 FROM subtopics WHERE id = NEW.subtopic_id AND item_id = NEW.item_id
    );
END;

-- Derived Read View (Correlated subqueries allow SQLite to flatten the outer query
-- and preserve direct index scans on idx_items_list_by_category / idx_items_list_all)
CREATE VIEW v_study_items_effective AS
SELECT
    i.id,
    i.title,
    i.category,
    i.priority,
    i.deadline,
    i.notes,
    i.is_archived,
    i.created_at,
    i.updated_at,
    (SELECT COUNT(*) FROM subtopics s WHERE s.item_id = i.id) AS total_subtopics,
    (SELECT COUNT(*) FROM subtopics s WHERE s.item_id = i.id AND s.is_completed = 1) AS completed_subtopics,
    CASE
        WHEN NOT EXISTS (SELECT 1 FROM subtopics s WHERE s.item_id = i.id)
            THEN i.manual_completed
        WHEN NOT EXISTS (SELECT 1 FROM subtopics s WHERE s.item_id = i.id AND s.is_completed = 0)
            THEN 1
        ELSE 0
    END AS effective_completed,
    CASE
        WHEN NOT EXISTS (SELECT 1 FROM subtopics s WHERE s.item_id = i.id)
            THEN i.manual_completed_at
        WHEN NOT EXISTS (SELECT 1 FROM subtopics s WHERE s.item_id = i.id AND s.is_completed = 0)
            THEN (SELECT MAX(s.completed_at) FROM subtopics s WHERE s.item_id = i.id)
        ELSE NULL
    END AS effective_completed_at
FROM study_items i;

-- Indexes (9 total)
CREATE INDEX idx_items_list_by_category
    ON study_items(is_archived, category, priority DESC, (deadline IS NULL) ASC, deadline ASC, created_at DESC);
CREATE INDEX idx_items_list_all
    ON study_items(is_archived, priority DESC, (deadline IS NULL) ASC, deadline ASC, created_at DESC);

-- Ordered subtopic fetches + covering index for index-only correlated subqueries in v_study_items_effective
CREATE INDEX idx_subtopics_item
    ON subtopics(item_id, sort_order);
CREATE INDEX idx_subtopics_completion
    ON subtopics(item_id, is_completed, completed_at);

CREATE INDEX idx_focus_order
    ON focus_queue(selected_date, bucket, sort_order, added_at);

-- Sargable index for bounded daily-totals queries (ended_at > day_start AND started_at < day_end)
CREATE INDEX idx_sessions_ended_started
    ON study_sessions(ended_at, started_at);
CREATE INDEX idx_sessions_item
    ON study_sessions(item_id, started_at DESC);

-- Prevent duplicate staging of the exact same item or subtopic in the Focus Window
CREATE UNIQUE INDEX idx_focus_unique_target
    ON focus_queue(item_id, COALESCE(subtopic_id, -1));

-- DB-enforced invariant: at most ONE active running study timer
CREATE UNIQUE INDEX idx_single_active_session
    ON study_sessions(ended_at IS NULL)
    WHERE ended_at IS NULL;
```

### Key Modeling Mechanics

* **Strict `GLOB` + Unicode Validation:** SQLite `GLOB` checks enforce exact 24-character UTC timestamps (`YYYY-MM-DDTHH:MM:SS.SSSZ`) and 10-character civil dates (`YYYY-MM-DD`) at the storage boundary. Because SQLite `trim()` only strips ASCII `0x20`, `study-core` validates all titles via Rust's Unicode-aware `.trim().is_empty()` before writing.
* **Index-Friendly Effective View:** Replacing `LEFT JOIN ... GROUP BY` with correlated subqueries backed by `idx_subtopics_completion` lets SQLite scan `study_items` directly in `idx_items_list_by_category` or `idx_items_list_all` order with no temp B-tree sort.
* **No Manual-Completion Resurrection (`0 -> N -> 0`):** `add_subtopic` unconditionally resets `manual_completed = 0, manual_completed_at = NULL` on the parent row inside the same transaction. Deleting all subtopics later leaves the item cleanly incomplete rather than resurrecting a stale manual timestamp.
* **Derived Durations Only:** Dropping `duration_secs` guarantees that per-session durations and cross-midnight clamped daily totals derive from the exact same `[started_at, COALESCE(ended_at, now_utc)]` millisecond bounds in Rust, with zero rounding drift.
* **Mutually Exclusive Whole-Item vs. Subtopic Focus Staging:** Staging a whole item (`subtopic_id = None`) removes any individually staged subtopics for that `item_id`; staging a specific subtopic (`subtopic_id = Some(sid)`) removes any whole-item row for that `item_id`. Multiple distinct subtopics of the same item may coexist, but an item never appears redundantly as both whole-item and subtopic simultaneously.
* **Uniform `updated_at` Policy:** `study_items.updated_at` bumps on all parent edits (`update_item`, `toggle_item_manual`, `archive_item`) and all child subtopic mutations (`add_subtopic`, `toggle_subtopic`, `reorder_subtopics`, `delete_subtopic`). Ephemeral `focus_queue` operations and `study_sessions` logs do not touch `study_items.updated_at`.

---

## 4. Core Domain Types, Migrations & Storage Lifecycle

### Essential Domain Contracts (`study-core/src/domain`)

Non-nullable patch fields use standard `Option<T>` (`None` = unchanged, `Some(v)` = update) so clients cannot represent `"title": null` at the type level. `Patch<T>` is reserved exclusively for nullable columns (`deadline`, `notes`).

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemCategory {
    Project, // Projects to make
    Skill,   // Skills to master
    Topic,   // Topics to study / practice
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FocusBucket {
    Now,   // Working on right now
    Today, // Queued for today
}

/// Three-state patch strictly for NULLABLE columns (omitted vs explicit null vs value).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub enum Patch<T> {
    #[default]
    Unchanged,
    Set(Option<T>), // Some(v) sets value; None clears column to NULL
}

#[derive(Debug, Default, Clone, Deserialize)]
pub struct UpdateItemPatch {
    pub title: Option<String>,
    pub category: Option<ItemCategory>,
    pub priority: Option<u8>,
    #[serde(default, deserialize_with = "deserialize_patch")]
    pub deadline: Patch<NaiveDate>,
    #[serde(default, deserialize_with = "deserialize_patch")]
    pub notes: Patch<String>,
}

pub trait Clock: Send + Sync {
    fn now_utc(&self) -> UtcTimestamp;
    fn local_today(&self) -> NaiveDate;

    /// Returns half-open [day_start_utc, next_day_start_utc) bounds for a local civil date.
    /// DST tie-breaking rule:
    /// - Ambiguous midnight (fall-back): choose `LocalResult::Ambiguous(earliest, _)` -> `earliest`.
    /// - Nonexistent midnight (spring-forward gap): advance to the first valid local instant after the gap.
    fn local_day_utc_bounds(&self, date: NaiveDate) -> (UtcTimestamp, UtcTimestamp);

    fn duration_until_next_local_midnight(&self) -> std::time::Duration;
}
```

### Unified Path Resolution, PRAGMAs, Safe Migrations & Backups

* **Single Canonical Path Resolver (`study-core::db::paths`):** Both `study-desktop` and `study-cli` resolve storage paths through one shared function in `study-core` (honoring `STUDY_TRACKER_DATA_DIR` / `STUDY_TRACKER_DB_PATH` overrides, defaulting to `~/Library/Application Support/com.yourname.studytracker/`).
  * Database: `<data_dir>/study.db` (`-wal`, `-shm` while open)
  * Backups: `<data_dir>/backups/` (auto-created via `fs::create_dir_all`)
  * Crash marker: `<data_dir>/desktop.lock`
* **Startup PRAGMAs (via `conn.execute_batch`):**
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  ```
* **Forward-Only Migration Runner (`db::migrate`):**
  1. Compare `PRAGMA user_version` against `MIGRATIONS.len()`. If pending migrations exist on a non-empty database (`user_version > 0`), resolve an absolute backup path under `<data_dir>/backups/pre-v{target}-{utc_compact}.db`, create the directory, and execute parameterized `VACUUM INTO ?1`.
  2. Disable foreign keys outside any transaction wrapped in an **RAII `Drop` guard** (`ForeignKeyOffGuard`) that executes `PRAGMA foreign_keys = OFF;` on creation and unconditionally restores `PRAGMA foreign_keys = ON;` on `Drop`.
  3. For each pending migration: `BEGIN IMMEDIATE` -> apply migration SQL -> run `PRAGMA foreign_key_check` (roll back and return `Err` if any row is returned) -> set `PRAGMA user_version = N` -> `COMMIT`.
  4. Drop `ForeignKeyOffGuard` to re-enable `PRAGMA foreign_keys = ON`.
* **Non-Blocking Backups & Safe macOS Overwrites (`db::backup`):**
  * Open a short-lived connection with `OpenFlags::SQLITE_OPEN_READ_WRITE` (never `SQLITE_OPEN_READ_ONLY`, which fails on cold WAL databases without `-shm`) and immediately execute `PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;`.
  * Write to a unique sibling temp file in the destination directory (`.study-backup-{pid}-{ts}.tmp`) via `VACUUM INTO ?1` (or JSON dump), then atomically `std::fs::rename` over the destination so macOS "Replace" succeeds cleanly.

---

## 5. Runtime Concurrency, Multi-Window & Ephemeral Focus Lifecycle

### Three-Tier Threading & Lock-Atomic State

| Thread Pool | Responsibility | Blocking Allowed? |
| --- | --- | --- |
| **macOS Main Thread** | Window lifecycle (`main` + `focus` + `history`), WKWebView compositing, AppKit tray, Dock reopen, `NSWorkspace` wake hook, Save dialogs | **Never** |
| **Tokio Async Pool** | IPC command routing, `spawn_blocking`, midnight timer + wake reschedule, tray ticker, event emits | **Never** |
| **Blocking Pool (`spawn_blocking`)** | Acquiring `parking_lot::Mutex<DbContext>`, SQLite transactions, revision capture/bump, DTO assembly | **Yes** |

```rust
pub struct DbContext {
    pub conn: Connection,
    pub revision: u64,          // Strictly read/incremented under the same lock as SQL
    pub last_data_version: i64, // Detects external study-cli writes
}

pub struct AppState {
    pub db: Arc<parking_lot::Mutex<DbContext>>,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub clock: Arc<dyn Clock>,
    pub active_session_tx: watch::Sender<Option<ActiveSessionSnapshot>>,
    pub midnight_wake_tx: Arc<tokio::sync::Notify>, // Signaled on NSWorkspace wake / focus / reopen
}
```

### Startup Hydration, Window Lifecycle & Crash-Safe Focus Clearing

1. **Startup (`setup`):**
   * Run migrations, initialize `DbContext` (`last_data_version` seeded from `PRAGMA data_version`), and **immediately hydrate `active_session_tx`** from `study_sessions WHERE ended_at IS NULL`.
   * **Crash-Recovery Focus Clear (CLI-Compatible):** Check `<data_dir>/desktop.lock`:
     * If `desktop.lock` already exists from a prior unclean exit/crash, run `clear_focus_queue()`.
     * Otherwise, only prune rows where `selected_date != clock.local_today()`, preserving same-day tasks staged via `study-cli`.
     * Write the current PID into `desktop.lock`.
2. **Window Close vs. Dock Reopen vs. App Quit:**
   * `WindowEvent::CloseRequested`: `api.prevent_close()` and `window.hide()`. Staged tasks and active timers remain intact.
   * `RunEvent::Reopen { has_visible_windows: false, .. }`: restore and focus `main`, and trigger rollover/sync check.
   * `RunEvent::Exit`: run `clear_focus_queue()` and delete `desktop.lock`.
3. **Sleep-Proof Midnight Rollover (Zero Idle Polling):**
   * Register an AppKit observer for `NSWorkspaceDidWakeNotification` that signals `midnight_wake_tx.notify_one()`.
   * `WindowEvent::Focused(true)` and `RunEvent::Reopen` also trigger a rollover/sync check.
   * The background midnight task `tokio::select!`s on `sleep(clock.duration_until_next_local_midnight())` and `midnight_wake_tx.notified()`, deleting `selected_date != today`, bumping `ctx.revision`, and emitting `study:focus_changed` when the day advances.
   * `get_focus_queue` is strictly read-only (`WHERE selected_date = ?today`); every `focus_queue` write transaction prunes `selected_date != ?today` first, and `stage_for_focus` refreshes `selected_date = ?today`.

### Session Timing, Cross-Midnight Math & External `study-cli` Sync

* **Pause / Resume:** Pausing calls `stop_session`; resuming calls `start_session` for the same `(item_id, subtopic_id)`.
* **Backward NTP Clock Skew:** On `stop_session`, if `now_utc < started_at`, `ended_at` clamps to `started_at` and `clock_skew_detected: true` is returned and logged.
* **Sargable Cross-Midnight Daily Totals:**
  ```sql
  SELECT id, item_id, subtopic_id, started_at, ended_at
  FROM study_sessions
  WHERE ended_at IS NOT NULL AND ended_at > ?1 AND started_at < ?2
  UNION ALL
  SELECT id, item_id, subtopic_id, started_at, ended_at
  FROM study_sessions
  WHERE ended_at IS NULL AND started_at < ?2;
  ```
  Rust clamps each `[started_at, COALESCE(ended_at, now_utc)]` interval to `Clock::local_day_utc_bounds(date)` and sums exact durations.
* **External `study-cli` Synchronization:** On `WindowEvent::Focused(true)` or `RunEvent::Reopen`, compare `PRAGMA data_version` against `ctx.last_data_version`. If changed, update `ctx.last_data_version`, bump `ctx.revision`, re-query the active session to update `active_session_tx` via `send_if_modified`, and emit `study:backlog_changed`, `study:focus_changed`, and `study:session_changed`.

---

## 6. IPC Command Surface, Capabilities, Event Bus & Error Taxonomy

Every command returning domain data returns `Revisioned<T> { revision: u64, data: T }`; frontends discard any response or event with a `revision` older than their latest applied revision.

### Tauri v2 Capability ACL (`src-tauri/capabilities/default.json`)

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Minimal scoped capabilities for Main, Focus, and History windows",
  "windows": ["main", "focus", "history"],
  "permissions": [
    "core:default",
    "core:event:default",
    "core:window:allow-show",
    "core:window:allow-hide",
    "core:window:allow-set-focus",
    "notification:default"
  ]
}
```

### Command Surface (27 Commands)

| Domain | Command | Key Inputs | Return DTO | Transaction, Guards & Side Effects |
| --- | --- | --- | --- | --- |
| **Backlog** | `list_items` | `ItemFilter`, `ItemSort` | `Revisioned<Vec<StudyItemSummary>>` | Pure read from `v_study_items_effective` via expression index |
| **Backlog** | `get_item_detail` | `item_id` | `Revisioned<StudyItemDetail>` | Effective summary + ordered `Vec<Subtopic>` + recent sessions |
| **Backlog** | `create_item` | `title`, `category`, `priority`, `deadline?`, `notes?`, `initial_subtopics` | `Revisioned<StudyItemSummary>` | Unicode-trim validates titles; inserts parent + subtopics atomically |
| **Backlog** | `update_item` | `item_id`, `UpdateItemPatch` | `Revisioned<StudyItemSummary>` | `Option<T>` for non-nulls, `Patch<T>` for nullables; bumps `updated_at`; refreshes tray if active |
| **Backlog** | `toggle_item_manual` | `item_id`, `completed`, `auto_archive?` | `Revisioned<StudyItemSummary>` | Allowed only when `total_subtopics == 0` (else `CONFLICT`); when `completed && auto_archive`, stops any active timer on the item, clears `focus_queue`, and archives in the same transaction |
| **Backlog** | `archive_item` | `item_id`, `archived` | `Revisioned<StudyItemSummary>` | Returns `CONFLICT` if item has an active session; removes from `focus_queue` when archiving; bumps `updated_at` |
| **Backlog** | `archive_completed_tasks` | *(none)* | `Revisioned<ArchiveCompletedResult>` | Single transaction batch-archiving all unarchived items with `effective_completed = 1`, clearing their `focus_queue` rows and stopping any active timer on them |
| **Backlog** | `delete_item` | `item_id` | `Revisioned<()>` | Hard deletes item (blocked with `CONFLICT` only if a timer is currently active on it); preserves `study_sessions` history independently (`item_id = NULL` with snapshot metadata) |
| **Subtopics** | `add_subtopic` | `item_id`, `title` | `Revisioned<StudyItemSummary>` | Appends at `MAX(sort_order) + 1`, resets `manual_completed = 0, manual_completed_at = NULL`, bumps parent `updated_at` |
| **Subtopics** | `toggle_subtopic` | `subtopic_id`, `completed`, `auto_archive?` | `Revisioned<StudyItemSummary>` | Updates `is_completed` + `completed_at`, bumps parent `updated_at`; when `completed && auto_archive` completes the parent item, stops any active timer on the parent, clears `focus_queue`, and archives in the same transaction |
| **Subtopics** | `reorder_subtopics` | `item_id`, `ordered_ids` | `Revisioned<Vec<Subtopic>>` | Validates exact set equality and no duplicates; updates `sort_order` + parent `updated_at` |
| **Subtopics** | `delete_subtopic` | `subtopic_id` | `Revisioned<StudyItemSummary>` | Deletes subtopic (nulls `sessions.subtopic_id`, cascades `focus_queue`), bumps parent `updated_at`, refreshes tray if active |
| **Focus** | `get_focus_queue` | *(none)* | `Revisioned<FocusQueueView>` | Pure read filtering `selected_date = today` + live completion + active session + clamped daily seconds |
| **Focus** | `stage_for_focus` | `item_id`, `subtopic_id?`, `bucket`, `open_window` | `Revisioned<FocusQueueView>` | Prunes stale dates; rejects archived items (`CONFLICT`); enforces whole-item/subtopic mutual exclusion; upserts with `selected_date = today` and `MAX(sort_order) + 1` in target bucket; opens `focus` window |
| **Focus** | `set_focus_bucket` | `focus_id`, `bucket` | `Revisioned<FocusQueueView>` | Prunes stale dates; moves row to target bucket at `MAX(sort_order) + 1` |
| **Focus** | `reorder_focus_queue` | `bucket`, `ordered_ids` | `Revisioned<FocusQueueView>` | Prunes stale dates; validates exact set equality within `bucket`; updates `sort_order` |
| **Focus** | `remove_from_focus` | `focus_id` | `Revisioned<FocusQueueView>` | Prunes stale dates; removes row from `focus_queue` (backlog untouched) |
| **Focus** | `clear_focus_queue` | *(none)* | `Revisioned<()>` | Empties `focus_queue` (never stops an active timer) |
| **Focus** | `toggle_focus_window` | *(none)* | `bool` | Shows/focuses or hides `focus` window |
| **Sessions** | `get_active_session` | *(none)* | `Revisioned<Option<ActiveSessionDto>>` | Pure read of `ended_at IS NULL` row (with item/subtopic titles) |
| **Sessions** | `start_session` | `item_id`, `subtopic_id?` | `Revisioned<ActiveSessionDto>` | Rejects archived items or existing active timer (`CONFLICT`); inserts open row; updates `active_session_tx` |
| **Sessions** | `stop_session` | `session_id`, `notes?` | `Revisioned<StopSessionResult>` | Requires `WHERE id = ?1 AND ended_at IS NULL` (else `CONFLICT`); clamps `ended_at >= started_at`; sets `active_session_tx = None` |
| **Sessions** | `trim_active_session` | `session_id`, `ended_at`, `notes?` | `Revisioned<StudySessionDto>` | Requires `ended_at IS NULL` (`CONFLICT`); validates `started_at <= ended_at <= clock.now_utc()` (`VALIDATION`); closes row; sets `active_session_tx = None` |
| **Sessions** | `discard_active_session` | `session_id` | `Revisioned<()>` | Executes `DELETE FROM study_sessions WHERE id = ?1 AND ended_at IS NULL` (returns `CONFLICT` if already closed); sets `active_session_tx = None` |
| **Sessions** | `list_session_history` | `HistoryFilter` | `Revisioned<StudyHistoryView>` | Pure read of recorded study sessions (newest-first) + derived durations + total/today logged seconds |
| **Sessions** | `toggle_history_window` | *(none)* | `bool` | Shows/focuses or hides `history` window |
| **System** | `export_backup` | `format` (`sqlite \| json`) | `Option<BackupReport>` | Opens native macOS Save dialog from Rust; writes via `query_only` `VACUUM INTO ?1` (or JSON) to sibling temp file + atomic `rename` |

### Event Bus & Cross-Domain Synchronization Matrix

* `study:backlog_changed` — `{ revision, item_id }`
* `study:focus_changed` — `{ revision, selected_date }`
* `study:session_changed` — `{ revision, active_session: Option<ActiveSessionDto> }`

| Mutation | Events Emitted | `active_session_tx` Refresh? |
| --- | --- | --- |
| `create_item`, `add_subtopic`, `reorder_subtopics` | `backlog_changed` (+ `focus_changed` if item is staged) | No |
| `update_item` | `backlog_changed` (+ `focus_changed` if staged; + `session_changed` if active) | **Yes**, if item is active |
| `toggle_item_manual`, `toggle_subtopic` | `backlog_changed` (+ `focus_changed` if staged/auto-archived; + `session_changed` if active timer stopped) | **Yes**, if auto-archived with active timer |
| `archive_item` | `backlog_changed`, `focus_changed` | No (blocked while active) |
| `archive_completed_tasks` | `backlog_changed` (+ `focus_changed` if any staged; + `session_changed` if active timer stopped) | **Yes**, if an active timer was stopped |
| `delete_item` | `backlog_changed`, `focus_changed` | No (blocked while active) |
| `delete_subtopic` | `backlog_changed` (+ `focus_changed` if cascaded; + `session_changed` if active subtopic was nulled) | **Yes**, if active session referenced deleted subtopic |
| `stage_for_focus`, `set_focus_bucket`, `reorder_focus_queue`, `remove_from_focus`, `clear_focus_queue`, midnight rollover | `focus_changed` | No |
| `start_session`, `stop_session`, `trim_active_session`, `discard_active_session` | `session_changed` (+ `focus_changed` for today's total) | **Yes** |
| External `study-cli` write (`PRAGMA data_version` delta) | `backlog_changed`, `focus_changed`, `session_changed` | **Yes** (`send_if_modified`) |

### Error Taxonomy

```rust
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("validation failed on '{field}': {message}")]
    Validation { field: &'static str, message: String },

    #[error("{entity} with id {id} not found")]
    NotFound { entity: &'static str, id: i64 },

    #[error("conflict: {0}")]
    Conflict(String),

    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
}
```

Mapped at the Tauri boundary to:

```rust
#[derive(serde::Serialize)]
pub struct ApiError {
    pub code: &'static str, // "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "INTERNAL"
    pub field: Option<&'static str>,
    pub message: String,
}
```

---

## 7. macOS Integration, Observability & Test Matrix

* **Notch-Safe Menu Bar Tray (`tauri::tray`):** Subscribes to `active_session_tx.subscribe()`—never touches the SQLite mutex on timer ticks. Displays compact elapsed time (`"24:15"`) only while active; full item title, category, optional subtopic, **Stop / Pause**, **Open Focus Window**, **Open History Window**, **Open Main Window**, and **Quit** live in the dropdown. Exits the ticker immediately when `None` (zero idle wakeups).
* **Global Shortcuts & Notifications:** Registered via `tauri-plugin-global-shortcut` and `tauri-plugin-notification` (e.g., `Cmd+Shift+F` to summon/hide `focus`).
* **Sleep/Wake Recovery & Independent Active-Timer UI:** Both `main` and `focus` render an active-timer banner whenever `active_session` is `Some`, even if `focus_queue` is empty. Sessions exceeding 4 hours prompt **Keep**, **Trim End Time** (`trim_active_session`), or **Discard** (`discard_active_session`).
* **Logging:** `tracing` + `tracing-appender` writing daily rolling logs to `~/Library/Logs/com.yourname.studytracker/`.
* **Test Matrix (`study-core` & integration):**
  1. **Domain & Invariant Tests (`Connection::open_in_memory()` + `FixedClock`):** `UpdateItemPatch` parsing, Unicode whitespace rejection, `EXPLAIN QUERY PLAN` for `v_study_items_effective` and daily sessions `UNION ALL`, `0 -> N -> 0` manual completion non-resurrection, session triggers & guards, `CONFLICT` on archiving an active item, backward NTP clock-skew clamping, DST midnight bounds, focus mutual exclusion, pure read-only `get_focus_queue`, and write-path midnight pruning.
  2. **Migration & Backup Tests:** Parameterized absolute `VACUUM INTO ?1`, atomic overwrite, cold WAL backup with `query_only = ON`, `ForeignKeyOffGuard` restoration on failure, and `PRAGMA foreign_key_check`.
  3. **Concurrency & CLI Smoke Tests:** Lock-atomic revision ordering, crash-marker recovery vs. CLI pre-staging preservation, and `PRAGMA data_version` sync.

---

## 8. Locked v1 Decisions & Clean Future Extensions

| Area | Locked v1 Choice | Future Upgrade Path |
| --- | --- | --- |
| **Item Classification** | Flat 3-way `category`: `project`, `skill`, `topic` | Add a `tags` join table or optional `subject_area` column later |
| **Focus Queue Persistence** | Clears on clean App Quit (`Cmd+Q`), unclean crash recovery (`desktop.lock`), or local midnight; preserves `study-cli` pre-staging and window hides | Expose a `clear_focus_on_quit` preference if restart persistence is wanted later |
| **Focus Target Granularity** | Mutually exclusive whole-item vs. subtopic(s) per `item_id` | Relax mutual exclusion only if mixed rows ever prove useful |
| **Session Durations** | Strictly derived in Rust from `[started_at, ended_at]` | Add materialized rollups only at tens of thousands of sessions |
| **Hierarchy Depth** | Two levels (`study_items` -> `subtopics`) | Add nullable `parent_subtopic_id` + recursive CTEs only if needed |
| **Deletion Policy** | Tasks can be archived or deleted anytime (blocked while timer active); `ON DELETE SET NULL` + snapshot columns preserve study history independently | Add explicit session-deletion or force-clear history commands later if needed |
| **Primary Keys** | `INTEGER PRIMARY KEY` | Switch to UUIDv7 before multi-device sync |
