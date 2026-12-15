import * as React from "react";
import { Upload } from "lucide-react";
import {
  isSafeUrl,
  CARD_ACCENTS,
  normalizeCardAccent,
  normalizeAccentHex,
  type AlignToken,
  type BackgroundToken,
  type ButtonProps,
  type CardProps,
  type ColumnsProps,
  type DividerProps,
  type HeadingProps,
  type ImageProps,
  type PageBlock,
  type RichTextProps,
  type SectionProps,
  type SpacerProps,
  type SpacingToken,
  type WidthToken
} from "@shared/cmsTypes";
import { normalizeRepository, REPO_STATS, type RepositoryProps } from "@shared/featuredRepos";
import { resizeColumns } from "@/lib/blockTree";
import { api, type MediaAssetMeta } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Label, Separator, Switch } from "@/components/ui/controls";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@/components/ui/select";

function CustomAccentPicker({ color, onChange }: { color: string; onChange: (color: string) => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const normalized = text === null ? color : normalizeAccentHex(text);
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="flex items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="blk-card-color-picker">Picker</Label>
          <input
            id="blk-card-color-picker" type="color" value={color}
            className="block h-9 w-12 cursor-pointer rounded-md border border-input bg-background p-1 focus-visible:ring-2"
            onChange={event => {
              const next = normalizeAccentHex(event.target.value);
              if (next && next !== color) onChange(next);
              setText(null);
            }}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor="blk-card-color-hex">Hex color</Label>
          <Input
            id="blk-card-color-hex" value={text ?? color} maxLength={16} className="font-mono"
            spellCheck={false} autoComplete="off" placeholder="#4f9cf9" aria-invalid={!normalized}
            aria-describedby="blk-card-color-help"
            onChange={event => setText(event.target.value)}
            onBlur={() => {
              if (!normalized) return;
              if (normalized !== color) onChange(normalized);
              setText(null);
            }}
            onKeyDown={event => {
              if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
              if (event.key === "Escape") setText(null);
            }}
          />
        </div>
      </div>
      <p id="blk-card-color-help" className="text-xs text-muted-foreground" aria-live="polite">
        {normalized ? "Enter a hex color or open the picker. Only the top accent changes."
          : "Use a hex color like #4f9cf9. The last valid color is still applied."}
      </p>
    </div>
  );
}

export function BlockInspector({
  block,
  onChange
}: {
  block: PageBlock | null;
  onChange: (updater: (b: PageBlock) => PageBlock) => void;
}) {
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [media, setMedia] = React.useState<MediaAssetMeta[] | null>(null);
  const [showMedia, setShowMedia] = React.useState(false);
  const [loadingMedia, setLoadingMedia] = React.useState(false);
  const [mediaSearch, setMediaSearch] = React.useState("");
  const [mediaError, setMediaError] = React.useState<string | null>(null);
  React.useEffect(() => { setShowMedia(false); setMediaSearch(""); setUploadError(null); }, [block?.id]);

  if (!block) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground">
        Select a block on the canvas or outline to inspect its content and layout tokens.
      </div>
    );
  }

  const updateStyle = (patch: Partial<PageBlock["style"]>) => {
    onChange((b) => ({ ...b, style: { ...b.style, ...patch } }));
  };

  const updateProps = (patch: Record<string, unknown>) => {
    onChange((b) => ({ ...b, props: { ...b.props, ...patch } as PageBlock["props"] }));
  };

  const handleFileUpload = async (file: File) => {
    setUploadError(null);
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
      setUploadError("Only PNG, JPEG, WebP, or GIF images are supported.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setUploadError("Image must be 2 MiB or smaller.");
      return;
    }
    setUploading(true);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const res = await api.uploadMedia({
        filename: file.name,
        mimeType: file.type,
        base64
      });
      setMedia((items) => items ? [res.asset, ...items] : items);
      updateProps({ src: res.previewUrl, assetId: res.asset.id, alt: (block.props as ImageProps).alt || file.name });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="space-y-4">
        <p className="text-xs font-medium text-muted-foreground">
          Content · <span className="text-foreground capitalize">{block.type}</span>
        </p>

        {block.type === "section" && (
          <div className="space-y-2">
            <Label htmlFor="blk-sec-label">Section label (outline only)</Label>
            <Input
              id="blk-sec-label"
              value={(block.props as SectionProps).label || ""}
              onChange={(e) => updateProps({ label: e.target.value })}
            />
          </div>
        )}

        {block.type === "card" && (() => {
          const card = block.props as CardProps;
          const accent = normalizeCardAccent(card.accent);
          const customColor = normalizeAccentHex(card.accentColor);
          return (
          <>
            <div className="space-y-2">
              <Label htmlFor="blk-card-label">Card label (outline only)</Label>
              <Input id="blk-card-label" maxLength={80} value={(block.props as CardProps).label} onChange={(e) => updateProps({ label: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="blk-card-accent">Accent</Label>
                <Select value={accent} onValueChange={value => {
                  const next = normalizeCardAccent(value);
                  updateProps({ accent: next, ...(next === "custom" ? { accentColor: customColor ?? (accent === "custom" ? CARD_ACCENTS.blue.color : CARD_ACCENTS[accent].color) } : {}) });
                }}>
                  <SelectTrigger id="blk-card-accent"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(CARD_ACCENTS).map(([key, option]) => (
                      <SelectItem key={key} value={key}>
                        <span className="inline-flex items-center gap-2">
                          <span aria-hidden="true" className="size-3 shrink-0 rounded-full border border-white/20" style={{ backgroundColor: option.color }} />
                          {option.label}
                        </span>
                      </SelectItem>
                    ))}
                    <SelectItem value="custom">Custom</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="blk-card-radius">Corners</Label>
                <Select value={(block.props as CardProps).radius} onValueChange={(v) => updateProps({ radius: v })}>
                  <SelectTrigger id="blk-card-radius"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="small">Small</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="large">Large</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {accent === "custom" && <CustomAccentPicker key={block.id} color={customColor ?? CARD_ACCENTS.neutral.color}
              onChange={accentColor => updateProps({ accentColor })} />}
            <p className="text-[11px] text-muted-foreground">Add headings, body copy, images, and links inside the card from the canvas.</p>
          </>
          );
        })()}

        {block.type === "repository" && (() => {
          const p = block.props as RepositoryProps;
          return <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="blk-repo-id">Public GitHub repository</Label>
              <Input id="blk-repo-id" placeholder="owner/repository or GitHub URL" maxLength={300}
                value={p.repository} onChange={e => updateProps({repository:e.target.value})}
                onBlur={e=>{const key=normalizeRepository(e.target.value);if(key && key!==e.target.value)updateProps({repository:key});}} />
              {p.repository && !normalizeRepository(p.repository) && <p className="text-xs text-red-400">Enter owner/repository or its GitHub URL.</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-repo-title">Card title (optional)</Label>
              <Input id="blk-repo-title" maxLength={100} value={p.title} onChange={e=>updateProps({title:e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-repo-body">Description (optional)</Label>
              <Textarea id="blk-repo-body" rows={3} maxLength={3000} value={p.body} onChange={e=>updateProps({body:e.target.value})} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-repo-link">Link label (blank hides button)</Label>
              <Input id="blk-repo-link" maxLength={80} value={p.linkLabel} onChange={e=>updateProps({linkLabel:e.target.value})} />
            </div>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-xs font-medium">Show on this card</legend>
              {REPO_STATS.map(([key, label]) => <div key={key} className="flex items-center justify-between gap-3">
                <Label htmlFor={"blk-repo-"+key}>{label}</Label>
                <Switch id={"blk-repo-"+key} checked={p.stats.includes(key)}
                  onCheckedChange={on=>updateProps({stats:on ? [...p.stats,key] : p.stats.filter(k=>k!==key)})} />
              </div>)}
              <p className="text-xs text-muted-foreground">Commit counts use the default branch. The 30-day count uses a rolling window.</p>
            </fieldset>
            <div className="space-y-2">
              <Label htmlFor="blk-repo-commits">Recent commits on the default branch</Label>
              <Select value={String(p.commitLimit)} onValueChange={n=>updateProps({commitLimit:Number(n)})}>
                <SelectTrigger id="blk-repo-commits"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Hide commits</SelectItem>
                  <SelectItem value="1">Most recent commit</SelectItem>
                  <SelectItem value="2">2 commits</SelectItem>
                  <SelectItem value="3">3 commits</SelectItem>
                  <SelectItem value="4">4 commits</SelectItem>
                  <SelectItem value="5">5 commits</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {p.commitLimit > 0 && <div className="flex items-center justify-between gap-3">
              <Label htmlFor="blk-repo-messages">Show commit messages</Label>
              <Switch id="blk-repo-messages" checked={p.showCommitMessages} onCheckedChange={on=>updateProps({showCommitMessages:on})} />
            </div>}
            <fieldset className="space-y-3">
              <legend className="mb-1 text-xs font-medium">Release details</legend>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="blk-repo-release">Show latest stable release</Label>
                <Switch id="blk-repo-release" checked={p.showRelease === true} onCheckedChange={on=>updateProps({showRelease:on})} />
              </div>
              {p.showRelease && <React.Fragment>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="blk-repo-release-date">Show release date</Label>
                  <Switch id="blk-repo-release-date" checked={p.showReleaseDate === true} onCheckedChange={on=>updateProps({showReleaseDate:on})} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="blk-repo-release-assets">Show release asset count</Label>
                  <Switch id="blk-repo-release-assets" checked={p.showReleaseAssets === true} onCheckedChange={on=>updateProps({showReleaseAssets:on})} />
                </div>
              </React.Fragment>}
            </fieldset>
            <p className="text-xs text-muted-foreground">Selected details appear in the canvas and Preview. Private repositories aren’t supported.</p>
          </div>;
        })()}

        {block.type === "heading" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="blk-heading-level">Heading level</Label>
              <Select
                value={String((block.props as HeadingProps).level)}
                onValueChange={(v) => updateProps({ level: Number(v) as 1 | 2 | 3 })}
              >
                <SelectTrigger id="blk-heading-level">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">H1 · Page title</SelectItem>
                  <SelectItem value="2">H2 · Section</SelectItem>
                  <SelectItem value="3">H3 · Subsection</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-heading-eyebrow">Eyebrow (optional)</Label>
              <Input id="blk-heading-eyebrow" maxLength={100} value={(block.props as HeadingProps).eyebrow ?? ""} onChange={(e) => updateProps({ eyebrow: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-heading-size">Visual size</Label>
              <Select value={(block.props as HeadingProps).size ?? "auto"} onValueChange={(v) => updateProps({ size: v })}>
                <SelectTrigger id="blk-heading-size"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Match heading level</SelectItem>
                  <SelectItem value="small">Small</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="large">Large</SelectItem>
                  <SelectItem value="display">Display</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-heading-text">Text</Label>
              <Input
                id="blk-heading-text"
                value={(block.props as HeadingProps).text}
                onChange={(e) => updateProps({ text: e.target.value })}
              />
            </div>
          </>
        )}

        {block.type === "richtext" && (
          <div className="space-y-2">
            <Label htmlFor="blk-rt-text">Body copy</Label>
            <Textarea
              id="blk-rt-text"
              rows={6}
              value={(block.props as RichTextProps).text}
              onChange={(e) => updateProps({ text: e.target.value })}
            />
            <p className="text-[11px] text-muted-foreground">
              Supports **bold**, *italic*, `code`, bullet lists (- item), and [link](https://...).
            </p>
          </div>
        )}

        {block.type === "image" && (
          <>
            <div className="space-y-2">
              <Label>Private draft upload</Label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                {uploading ? "Uploading..." : "Upload image (max 2 MiB)"}
              </Button>
              {uploadError && <p role="status" className="text-xs text-red-400">{uploadError}</p>}
              <Button type="button" variant="outline" size="sm" className="w-full" aria-expanded={showMedia}
                onClick={async () => {
                  setShowMedia(!showMedia);
                  if (showMedia) return;
                  setLoadingMedia(true);
                  setMediaError(null);
                  try { setMedia((await api.listMedia()).assets); }
                  catch (error) { setMediaError(error instanceof Error ? error.message : "Could not load media."); }
                  finally { setLoadingMedia(false); }
                }}>Choose from media library</Button>
              {showMedia && <div className="space-y-2 rounded-md border border-border p-2">
                <Label htmlFor="blk-media-search">Find an uploaded image</Label>
                <Input id="blk-media-search" value={mediaSearch} onChange={(e) => setMediaSearch(e.target.value)} placeholder="Search by filename" />
                {loadingMedia && <p role="status" className="text-xs text-muted-foreground">Loading images...</p>}
                {mediaError && <p role="status" className="text-xs text-red-400">{mediaError}</p>}
                {!loadingMedia && !mediaError && (
                  <div className="max-h-60 space-y-1 overflow-auto">
                    {(media ?? []).filter((a) => a.filename.toLowerCase().includes(mediaSearch.trim().toLowerCase())).map((a) =>
                      <button key={a.id} type="button" className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-accent"
                        onClick={() => {
                          updateProps({ src: "/api/admin/media/" + encodeURIComponent(a.id), assetId: a.id, alt: "" });
                          setShowMedia(false);
                        }}>
                        <img src={"/api/admin/media/" + encodeURIComponent(a.id)} alt="" loading="lazy" className="size-8 shrink-0 rounded object-contain" />
                        <span className="min-w-0 break-words text-xs">{a.filename}<span className="block text-[10px] text-muted-foreground">{a.published ? "Published" : "Private"}</span></span>
                      </button>
                    )}
                    {(media ?? []).every((a) => !a.filename.toLowerCase().includes(mediaSearch.trim().toLowerCase())) && (
                      <p className="text-xs text-muted-foreground">No matching images.</p>
                    )}
                  </div>
                )}
              </div>}
              <p className="text-[11px] text-muted-foreground">
                Uploaded assets remain private until a revision referencing them is published.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="blk-img-src">Image URL</Label>
              <Input
                id="blk-img-src"
                placeholder="https://..."
                value={(block.props as ImageProps).src}
                onChange={(e) => updateProps({ src: e.target.value, assetId: undefined })}
              />
              {(block.props as ImageProps).src && !isSafeUrl((block.props as ImageProps).src) && (
                <p className="text-xs text-red-400">Only https://, http://, or internal asset paths are allowed.</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="blk-img-alt">Alt text</Label>
              <Input
                id="blk-img-alt"
                value={(block.props as ImageProps).alt}
                onChange={(e) => updateProps({ alt: e.target.value })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="blk-img-caption">Caption</Label>
              <Input
                id="blk-img-caption"
                value={(block.props as ImageProps).caption || ""}
                onChange={(e) => updateProps({ caption: e.target.value })}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="blk-img-border">Show border</Label>
              <Switch id="blk-img-border" checked={(block.props as ImageProps).showBorder !== false}
                onCheckedChange={(showBorder) => updateProps({ showBorder })} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="blk-img-shape">Shape</Label>
                <Select value={(block.props as ImageProps).shape ?? "rounded"} onValueChange={(v) => updateProps({ shape: v })}>
                  <SelectTrigger id="blk-img-shape"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="square">Square corners</SelectItem>
                    <SelectItem value="rounded">Rounded</SelectItem>
                    <SelectItem value="soft">Extra rounded</SelectItem>
                    <SelectItem value="circle">Circle</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="blk-img-size">Display size</Label>
                <Select value={(block.props as ImageProps).displaySize ?? "full"} onValueChange={(v) => updateProps({ displaySize: v })}>
                  <SelectTrigger id="blk-img-size"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="small">Small</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="large">Large</SelectItem>
                    <SelectItem value="full">Fill block</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="blk-img-position">Crop focus</Label>
                <Select value={(block.props as ImageProps).position ?? "center"} onValueChange={(v) => updateProps({ position: v })}>
                  <SelectTrigger id="blk-img-position"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="center">Center</SelectItem>
                    <SelectItem value="top">Top</SelectItem>
                    <SelectItem value="bottom">Bottom</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Aspect</Label>
                <Select
                  disabled={(block.props as ImageProps).shape === "circle"}
                  value={(block.props as ImageProps).shape === "circle" ? "1:1" : (block.props as ImageProps).aspect}
                  onValueChange={(v) => updateProps({ aspect: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">Auto</SelectItem>
                    <SelectItem value="16:9">16:9</SelectItem>
                    <SelectItem value="4:3">4:3</SelectItem>
                    <SelectItem value="1:1">1:1</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Fit</Label>
                <Select
                  value={(block.props as ImageProps).fit}
                  onValueChange={(v) => updateProps({ fit: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cover">Cover</SelectItem>
                    <SelectItem value="contain">Contain</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        )}

        {block.type === "button" && (
          <>
            <div className="space-y-2">
              <Label htmlFor="blk-btn-label">Label</Label>
              <Input
                id="blk-btn-label"
                value={(block.props as ButtonProps).label}
                onChange={(e) => updateProps({ label: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-btn-href">Destination URL</Label>
              <Input
                id="blk-btn-href"
                value={(block.props as ButtonProps).href}
                onChange={(e) => updateProps({ href: e.target.value })}
              />
              {(block.props as ButtonProps).href && !isSafeUrl((block.props as ButtonProps).href) && (
                <p className="text-xs text-red-400">Unsafe URL scheme blocked.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Button style</Label>
              <Select
                value={(block.props as ButtonProps).variant}
                onValueChange={(v) => updateProps({ variant: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="primary">Primary</SelectItem>
                  <SelectItem value="secondary">Secondary</SelectItem>
                  <SelectItem value="ghost">Ghost</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between pt-1">
              <Label htmlFor="blk-btn-tab">Open external links in new tab</Label>
              <Switch
                id="blk-btn-tab"
                checked={Boolean((block.props as ButtonProps).openInNewTab)}
                onCheckedChange={(v) => updateProps({ openInNewTab: v })}
              />
            </div>
          </>
        )}

        {block.type === "divider" && (
          <div className="space-y-2">
            <Label>Rule spacing</Label>
            <Select
              value={(block.props as DividerProps).variant}
              onValueChange={(v) => updateProps({ variant: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="hairline">Hairline</SelectItem>
                <SelectItem value="spaced">Spaced</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        {block.type === "columns" && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="blk-cols-count">Desktop columns</Label>
                <Select
                  value={String((block.props as ColumnsProps).count)}
                  onValueChange={(v) => {
                    const nextCount = Number(v) as ColumnsProps["count"];
                    const nextCols = resizeColumns((block.props as ColumnsProps).columns, nextCount);
                    if (nextCols.some((column) => column.length > 120)) {
                      setUploadError("Move some blocks before reducing the column count.");
                      return;
                    }
                    setUploadError(null);
                    updateProps({ count: nextCount, columns: nextCols });
                  }}
                >
                  <SelectTrigger id="blk-cols-count">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 column</SelectItem>
                    <SelectItem value="2">2 columns</SelectItem>
                    <SelectItem value="3">3 columns</SelectItem>
                    <SelectItem value="4">4 columns</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Gap</Label>
                <Select
                  value={(block.props as ColumnsProps).gap}
                  onValueChange={(v) => updateProps({ gap: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sm">Small</SelectItem>
                    <SelectItem value="md">Medium</SelectItem>
                    <SelectItem value="lg">Large</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="blk-cols-mobile">Mobile layout</Label>
              <Select value={String((block.props as ColumnsProps).mobileCount ?? (block.style.stackOnMobile === false ? "same" : 1))}
                onValueChange={(v) => updateProps({ mobileCount: v === "same" ? "same" : Number(v) })}>
                <SelectTrigger id="blk-cols-mobile"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">Stack in one column</SelectItem>
                  <SelectItem value="2">Up to two columns</SelectItem>
                  <SelectItem value="same">Match desktop</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">Reducing desktop columns moves their contents into the last remaining column.</p>
              {uploadError && <p role="status" className="text-xs text-red-400">{uploadError}</p>}
            </div>
          </>
        )}

        {block.type === "spacer" && (
          <div className="space-y-2">
            <Label>Spacer height</Label>
            <Select
              value={(block.props as SpacerProps).size}
              onValueChange={(v) => updateProps({ size: v })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="xs">Extra small</SelectItem>
                <SelectItem value="sm">Small</SelectItem>
                <SelectItem value="md">Medium</SelectItem>
                <SelectItem value="lg">Large</SelectItem>
                <SelectItem value="xl">Extra large</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <Separator />

      <div className="space-y-4">
        <p className="text-xs font-medium text-muted-foreground">Layout & theme tokens</p>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label>Width</Label>
            <Select
              value={block.style.width}
              onValueChange={(v) => updateStyle({ width: v as WidthToken })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="narrow">Narrow</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="wide">Wide</SelectItem>
                <SelectItem value="full">Full</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Alignment</Label>
            <Select
              value={block.style.align}
              onValueChange={(v) => updateStyle({ align: v as AlignToken })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="left">Left</SelectItem>
                <SelectItem value="center">Center</SelectItem>
                <SelectItem value="right">Right</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-2">
          <Label>Background surface</Label>
          <Select
            value={block.style.background}
            onValueChange={(v) => updateStyle({ background: v as BackgroundToken })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="transparent">Transparent</SelectItem>
              <SelectItem value="subtle">Subtle</SelectItem>
              <SelectItem value="surface">Graphite surface</SelectItem>
              <SelectItem value="elevated">Elevated graphite</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="space-y-2">
            <Label>Pad Y</Label>
            <Select
              value={block.style.paddingY}
              onValueChange={(v) => updateStyle({ paddingY: v as SpacingToken })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="xs">XS</SelectItem>
                <SelectItem value="sm">SM</SelectItem>
                <SelectItem value="md">MD</SelectItem>
                <SelectItem value="lg">LG</SelectItem>
                <SelectItem value="xl">XL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Pad X</Label>
            <Select
              value={block.style.paddingX}
              onValueChange={(v) => updateStyle({ paddingX: v as SpacingToken })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="xs">XS</SelectItem>
                <SelectItem value="sm">SM</SelectItem>
                <SelectItem value="md">MD</SelectItem>
                <SelectItem value="lg">LG</SelectItem>
                <SelectItem value="xl">XL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Margin Y</Label>
            <Select
              value={block.style.marginY}
              onValueChange={(v) => updateStyle({ marginY: v as SpacingToken })}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="xs">XS</SelectItem>
                <SelectItem value="sm">SM</SelectItem>
                <SelectItem value="md">MD</SelectItem>
                <SelectItem value="lg">LG</SelectItem>
                <SelectItem value="xl">XL</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <Label htmlFor="blk-hide-mobile">Hide on mobile</Label>
            <Switch
              id="blk-hide-mobile"
              checked={Boolean(block.style.hideOnMobile)}
              onCheckedChange={(v) => updateStyle({ hideOnMobile: v })}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="blk-hide-desktop">Hide on desktop</Label>
            <Switch
              id="blk-hide-desktop"
              checked={Boolean(block.style.hideOnDesktop)}
              onCheckedChange={(v) => updateStyle({ hideOnDesktop: v })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
