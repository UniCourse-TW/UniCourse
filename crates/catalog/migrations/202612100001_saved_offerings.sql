-- Personal shortlist (docs/shortlist.md): term-specific offerings (班次) a signed-in user keeps to
-- compare. The cross-term course is always derived from the offering's (school, course_code), never
-- stored twice. Offerings are never deleted by ingest (withdrawn ones only become inactive), so a saved
-- section stays readable after the school drops it.

CREATE TABLE saved_offerings (
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    offering_id bigint NOT NULL REFERENCES offerings(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, offering_id)
);
CREATE INDEX saved_offerings_user ON saved_offerings (user_id, created_at DESC, offering_id);
