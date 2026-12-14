# Changelog

## 2026-12-14

- Each build status now posts a separate Discord message. Live notifications, tests and resends share the same template across projects, even for configurations saved with the previous update setting or event overrides.
- Custom status emojis in standard embed headings now use the Discord-hosted image as the heading icon. Previews use the same rendering path, including for imported webhooks.

## 2026-12-13

- GitHub Management Settings now walks through app registration, installation, Worker secrets and connection testing. Owners can generate and replace a webhook secret, copy the setup and webhook URLs, and verify the latest signed delivery without triggering cleanup.

- Added GitHub Management for owner-only Actions cleanup. BlockTok and ef-limited start paused with seven-day retention. Check before enabling deletion, monitor progress, and review confirmed deletions and errors after each manual or scheduled job. Additional repositories can be selected from the connected GitHub App installation.

- Test sends report delivery beside the preview and resends keep the current history filter. Admin tabs remember selection during refresh and browser navigation. The notifier editor remembers the saved project, sample event and template without placing credentials or drafts in the URL.

- Added shared status emoji, label and color overrides per build event. Pick static or animated application emojis from the Discord bot or paste custom emoji markup. Existing templates keep their defaults until changed.

- The Discord destination panel opens with the current server and channel selected, keeps their labels visible while loading, and lets you cancel a channel change before making a new webhook.

- Moved event, template and message update settings to one shared panel. Each project now shows its own destination without other projects’ webhooks. Save actions stay in the page flow so channel selection remains unobstructed.

- Grouped Discard and Save changes together in the notifier editor so they stay aligned when a status message wraps. Channel assignment now explains when notifications still need to be enabled.

- Centralized Cloudflare build notifications for Apps, EmoteDepot, Everfall Limited Watcher and Intendant. The Apps Worker handles all four queues and all four build states, including starts and cancellations for EmoteDepot.
- Added Discord server and channel selection, bot-managed webhook creation and reuse, owner-only URL access, custom identities, shared templates, event routing and delivery history. The editor keeps unsaved notifier changes when a webhook is saved.
- Added production queue bindings, branch-specific deployment instructions and integration tests for message updates, retries, credential isolation and channel selection.
- Preserved the deployed BlockTok version controls, bounded version-check history and receiver behavior in the production source so automatic builds retain those features.
