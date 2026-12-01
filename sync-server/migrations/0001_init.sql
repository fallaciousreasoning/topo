-- Collections: auth is by capability token, stored only as SHA-256 hex.
CREATE TABLE collections (
  id          TEXT PRIMARY KEY,
  read_hash   TEXT NOT NULL,
  edit_hash   TEXT NOT NULL,
  -- Monotonic per-collection write counter; items.seq values come from it.
  seq         INTEGER NOT NULL DEFAULT 0,
  -- Highest seq of any purged tombstone. Clients with an older cursor must resync from 0.
  purged_seq  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

-- One row per (collection, item). rid is HMAC(K, uid) so items can't be correlated across
-- collections; data is the AES-GCM ciphertext of the encoded item (NULL for tombstones).
CREATE TABLE items (
  collection_id  TEXT NOT NULL,
  rid            TEXT NOT NULL,
  clock          TEXT NOT NULL,
  deleted        INTEGER NOT NULL DEFAULT 0,
  data           BLOB,
  seq            INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (collection_id, rid)
);

CREATE INDEX items_by_seq ON items (collection_id, seq);
CREATE INDEX items_tombstones ON items (deleted, updated_at) WHERE deleted = 1;
