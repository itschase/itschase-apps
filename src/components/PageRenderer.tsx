import * as React from "react";
import { ImageOff } from "lucide-react";
import {
  isSafeUrl,
  parseInlineRichText,
  type AlignToken,
  type BackgroundToken,
  type ButtonProps,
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

function RichTextBody({ text }: { text: string }) {
  const paragraphs = text.split(/\n{2,}/);
  return (
    <div className="space-y-4 text-[15px] leading-relaxed text-neutral-300">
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

function ImageBlockView({ props, isPublic }: { props: ImageProps; isPublic: boolean }) {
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

  const aspectClass =
    props.aspect === "16:9"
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
          "flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border bg-[#0d0d10] p-8 text-center text-xs text-muted-foreground",
          aspectClass || "min-h-[180px]"
        )}
      >
        <ImageOff className="h-5 w-5 text-neutral-600" />
        <span>{props.alt || "Image unavailable"}</span>
      </div>
    );
  }

  return (
    <figure className="w-full space-y-2">
      <div className={cn("w-full overflow-hidden rounded-md border border-border bg-[#0d0d10]", aspectClass)}>
        <img
          src={resolvedSrc}
          alt={props.alt || ""}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className={cn(
            "h-full w-full",
            props.fit === "contain" ? "object-contain" : "object-cover"
          )}
        />
      </div>
      {props.caption && (
        <figcaption className="text-xs text-muted-foreground">{props.caption}</figcaption>
      )}
    </figure>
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
  wrapBlock?: (block: PageBlock, rendered: React.ReactNode, index: number, parentId: string | null) => React.ReactNode;
}

export function PageRenderer({
  blocks,
  isPublic = true,
  viewport = "desktop",
  onNavigate,
  editor
}: {
  blocks: PageBlock[];
  isPublic?: boolean;
  viewport?: "desktop" | "mobile";
  onNavigate?: (href: string) => void;
  editor?: EditorBlockContext;
}) {
  const renderBlockList = (list: PageBlock[], parentId: string | null): React.ReactNode => {
    return list.map((block, index) => {
      const s = block.style;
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
        : cn(isHiddenOnMobile && "hidden md:block", isHiddenOnDesktop && "md:hidden");

      const wrapperClass = cn(
        "w-full",
        WIDTH_CLASS[s.width],
        PADDING_Y[s.paddingY],
        PADDING_X[s.paddingX],
        MARGIN_Y[s.marginY],
        BG_CLASS[s.background],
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
        case "heading": {
          const p = block.props as HeadingProps;
          const Tag = p.level === 1 ? "h1" : p.level === 3 ? "h3" : "h2";
          const sizeClass =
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
            <Tag
              onDoubleClick={editor ? () => editor.onStartInlineEdit(block.id) : undefined}
              className={cn(
                sizeClass,
                s.align === "center" ? "text-center" : s.align === "right" ? "text-right" : "text-left"
              )}
            >
              {p.text}
            </Tag>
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
          inner = <ImageBlockView props={block.props as ImageProps} isPublic={isPublic} />;
          break;
        }
        case "button": {
          const p = block.props as ButtonProps;
          const safeHref = isSafeUrl(p.href) ? p.href : "/";
          const btnClass = cn(
            "inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                    if (onNavigate && safeHref.startsWith("/") && !p.openInNewTab) {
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
          const colClass =
            viewport === "mobile" && s.stackOnMobile !== false
              ? "grid-cols-1"
              : p.count === 3
                ? s.stackOnMobile !== false
                  ? "grid-cols-1 md:grid-cols-3"
                  : "grid-cols-3"
                : s.stackOnMobile !== false
                  ? "grid-cols-1 md:grid-cols-2"
                  : "grid-cols-2";
          inner = (
            <div className={cn("grid w-full", colClass, gapClass)}>
              {p.columns.map((colBlocks, colIdx) => (
                <div key={colIdx} className="min-w-0 space-y-2">
                  {colBlocks.length > 0 ? (
                    renderBlockList(colBlocks, `${block.id}:col:${colIdx}`)
                  ) : editor ? (
                    <div className="rounded border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                      Column {colIdx + 1}
                    </div>
                  ) : null}
                  {editor?.renderDropZone?.(block.id, colIdx)}
                </div>
              ))}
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

      const content = <div className={wrapperClass}>{inner}</div>;
      if (editor?.wrapBlock) {
        return (
          <React.Fragment key={block.id}>
            {editor.wrapBlock(block, content, index, parentId)}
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
