# Private media and OneDrive archive

Each file is private to its member and authorised reviewers. The Worker stores the original bytes in immutable, numbered R2 chunks and records SHA-256, uploader, capture time if supplied, and completion time in D1. A device can reselect the same original and metadata to resume an interrupted transfer. The app prefers confirmed Wi-Fi or Ethernet and asks before using another or unknown connection. The phone's file picker remains the source while the upload is incomplete. A closed browser cannot continue reading that file.

Drivers can submit licences independently of a shift. The Driver approval grant controls who reviews them. Expense requests record pre-approval separately from an actual amount, the original receipt, approval and payment confirmation. Marking a claim paid records an external payment. A Bochur records the consenting people and how they consented before uploading an outreach original. Withdrawing consent ends ordinary access to that photo. Publication permission records the consent decision. There is no public media URL.

## Optional work/school OneDrive archive

The OneDrive action copies only a completed walkaround that a permitted member explicitly selects. It runs server-to-server after the mobile upload has finished. The pilot needs a separately authorised restricted archive folder and an administrator to provision it.

1. Create a dedicated Microsoft Entra app for this archive. In a staging work/school drive, prepare a private folder. Consent to the selected application scope and explicitly assign write access to this folder. Check the effective grant on this tenant with synthetic files, including a denial outside the folder. If tenant consent or Graph permission support prevents the scoped operation, keep the adapter disabled pending administrator review.
2. Set the Worker bindings `FIELD_ARCHIVE_TENANT` and `FIELD_ARCHIVE_CLIENT` to their GUIDs and set `FIELD_ARCHIVE_DRIVE` and `FIELD_ARCHIVE_FOLDER` to the target drive and item IDs. Store the app secret in `FIELD_ARCHIVE_SECRET`. Set `FIELD_ARCHIVE_SESSION_KEY` to at least 32 random characters using the secret manager. Keep the encryption key stable across in-progress retries.
3. Set `FIELD_ARCHIVE_TRANSFER_HOSTS` to the exact HTTPS hosts the tenant returns for upload sessions and downloads. Review these hosts through an approved tenant diagnostic. Do not record pre-authenticated session/download URLs anywhere. Use separately controlled site or folder sharing and retention. Changing the bound destination pauses existing jobs.
4. On a synthetic inspection row, choose **Archive this original in OneDrive**. It uploads sequential 5 MiB fragments and resumes from Microsoft's reported missing range. Session URLs are encrypted in D1. A verified archive requires reading the completed file back, reproducing the local SHA-256, and rechecking the remote version and parent folder. Interrupted final responses trigger a lookup by deterministic filename before any new session. Conflicting files are left in place.
5. **Continue archive** retries the queued job. A provisioned scheduled Worker calling `fieldArchiveTick(env)` also advances queued jobs after the phone closes. Provisioning the schedule and confirming real tenant permissions, provider delivery, large-file retries and real device behaviour are operator acceptance steps.

Microsoft documents the Selected scopes, client-credentials flow, resumable upload protocol, redirected download and hash availability separately. OneDrive does not provide a reliable SHA-256 property, so the adapter hashes downloaded content itself.

- [Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview)
- [App-only authentication](https://learn.microsoft.com/en-us/graph/auth-v2-service)
- [Upload sessions](https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession?view=graph-rest-1.0)
- [Retrieve item content](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0)
- [Hash properties](https://learn.microsoft.com/en-us/graph/api/resources/hashes?view=graph-rest-1.0)
