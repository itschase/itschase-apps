-- Apply only to the dedicated catalog D1 database; not to production by default.
CREATE TABLE blocktok_manifest (
  key INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('shop','series')),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(date,6,2) BETWEEN '01' AND '12'),
  usernames TEXT NOT NULL CHECK (length(CAST(usernames AS BLOB)) <= 1800000),
  countOfUsernames INTEGER NOT NULL DEFAULT 0 CHECK (typeof(countOfUsernames) = 'integer' AND countOfUsernames >= 0)
);
CREATE INDEX blocktok_manifest_bucket ON blocktok_manifest(type, date, countOfUsernames, key);
CREATE TABLE blocktok_manifest_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL CHECK (typeof(revision) = 'integer' AND revision >= 0)
);
INSERT INTO blocktok_manifest_revision VALUES (1, 0);
