import * as React from "react";
import { ImageOff } from "lucide-react";
import {
  isSafeUrl,
  parseInlineRichText,
  type AlignToken,
  type BackgroundToken,
  type ButtonProps,
  type CardProps,
  normalizeCardAccent,
  normalizeAccentHex,
  type ColumnsProps,
  type DividerProps,
  type HeadingProps,
  type ImageProps,
  type PageBlock,
  type RichTextProps,
  type SpacerProps,
  type SpacingToken,
  type WidthToken
} from "@shared/cmsTypes";
import { cn } from "@/lib/utils";
import { COMMIT_COUNT_STATS, normalizeRepository, REPO_STATS, type RepositoryProps, type RepositorySnapshot } from "@shared/featuredRepos";
import { createPublicRepoReader } from "@shared/repoReader";

const PADDING_Y: Record<SpacingToken, string> = {
  none: "py-0",
  xs: "py-2",
  sm: "py-4",
  md: "py-7",
  lg: "py-11",
  xl: "py-16"
};

const PADDING_X: Record<SpacingToken, string> = {
  none: "px-0",
  xs: "px-2",
  sm: "px-4",
  md: "px-6",
  lg: "px-10",
  xl: "px-14"
};

const MARGIN_Y: Record<SpacingToken, string> = {
  none: "my-0",
  xs: "my-1",
  sm: "my-3",
  md: "my-6",
  lg: "my-10",
  xl: "my-14"
};

const WIDTH_CLASS: Record<WidthToken, string> = {
  narrow: "max-w-xl",
  medium: "max-w-3xl",
  wide: "max-w-5xl",
  full: "max-w-none"
};

const ALIGN_CLASS: Record<AlignToken, string> = {
  left: "text-left items-start",
  center: "text-center items-center mx-auto",
  right: "text-right items-end ml-auto"
};

const BG_CLASS: Record<BackgroundToken, string> = {
  transparent: "bg-transparent",
  surface: "bg-card border border-border rounded-lg",
  elevated: "bg-[#161619] border border-border rounded-lg",
  subtle: "bg-[#101012] rounded-lg"
};

const SPACER_CLASS: Record<SpacerProps["size"], string> = {
  xs: "h-3",
  sm: "h-6",
  md: "h-12",
  lg: "h-20",
  xl: "h-28"
};

const DESKTOP_COLS = { 1: "md:grid-cols-1", 2: "md:grid-cols-2", 3: "md:grid-cols-3", 4: "md:grid-cols-4" };
const GRID_COLS = { 1: "grid-cols-1", 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" };
const CARD_ACCENT = {
  neutral: "border-t-neutral-600", violet: "border-t-violet-400", teal: "border-t-teal-400", amber: "border-t-amber-400",
  indigo: "border-t-indigo-400", blue: "border-t-blue-400", sky: "border-t-sky-400", emerald: "border-t-emerald-400",
  lime: "border-t-lime-400", orange: "border-t-orange-400", red: "border-t-red-400", rose: "border-t-rose-400", pink: "border-t-pink-400"
};
const CARD_RADIUS = { small: "rounded-md", medium: "rounded-xl", large: "rounded-2xl" };
const HEADING_SIZE = {
  small: "text-base sm:text-lg", medium: "text-xl sm:text-2xl",
  large: "text-2xl sm:text-3xl", display: "text-3xl sm:text-4xl",
};

function RichTextBody({ text }: { text: string }) {
  const paragraphs = text.split(/\n{2,}/);
  return (
    <div className="space-y-4 break-words text-[15px] leading-relaxed text-neutral-300">
      {paragraphs.map((para, pIdx) => {
        const lines = para.split("\n").filter((l) => l.length > 0);
        const isBulletList = lines.length > 0 && lines.every((l) => /^\s*[-*]\s+/.test(l));
        if (isBulletList) {
          return (
            <ul key={pIdx} className="list-disc space-y-1.5 pl-5">
              {lines.map((line, lIdx) => (
                <li key={lIdx}>{renderInline(line.replace(/^\s*[-*]\s+/, ""))}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={pIdx}>
            {lines.map((line, lIdx) => (
              <React.Fragment key={lIdx}>
                {lIdx > 0 && <br />}
                {renderInline(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function renderInline(line: string): React.ReactNode[] {
  return parseInlineRichText(line).map((seg, idx) => {
    switch (seg.kind) {
      case "bold":
        return (
          <strong key={idx} className="font-semibold text-foreground">
            {seg.value}
          </strong>
        );
      case "italic":
        return (
          <em key={idx} className="italic text-neutral-200">
            {seg.value}
          </em>
        );
      case "code":
        return (
          <code
            key={idx}
            className="rounded bg-neutral-900 px-1.5 py-0.5 font-mono text-[13px] text-neutral-200 border border-border"
          >
            {seg.value}
          </code>
        );
      case "link":
        return (
          <a
            key={idx}
            href={seg.href}
            target={seg.href.startsWith("http") ? "_blank" : undefined}
            rel={seg.href.startsWith("http") ? "noopener noreferrer" : undefined}
            className="underline decoration-neutral-600 underline-offset-4 transition-colors hover:text-foreground hover:decoration-neutral-300"
          >
            {seg.label}
          </a>
        );
      default:
        return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
    }
  });
}

const IMAGE_SIZE = { small: "max-w-24", medium: "max-w-44", large: "max-w-xs", full: "max-w-none" };
const IMAGE_SHAPE = { square: "rounded-none", rounded: "rounded-md", soft: "rounded-2xl", circle: "rounded-full" };
const IMAGE_POSITION = { center: "object-center", top: "object-top", bottom: "object-bottom" };

function ImageBlockView({ props, isPublic, align }: { props: ImageProps; isPublic: boolean; align: AlignToken }) {
  const [failed, setFailed] = React.useState(false);
  const resolvedSrc = React.useMemo(() => {
    if (isPublic && props.assetId) {
      return `/api/public/media/${encodeURIComponent(props.assetId)}`;
    }
    if (!props.src || !isSafeUrl(props.src)) return "";
    return props.src;
  }, [isPublic, props.assetId, props.src]);

  React.useEffect(() => {
    setFailed(false);
  }, [resolvedSrc]);

  const shape = props.shape ?? "rounded";
  const framed = props.showBorder !== false;
  const boxClass = cn("w-full", IMAGE_SIZE[props.displaySize ?? "full"], align === "center" ? "mx-auto" : align === "right" ? "ml-auto" : "");
  const aspectClass =
    shape === "circle" ? "aspect-square" : props.aspect === "16:9"
      ? "aspect-video"
      : props.aspect === "4:3"
        ? "aspect-[4/3]"
        : props.aspect === "1:1"
          ? "aspect-square"
          : "";

  if (!resolvedSrc || failed) {
    return (
      <div
        className={cn(
          boxClass, IMAGE_SHAPE[shape],
          "flex flex-col items-center justify-center gap-2 overflow-hidden p-2 text-center text-xs text-muted-foreground",
          framed && "border border-dashed border-border bg-[#0d0d10]",
          aspectClass || "min-h-[180px]"
        )}
      >
        <ImageOff className="h-5 w-5 text-neutral-600" />
        <span>{props.alt || "Image unavailable"}</span>
      </div>
    );
  }

  return (
    <figure className={cn(boxClass, "space-y-2")}>
      <div className={cn("w-full overflow-hidden", framed && "border border-border bg-[#0d0d10]", IMAGE_SHAPE[shape], aspectClass)}>
        <img
          src={resolvedSrc}
          alt={props.alt || ""}
          referrerPolicy="no-referrer"
          loading="lazy" decoding="async"
          onError={() => setFailed(true)}
          className={cn(
            "h-full w-full",
            props.fit === "contain" ? "object-contain" : "object-cover",
            IMAGE_POSITION[props.position ?? "center"]
          )}
        />
      </div>
      {props.caption && (
        <figcaption className="text-xs text-muted-foreground">{props.caption}</figcaption>
      )}
    </figure>
  );
}

// Browsers use the same public-only field projection if the shared Worker IP
// cannot fetch GitHub. Never send cookies, credentials, or the homepage URL.
const readBrowserRepo = createPublicRepoReader((input, init) => fetch(input, {
  ...init, headers: {Accept:"application/vnd.github+json"},
  mode: "cors", credentials: "omit", referrerPolicy: "no-referrer"
}));

function RepositoryView({ id, props: p, slug, isPublic, editing, stretch }: {
  id: string; props: RepositoryProps; slug?: string; isPublic: boolean; editing: boolean; stretch: boolean;
}) {
  const name = normalizeRepository(p.repository);
  const href = name ? "https://github.com/" + name : "";
  const preview = new URLSearchParams({
    repository:name, stats:p.stats.join(","), commits:String(p.commitLimit), messages:p.showCommitMessages?"1":"0",
    release:p.showRelease?"1":"0", releaseDate:p.showReleaseDate?"1":"0", releaseAssets:p.showReleaseAssets?"1":"0"
  });
  const endpoint = !name || (!p.stats.length && p.commitLimit === 0 && !p.showRelease)
    ? "" : isPublic
      ? slug ? "/api/public/featured-repository?" + new URLSearchParams({slug,block:id}) : ""
      : "/api/admin/featured-repository?" + preview;
  const [result, setResult] = React.useState<{url:string; data:RepositorySnapshot|null}|null>(null);
  React.useEffect(() => {
    if (!endpoint) return;
    const abort = new AbortController();
    const selected = p;
    const timer = window.setTimeout(async () => {
      const r = await fetch(endpoint,{signal:abort.signal,credentials:isPublic?"omit":"same-origin"}).catch(()=>null);
      if (abort.signal.aborted) return;
      let data = r?.ok ? (await r.json().catch(()=>null) as {snapshot?:RepositorySnapshot|null} | null)?.snapshot ?? null : null;
      // Do not use fallback to override a denied/removed published card or a signed-out editor.
      const canFallback = r?.ok || (r && r.status >= 500);
      if (canFallback && (!data || COMMIT_COUNT_STATS.some(key => selected.stats.includes(key) && data?.stats[key] === undefined) || (selected.commitLimit > 0 && data.commits === null)
          || (selected.showRelease && (!data.release || data.release.state === "unavailable")))) {
        const direct = await readBrowserRepo(selected);
        if (direct) data = data ? {
          ...data,
          stats: {...direct.stats,...data.stats},
          commits: data.commits ?? direct.commits,
          ...(direct.release && (!data.release || data.release.state === "unavailable") ? {release:direct.release} : {})
        } : direct;
      }
      if (!abort.signal.aborted) setResult({url:endpoint,data});
    }, editing ? 650 : 0);
    return () => { window.clearTimeout(timer); abort.abort(); };
    // The endpoint and settings signature include every data selection; title/body changes need no fetch.
  }, [endpoint, isPublic, editing, String(preview)]);
  const data = endpoint && result?.url === endpoint ? result.data : null;
  const countsMissing = COMMIT_COUNT_STATS.some(key => p.stats.includes(key) && data?.stats[key] === undefined);
  if (!name && !editing && !p.title) return null;
  return (
    <article className={cn("min-w-0 break-words", stretch ? "flex flex-1 flex-col gap-3" : "space-y-3")}>
      {name && <p className="text-xs text-muted-foreground">{name}</p>}
      <h3 className="text-lg font-semibold text-foreground">{p.title || name.split("/")[1] || "Select a GitHub repository"}</h3>
      {p.body && <RichTextBody text={p.body} />}
      {data && <dl className="flex flex-wrap gap-2">
        {REPO_STATS.filter(([key]) => p.stats.includes(key) && data.stats[key] !== undefined).map(([key,label]) => {
          const v = data.stats[key]!;
          const value = key === "lastPush" && typeof v === "string" && Number.isFinite(Date.parse(v)) ? v.slice(0,10) : v;
          return <div key={key} className="flex flex-wrap gap-x-1 rounded-md border border-border px-2 py-1 text-xs"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>;
        })}
      </dl>}
      {p.commitLimit > 0 && Boolean(data?.commits?.length) && (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground">Recent commits</p>
          <ul className="space-y-2">
            {data?.commits?.map(c => <li key={c.sha} className="text-xs">
              <a className="inline-flex items-baseline gap-2 rounded underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring" href={href+"/commit/"+c.sha}>
                <code className="shrink-0 text-muted-foreground">{c.sha.slice(0,7)}</code>
                <span>{c.message || "View commit"}</span>
              </a>
              {c.date && <time className="ml-2 whitespace-nowrap text-muted-foreground" dateTime={c.date}>{c.date.slice(0,10)}</time>}
            </li>)}
          </ul>
        </div>
      )}
      {p.showRelease && data?.release?.state === "available" && (() => {
        const rel = data.release;
        const version = <span className="inline-flex rounded border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-mono text-xs font-medium text-emerald-200">{rel.tag}</span>;
        return <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground">Latest stable release</p>
          {editing ? version : <a href={href+"/releases/tag/"+encodeURIComponent(rel.tag)} className="inline-flex rounded underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring">{version}</a>}
          {rel.title && rel.title !== rel.tag && <p className="text-sm text-foreground">{rel.title}</p>}
          {(p.showReleaseDate && rel.publishedAt || p.showReleaseAssets && rel.assets !== undefined) && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {p.showReleaseDate && rel.publishedAt && <time dateTime={rel.publishedAt}>{rel.publishedAt.slice(0,10)}</time>}
            {p.showReleaseAssets && rel.assets !== undefined && <span>{rel.assets} release {rel.assets === 1 ? "asset" : "assets"}</span>}
          </div>}
        </div>;
      })()}
      {p.showRelease && data?.release?.state === "none" && editing &&
        <p className="text-xs text-muted-foreground">This repository has no stable release yet.</p>}
      {editing && endpoint && result?.url !== endpoint &&
        <p role="status" className="text-xs text-muted-foreground">Loading GitHub details…</p>}
      {endpoint && result?.url === endpoint && (!data || countsMissing || (p.commitLimit > 0 && data.commits === null) || (p.showRelease && data.release?.state === "unavailable")) &&
        <p role="status" className="text-xs text-muted-foreground">Some GitHub details are temporarily unavailable. Check that the repository is public and the name is correct.</p>}
      {editing && name && !endpoint && <p className="text-xs text-muted-foreground">Select stats, commits, or a release in the inspector to show them here.</p>}
      {editing && p.repository && !name && <p className="text-xs text-muted-foreground">Enter a public GitHub repository to load its details.</p>}
      {href && p.linkLabel && (
        <div className={stretch ? "mt-auto pt-1" : undefined}>
          {editing
            ? <span className="inline-flex rounded-md border border-border px-3 py-2 text-sm font-medium">{p.linkLabel}</span>
            : <a href={href} className="inline-flex rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">{p.linkLabel}</a>}
        </div>
      )}
    </article>
  );
}

export interface EditorBlockContext {
  selectedId: string | null;
  editingTextId: string | null;
  viewportMode: "desktop" | "mobile";
  onSelect: (id: string) => void;
  onStartInlineEdit: (id: string) => void;
  onFinishInlineEdit: () => void;
  onChangeInlineText: (id: string, nextText: string) => void;
  renderDropZone?: (parentId: string | null, colIndex?: number) => React.ReactNode;
  wrapBlock?: (block: PageBlock, rendered: React.ReactNode, index: number, parentId: string | null, layout: { stretch: boolean; pushToBottom: boolean }) => React.ReactNode;
}

export function PageRenderer({
  blocks,
  isPublic = true,
  viewport = "desktop",
  pageSlug,
  onNavigate,
  editor
}: {
  blocks: PageBlock[];
  isPublic?: boolean;
  viewport?: "desktop" | "mobile";
  pageSlug?: string;
  onNavigate?: (href: string) => void;
  editor?: EditorBlockContext;
}) {
  const renderBlockList = (list: PageBlock[], parentId: string | null, stretch = false, footerIndex = -1): React.ReactNode => {
    return list.map((block, index) => {
      const s = block.style;
      const pushToBottom = index === footerIndex;
      if (isPublic && block.type === "repository" && !normalizeRepository((block.props as RepositoryProps).repository) && !(block.props as RepositoryProps).title) return null;
      const isHiddenOnMobile = Boolean(s.hideOnMobile);
      const isHiddenOnDesktop = Boolean(s.hideOnDesktop);
      const visibilityClass = editor
        ? viewport === "mobile"
          ? isHiddenOnMobile
            ? "opacity-40"
            : ""
          : isHiddenOnDesktop
            ? "opacity-40"
            : ""
          : !isPublic
            ? (viewport === "mobile" ? isHiddenOnMobile : isHiddenOnDesktop) ? "hidden" : ""
            : isHiddenOnMobile && isHiddenOnDesktop
              ? "hidden"
              : cn(isHiddenOnMobile && (stretch ? "hidden md:flex" : "hidden md:block"), isHiddenOnDesktop && "md:hidden");

      const card = block.type === "card" ? block.props as CardProps : null;
      const accent = card ? normalizeCardAccent(card.accent) : "neutral";
      const accentColor = accent === "custom" ? normalizeAccentHex(card?.accentColor) : undefined;
      const wrapperClass = cn(
        "w-full min-w-0",
        WIDTH_CLASS[s.width],
        PADDING_Y[s.paddingY],
        PADDING_X[s.paddingX],
        MARGIN_Y[s.marginY],
        BG_CLASS[s.background],
        block.type === "card" && "border border-border border-t-2",
        stretch && "flex flex-1 flex-col",
        pushToBottom && !editor && "mt-auto",
        card && CARD_ACCENT[accent === "custom" ? "neutral" : accent],
        block.type === "card" && CARD_RADIUS[(block.props as CardProps).radius],
        s.align === "center" ? "mx-auto" : s.align === "right" ? "ml-auto" : "",
        visibilityClass
      );

      let inner: React.ReactNode = null;
      const isInlineEditing = editor?.editingTextId === block.id;

      switch (block.type) {
        case "section": {
          const children = block.children ?? [];
          inner = (
            <section className={cn("w-full", ALIGN_CLASS[s.align])}>
              {children.length > 0 ? (
                <div className="space-y-2">{renderBlockList(children, block.id)}</div>
              ) : editor ? (
                <div className="rounded border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Empty section
                </div>
              ) : null}
              {editor?.renderDropZone?.(block.id)}
            </section>
          );
          break;
        }
        case "card": {
          const children = block.children ?? [];
          let footer = children.length;
          if (stretch) {
            while (footer > 0 && children[footer - 1].type === "button") footer--;
          }
          inner = (
            <article className={cn("min-w-0", stretch ? "flex w-full flex-1 flex-col gap-2" : "space-y-2", ALIGN_CLASS[s.align])}>
              {renderBlockList(children, block.id, false, footer < children.length ? footer : -1)}
              {editor?.renderDropZone?.(block.id)}
            </article>
          );
          break;
        }
        case "repository":
          inner = <RepositoryView id={block.id} props={block.props as RepositoryProps} slug={pageSlug} isPublic={isPublic} editing={Boolean(editor)} stretch={stretch} />;
          break;
        case "heading": {
          const p = block.props as HeadingProps;
          const Tag = p.level === 1 ? "h1" : p.level === 3 ? "h3" : "h2";
          const customSize = p.size && p.size !== "auto" ? HEADING_SIZE[p.size] : undefined;
          const sizeClass = customSize ? cn(customSize, "font-semibold tracking-tight text-foreground") :
            p.level === 1
              ? "text-3xl sm:text-4xl font-semibold tracking-tight text-foreground"
              : p.level === 2
                ? "text-xl sm:text-2xl font-semibold tracking-tight text-foreground"
                : "text-base sm:text-lg font-semibold text-foreground";
          inner = isInlineEditing ? (
            <input
              autoFocus
              value={p.text}
              aria-label="Edit heading text"
              onChange={(e) => editor?.onChangeInlineText(block.id, e.target.value)}
              onBlur={() => editor?.onFinishInlineEdit()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") {
                  e.preventDefault();
                  editor?.onFinishInlineEdit();
                }
              }}
              className={cn(
                "w-full rounded border border-ring bg-[#0d0d10] px-2 py-1 focus:outline-none",
                sizeClass,
                s.align === "center" ? "text-center" : s.align === "right" ? "text-right" : "text-left"
              )}
            />
          ) : (
            <>
            {p.eyebrow && <p className={cn("mb-2 break-words text-xs font-medium uppercase tracking-widest text-muted-foreground", s.align === "center" ? "text-center" : s.align === "right" ? "text-right" : "text-left")}>{p.eyebrow}</p>}
            <Tag
              onDoubleClick={editor ? () => editor.onStartInlineEdit(block.id) : undefined}
              className={cn(
                sizeClass, "break-words",
                s.align === "center" ? "text-center" : s.align === "right" ? "text-right" : "text-left"
              )}
            >
              {p.text}
            </Tag>
            </>
          );
          break;
        }
        case "richtext": {
          const p = block.props as RichTextProps;
          inner = isInlineEditing ? (
            <textarea
              autoFocus
              rows={4}
              value={p.text}
              aria-label="Edit rich text"
              onChange={(e) => editor?.onChangeInlineText(block.id, e.target.value)}
              onBlur={() => editor?.onFinishInlineEdit()}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  editor?.onFinishInlineEdit();
                }
              }}
              className="w-full rounded border border-ring bg-[#0d0d10] p-2.5 text-[15px] leading-relaxed text-neutral-200 focus:outline-none"
            />
          ) : (
            <div
              onDoubleClick={editor ? () => editor.onStartInlineEdit(block.id) : undefined}
              className={cn(
                s.align === "center" ? "text-center" : s.align === "right" ? "text-right" : "text-left"
              )}
            >
              <RichTextBody text={p.text} />
            </div>
          );
          break;
        }
        case "image": {
          inner = <ImageBlockView props={block.props as ImageProps} isPublic={isPublic} align={s.align} />;
          break;
        }
        case "button": {
          const p = block.props as ButtonProps;
          const safeHref = isSafeUrl(p.href) ? p.href : "/";
          const btnClass = cn(
            "inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors max-w-full whitespace-normal break-words text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            p.variant === "primary"
              ? "bg-primary text-primary-foreground hover:bg-neutral-200"
              : p.variant === "secondary"
                ? "bg-secondary text-secondary-foreground border border-border hover:bg-neutral-800"
                : "text-neutral-300 hover:text-foreground hover:bg-accent"
          );
          inner = (
            <div
              className={cn(
                "flex w-full",
                s.align === "center"
                  ? "justify-center"
                  : s.align === "right"
                    ? "justify-end"
                    : "justify-start"
              )}
            >
              {isInlineEditing ? (
                <input
                  autoFocus
                  value={p.label}
                  aria-label="Edit button label"
                  onChange={(e) => editor?.onChangeInlineText(block.id, e.target.value)}
                  onBlur={() => editor?.onFinishInlineEdit()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault();
                      editor?.onFinishInlineEdit();
                    }
                  }}
                  className="rounded border border-ring bg-[#0d0d10] px-3 py-1.5 text-sm font-medium text-foreground focus:outline-none"
                />
              ) : editor ? (
                <span
                  onDoubleClick={() => editor.onStartInlineEdit(block.id)}
                  className={btnClass}
                >
                  {p.label}
                </span>
              ) : (
                <a
                  href={safeHref}
                  target={p.openInNewTab && safeHref.startsWith("http") ? "_blank" : undefined}
                  rel={p.openInNewTab && safeHref.startsWith("http") ? "noopener noreferrer" : undefined}
                  onClick={(e) => {
                    if (onNavigate && safeHref.startsWith("/") && !p.openInNewTab && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                      e.preventDefault();
                      onNavigate(safeHref);
                    }
                  }}
                  className={btnClass}
                >
                  {p.label}
                </a>
              )}
            </div>
          );
          break;
        }
        case "divider": {
          const p = block.props as DividerProps;
          inner = (
            <div className={p.variant === "spaced" ? "py-4" : "py-1"}>
              <hr className="border-t border-border" />
            </div>
          );
          break;
        }
        case "columns": {
          const p = block.props as ColumnsProps;
          const gapClass = p.gap === "sm" ? "gap-4" : p.gap === "lg" ? "gap-10" : "gap-6";
          const mobile = p.mobileCount === "same" || (!p.mobileCount && s.stackOnMobile === false)
            ? p.count : Math.min(p.count, p.mobileCount ?? 1) as ColumnsProps["count"];
          const colClass = isPublic
            ? cn(GRID_COLS[mobile], DESKTOP_COLS[p.count])
            : GRID_COLS[viewport === "mobile" ? mobile : p.count];
          inner = (
            <div className={cn("grid w-full items-stretch", colClass, gapClass)}>
              {p.columns.map((colBlocks, colIdx) => {
                const equalHeight = colBlocks.length === 1 && (colBlocks[0].type === "card" || colBlocks[0].type === "repository");
                return (
                  <div key={colIdx} className={cn("min-w-0", equalHeight ? "flex flex-col gap-2" : "space-y-2")}>
                    {colBlocks.length > 0 ? (
                      renderBlockList(colBlocks, block.id + ":col:" + colIdx, equalHeight)
                    ) : editor ? (
                      <div className="rounded border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                        Column {colIdx + 1}
                      </div>
                    ) : null}
                    {editor?.renderDropZone?.(block.id, colIdx)}
                  </div>
                );
              })}
            </div>
          );
          break;
        }
        case "spacer": {
          const p = block.props as SpacerProps;
          inner = (
            <div
              aria-hidden="true"
              className={cn(
                SPACER_CLASS[p.size],
                editor && "rounded border border-dashed border-neutral-800/70"
              )}
            />
          );
          break;
        }
      }

      const content = <div className={wrapperClass} style={accentColor ? { borderTopColor: accentColor } : undefined}>{inner}</div>;
      if (editor?.wrapBlock) {
        return (
          <React.Fragment key={block.id}>
            {editor.wrapBlock(block, content, index, parentId, { stretch, pushToBottom })}
          </React.Fragment>
        );
      }
      return <React.Fragment key={block.id}>{content}</React.Fragment>;
    });
  };

  if (blocks.length === 0 && !editor) {
    return null;
  }

  return <div className="w-full space-y-2">{renderBlockList(blocks, null)}</div>;
}
