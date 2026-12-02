# Recover the Sites application history

[Application Git bundle](sites-application-history.bundle) · [35-commit lookup table](sites-commit-map.csv)

The bundle contains 35 consecutive, distinct application snapshots from 2 December 2026, Melbourne time. Each recovery commit includes an `Original-Sites-Commit` trailer. The CSV records the original commit, the corresponding recovery commit, its Git tree and the original commit time. Use the recovery commit when checking out the archived source.

| Checkpoint | Original Sites commit | Recovery commit |
| --- | --- | --- |
| First snapshot, 15:58 | `27a78b511a1571f526c70c6af5ab635e0cdf0327` | `088b8fe76251edd59232a3a44e022d4fd9752241` |
| Last snapshot, 23:35 | `e35e226c81f23054bdc39c5a05e6cf82bca66e97` | `c19fbe9470e4aac7332f5ca626adfada3e4a0640` |

## Restore or compare a snapshot

Run these commands from the directory containing this file. They create a new local checkout of the archive branch `sites-history`.

```sh
sha256sum sites-application-history.bundle
git clone ./sites-application-history.bundle restored-sites-history
git -C restored-sites-history fsck --full --strict
git -C restored-sites-history log --reverse --format='%H %ad %b' --date=iso-strict
```

Expected SHA-256 is `c54fff19987aed1ce7752f28833f0902272d49207ece351211c204a06f4e47a5`. The bundle is 393,416 bytes. To inspect the first snapshot or the changes between the first and last snapshots, run either of these commands.

```sh
git -C restored-sites-history show 088b8fe76251edd59232a3a44e022d4fd9752241:app/driver.js
git -C restored-sites-history diff --stat 088b8fe76251edd59232a3a44e022d4fd9752241 c19fbe9470e4aac7332f5ca626adfada3e4a0640
```

## Preservation boundary

- For each original tree the exporter selected `app/`, `db/`, `drizzle/`, `worker/`, `scripts/`, `package.json`, `package-lock.json` when present, `drizzle.config.ts` and the hosting manifest. Application file bytes and Git file modes were preserved.
- The export removed the provider-specific `project_id` from the hosting manifest, serialized the remaining manifest to the public repository's JSON format, and used its build-output exclusions in `.gitignore` throughout. Each recovery commit keeps the original time and parent order and uses a generic archive author. These choices produce new commit IDs.
- Generated `dist/` bundles and `public/` HTML, dependencies, provider access configuration, runtime databases and object-storage contents are outside the export. Rebuild generated assets using the scripts available at the selected revision. Design documents, screenshots and other review deliverables live elsewhere in the handover repository.
- All selected historical source versions were screened for credential patterns, internal provider identifiers, contact and identity literals, and historical-only external URLs. Differences from the existing public source included earlier Google Maps URL syntax, form field names and the earlier app title. The older icon pair was inspected and depicts the bus symbol. The provider project ID was removed. This is a source recovery archive and contains no exported operational member database, uploaded photos or walkaround videos.

## Verification

An independent fresh clone opened the bundle without contacting a host. Git bundle verification and strict full-object integrity checks passed. The archive has 35 commits. Each CSV recovery ID resolved to its declared tree, and its commit trailer matched the original SHA. The last snapshot's 64 selected paths, file modes and bytes matched the GitHub checkout at `cb78f7b744b78325ac960810c38b44d65e4c56e2`. These checks verify recoverability of source. They do not demonstrate deployment or application behaviour.
