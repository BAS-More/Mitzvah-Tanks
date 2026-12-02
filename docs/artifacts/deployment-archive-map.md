# Deployment archive recovery

Each named release archive was unpacked in memory. Its complete list of regular files under `dist/` and every file’s Git blob ID matched the indicated managed Sites revision. The hashes identify the Sites source history. GitHub has a separate source history. Multiple revisions can produce identical output. This table names one matching revision per archive.

An operator with access to the managed source can recover an archive’s deployment files with `git archive <revision> dist/ > restored.tar`. Archive metadata and compression may differ.

From GitHub alone, look up the managed revision in the [35-snapshot recovery index](../history/README.md) and check out its application source. Rebuilding that source recovers reviewable application output. Exact original deployment metadata belongs to the managed repository.

| Original archive | Matching managed Sites revision | Files |
| --- | --- | ---: |
| `mitzvah-fieldbook-review-v2.tar` | `eb1613d62eba3ac792890e7ffe4c2567558c6b7e` | 5 |
| `mitzvah-tank-melbourne-blue.tar` | `f794c71c056aeff50d93ffdd2f39811cacd9ffa7` | 5 |
| `mitzvah-melbourne-map-checkpoint.tar` | `f794c71c056aeff50d93ffdd2f39811cacd9ffa7` | 5 |
| `mitzvah-melbourne-dispatch.tar` | `c110f256929cf73ec0f4fb891bc64a2e1d733b34` | 5 |
| `mitzvah-melbourne-appearance.tar` | `1a403e13e97db6b6f5cd46daa62649c8399be525` | 5 |
| `mitzvah-melbourne-cobalt.tar` | `d152b453cb6df9fd2cff3e75f09205d38fad78f8` | 5 |
| `mitzvah-melbourne-shift-templates.tar` | `d75726a28da932ecc6518721a8764ea2c0416de6` | 5 |
| `mitzvah-melbourne-add-tank.tar` | `4d1299ab5964f5290accefbd86ec4cf51a16be0e` | 5 |
| `mitzvah-melbourne-duplicate-tank.tar` | `bacb2a362855fd82198e82cd61ad5ec777cf37dc` | 5 |
| `mitzvah-melbourne-weekly-roster.tar` | `d89f029f34db2189646989001a71742e38c88062` | 5 |
| `mitzvah-melbourne-driver-setup.tar` | `54d65bd91e9a04147b2244ee64b79bc6922a067b` | 5 |
| `mitzvah-melbourne-driver-contact.tar` | `ad1ce1df9b2ece0833eedc61905075fede347299` | 5 |
| `mitzvah-melbourne-bochur-profile.tar` | `4c12668147e92314ce99a2bfd5f5b63e7639cb07` | 5 |
| `mitzvah-melbourne-top-skills.tar` | `cea03c536de020e620c4e97e5bbefd828d8aa29d` | 5 |
| `mitzvah-melbourne-join-labels.tar` | `b514205ce1e513e4c395834458fb8ead7cf48661` | 5 |
| `mitzvah-melbourne-handover-label.tar` | `f7fa8068b9c0e8023d0e2765269bab122765394d` | 5 |
| `mitzvah-melbourne-pickup-reminder.tar` | `d30fdb3d77221e512013257fe2317888264ccf22` | 5 |
| `mitzvah-melbourne-whatsapp-todo.tar` | `e01d7704c451a82846ae34f4a9c765b8e4e7771e` | 5 |
| `mitzvah-melbourne-handover-message.tar` | `56313c90e6f6cd4c840ebbf0365a629fda644f07` | 5 |
| `mitzvah-melbourne-walkaround-video.tar` | `63aa7c359b00cee754592436766c3a0838cabb89` | 5 |
| `mitzvah-melbourne-separate-video-upload.tar` | `427057050311dc1a33bef916d11b2bff3363d964` | 5 |
| `mitzvah-melbourne-equipment-stocktake.tar` | `6815b10c72239944a5927a6d0d265dd3c2724f8c` | 5 |
| `mitzvah-melbourne-crew-sos.tar` | `942a6b2cfa9e9be64a7aacdff4095473bd54a58d` | 5 |
| `mitzvah-melbourne-visitor-templates.tar` | `22f9099948e0071aeefba5404f6a63784c394576` | 5 |
| `mitzvah-melbourne-custom-visitor-design.tar` | `efe71bf56836f17d4026273c0cf400506bdabf62` | 5 |
| `mitzvah-melbourne-follow-up-sharing.tar` | `9928725ae01732a4f3e81e753cbfd61491015a4d` | 5 |
| `mitzvah-operations-release.tar.gz` | `99a543d62da1075a67397a9380bdeed417cc17f7` | 5 |
| `mitzvah-reimbursement-release.tar.gz` | `29dcac8b328af0047d64d21487d15960e191dc36` | 5 |
| `mitzvah-multiple-receipts-release.tar.gz` | `5601d3e210c84ad9c98cf3daa785aa7d6be20747` | 5 |
| `mitzvah-crew-messaging.tar.gz` | `9c03600149e3912eca0a56871508ebb35250212b` | 5 |
| `mitzvah-active-recipients.tar.gz` | `a1fb1358082acbb24d622d1896fe1e4bd09294ff` | 5 |
| `mitzvah-admin-role-settings.tar.gz` | `98aac48dabdbc71a55a026933761b7e239a75201` | 5 |
| `mitzvah-four-mobile-homes.tar.gz` | `0c706f975ea35f07a891ec95de1a7ad10c910754` | 5 |
| `mitzvah-team-logins-and-invitations.tar.gz` | `e35e226c81f23054bdc39c5a05e6cf82bca66e97` | 11 |
