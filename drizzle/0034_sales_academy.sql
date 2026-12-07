-- Sales Academy: owner-published source-based lessons and voice-evaluated scenario questions.
-- A chapter is active ONLY if published with source text, a valid Telegram audio and 2–3 curated rubrics.
CREATE TABLE IF NOT EXISTS sales_academy_chapters (
 chapter_no INTEGER PRIMARY KEY CHECK(chapter_no BETWEEN 1 AND 30),
 title TEXT NOT NULL,
 source_title TEXT NOT NULL,
 source_text TEXT NOT NULL,
 audio_file_id TEXT,
 audio_duration INTEGER NOT NULL DEFAULT 0,
 questions_json TEXT NOT NULL DEFAULT '[]',
 published INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sales_academy_progress (
 marketer_id TEXT NOT NULL REFERENCES marketers(id),
 chapter_no INTEGER NOT NULL REFERENCES sales_academy_chapters(chapter_no),
 chapter_version INTEGER NOT NULL,
 audio_sent_at INTEGER,
 audio_confirmed_at INTEGER,
 question_idx INTEGER NOT NULL DEFAULT 0,
 scores_json TEXT NOT NULL DEFAULT '[]',
 passed_at INTEGER,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(marketer_id,chapter_no)
);
CREATE TABLE IF NOT EXISTS sales_academy_answers (
 id TEXT PRIMARY KEY,
 marketer_id TEXT NOT NULL REFERENCES marketers(id),
 chapter_no INTEGER NOT NULL,
 chapter_version INTEGER NOT NULL,
 question_idx INTEGER NOT NULL,
 telegram_file_unique_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('received','submitted','success','uncertain','failed')),
 score INTEGER,
 transcript TEXT,
 feedback TEXT,
 rubric_scores TEXT,
 error_code TEXT,
 created_at INTEGER NOT NULL,
 finished_at INTEGER,
 UNIQUE(marketer_id,telegram_file_unique_id)
);
CREATE INDEX IF NOT EXISTS sales_academy_answers_lookup ON sales_academy_answers(marketer_id,chapter_no,created_at DESC);
