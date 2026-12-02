# Mitzvah Tanks on volunteers’ phones

Research checkpoint for the Melbourne project, 2 December 2026.

## Custom app

The Fieldbook source includes four mobile role previews, account invitations, adjustable positions and home-screen installation guidance. The local preview supports signing in as a synthetic administrator to review these screens. This checkpoint records distribution options. Physical-device installation has not been verified here.

| Distribution option | What the volunteer does | What it offers |
| --- | --- | --- |
| Installable web app | Opens the invitation. On iPhone, uses Safari’s Share menu, selects Add to Home Screen, enables Open as Web App and taps Add. On compatible Android browsers, taps an install button and confirms. | One custom service across both platforms, with a Mitzvah Tanks icon and a one-time manual installation step. [Apple instructions](https://support.apple.com/en-au/guide/iphone/iphea86e5236/ios) · [Install prompt guidance](https://web.dev/learn/pwa/installation-prompt) |
| Google AppSheet | Opens the invitation in AppSheet. First-time users install the host app. On supported Android browsers, tapping Install with AppSheet already present can also create the shortcut. | A hosted custom app with different first-use steps on iPhone and Android. [Install links](https://support.google.com/appsheet/answer/10105388?hl=en) |
| Direct Android download | Opens the link to the release APK, permits that source to install apps if needed, and confirms installation. | Native Android app with its own icon. Requires a separate iPhone distribution plan. [Android distribution guidance](https://developer.android.com/distribute/marketing-tools/alternative-distribution) |
| Unlisted iPhone app | Follows a direct App Store link and installs the reviewed app. | Native branded icon without public search exposure. Anyone with the link can download it, so the app must control access to volunteer roles. Apple’s consumer alternative-distribution regions exclude Australia. [Unlisted distribution](https://developer.apple.com/support/unlisted-app-distribution/) · [Apple’s regional availability](https://support.apple.com/en-au/118110) |
| Telegram Mini App | Existing Telegram users open an invitation in Telegram. Supported devices can prompt the volunteer to add the mini app’s shortcut. | Could host custom views inside Telegram. **Parked by request.** [Telegram developer guide](https://core.telegram.org/bots/webapps) |

## Spond as an existing service

Spond is available in Australia as a free-to-download mobile app and via browser. A coordinator can invite someone by email, SMS or group link, organise subgroups and post event updates. Volunteers use Spond’s app and icon. [Australian availability](https://help.spond.com/app/en/articles/121230-about-the-spond-app) · [Member invitations](https://help.spond.com/app/en/articles/131166-invite-and-add-members-to-main-groups-and-subgroups)

For example, a coordinator could create a parade event, assign a driver task to a volunteer with a profile, and see whether they accept or decline. Spond also supports open tasks and messages to assignees. Its editable administrator roles control management permissions. An event duty such as driving can be assigned without granting those permissions. [Event tasks](https://help.spond.com/app/en/articles/140050-tasks-in-events) · [Administrator permissions](https://help.spond.com/app/en/articles/133292-group-settings-for-group-admins-in-spond-app)

Spond is an off-the-shelf candidate for organising volunteers. Whether it can reproduce all four custom views or assign a lasting operational position during initial invitation remains unverified. The research produced no configured Spond group or integration with the custom app.

## Volaby

Volaby provides volunteer roles and rosters in its existing mobile app. Its Plus plan lists AUD 49 per month for up to 50 volunteers. Live manager–volunteer chat is an additional AUD 25 per month. [Mobile app](https://volaby.org/app/) · [Australian pricing](https://volaby.org/pricing/)
