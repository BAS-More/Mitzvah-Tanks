# Encrypted backup to Google Drive: design

Approved by Avi on 4 December 2026 (option A). A site-independent storage connection is the next stage and is not designed here.

**Why:** ChatGPT Sites gives no database export or SQL, so real members' data has no way back.

**Goals:** a daily, encrypted copy of every table and stored file in Avi's Google Drive, and a proven restore into a new, empty site. **Non-goals:** point-in-time restore, Google sign-in on the site. **Must never:** overwrite a live site, or leave readable data or the unlocking key in Drive.

**Approaches:** A, this PC fetches and Drive for desktop syncs (chosen: no Google login on the site). B, the site uploads to Drive (needs OAuth and an outside scheduler). C, Cloudflare hosting with D1 export (a hosting move).

**Export.** `POST /api/v1/backup`, bearer `FIELD_BACKUP_TOKEN`. One chunk per call, encrypted to `FIELD_BACKUP_PUBLIC_KEY` (RSA-OAEP-256 wrapping a fresh AES-256-GCM key; run id and index are authenticated). The first chunk is every table, read in one D1 batch (one transaction). Then the objects, up to 30 or 8 MiB in a chunk. The list must be the same before and after the database read, and at the end every one of those objects must be unchanged; otherwise 409 and the PC starts again. Objects uploaded later are left for the next backup.

**Left out on purpose:** sessions, code challenges, queued codes, send counts, contact replacements and unused contact links. Everyone signs in again after a restore.

**Restore.** `POST /api/v1/restore/object` and `/api/v1/restore/database`, bearer `FIELD_RESTORE_TOKEN`, unset except while restoring. Refused (409) unless the site has no members, shifts or other records, so it closes itself once the database is in. No stored file is replaced, and the bucket must hold exactly the files of the backup. Objects first, then the database in one batch with the triggers dropped and recreated. Replies carry checksums that the tool compares.

**PC.** `ops/backup/backup.py`: daily scheduled task that also runs after a missed start, 30 daily and 12 monthly copies, an alert on a failed or stale backup. The token is protected with Windows DPAPI. The unlocking key goes to Avi's password manager and never to Drive.

**Limits:** up to a day of changes can be lost. Anyone holding the public key could make a fake backup, so the tool keeps each copy's SHA-256 outside Drive. A restored WhatsApp queue may hold unsent messages: keep sending off.

**Builder's calls:** chunk size, file names, retention code, no database migration.
