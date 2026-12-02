# One signed-in Melbourne shift

[Watch the 47-second recording](caulfield-shift-walkthrough.mp4) or [download the interactive review ZIP](caulfield-shift-review.zip). Both follow Tank 01 at Caulfield Park, Caulfield North, on Thursday 3 December 2026 from 09:00 to 14:00 Melbourne time.

## Open the interactive review

Extract the ZIP. With Node.js 22.13 or later installed, double-click `Start-Windows.cmd` on Windows, or run the following command from the extracted folder on Windows, macOS or Linux. Keep the terminal open and open the first local address it prints.

```sh
node review.mjs
```

1. As **Ari Katz**, choose **Fleet → View tank → View shift**. Daniel Stein is assigned to drive and Mendel Levy is assigned to ride.
2. Choose **Next** to reach Daniel’s account. Open **My driving shifts → View shift → Accept driving shift**.
3. In Mendel’s account, open **My outreach shifts → View shift → Accept crew assignment**. Leave **Ride in the tank** selected and choose **Confirm attendance**.
4. Return to Ari’s view. **Driver status** and Mendel’s crew row both show **accepted** for the same shift. The guide also has an **Open an account in its own tab** menu.
5. The last guide step enters **Admin practice simulation** at `/practice`. In the app itself the entry point is **Admin home → Open practice workspace**. Its **Preview as** selector uses a separate sample roster.

Each launch creates sample memberships and one shift through the Worker’s account and roster APIs. The local launcher supplies a fixed fictional identity on each loopback address in place of the hosted sign-in provider. The three signed-in accounts share an in-memory database. Press Ctrl+C and restart to reset it. Hosted authentication and real device or provider delivery require their own field checks. The extracted guide was exercised in Chromium at 1280 × 720 and 390 × 844.

## Recording chapters

The recording shows actual Chromium interactions. The organiser reads the saved responses from a separate signed-in account.

| Time | Screen or action |
| --- | --- |
| 00:00 | Ari opens Fleet. |
| 00:05 | View tank opens Tank 01. |
| 00:09 | View shift opens the morning assignment. |
| 00:13 | Daniel opens My driving shifts. |
| 00:17 | Daniel accepts the driving shift. |
| 00:24 | Mendel opens My outreach shifts. |
| 00:28 | Mendel confirms attendance. |
| 00:34 | Ari sees both accepted responses. |
| 00:38 | Admin opens the practice workspace. |
| 00:43 | The separate practice Run dashboard appears. |

## Source and integrity

The published application revision is [`df7931b`](https://github.com/BAS-More/Mitzvah-Tanks/commit/df7931b3209e80dd2c4e46e65ec0e0a63310ce69). The ZIP’s original readme identifies the local build commit as `30f02cef249fabe00c2803e204f0dd29771ee9a3`. Both commits have the identical Git tree `8d51e02585f5f01e78238d8a21414c484c27cb3b`. A clean build from the published tree reproduced the packaged Worker byte for byte. The eleven SQL migrations, Drizzle metadata and application licence also matched. Later branch revisions are tracked in the [continuation handover](../../handover/CONTINUE.md).

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `caulfield-shift-review.zip` | 1,079,919 | `46fefa297f26f5e59825903a7074ea99fa7b5b17907993084574592571143b0f` |
| `caulfield-shift-walkthrough.mp4` | 1,169,425 | `0aa6ddc0290fcbc508ee32dacb83473f40c8738bb9123ead5cbb19205d649a07` |
| `dist/server/index.js` inside the ZIP | 2,798,598 | `84ab5ce482d4d3874be9d40d2020fb51b973bb95790c7aaedf0c57c90b940ab1` |

To check the downloads in this directory on Linux, run the commands below. On macOS, substitute `shasum -a 256` for `sha256sum`.

```sh
sha256sum caulfield-shift-review.zip caulfield-shift-walkthrough.mp4
unzip -p caulfield-shift-review.zip dist/server/index.js | sha256sum
```
