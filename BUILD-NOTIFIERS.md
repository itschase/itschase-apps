# Cloudflare Build Notifiers

[Open the owner console](https://apps.itschase.workers.dev/admin/cloudflare-build-notifiers). Choose **Configure** on an existing project. Worker names are unique. The Apps Worker name is `apps`, its GitHub repository is `itschase/itschase-apps` and its production branch is `production/apps`.

## Connect Discord

1. Under **Discord destination**, the current server and channel appear in the selectors. To change them, choose a server that itsChase Apps belongs to, then a text or announcement channel. Give the bot View Channel and Manage Webhooks in that channel.
2. **Use this channel** creates or reuses a webhook belonging to the bot immediately. It assigns the channel to the four events in the draft. Saving the draft replaces the old routing. A discarded draft leaves the saved webhook available.
3. Configure the sender name, picture and template. An uploaded or selected avatar becomes public at its avatar URL when saved, even for a disabled notifier. The sender and avatar overrides apply to individual Discord messages.
4. Review **Enabled**. The overview’s **Shared notification settings** controls events and the template for all projects. Each enabled status creates its own message. Legacy update flags and event-specific templates are ignored. Project details and branch filters are collapsed in the channel editor. Save changes. Pick an event and send a labeled test. Tests use active destinations even if the project is disabled. Check Discord and History before relying on a new route.
5. For manual destinations use **Webhooks**. The owner can identify a channel, reveal its encrypted URL for a minute, copy it or rotate the credential. Removing a destination from Apps leaves the webhook in Discord. Never put webhook URLs in variables, logs, source or chat.

## Status variables

Open Variables and select Bot emojis for a build state, or paste a Unicode emoji, `<:name:id>` or `<a:name:id>` with the numeric Discord emoji ID. Refresh the list after uploading new application emojis to itsChase Apps. Save changes to apply the values across all projects. Reset restores a single event's defaults. Templates must reference {{build.status_emoji}}, {{build.status}} or {{build.color}} to use those overrides. The raw event key remains available as {{notification.event}}.

## Production inventory

| Worker | Production branch | Queue | Previous consumer, disconnected |
|---|---|---|---|
| apps | production/apps | apps-build-alerts | none |
| emotedepot | main | emotedepot-build-alerts | emotedepot-build-notifier |
| everfall-limited-watcher | master | everfall-build-alerts | everfall-build-notifier |
| intendant | main | intendant-build-alerts | intendant-build-notifier |

Apps is the single consumer of all four queues. Each subscribes to build.started, build.succeeded, build.failed and build.canceled. Queue batch size and concurrency are one, with one second maximum wait, five retries, 30-second retry delay and 24-hour retention. Manual Wrangler and dashboard uploads are outside Workers Builds.

A new project needs a Workers Builds trigger and subscription, a queue named after its Worker with the suffix -build-alerts, and a corresponding consumer entry in wrangler.production.jsonc. A notifier save only configures routing and Discord. Keep production queue assignments in sync with the repository.

## Deployment and recovery

Run npm test, npm run stage:check and npm run test:stage-runtime in order. The latter uses local Miniflare and simulated Discord. Push reviewed production code to production/apps. The Apps trigger runs npm test and npm run build before deploying wrangler.production.jsonc. Keep all three Durable Object classes, existing secrets, bindings and environment variables. Never deploy the local configuration.

The standalone notifiers have been disconnected and retained for recovery. Previous Worker versions were EmoteDepot f7e5ca9e-7e81-43cd-a59f-2eace9f70b48, Everfall c4fdc79d-95d8-4a9c-ac21-b1d9c98b9f72 and Intendant fcecb1c6-c7c0-4f60-ae55-f3d1d3be09ae. To revert a queue, pause delivery, confirm pending work, change its sole consumer, verify, update deployment configuration and resume. Legacy EmoteDepot handled outcomes only. Avoid deploying temporary migration versions. The first post-migration Apps version with channel selection is 04f85846-e41d-4fdb-a430-1df7586dc8aa.

- Configure {{project.name}}, {{git.short_commit}} and other values using Variables. Optional values support {{build.branch | default:"Unknown"}}. Project values override globals. Mentions are disabled.
- The latest 100 delivery records are shown. Build details expire after 30 days. A lost Discord acknowledgment may result in duplicate delivery. Retryable entries can persist after retries end. Manual resend uses current settings. Build IDs prefixed notifier-test- are always labeled as tests.
- The last 20 changes support configuration restore. Credentials are excluded from exports and cannot be restored from configuration history. Keep the base64 AES-256 NOTIFIER_KEY stable. Changing it without re-encryption requires re-entering webhook credentials. NOTIFIER_ACCOUNT identifies the permitted Cloudflare account.
