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
CREATE TABLE study_sessions (
    id          INTEGER PRIMARY KEY,
    item_id     INTEGER NOT NULL REFERENCES study_items(id) ON DELETE RESTRICT,    -- Protects history from cascade wipe
    subtopic_id INTEGER REFERENCES subtopics(id) ON DELETE SET NULL,               -- Single-col FK avoids NULLing item_id
    started_at  TEXT NOT NULL CHECK (
                    started_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                ),
    ended_at    TEXT CHECK (
                    ended_at IS NULL
                    OR ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z'
                ),
    notes       TEXT,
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
    WHERE NOT EXISTS (
        SELECT 1 FROM subtopics WHERE id = NEW.subtopic_id AND item_id = NEW.item_id
    );
END;

CREATE TRIGGER trg_sessions_subtopic_match_update
BEFORE UPDATE OF item_id, subtopic_id ON study_sessions
WHEN NEW.subtopic_id IS NOT NULL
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
