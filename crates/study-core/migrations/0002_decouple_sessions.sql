-- Decouple study_sessions from task deletion while preserving history metadata:
-- - item_id becomes nullable with ON DELETE SET NULL
-- - Snapshot columns (item_title, item_category, subtopic_title) keep study logs readable
--   even after the original study_item or subtopic is deleted.

DROP TRIGGER IF EXISTS trg_sessions_subtopic_match_insert;
DROP TRIGGER IF EXISTS trg_sessions_subtopic_match_update;

DROP INDEX IF EXISTS idx_sessions_ended_started;
DROP INDEX IF EXISTS idx_sessions_item;
DROP INDEX IF EXISTS idx_single_active_session;

CREATE TABLE study_sessions_new (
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

INSERT INTO study_sessions_new (
    id,
    item_id,
    item_title,
    item_category,
    subtopic_id,
    subtopic_title,
    started_at,
    ended_at,
    notes
)
SELECT
    s.id,
    s.item_id,
    i.title,
    i.category,
    s.subtopic_id,
    st.title,
    s.started_at,
    s.ended_at,
    s.notes
FROM study_sessions s
INNER JOIN study_items i ON i.id = s.item_id
LEFT JOIN subtopics st ON st.id = s.subtopic_id;

DROP TABLE study_sessions;
ALTER TABLE study_sessions_new RENAME TO study_sessions;

CREATE INDEX idx_sessions_ended_started
    ON study_sessions(ended_at, started_at);
CREATE INDEX idx_sessions_item
    ON study_sessions(item_id, started_at DESC);
CREATE UNIQUE INDEX idx_single_active_session
    ON study_sessions(ended_at IS NULL)
    WHERE ended_at IS NULL;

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
