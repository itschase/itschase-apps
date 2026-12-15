# Build the homepage Applications section

In Admin → Pages, select the homepage. Open **Pages and outline** if the sidebar is collapsed, then choose **Add Applications section**. The editor appends the section below the current blocks. It does not create a separate page or replace the homepage. The starter cards link to the BlockTok repository and the live Everfall Limited Watcher. The links are editable.

## Customize a section or card

| Select | Controls |
| --- | --- |
| Section | Outline label, width, alignment, background and spacing |
| Heading | Eyebrow, title, heading level and visual size; level remains independent of size |
| Columns | 1–4 desktop columns, spacing, and mobile stack, up-to-two or same-as-desktop layout |
| Card | Outline label, accent and corners. Choose a preset top accent or select **Custom** for a color picker and hex entry; add or reorder headings, rich text, images and links inside |
| Image | Upload or reuse private media, URL, alt text, caption, aspect, fit, crop focus, display size, shape, and an independent Show border switch |
| Button / Link | Label, destination, style and whether to open an external link in a new tab |

Drag the grip to reveal **Place here** slots for reordering within the current container. To change containers, use the labeled **Move inside** or **Move into column** target. The page has a separate **Move to end of page** target. These targets are separate from the **Add inside** buttons. On long pages, hold a dragged block near the top or bottom edge of the editing canvas to scroll without releasing it.

Click the grip or use **Move block…** in the inspector to choose a destination without dragging. Set the placement to the beginning or end. For blocks in different columns of the same grid, choose **Swap with** to exchange two blocks in one step while preserving their contents and neighboring positions. Use Move block up/down for sibling ordering. Reducing desktop columns moves contents into the last remaining column rather than deleting them.

## Review privately

1. To use a prior upload as the EF card’s image, select its Image block and choose **Choose from media library**. Set Shape to **Circle**, Fit to **Contain**, and add a useful alt description. A circle always uses a square frame; letterboxing follows the selected fit.
2. Switch between Desktop and Mobile in the canvas, then open Preview to see the page without editing controls.
3. Select **Save Draft** to keep the revision unpublished. Uploaded media is private unless a published revision references it. Use **Publish** only when the homepage is ready for visitors. Prior published revisions remain available in history.

The initial homepage seed is unchanged. No starter sections, drafts, assets, or publication are created by deploying this code.

## Feature public GitHub repositories

Choose **Add Featured Repositories** on the homepage or add an individual **GitHub repository** block from the block menu. The starter section is intentionally empty until you choose a repo. In the inspector, enter an owner/repository pair or direct GitHub repository URL, add a title or description, and choose the stats for that card. Use the existing columns and movement controls to arrange them.

- Choose stars, forks, language, license, default branch, last push, total commits, commits in the last 30 days, or GitHub's combined open issues and pull requests count. Both commit counts use the default branch. The 30-day window is rolling. If GitHub cannot return an exact total, that count stays hidden rather than being estimated. The combined metric follows GitHub's reporting and is labeled accordingly.
- Show zero to five recent commits from the default branch. Optionally hide commit subjects while keeping short commit IDs, dates and links.
- Selected stats appear directly on the canvas and in Preview without publishing the draft. The latest public stable release badge is optional, as are its publication date and attached asset count. A public visitor's API request can resolve only repo cards in the page's current published revision. Live details are capped at the first twelve configured cards on a page. Private repos are not fetched with credentials or supported.
- GitHub details are cached briefly. If the Worker is unable to read selected public data, the browser can read those same public GitHub endpoints without cookies, credentials, or a referrer. When GitHub is unavailable or rate-limited, the card keeps its authored text and GitHub link instead of displaying invented statistics.

Cards and GitHub repository blocks fill the row when each occupies its own column. Put Button / Link blocks last inside a card to keep its calls to action along the bottom. Repository buttons anchor there automatically. On mobile, stacked cards still size to their own content.
