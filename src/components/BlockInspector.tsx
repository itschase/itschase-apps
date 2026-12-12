import * as React from "react";
import { Upload } from "lucide-react";
import {
  isSafeUrl,
  type AlignToken,
  type BackgroundToken,
  type ButtonProps,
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
import { api } from "@/lib/api";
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
              {uploadError && <p className="text-xs text-red-400">{uploadError}</p>}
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

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Aspect</Label>
                <Select
                  value={(block.props as ImageProps).aspect}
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
                <Label>Column count</Label>
                <Select
                  value={String((block.props as ColumnsProps).count)}
                  onValueChange={(v) => {
                    const nextCount = Number(v) === 3 ? 3 : 2;
                    const existing = (block.props as ColumnsProps).columns;
                    const nextCols = Array.from({ length: nextCount }, (_, i) => existing[i] ?? []);
                    updateProps({ count: nextCount, columns: nextCols });
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2">2 columns</SelectItem>
                    <SelectItem value="3">3 columns</SelectItem>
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
            <div className="flex items-center justify-between pt-1">
              <Label htmlFor="blk-col-stack">Stack on mobile</Label>
              <Switch
                id="blk-col-stack"
                checked={block.style.stackOnMobile !== false}
                onCheckedChange={(v) => updateStyle({ stackOnMobile: v })}
              />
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
