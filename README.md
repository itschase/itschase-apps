# itschase Apps

**A hub for organizing itschase apps and managing their service connections in one place.**

[![Open itschase Apps](https://img.shields.io/badge/Apps-Open%20Hub-6252A0?style=for-the-badge&labelColor=24283B)](https://apps.itschase.workers.dev/)
[![Runtime: Cloudflare Workers](https://img.shields.io/badge/Runtime-Cloudflare%20Workers-9A4C17?style=for-the-badge&labelColor=24283B&logo=cloudflare&logoColor=white)](#development-and-deployment)
[![Console: Owner-only](https://img.shields.io/badge/Console-Owner--only-49566D?style=for-the-badge&labelColor=24283B)](https://apps.itschase.workers.dev/admin)
[![kofi: buy me a coffee](https://img.shields.io/badge/kofi-buy%20me%20a%20coffee-blue?style=for-the-badge)](https://ko-fi.com/itschase)

| Open a section | What it helps manage |
| :--- | :--- |
| [BlockTok](#blocktok) | Update offers, per-build diagnostic policy, and report delivery |
| [GitHub Management](#github-management) | Repository access, Actions retention, and cleanup history |
| [Cloudflare Build Notifiers](#cloudflare-build-notifiers) | Route Workers Builds events to Discord and check delivery |
| [Discord](#discord) | Owner sign-in, bot access checks, and notifier channel setup |
| [Pages](#pages) | Draft, preview, publish, or restore public site pages |

The public hub is open to visitors. The administration console is restricted to the configured Discord owner account.

## Choose the right workflow

| If you want to… | Start here | Check before you finish |
| :--- | :--- | :--- |
| Offer a BlockTok update | **BlockTok** and [GitHub Releases](https://github.com/itschase/BlockTok/releases) | Verify the release asset first. Changing update policy does not change or upload the asset. |
| Investigate a missing BlockTok report | **BlockTok** and the [diagnostic delivery guide below](#diagnostic-delivery) | Check the exact build and distinguish a client submission from a confirmed GitHub publication. |
| Reclaim GitHub Actions storage | **GitHub Management → Actions Cleanup** | Confirm the repository, eligible run count, and age limit. Download anything you want to keep. |
| Send build alerts to a channel | **Cloudflare Build Notifiers → Configure** | Send a labeled test, then check a real Workers Builds event in History. |
| Check that the notifier bot joined a server | **Discord** | Check channel permissions separately; seeing the server does not verify the channel destination. |
| Change content on the public hub | **Pages** | Preview desktop and mobile before publishing; saving a draft does not update the public page. |

> [!NOTE]
> These connectors run independently. For example, pausing GitHub Actions cleanup does not pause BlockTok reports or Discord build alerts.

---

## BlockTok

<details>
<summary><strong>Expand BlockTok: update policy, diagnostics, and delivery</strong></summary>

<br>

[![BlockTok: Official releases](https://img.shields.io/badge/BlockTok-Official%20Releases-B34566?style=for-the-badge&labelColor=24283B&logo=github&logoColor=white)](https://github.com/itschase/BlockTok/releases)
[![Reporting: Exact-build opt-in](https://img.shields.io/badge/Reporting-Exact--build%20opt--in-176B70?style=for-the-badge&labelColor=24283B)](#diagnostic-delivery)
[![Console: BlockTok](https://img.shields.io/badge/Console-BlockTok-49566D?style=for-the-badge&labelColor=24283B)](https://apps.itschase.workers.dev/admin/blocktok)

Apps serves BlockTok's update metadata and coordinates its diagnostic reports. GitHub remains the source for release assets; Apps does not host or install the dylib.

### Per-build diagnostics and update policy

| Control | What it does |
| :--- | :--- |
| **Stable updates** | Follows the latest verified stable GitHub release. Stable clients identify themselves with preview number `0`. |
| **Preview updates** | Follow GitHub, pin a verified preview tag, or pause preview offers. Release metadata is checked against the expected download URLs, assets, sizes and digests. |
| **Automatic diagnostics** | Uses exact `version:preview` policy. The latest verified stable build is eligible by default unless explicitly denied; the user must still opt in. An unlisted preview does not become eligible simply by checking in. |
| **Version checks** | Shows bounded, non-identifying recent samples by build, at most one sample per minute across the feed, retained for 24 hours. This is not a precise traffic or user count. |

Change policy in **Admin → BlockTok**. Review the diff before saving. The console cannot create or move GitHub tags. Clients that check GitHub directly do not use the console's update selections, and clients compare offers against the installed version.

### Diagnostic delivery

| Path | Eligibility | What may be published |
| :--- | :--- | :--- |
| **Manual Send** | The user reviews and explicitly submits an individual report. | Validated diagnostic events. A flagged item can include bounded public-post evidence if the client includes it and validation accepts it. |
| **Automatic session** | The exact build is eligible and the user grants consent. | Redacted, ordered batches to a session issue. Automatic batches do not include the manual public-post text fields. |
| **Legacy receipt queue** | Separately configured for older clients. | Receipt-only routing for private tickets; no backfill. The private queue does not grant access to the review inbox. |

**Delivery sequence:** validate → assign or find the issue → publish the body and any numbered continuation comments → confirm each part → return the receipt. A successful metadata check or a reachable receiver does not mean GitHub has received a report. The schema 3 receipt identifies the issue, batch, request checksum and accepted row count. Retries must reuse the same submission, batch and request bytes. Uncertain publication is checked against GitHub before a retry proceeds; unconfirmed batches do not count as successful.

| Interface | Purpose |
| :--- | :--- |
| `GET /api/blocktok/v1/policy?version=1.3.4&preview=0` | Exact-build eligibility and independently verified update metadata. No account, device or session ID is required. |
| `GET /api/blocktok/v1/update/preview` | Read-only compatibility feed for older preview clients. |
| `GET /api/blocktok/v3/diagnostics` | Read-only schema and publication-binding readiness check. |
| `POST /api/blocktok/v3/diagnostics` | Validates [schema 3 reports](#blocktok-schema-3). |
| Legacy `/api/blocktok/v1/reports`, `/api/blocktok/v1/session` and `/blocktok/inbox/` | Compatibility intake and private review. The inbox is separately authenticated. |

### When a report or update is missing

| Symptom | Check next |
| :--- | :--- |
| The preview appears under Recent version checks but does not auto-upload | Confirm the exact version and preview number, grant eligibility for that build if appropriate, and check that the user opted in. A recent version check proves none of those. |
| Update metadata loads, but an installed client shows no banner | Check the published release or preview selection and compare the version it offers with the installed version. Replacing an asset under the same version does not create a higher version for the client to detect. |
| A session issue exists but continuation comments are missing | An issue can exist before a batch is fully published. Check for the missing parts and a confirmed receipt; let the original batch reconcile rather than submitting a second copy. |
| A legacy report is not in GitHub | Check which interface accepted it. Private inbox and receipt-only queue activity are separate from schema 3 publication. |

### BlockTok schema 3

The receiver accepts up to 144 KiB and 600 events per request. Rows carry relative timing, a fixed event vocabulary, and local operation or visit identifiers. Optional layout evidence is bounded to recognized technical fields.

**Privacy and retention:** The receiver validates fields and rejects arbitrary text outside the allowed schema. The edge applies an IP-based intake limit without putting that IP into the stored report. Legacy inbox reports and schema 3 publication state expire after seven days under their respective retention rules. **Published GitHub reports follow GitHub's lifecycle** and do not disappear when Worker state expires. Do not include private details in a manual report.

For maintainers: the BlockTok publishing credential is scoped to issue delivery and is distinct from GitHub Management credentials. The production dashboard is authoritative after the one-time import from `BLOCKTOK_AUTO_LOG_BUILDS`. Preserve the legacy routes, rate-limit binding, and publisher state when changing the Worker.

</details>

## GitHub Management

<details>
<summary><strong>Expand GitHub Management: app setup, Actions cleanup, and audit history</strong></summary>

<br>

[![GitHub: Actions retention](https://img.shields.io/badge/GitHub-Actions%20Retention-435B8D?style=for-the-badge&labelColor=24283B&logo=github&logoColor=white)](https://apps.itschase.workers.dev/admin/github)
[![Guide: GitHub App setup](https://img.shields.io/badge/Guide-GitHub%20App%20Setup-52657B?style=for-the-badge&labelColor=24283B)](https://github.com/itschase/itschase-apps/blob/production/apps/GITHUB-SETUP.md)

GitHub Management uses a GitHub App installation to manage Actions retention for repositories explicitly assigned to the installation. The owner console uses Discord sign-in; it does not require GitHub user OAuth.

| Tab | What you can do |
| :--- | :--- |
| **Overview** | Review connection and cleanup status; run **Check all** before enabling a policy. |
| **Repositories** | Add repositories visible to the installed GitHub App. Assign repository access in GitHub first. |
| **Actions Cleanup** | Set retention, enable or pause daily cleanup per repository, start a confirmed manual cleanup, or stop pending work. |
| **Activity Log** | Review scans, eligible counts, confirmed deletions, retries and errors. |
| **Settings** | Follow registration steps, test installation access, and check the latest signed webhook receipt. |

1. Register and install a GitHub App with **Actions: read and write** and metadata read access only. See the [setup guide](https://github.com/itschase/itschase-apps/blob/production/apps/GITHUB-SETUP.md) for the production settings and secret names.
2. Test the installation connection, then run **Check all** while policies remain paused. A successful webhook ping validates webhook delivery, not repository access, and **never starts cleanup**.
3. Review eligible counts and enable each repository separately. New policies start paused with seven-day retention and a default daily time of **3:00 a.m. America/New_York**. Changing retention requires a fresh check.

**What deletion means:** Cleanup rescans before deleting and considers completed runs past the configured age. Deleting a run removes its logs and Actions artifacts permanently. Release assets, workflow definitions, repositories and branches are outside this cleanup. Stop prevents new deletions after any request already in flight. Only confirmed deletions are counted as deleted.

### A conservative cleanup rollout

| Phase | What to verify |
| :--- | :--- |
| **Connect** | GitHub shows the repository in the installation's selected access and the console can read it. A valid webhook receipt alone does not prove either. |
| **Measure** | With cleanup paused, run **Check all**. Compare the eligible count and date boundary with the repository's Actions history. |
| **Enable** | Start with one repository and a retention window that keeps the builds you still need. A manual cleanup is a deletion action, not a preview. |
| **Audit** | Check the Activity Log for confirmed deletions and errors. If you stop a cleanup, verify which requests had already completed. |

</details>

## Cloudflare Build Notifiers

<details>
<summary><strong>Expand Cloudflare Build Notifiers: routes, templates, variables, and history</strong></summary>

<br>

[![Cloudflare: Workers Builds](https://img.shields.io/badge/Cloudflare-Workers%20Builds-9A4C17?style=for-the-badge&labelColor=24283B&logo=cloudflare&logoColor=white)](https://apps.itschase.workers.dev/admin/cloudflare-build-notifiers)
[![Discord: Webhook delivery](https://img.shields.io/badge/Discord-Webhook%20Delivery-5865A7?style=for-the-badge&labelColor=24283B&logo=discord&logoColor=white)](#discord)
[![Guide: Notifier setup](https://img.shields.io/badge/Guide-Notifier%20Setup-52657B?style=for-the-badge&labelColor=24283B)](https://github.com/itschase/itschase-apps/blob/production/apps/BUILD-NOTIFIERS.md)

**Workers Builds event → Cloudflare Queue → Apps Worker → Discord webhook → History**

The Apps Worker consumes the configured project queues and routes **started**, **succeeded**, **failed**, and **canceled** events. Each enabled status generates a separate message using the shared template; it does not replace the previous status message. Manual uploads through Wrangler or the Cloudflare dashboard are outside Workers Builds notifications.

| Project | Production branch | Queue |
| :--- | :--- | :--- |
| Apps | `production/apps` | `apps-build-alerts` |
| EmoteDepot | `main` | `emotedepot-build-alerts` |
| Everfall Limited Watcher | `master` | `everfall-build-alerts` |
| Intendant | `main` | `intendant-build-alerts` |

| Tab | What it controls |
| :--- | :--- |
| **Notifiers** | Configure a project, its Discord destination, sender, enabled state and branch filters. Shared notification settings determine which events post. |
| **Webhooks** | Manage bot-created or manually supplied destinations. Credentials are encrypted; clearing a destination in Apps does not delete the webhook in Discord. |
| **Templates** | Preview the message and its embed. Live events, labeled tests and resends use the shared template. |
| **Variables** | Use project, build and commit fields such as `{{project.name}}`, `{{build.branch}}`, `{{git.short_commit}}`, and `{{build.status_emoji}}`. Shared status labels, colors and emojis can be changed per event. |
| **History** | Inspect recent delivery results and resend using current settings. An uncertain Discord acknowledgment can still produce a duplicate. |
| **Settings** | Review configuration revisions and restore saved settings. Exports and history do not restore webhook credentials. |

**Typical setup:** Select the project → choose a server and channel → use the channel → confirm shared event settings and sender → save → send a labeled test → check both Discord and History. A test can use a configured destination even when normal notifications are disabled. A saved custom avatar is publicly reachable at its avatar URL. Mentions are disabled.

A dashboard save does **not** provision Cloudflare infrastructure. A new project also needs a Workers Builds trigger and event subscription, a queue, and a consumer in the production Worker config. Keep one consumer per queue; see the [notifier deployment and recovery guide](https://github.com/itschase/itschase-apps/blob/production/apps/BUILD-NOTIFIERS.md).

### Read the result at the right step

| What you see | What it proves | Where to look next |
| :--- | :--- | :--- |
| Labeled test arrives in Discord | Apps can render and send a test to that destination. | If real events are missing, check the Workers Builds trigger, queue subscription, branch filter, and enabled statuses. |
| A real event appears in History without delivery | Apps saw the event, but an alert was not confirmed. | Inspect the recorded result, project settings and destination; resend only after ruling out an already delivered message. |
| No real event appears in History | There is no matching entry in the visible history. | Check whether the build came from Workers Builds, used the expected branch, and produced a subscribed event. |
| A template preview looks right | The example rendered with the preview values. | Use a labeled test to verify Discord formatting and actual destination. |

> [!TIP]
> Put the project and status first in the template; add the branch and short commit below it. Those four fields usually tell the reader whether an alert needs attention without opening Cloudflare.

</details>

## Discord

<details>
<summary><strong>Expand Discord: owner sign-in, bot access, and notification destinations</strong></summary>

<br>

[![Discord: Access check](https://img.shields.io/badge/Discord-Access%20Check-5865A7?style=for-the-badge&labelColor=24283B&logo=discord&logoColor=white)](https://apps.itschase.workers.dev/admin/discord)

| Connection | Purpose | What it cannot do by itself |
| :--- | :--- | :--- |
| **Discord OAuth** | Signs in the one configured owner to the admin console. Register the exact callback `https://apps.itschase.workers.dev/auth/callback` in the Discord application. | Does not install a bot or grant access to the owner's servers. |
| **Discord tab** | Lists the configured bot's joined servers and shows whether it has Administrator status. | Does not invite the bot, modify server permissions, or send messages. |
| **Notifier channel selection** | In **Cloudflare Build Notifiers → Configure**, choose a text or announcement channel in a server the bot has joined. Apps can create or reuse a bot-managed webhook. | Does not enable the notifier or create a Cloudflare event subscription. |
| **Discord webhook** | Posts build announcements to the selected Discord channel. | Cannot sign a person in or act as a replacement for bot membership and permissions. |

Invite the bot from Discord first. For bot-managed destinations, it needs **View Channel** and **Manage Webhooks** in the chosen channel. The Discord tab's Administrator indicator is an access report, not a requirement to grant server-wide Administrator for notifications. Verify delivery from the notifier's labeled test and history, not just the bot's guild list.

Keep OAuth secrets, bot tokens, and webhook URLs in the intended server or Worker settings, never in GitHub, issue comments, or shared screenshots.

### Choose the least access you need

| Situation | Use |
| :--- | :--- |
| You only need to open the owner dashboard | Discord OAuth. No bot installation is needed just to sign in. |
| You want Apps to pick a destination from joined servers and create or reuse its webhook | Bot-managed destination. Verify the bot's effective permissions in the target channel, including channel overrides. |
| You already have a webhook managed by the destination owner | Manually supplied webhook. Rotate or replace it in Discord if it is exposed; removing it from Apps does not revoke it. |

</details>

## Pages

<details>
<summary><strong>Expand Pages: page builder, homepage sections, GitHub cards, and publishing</strong></summary>

<br>

[![Editor: Pages](https://img.shields.io/badge/Editor-Pages-6252A0?style=for-the-badge&labelColor=24283B)](https://apps.itschase.workers.dev/admin/pages)
[![Guide: Page Builder](https://img.shields.io/badge/Guide-Page%20Builder-176B70?style=for-the-badge&labelColor=24283B)](https://github.com/itschase/itschase-apps/blob/production/apps/PAGE-BUILDER.md)

[Admin → Pages](https://apps.itschase.workers.dev/admin/pages) is the owner-only editor for the public hub. Select a page from **Pages and outline**, then select any block in the outline or canvas to open its settings. Use **Applications** for links you want to present in your own words, and **Featured Repositories** for public GitHub projects with live stats.

### Homepage presets

| Preset | What it adds | Make it your own |
| :--- | :--- | :--- |
| **Add Applications section** | A section with editable starter cards for BlockTok and Everfall Limited Watcher. | Point each card to a live site, a GitHub repo, or another destination. Replace the title, body copy, image, and button independently. |
| **Add Featured Repositories** | A section for highlighting public GitHub repositories you select. | Enter a repo and choose what each card shows. For example, show the latest release for BlockTok and commit activity for EF Limited. |

Both presets append below the existing homepage content. They neither create a new page nor replace what's already there. You can also build the same layouts one block at a time.

### Elements and layout

| Element | What it does | What you can change |
| :--- | :--- | :--- |
| **Section** | Groups related blocks into a distinct part of the page. | Outline label, width, alignment, background, and spacing. Add a Heading for a title visitors can see. |
| **Columns** | Places cards or other blocks side by side. | One to four desktop columns and the gap between them. On mobile, stack them, use up to two columns, or keep the desktop layout. Reducing the desktop count moves affected blocks into the last remaining column. |
| **Card** | Groups a project's title, description, image, and links in one panel. | Outline label, accent color, corner rounding, and the child blocks inside it. |
| **Heading** | Sets the page or section title and its place in the page outline. | Text, optional eyebrow, heading level (H1–H3), and visual size. Size and heading level can be set independently. |
| **Rich text** | Holds descriptions, notes, or instructions. | Body copy with bold, italics, inline code, bullet lists, and links. |
| **Image** | Shows a logo, screenshot, or illustration. | Upload or reuse an image, or provide an image URL. Set alt text, caption, aspect ratio, display size, crop focus, and cover/contain fit. Choose square, rounded, softer corners, or a circle. |
| **Button / Link** | Takes visitors to a page, app, release, or repository. | Label, destination, primary/secondary/ghost style, and whether to open in a new tab. |
| **GitHub repository** | Shows a selected public repo with optional live GitHub details. | Repo, custom title and description, link label, and the per-card controls below. |
| **Divider / Spacer** | Separates neighboring content with a rule or blank space. | Divider style or spacer height. |

Drag the grip to a **Place here** slot to reorder a block within its current container. Use a labeled **Move inside** or **Move into column** target to change containers. To move without dragging, click the grip or choose **Move block…** in the inspector. Choose **Swap with** to exchange two blocks in different columns of the same grid in one step. **Move block up/down** still reorders within the current container. Use the inspector to adjust width, alignment, background, padding, and device visibility where applicable. Check both Desktop and Mobile before publishing.

### GitHub repository cards

Enter an `owner/repository` pair or paste the repository's GitHub URL. Select the card and use **Show on this card** to choose metrics independently. The canvas and Preview show those details before you publish.

| Control | What visitors see when enabled |
| :--- | :--- |
| **Repository details** | Your choice of stars, forks, primary language, license, default branch, last push, and GitHub's combined open issues and pull requests count. |
| **Total commits** | The exact number of commits in the default branch's history. It is not a sum across all branches. |
| **Commits in last 30 days** | The default branch's count over a rolling 30-day window, not the previous calendar month. This switch is independent of **Total commits**. |
| **Recent commits** | Up to five linked commits from the default branch. Hide commit messages if you only want the IDs and available dates. This list is separate from the count switches. |
| **Show latest stable release** | A linked badge for the latest public stable release, with optional release date and attached asset count. Drafts and prereleases are excluded. |

Only public repositories are supported. The cards use public GitHub data and do not need additional GitHub App permissions. Live details are briefly cached and limited to the first twelve configured cards on a page. If GitHub cannot supply an exact count, it is omitted rather than estimated; your own card copy and repository link still work.

### From draft to public

1. **Edit** the page or add a preset. Upload a PNG, JPEG, WebP, or GIF up to 2 MiB from an Image block, or choose an existing upload from the media library. For a logo you want to show without cropping, try **Circle** with **Contain**.
2. **Preview** at desktop and mobile widths. Open the separate Preview to see the page without editor controls. Check link destinations, image crops, and the stats you've enabled.
3. **Save Draft** to keep your changes private. An uploaded image stays private until a published revision references it.
4. **Publish** to update what visitors see. **Revision history** can load a previous revision into a draft for editing or switch the live page back to it. You can also duplicate or archive existing pages.

Pages edits do not change BlockTok policy, GitHub retention, or Discord notification routing.

</details>

## Development and deployment

<details>
<summary><strong>Expand maintainer setup: branches, local checks, and production safeguards</strong></summary>

<br>

| Branch or configuration | Purpose |
| :--- | :--- |
| [`main`](https://github.com/itschase/itschase-apps/tree/main) | Default branch and repository landing page. Do not assume it contains every feature deployed to the hub. |
| [`production/apps`](https://github.com/itschase/itschase-apps/tree/production/apps) | Production feature source and Cloudflare Workers Builds deployment branch for the `apps` Worker. [Production changelog](https://github.com/itschase/itschase-apps/blob/production/apps/CHANGELOG.md). |
| [`wrangler.local.jsonc`](https://github.com/itschase/itschase-apps/blob/production/apps/wrangler.local.jsonc) | Isolated local Worker and integration test configuration. Do not deploy it. |
| [`wrangler.production.jsonc`](https://github.com/itschase/itschase-apps/blob/production/apps/wrangler.production.jsonc) | Live bindings and four queue consumers. Preserve existing Durable Object namespaces, KV, limits, secrets and variables. |

Run the following **from a checkout of `production/apps`** with Node.js and Bun available:

```sh
bun install --frozen-lockfile
npm test
npm run stage:check
npm run test:stage-runtime
```

Use `npm run stage:local` for the Cloudflare runtime locally. The standalone development server is useful for UI work, but it does not replace the Worker integration environment for durable scheduling or queue delivery. The local runtime suite uses simulated services rather than sending real Discord notifications or deleting GitHub runs.

Keep the four Durable Object roles separate: site and BlockTok policy state, BlockTok report publication, build notifications, and GitHub Management. Configure credentials using deployment secret settings. Do not replace the production resource bindings with local definitions. After a production deployment, verify public site and receiver readiness, anonymous denial for private APIs, and any deliberately configured test delivery separately.

</details>
