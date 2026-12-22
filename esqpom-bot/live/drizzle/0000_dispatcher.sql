CREATE TABLE staff (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE,
 salt TEXT NOT NULL, verifier TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('manager','helper','lead')),
 active INTEGER NOT NULL DEFAULT 1, generation INTEGER NOT NULL DEFAULT 1, tg TEXT UNIQUE,
 link_hash TEXT UNIQUE, link_until INTEGER, created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX one_lead ON staff(role) WHERE role='lead';
--> statement-breakpoint
CREATE TABLE sessions (hash TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES staff(id), generation INTEGER NOT NULL, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE branch (singleton INTEGER PRIMARY KEY CHECK(singleton=1), registered INTEGER NOT NULL DEFAULT 1, rev INTEGER NOT NULL DEFAULT 0, marker TEXT);
--> statement-breakpoint
CREATE TABLE tasks (id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES staff(id), payload TEXT NOT NULL, origin TEXT UNIQUE);
--> statement-breakpoint
CREATE INDEX own_tasks ON tasks(author);
--> statement-breakpoint
CREATE TABLE drafts (member TEXT PRIMARY KEY REFERENCES staff(id), data TEXT NOT NULL, expires INTEGER NOT NULL, version TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE updates (id INTEGER PRIMARY KEY, expires INTEGER NOT NULL, finished INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE attempts (key TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE speech (id INTEGER PRIMARY KEY CHECK(id=1), iv TEXT NOT NULL, ciphertext TEXT NOT NULL);
