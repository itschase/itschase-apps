import { createBlock, type CardProps, type PageBlock } from "./cmsTypes";

function card(
  label: string, category: string, body: string, link: string, href: string,
  src: string, alt: string, accent: CardProps["accent"]
): PageBlock {
  const base = createBlock("card");
  const heading = createBlock("heading");
  const text = createBlock("richtext");
  const image = createBlock("image");
  const button = createBlock("button");
  return {
    ...base, props: { label, accent, radius: "large" },
    children: [
      { ...heading, props: { level: 3, text: label, eyebrow: category, size: "medium" } },
      { ...image, style: { ...image.style, width: "full", paddingY: "xs" }, props: { src, alt, aspect: "16:9", fit: "contain" } },
      { ...text, props: { text: body } },
      { ...button, props: { label: link, href, variant: "secondary", openInNewTab: false } },
    ]
  };
}

/** A new editable section, never a replacement page or a published seed. */
export function createApplicationsSection(): PageBlock {
  const section = createBlock("section");
  const heading = createBlock("heading");
  const intro = createBlock("richtext");
  const columns = createBlock("columns");
  return {
    ...section,
    style: { ...section.style, background: "transparent", paddingX: "none", width: "full" },
    props: { label: "Applications", preset: "applications" },
    children: [
      { ...heading, props: { text: "Applications", level: 2, size: "large" } },
      { ...intro, props: { text: "Open an app or visit its project repository for downloads and documentation." } },
      { ...columns, style: { ...columns.style, width: "full" }, props: {
        count: 2, gap: "md", mobileCount: 1,
        columns: [
          [card("BlockTok", "iPhone", "An unofficial TikTok tweak with quick controls for blocking creators and marking posts Not interested. Get the release and installation guide on GitHub.",
            "View BlockTok on GitHub", "https://github.com/itschase/BlockTok",
            "https://raw.githubusercontent.com/itschase/BlockTok/a680b8f054437d2343d0512fe8f3f1a917608bbc/docs/blocktok-banner.png",
            "BlockTok’s controls over TikTok’s For You feed", "violet")],
          [card("EF Limited Watcher", "Everfall", "Follow Everfall’s limited vehicle drops, explore the archive, and get stock updates through Discord.",
            "Open EF Limited Watcher", "https://everfall-limited-watcher.itschase.workers.dev/",
            "https://raw.githubusercontent.com/itschase/ef-limited/e44709ceca55ea8f2256027b636e52fff022efbd/docs/media/watcher-public-home.jpg",
            "EF Limited Watcher homepage showing recent vehicle listings", "teal")]
        ]
      } }
    ]
  };
}

/** Empty repo selection is intentional; the owner picks what to feature. */
export function createFeaturedRepositoriesSection(): PageBlock {
  const section = createBlock("section");
  const heading = createBlock("heading");
  const columns = createBlock("columns");
  return {
    ...section,
    props: { label: "Featured Repositories", preset: "featured-repositories" },
    style: { ...section.style, background: "transparent", paddingX: "none", width: "full" },
    children: [
      { ...heading, props: { text: "Featured Repositories", level: 2, size: "large" } },
      { ...columns, style: { ...columns.style, width: "full" }, props: {
        count: 2, gap: "md", mobileCount: 1, columns: [[createBlock("repository")], []]
      }}
    ]
  };
}
