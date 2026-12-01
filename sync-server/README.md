# topo-sync

Account-free, end-to-end encrypted sync for topos.nz tracks and points. Cloudflare Worker + D1.

## Model

- A **collection** has a random 128-bit `id`, a content key `K` (never sent to the server), and an
  independent `editSecret`.
- **View link** `#c/<id>/<K>`: clients derive `readToken = HKDF(K, "read")`.
  **Edit link** `#c/<id>/<K>/<editSecret>`: `editToken = editSecret`.
  The server stores only `SHA-256(readToken)` and `SHA-256(editToken)`.
- **Items** are `(rid, clock, deleted, data)`. `rid = HMAC(K, uid)` so the same item in two
  collections can't be correlated; `data` is AES-GCM ciphertext of the gzipped binary encoding
  (`src/sync/codec.ts` in the app). The server sees sizes, timing and clocks, nothing else.
- **Last write wins**: a write lands only if its hybrid logical clock is greater than the stored
  one. Every accepted write gets the next per-collection `seq`; clients pull "everything after
  cursor N", so pulls never depend on client clocks.
- **Tombstones** are purged after `TOMBSTONE_DAYS` (daily cron). A client whose cursor predates a
  purge gets `reset: true` and a full snapshot, and must drop local members not in it. While paging
  through the snapshot it sends `snapshot: true` so later pages don't restart it.
- **Revoking** a link = create a new collection with fresh keys, re-upload, delete the old one.

## API

| Method | Path | Auth | Body → Response |
| --- | --- | --- | --- |
| POST | `/collections` | none (10/min per IP) | `{ id, readToken, editToken }` → 201, 409 if id exists |
| POST | `/collections/:id/sync` | `Bearer` read or edit token (120/min per IP per collection) | `{ cursor, changes?, snapshot? }` → `{ role, changes, cursor, more, reset? }` |
| DELETE | `/collections/:id` | `Bearer` edit token | → 204 |

Pushing with the read token is 403; unknown collection or wrong token is 404. Limits: 200 changes
per push, 1.5 MB per item, pulls paged at 500 items / 8 MB (`more: true` means pull again).

## Commands

```sh
npm install
npm run dev        # local D1 + wrangler dev
npm test           # integration tests against wrangler dev with a throwaway D1
                   # (client end-to-end tests live in the app: `npm run test:sync` at the repo root)
npm run deploy     # apply D1 migrations remotely, then deploy
npm run types      # regenerate worker-configuration.d.ts after editing wrangler.jsonc
```
