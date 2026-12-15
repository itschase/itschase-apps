import { DEFAULT_REPOSITORY_PROPS, sanitizeRepositoryProps, type RepositoryProps } from "./featuredRepos";

export type BlockType =
  | "section"
  | "card"
  | "repository"
  | "heading"
  | "richtext"
  | "image"
  | "button"
  | "divider"
  | "columns"
  | "spacer";

export type SpacingToken = "none" | "xs" | "sm" | "md" | "lg" | "xl";
export type WidthToken = "narrow" | "medium" | "wide" | "full";
export type AlignToken = "left" | "center" | "right";
export type BackgroundToken = "transparent" | "surface" | "elevated" | "subtle";

export interface BlockStyle {
  paddingY: SpacingToken;
  paddingX: SpacingToken;
  marginY: SpacingToken;
  width: WidthToken;
  align: AlignToken;
  background: BackgroundToken;
  hideOnMobile?: boolean;
  hideOnDesktop?: boolean;
  stackOnMobile?: boolean;
}

export interface HeadingProps {
  level: 1 | 2 | 3;
  text: string;
  eyebrow?: string;
  size?: "auto" | "small" | "medium" | "large" | "display";
}

export interface RichTextProps {
  text: string;
}

export interface ImageProps {
  src: string;
  alt: string;
  caption?: string;
  aspect: "auto" | "16:9" | "4:3" | "1:1";
  fit: "cover" | "contain";
  shape?: "square" | "rounded" | "soft" | "circle";
  showBorder?: boolean;
  displaySize?: "small" | "medium" | "large" | "full";
  position?: "center" | "top" | "bottom";
  assetId?: string;
}

export interface ButtonProps {
  label: string;
  href: string;
  variant: "primary" | "secondary" | "ghost";
  openInNewTab?: boolean;
}

export interface DividerProps {
  variant: "hairline" | "spaced";
}

export interface ColumnsProps {
  count: 1 | 2 | 3 | 4;
  mobileCount?: 1 | 2 | "same";
  gap: "sm" | "md" | "lg";
  columns: PageBlock[][];
}

export interface SpacerProps {
  size: "xs" | "sm" | "md" | "lg" | "xl";
}

export interface SectionProps {
  label?: string;
  preset?: "applications" | "featured-repositories";
}

export const CARD_ACCENTS = {
  neutral: { label: "Neutral", color: "#525252" },
  violet: { label: "Violet", color: "#a78bfa" },
  teal: { label: "Teal", color: "#2dd4bf" },
  amber: { label: "Amber", color: "#fbbf24" },
  indigo: { label: "Indigo", color: "#818cf8" },
  blue: { label: "Blue", color: "#60a5fa" },
  sky: { label: "Sky", color: "#38bdf8" },
  emerald: { label: "Emerald", color: "#34d399" },
  lime: { label: "Lime", color: "#a3e635" },
  orange: { label: "Orange", color: "#fb923c" },
  red: { label: "Red", color: "#f87171" },
  rose: { label: "Rose", color: "#fb7185" },
  pink: { label: "Pink", color: "#f472b6" }
} as const;

export type CardAccent = keyof typeof CARD_ACCENTS | "custom";

export function normalizeAccentHex(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return undefined;
  const hex = match[1].toLowerCase();
  return "#" + (hex.length === 3 ? hex.split("").map(char => char + char).join("") : hex);
}

export function normalizeCardAccent(value: unknown): CardAccent {
  return typeof value === "string" && (value === "custom" || Object.hasOwn(CARD_ACCENTS, value))
    ? value as CardAccent : "neutral";
}

export interface CardProps {
  label: string;
  accent: CardAccent;
  accentColor?: string;
  radius: "small" | "medium" | "large";
}

export interface PageBlock {
  id: string;
  type: BlockType;
  style: BlockStyle;
  props:
    | SectionProps
    | CardProps
    | RepositoryProps
    | HeadingProps
    | RichTextProps
    | ImageProps
    | ButtonProps
    | DividerProps
    | ColumnsProps
    | SpacerProps;
  children?: PageBlock[];
}

export interface PageRevision {
  id: string;
  revNumber: number;
  createdAt: string;
  createdBy: string;
  note: string;
  title: string;
  slug: string;
  navLabel: string;
  showInNav: boolean;
  blocks: PageBlock[];
}

export interface PageDocument {
  id: string;
  isHome: boolean;
  title: string;
  slug: string;
  navLabel: string;
  showInNav: boolean;
  archived: boolean;
  draftBlocks: PageBlock[];
  draftVersion: number;
  updatedAt: string;
  publishedRevisionId: string | null;
  revisions: PageRevision[];
}

export interface PublicNavItem {
  id: string;
  slug: string;
  label: string;
}

export interface PublicPagePayload {
  id: string;
  isHome: boolean;
  title: string;
  slug: string;
  blocks: PageBlock[];
  publishedRevisionId: string | null;
}

export interface PublicSitePayload {
  siteName: string;
  nav: PublicNavItem[];
  home: PublicPagePayload;
}

export const RESERVED_PREFIXES = [
  "/admin",
  "/api",
  "/auth",
  "/blocktok",
  "/preview",
  "/assets",
  "/robots.txt",
  "/sitemap.xml",
  "/favicon.ico"
];

export const DEFAULT_BLOCK_STYLE: BlockStyle = {
  paddingY: "sm",
  paddingX: "none",
  marginY: "none",
  width: "medium",
  align: "left",
  background: "transparent",
  hideOnMobile: false,
  hideOnDesktop: false,
  stackOnMobile: true
};

export function createBlock(type: BlockType, id?: string): PageBlock {
  const blockId =
    id ||
    (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10));

  switch (type) {
    case "section":
      return {
        id: blockId,
        type: "section",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "lg", paddingX: "md", width: "wide", background: "surface" },
        props: { label: "Section" },
        children: []
      };
    case "card":
      return {
        id: blockId,
        type: "card",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "md", paddingX: "md", width: "full", background: "surface" },
        props: { label: "Card", accent: "neutral", radius: "medium" },
        children: []
      };
    case "repository":
      return { id: blockId, type, style: { ...DEFAULT_BLOCK_STYLE, width: "full", paddingY: "md", paddingX: "md", background: "surface" }, props: structuredClone(DEFAULT_REPOSITORY_PROPS) };
    case "heading":
      return {
        id: blockId,
        type: "heading",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "xs" },
        props: { level: 2, text: "Section heading" }
      };
    case "richtext":
      return {
        id: blockId,
        type: "richtext",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "xs" },
        props: { text: "Write concise, structured copy." }
      };
    case "image":
      return {
        id: blockId,
        type: "image",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "sm" },
        props: { src: "", alt: "", caption: "", aspect: "16:9", fit: "cover" }
      };
    case "button":
      return {
        id: blockId,
        type: "button",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "xs" },
        props: { label: "Learn more", href: "/", variant: "primary", openInNewTab: false }
      };
    case "divider":
      return {
        id: blockId,
        type: "divider",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "md" },
        props: { variant: "hairline" }
      };
    case "columns":
      return {
        id: blockId,
        type: "columns",
        style: { ...DEFAULT_BLOCK_STYLE, width: "wide", paddingY: "sm", stackOnMobile: true },
        props: { count: 2, gap: "md", columns: [[], []] }
      };
    case "spacer":
      return {
        id: blockId,
        type: "spacer",
        style: { ...DEFAULT_BLOCK_STYLE, paddingY: "none" },
        props: { size: "md" }
      };
  }
}

export function isSafeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Block ASCII control characters & whitespace obfuscation
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 31 || code === 127) return false;
  }
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//") && !trimmed.includes("\\");
  }
  if (trimmed.startsWith("#")) {
    return trimmed.length > 1;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

export function normalizeSlug(raw: string, isHome = false): string {
  if (isHome) return "/";
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "/") return "/";
  const stripped = trimmed.replace(/^\/+|\/+$/g, "");
  return "/" + stripped;
}

export function validateSlug(raw: string, isHome = false): { valid: boolean; slug: string; error?: string } {
  const slug = normalizeSlug(raw, isHome);
  if (isHome) {
    return slug === "/" ? { valid: true, slug } : { valid: false, slug, error: "Homepage slug must remain /." };
  }
  if (slug === "/") {
    return { valid: false, slug, error: "Only the homepage can use /." };
  }
  if (slug.length > 80) {
    return { valid: false, slug, error: "Slug must be 80 characters or fewer." };
  }
  if (!/^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(slug)) {
    return {
      valid: false,
      slug,
      error: "Slug must contain lowercase letters, numbers, and hyphens (e.g. /about or /tools/blocktok)."
    };
  }
  for (const reserved of RESERVED_PREFIXES) {
    if (slug === reserved || slug.startsWith(reserved + "/")) {
      return { valid: false, slug, error: `The route "${reserved}" is reserved.` };
    }
  }
  return { valid: true, slug };
}

const VALID_SPACING = new Set<SpacingToken>(["none", "xs", "sm", "md", "lg", "xl"]);
const VALID_WIDTH = new Set<WidthToken>(["narrow", "medium", "wide", "full"]);
const VALID_ALIGN = new Set<AlignToken>(["left", "center", "right"]);
const VALID_BG = new Set<BackgroundToken>(["transparent", "surface", "elevated", "subtle"]);
const VALID_TYPES = new Set<BlockType>([
  "section",
  "card",
  "repository",
  "heading",
  "richtext",
  "image",
  "button",
  "divider",
  "columns",
  "spacer"
]);

export function sanitizeBlockStyle(raw: unknown): BlockStyle {
  const s = (raw && typeof raw === "object" ? raw : {}) as Partial<BlockStyle>;
  return {
    paddingY: VALID_SPACING.has(s.paddingY as SpacingToken) ? (s.paddingY as SpacingToken) : "sm",
    paddingX: VALID_SPACING.has(s.paddingX as SpacingToken) ? (s.paddingX as SpacingToken) : "none",
    marginY: VALID_SPACING.has(s.marginY as SpacingToken) ? (s.marginY as SpacingToken) : "none",
    width: VALID_WIDTH.has(s.width as WidthToken) ? (s.width as WidthToken) : "medium",
    align: VALID_ALIGN.has(s.align as AlignToken) ? (s.align as AlignToken) : "left",
    background: VALID_BG.has(s.background as BackgroundToken) ? (s.background as BackgroundToken) : "transparent",
    hideOnMobile: Boolean(s.hideOnMobile),
    hideOnDesktop: Boolean(s.hideOnDesktop),
    stackOnMobile: s.stackOnMobile !== false
  };
}

export function sanitizeBlocks(raw: unknown, depth = 0): PageBlock[] {
  if (!Array.isArray(raw) || depth > 4) return [];
  const out: PageBlock[] = [];
  for (const item of raw.slice(0, 120)) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const type = candidate.type as BlockType;
    if (!VALID_TYPES.has(type)) continue;
    const id =
      typeof candidate.id === "string" && /^[a-zA-Z0-9_-]{1,36}$/.test(candidate.id)
        ? candidate.id
        : createBlock(type).id;
    const style = sanitizeBlockStyle(candidate.style);
    const props = (candidate.props && typeof candidate.props === "object"
      ? candidate.props
      : {}) as Record<string, unknown>;

    switch (type) {
      case "section": {
        const label = typeof props.label === "string" ? props.label.slice(0, 60) : "Section";
        out.push({
          id,
          type,
          style,
          props: { label, ...(props.preset === "applications" || props.preset === "featured-repositories" ? { preset: props.preset } : {}) },
          children: sanitizeBlocks(candidate.children, depth + 1)
        });
        break;
      }
      case "card": {
        const label = typeof props.label === "string" ? props.label.slice(0, 80) : "Card";
        const accent = normalizeCardAccent(props.accent);
        const accentColor = normalizeAccentHex(props.accentColor);
        const radius = props.radius === "small" || props.radius === "large" ? props.radius : "medium";
        out.push({ id, type, style, props: { label, accent, radius, ...(accentColor ? { accentColor } : {}) }, children: sanitizeBlocks(candidate.children, depth + 1) });
        break;
      }
      case "repository":
        out.push({ id, type, style, props: sanitizeRepositoryProps(props) });
        break;
      case "heading": {
        const level = props.level === 1 || props.level === 2 || props.level === 3 ? props.level : 2;
        const text = typeof props.text === "string" ? props.text.slice(0, 300) : "";
        const eyebrow = typeof props.eyebrow === "string" ? props.eyebrow.slice(0, 100) : "";
        const size = props.size === "small" || props.size === "medium" || props.size === "large" || props.size === "display" ? props.size : "auto";
        out.push({ id, type, style, props: { level, text, ...(eyebrow ? { eyebrow } : {}), ...(size !== "auto" ? { size } : {}) } });
        break;
      }
      case "richtext": {
        const text = typeof props.text === "string" ? props.text.slice(0, 8000) : "";
        out.push({ id, type, style, props: { text } });
        break;
      }
      case "image": {
        const rawSrc = typeof props.src === "string" ? props.src.trim().slice(0, 1000) : "";
        const src = rawSrc && isSafeUrl(rawSrc) ? rawSrc : "";
        const alt = typeof props.alt === "string" ? props.alt.slice(0, 240) : "";
        const caption = typeof props.caption === "string" ? props.caption.slice(0, 300) : "";
        const aspect =
          props.aspect === "16:9" || props.aspect === "4:3" || props.aspect === "1:1" ? props.aspect : "auto";
        const fit = props.fit === "contain" ? "contain" : "cover";
        const shape = props.shape === "square" || props.shape === "rounded" || props.shape === "soft" || props.shape === "circle" ? props.shape : undefined;
        const displaySize = props.displaySize === "small" || props.displaySize === "medium" || props.displaySize === "large" || props.displaySize === "full" ? props.displaySize : undefined;
        const position = props.position === "top" || props.position === "bottom" || props.position === "center" ? props.position : undefined;
        const assetId =
          typeof props.assetId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(props.assetId)
            ? props.assetId
            : undefined;
        out.push({ id, type, style, props: { src, alt, caption, aspect, fit, ...(shape ? { shape } : {}), ...(typeof props.showBorder === "boolean" ? { showBorder: props.showBorder } : {}), ...(displaySize ? { displaySize } : {}), ...(position ? { position } : {}), ...(assetId ? { assetId } : {}) } });
        break;
      }
      case "button": {
        const label = typeof props.label === "string" ? props.label.slice(0, 80) : "Link";
        const rawHref = typeof props.href === "string" ? props.href.trim().slice(0, 1000) : "/";
        const href = isSafeUrl(rawHref) ? rawHref : "/";
        const variant =
          props.variant === "secondary" || props.variant === "ghost" ? props.variant : "primary";
        const openInNewTab = Boolean(props.openInNewTab);
        out.push({ id, type, style, props: { label, href, variant, openInNewTab } });
        break;
      }
      case "divider": {
        const variant = props.variant === "spaced" ? "spaced" : "hairline";
        out.push({ id, type, style, props: { variant } });
        break;
      }
      case "columns": {
        const count = props.count === 1 || props.count === 3 || props.count === 4 ? props.count : 2;
        const mobileCount = props.mobileCount === 1 || props.mobileCount === 2 || props.mobileCount === "same" ? props.mobileCount : undefined;
        const gap = props.gap === "sm" || props.gap === "lg" ? props.gap : "md";
        const rawCols = Array.isArray(props.columns) ? props.columns : [];
        const columns: PageBlock[][] = Array.from({ length: count }, (_, idx) =>
          sanitizeBlocks(rawCols[idx], depth + 1)
        );
        out.push({ id, type, style, props: { count, gap, columns, ...(mobileCount !== undefined ? { mobileCount } : {}) } });
        break;
      }
      case "spacer": {
        const size = VALID_SPACING.has(props.size as SpacingToken) && props.size !== "none"
          ? (props.size as SpacerProps["size"])
          : "md";
        out.push({ id, type, style, props: { size } });
        break;
      }
    }
  }
  return out;
}

export function collectAssetIdsFromBlocks(blocks: PageBlock[], into = new Set<string>()): Set<string> {
  for (const block of blocks) {
    if (block.type === "image") {
      const p = block.props as ImageProps;
      if (p.assetId) into.add(p.assetId);
      const match = /^\/api\/(?:admin|public)\/media\/([a-zA-Z0-9_-]+)$/.exec(p.src);
      if (match) into.add(match[1]);
    } else if ((block.type === "section" || block.type === "card") && block.children) {
      collectAssetIdsFromBlocks(block.children, into);
    } else if (block.type === "columns") {
      const c = block.props as ColumnsProps;
      for (const col of c.columns) {
        collectAssetIdsFromBlocks(col, into);
      }
    }
  }
  return into;
}

export type InlineSegment =
  | { kind: "text"; value: string }
  | { kind: "bold"; value: string }
  | { kind: "italic"; value: string }
  | { kind: "code"; value: string }
  | { kind: "link"; label: string; href: string };

/**
 * Safe inline rich-text tokenizer (no HTML parsing, no raw script/style injection).
 * Supports **bold**, *italic*, `code`, and [label](safe-url).
 */
export function parseInlineRichText(line: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", value: line.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      segments.push({ kind: "bold", value: token.slice(2, -2) });
    } else if (token.startsWith("*") && token.endsWith("*")) {
      segments.push({ kind: "italic", value: token.slice(1, -1) });
    } else if (token.startsWith("`") && token.endsWith("`")) {
      segments.push({ kind: "code", value: token.slice(1, -1) });
    } else if (token.startsWith("[")) {
      const closeBracket = token.indexOf("]");
      const label = token.slice(1, closeBracket);
      const href = token.slice(closeBracket + 2, -1).trim();
      if (isSafeUrl(href)) {
        segments.push({ kind: "link", label, href });
      } else {
        segments.push({ kind: "text", value: label });
      }
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < line.length) {
    segments.push({ kind: "text", value: line.slice(lastIndex) });
  }
  return segments;
}
