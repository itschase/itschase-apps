import * as React from "react";
import { useAdminTab } from "@/lib/adminTabs";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Columns2,
  LayoutGrid,
  GitBranch,
  Copy,
  Eye,
  FilePlus2,
  GripVertical,
  Heading,
  History,
  Image as ImageIcon,
  Layers,
  Minus,
  Monitor,
  MousePointerClick,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Save,
  Send,
  SlidersHorizontal,
  Smartphone,
  Space,
  Trash2,
  Type,
  Undo2
} from "lucide-react";
import {
  createBlock,
  validateSlug,
  type BlockType,
  type PageBlock,
  type PageDocument,
  type PageRevision
} from "@shared/cmsTypes";
import { createApplicationsSection, createFeaturedRepositoriesSection } from "@shared/pagePresets";
import { api, ApiError } from "@/lib/api";
import {
  canInsertBlockAt,
  duplicateBlock,
  findBlock,
  flattenOutline,
  hasApplicationsSection,
  hasSectionPreset,
  insertBlockAt,
  moveBlock,
  removeBlock,
  reorderBlockTo,
  updateBlock
} from "@/lib/blockTree";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label, Separator, Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/menus";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageRenderer } from "@/components/PageRenderer";
import { BlockInspector } from "@/components/BlockInspector";
import { toast } from "sonner";

const BLOCK_CATALOG: Array<{ type: BlockType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { type: "section", label: "Section", icon: Layers },
  { type: "card", label: "Card", icon: LayoutGrid },
  { type: "repository", label: "GitHub repository", icon: GitBranch },
  { type: "heading", label: "Heading", icon: Heading },
  { type: "richtext", label: "Rich text", icon: Type },
  { type: "image", label: "Image", icon: ImageIcon },
  { type: "button", label: "Button / Link", icon: MousePointerClick },
  { type: "divider", label: "Divider", icon: Minus },
  { type: "columns", label: "Columns", icon: Columns2 },
  { type: "spacer", label: "Spacer", icon: Space }
];

interface DraftState {
  title: string;
  slug: string;
  navLabel: string;
  showInNav: boolean;
  blocks: PageBlock[];
}

function pageToDraft(page: PageDocument): DraftState {
  return {
    title: page.title,
    slug: page.slug,
    navLabel: page.navLabel,
    showInNav: page.showInNav,
    blocks: structuredClone(page.draftBlocks)
  };
}

function InsertBlockButton({
  label = "Insert block",
  compact = false,
  onInsert
}: {
  label?: string;
  compact?: boolean;
  onInsert: (type: BlockType) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={compact ? "ghost" : "outline"}
          size="sm"
          className={cn(
            compact ? "h-7 text-xs text-muted-foreground hover:text-foreground" : "h-8 text-xs"
          )}
        >
          <Plus className="h-3.5 w-3.5" />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2">
        <p className="px-2 py-1 text-[11px] font-medium text-muted-foreground">Add block</p>
        <div className="mt-1 grid grid-cols-2 gap-1">
          {BLOCK_CATALOG.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.type}
                type="button"
                onClick={() => {
                  onInsert(item.type);
                  setOpen(false);
                }}
                className="flex items-center gap-2 rounded-sm px-2.5 py-2 text-left text-xs text-neutral-200 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <Icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const inspectorTabs = ["block", "page"] as const;
export function BlockEditorWorkspace({
  initialPageId,
  onNavigate,
  onPublicSiteChanged
}: {
  initialPageId?: string;
  onNavigate: (path: string) => void;
  onPublicSiteChanged: () => void;
}) {
  const [pages, setPages] = React.useState<PageDocument[]>([]);
  const [activePage, setActivePage] = React.useState<PageDocument | null>(null);
  const [draft, setDraft] = React.useState<DraftState | null>(null);
  const [undoStack, setUndoStack] = React.useState<DraftState[]>([]);
  const [redoStack, setRedoStack] = React.useState<DraftState[]>([]);
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(true);

  const [selectedBlockId, setSelectedBlockId] = React.useState<string | null>(null);
  const [editingTextId, setEditingTextId] = React.useState<string | null>(null);
  const [dragSourceId, setDragSourceId] = React.useState<string | null>(null);

  const [viewport, setViewport] = React.useState<"desktop" | "mobile">("desktop");
  const [previewMode, setPreviewMode] = React.useState(false);
  const [leftOpen, setLeftOpen] = React.useState(true);
  const [rightOpen, setRightOpen] = React.useState(true);
  const [mobileLeftOpen, setMobileLeftOpen] = React.useState(false);
  const [mobileRightOpen, setMobileRightOpen] = React.useState(false);
  const [inspectorTab, setInspectorTab] = useAdminTab("inspector", inspectorTabs);
  const [showArchived, setShowArchived] = React.useState(false);

  // Dialogs
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState("");
  const [newSlug, setNewSlug] = React.useState("");
  const [newNavLabel, setNewNavLabel] = React.useState("");
  const [newShowInNav, setNewShowInNav] = React.useState(false);
  const [createError, setCreateError] = React.useState<string | null>(null);

  const [publishOpen, setPublishOpen] = React.useState(false);
  const [publishNote, setPublishNote] = React.useState("");
  const [publishing, setPublishing] = React.useState(false);

  const [conflictVersion, setConflictVersion] = React.useState<number | null>(null);
  const [pendingSwitchId, setPendingSwitchId] = React.useState<string | null>(null);
  const [pendingNavPath, setPendingNavPath] = React.useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = React.useState<{
    revision: PageRevision;
    mode: "draft" | "publish";
  } | null>(null);

  const loadPages = React.useCallback(async (selectId?: string) => {
    setLoading(true);
    try {
      const { pages: list } = await api.listPages();
      setPages(list);
      const target =
        (selectId && list.find((p) => p.id === selectId)) ||
        (initialPageId && list.find((p) => p.id === initialPageId)) ||
        list[0] ||
        null;
      if (target) {
        setActivePage(target);
        setDraft(pageToDraft(target));
        setUndoStack([]);
        setRedoStack([]);
        setDirty(false);
        setSelectedBlockId(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load pages.");
    } finally {
      setLoading(false);
    }
  }, [initialPageId]);

  React.useEffect(() => {
    loadPages();
  }, [loadPages]);

  // Warn on browser unload when unsaved changes exist
  React.useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const applyDraftChange = React.useCallback((updater: (prev: DraftState) => DraftState) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setUndoStack((stack) => [...stack.slice(-39), structuredClone(prev)]);
      setRedoStack([]);
      setDirty(true);
      return next;
    });
  }, []);

  const handleUndo = React.useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0 || !draft) return stack;
      const previous = stack[stack.length - 1];
      setRedoStack((r) => [...r, structuredClone(draft)]);
      setDraft(previous);
      setDirty(true);
      return stack.slice(0, -1);
    });
  }, [draft]);

  const handleRedo = React.useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0 || !draft) return stack;
      const next = stack[stack.length - 1];
      setUndoStack((u) => [...u, structuredClone(draft)]);
      setDraft(next);
      setDirty(true);
      return stack.slice(0, -1);
    });
  }, [draft]);

  const saveDraft = React.useCallback(
    async (overrideVersion?: number): Promise<PageDocument | null> => {
      if (!activePage || !draft) return null;
      const slugCheck = validateSlug(draft.slug, activePage.isHome);
      if (!slugCheck.valid) {
        toast.error(slugCheck.error || "Invalid page slug.");
        return null;
      }
      setSaving(true);
      try {
        const { page: saved } = await api.saveDraft(activePage.id, {
          title: draft.title,
          slug: slugCheck.slug,
          navLabel: draft.navLabel,
          showInNav: draft.showInNav,
          blocks: draft.blocks,
          expectedDraftVersion: overrideVersion ?? activePage.draftVersion
        });
        setActivePage(saved);
        setPages((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        setDraft(pageToDraft(saved));
        setDirty(false);
        setConflictVersion(null);
        toast.success("Draft saved");
        return saved;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const ver = typeof err.data.currentDraftVersion === "number" ? err.data.currentDraftVersion : null;
          setConflictVersion(ver);
        } else {
          toast.error(err instanceof Error ? err.message : "Save failed.");
        }
        return null;
      } finally {
        setSaving(false);
      }
    },
    [activePage, draft]
  );

  // Keyboard shortcuts: Cmd/Ctrl+S, Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Alt+Up/Down
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !saving) saveDraft();
        return;
      }
      if (!isInput && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (!isInput && e.altKey && selectedBlockId && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const dir = e.key === "ArrowUp" ? "up" : "down";
        applyDraftChange((prev) => ({
          ...prev,
          blocks: moveBlock(prev.blocks, selectedBlockId, dir)
        }));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dirty, saving, saveDraft, handleUndo, handleRedo, selectedBlockId, applyDraftChange]);

  const switchToPage = async (pageId: string) => {
    if (activePage?.id === pageId) return;
    if (dirty) {
      setPendingSwitchId(pageId);
      return;
    }
    const { page } = await api.getPage(pageId);
    setActivePage(page);
    setDraft(pageToDraft(page));
    setUndoStack([]);
    setRedoStack([]);
    setDirty(false);
    setSelectedBlockId(null);
    setEditingTextId(null);
    setPreviewMode(false);
    setMobileLeftOpen(false);
  };

  const safeNavigate = (path: string) => {
    if (dirty) {
      setPendingNavPath(path);
      return;
    }
    onNavigate(path);
  };

  const handleCreatePage = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const check = validateSlug(newSlug, false);
    if (!check.valid) {
      setCreateError(check.error || "Invalid slug.");
      return;
    }
    try {
      const { page } = await api.createPage({
        title: newTitle.trim(),
        slug: check.slug,
        navLabel: newNavLabel.trim(),
        showInNav: newShowInNav
      });
      setPages((prev) => [...prev, page]);
      setActivePage(page);
      setDraft(pageToDraft(page));
      setUndoStack([]);
      setRedoStack([]);
      setDirty(false);
      setSelectedBlockId(null);
      setCreateOpen(false);
      setNewTitle("");
      setNewSlug("");
      setNewNavLabel("");
      setNewShowInNav(false);
      toast.success(`Created draft "${page.title}"`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Failed to create page.");
    }
  };

  const handleDuplicatePage = async (id: string) => {
    try {
      const { page } = await api.duplicatePage(id);
      setPages((prev) => [...prev, page]);
      setActivePage(page);
      setDraft(pageToDraft(page));
      setUndoStack([]);
      setRedoStack([]);
      setDirty(false);
      toast.success(`Duplicated as "${page.title}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Duplicate failed.");
    }
  };

  const handleArchiveToggle = async (page: PageDocument) => {
    try {
      const { page: updated } = await api.archivePage(page.id, !page.archived);
      setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (activePage?.id === updated.id) {
        setActivePage(updated);
      }
      onPublicSiteChanged();
      toast.success(updated.archived ? "Page archived" : "Page restored from archive");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Archive action failed.");
    }
  };

  const handleConfirmPublish = async () => {
    if (!activePage || !draft) return;
    setPublishing(true);
    try {
      let current = activePage;
      if (dirty) {
        const saved = await saveDraft();
        if (!saved) {
          setPublishing(false);
          return;
        }
        current = saved;
      }
      const { page, revision } = await api.publishPage(current.id, {
        note: publishNote,
        expectedDraftVersion: current.draftVersion
      });
      setActivePage(page);
      setPages((prev) => prev.map((p) => (p.id === page.id ? page : p)));
      setDraft(pageToDraft(page));
      setDirty(false);
      setPublishOpen(false);
      setPublishNote("");
      onPublicSiteChanged();
      toast.success(`Published revision r${revision.revNumber}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictVersion(
          typeof err.data.currentDraftVersion === "number" ? err.data.currentDraftVersion : null
        );
        setPublishOpen(false);
      } else {
        toast.error(err instanceof Error ? err.message : "Publish failed.");
      }
    } finally {
      setPublishing(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!activePage || !restoreTarget) return;
    try {
      const { page } = await api.restoreRevision(activePage.id, {
        revisionId: restoreTarget.revision.id,
        mode: restoreTarget.mode,
        expectedDraftVersion: activePage.draftVersion
      });
      setActivePage(page);
      setPages((prev) => prev.map((p) => (p.id === page.id ? page : p)));
      if (restoreTarget.mode === "draft") {
        setDraft(pageToDraft(page));
        setDirty(false);
        toast.success(`Loaded revision r${restoreTarget.revision.revNumber} into draft`);
      } else {
        onPublicSiteChanged();
        toast.success(`Live site switched to revision r${restoreTarget.revision.revNumber}`);
      }
      setRestoreTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Restore failed.");
    }
  };

  const insertBlock = (type: BlockType, parentKey: string | null = null, index?: number) => {
    const blk = createBlock(type);
    if (!draft || !canInsertBlockAt(draft.blocks, blk, parentKey)) {
      toast.error("This location is full or nested too deeply.");
      return;
    }
    applyDraftChange((prev) => ({
      ...prev,
      blocks: insertBlockAt(prev.blocks, blk, parentKey, index)
    }));
    setSelectedBlockId(blk.id);
  };

  const selectedBlock = React.useMemo(
    () => (draft && selectedBlockId ? findBlock(draft.blocks, selectedBlockId) : null),
    [draft, selectedBlockId]
  );

  const outlineItems = React.useMemo(() => (draft ? flattenOutline(draft.blocks) : []), [draft]);

  const publishedRevision = React.useMemo(() => {
    if (!activePage || !activePage.publishedRevisionId) return null;
    return activePage.revisions.find((r) => r.id === activePage.publishedRevisionId) ?? null;
  }, [activePage]);

  const hasUnpublishedEdits = React.useMemo(() => {
    if (!activePage || !draft) return false;
    if (dirty) return true;
    if (!publishedRevision) return draft.blocks.length > 0;
    return (
      JSON.stringify(publishedRevision.blocks) !== JSON.stringify(draft.blocks) ||
      publishedRevision.title !== draft.title ||
      publishedRevision.slug !== draft.slug ||
      publishedRevision.navLabel !== draft.navLabel ||
      publishedRevision.showInNav !== draft.showInNav
    );
  }, [activePage, draft, dirty, publishedRevision]);

  const slugValidation = React.useMemo(
    () => (draft && activePage ? validateSlug(draft.slug, activePage.isHome) : { valid: true, slug: "/" }),
    [draft, activePage]
  );

  const leftPanelContent = (
    <div className="flex h-full flex-col gap-5 overflow-y-auto pr-1">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-neutral-300">Pages</h2>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setCreateOpen(true)}>
            <FilePlus2 className="h-3.5 w-3.5" />
            New
          </Button>
        </div>
        <div className="mt-2 space-y-1">
          {pages
            .filter((p) => showArchived || !p.archived)
            .map((p) => {
              const active = activePage?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => switchToPage(p.id)}
                  className={cn(
                    "w-full rounded-md px-2.5 py-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "bg-neutral-800/90 text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium">{p.title}</span>
                    <span className="font-mono text-[10px] shrink-0">
                      {p.archived ? "archived" : p.publishedRevisionId ? "live" : "draft"}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-neutral-500">{p.slug}</p>
                </button>
              );
            })}
        </div>
        <div className="mt-2 flex items-center justify-between px-1">
          <Label htmlFor="show-archived-toggle" className="text-[11px] text-muted-foreground">
            Show archived
          </Label>
          <Switch
            id="show-archived-toggle"
            checked={showArchived}
            onCheckedChange={setShowArchived}
          />
        </div>
      </div>

      <Separator />

      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold text-neutral-300">Outline</h2>
          <InsertBlockButton compact label="Add" onInsert={(type) => insertBlock(type, null)} />
        </div>
        {activePage?.isHome && draft && !hasApplicationsSection(draft.blocks) && (
            <Button type="button" size="sm" variant="outline" className="mt-2 w-full justify-start" onClick={() => {
              const section = createApplicationsSection();
              if (!canInsertBlockAt(draft.blocks, section, null)) {
                toast.error("The homepage has no room for another section.");
                return;
              }
              applyDraftChange((prev) => ({ ...prev, blocks: [...prev.blocks, section] }));
              setSelectedBlockId(section.id);
              toast.success("Applications appended. Save Draft keeps it private.");
            }}>
              <LayoutGrid className="h-3.5 w-3.5" /> Add Applications section
            </Button>
        )}
        {activePage?.isHome && draft && !hasSectionPreset(draft.blocks, "featured-repositories") && (
          <Button type="button" size="sm" variant="outline" className="mt-2 w-full justify-start" onClick={() => {
            const section = createFeaturedRepositoriesSection();
            if (!canInsertBlockAt(draft.blocks, section, null)) {
              toast.error("The homepage has no room for another section.");
              return;
            }
            applyDraftChange((prev) => ({ ...prev, blocks: [...prev.blocks, section] }));
            setSelectedBlockId(section.id);
            toast.success("Featured Repositories appended. Choose what to show on each card.");
          }}>
            <GitBranch className="h-3.5 w-3.5" /> Add Featured Repositories
          </Button>
        )}
        {outlineItems.length === 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">No blocks on this page.</p>
        ) : (
          <div className="mt-2 space-y-1">
            {outlineItems.map(({ block, depth, label }) => {
              const selected = selectedBlockId === block.id;
              return (
                <div
                  key={block.id}
                  style={{ paddingLeft: `${depth * 12 + 8}px` }}
                  className={cn(
                    "group flex items-center justify-between gap-1 rounded-md py-1.5 pr-1.5 text-xs transition-colors",
                    selected ? "bg-neutral-800 text-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBlockId(block.id);
                    }}
                    className="flex-1 truncate text-left cursor-pointer focus-visible:outline-none"
                  >
                    {label}
                  </button>
                  <div className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                    <button
                      type="button"
                      aria-label="Move block up"
                      onClick={() =>
                        applyDraftChange((prev) => ({
                          ...prev,
                          blocks: moveBlock(prev.blocks, block.id, "up")
                        }))
                      }
                      className="rounded p-0.5 hover:bg-neutral-700 cursor-pointer"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move block down"
                      onClick={() =>
                        applyDraftChange((prev) => ({
                          ...prev,
                          blocks: moveBlock(prev.blocks, block.id, "down")
                        }))
                      }
                      className="rounded p-0.5 hover:bg-neutral-700 cursor-pointer"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  const rightPanelContent = activePage && draft ? (
    <Tabs value={inspectorTab} onValueChange={(v) => setInspectorTab(v as "block" | "page")} className="flex h-full flex-col">
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="block">Block</TabsTrigger>
        <TabsTrigger value="page">Page & History</TabsTrigger>
      </TabsList>
      <TabsContent value="block" className="flex-1 overflow-y-auto pr-1">
        <BlockInspector
          block={selectedBlock}
          onChange={(updater) => {
            if (!selectedBlockId) return;
            applyDraftChange((prev) => ({
              ...prev,
              blocks: updateBlock(prev.blocks, selectedBlockId, updater)
            }));
          }}
        />
      </TabsContent>
      <TabsContent value="page" className="flex-1 overflow-y-auto pr-1 space-y-6 pb-8">
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="page-title-input">Page title</Label>
            <Input
              id="page-title-input"
              value={draft.title}
              onChange={(e) => applyDraftChange((prev) => ({ ...prev, title: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="page-slug-input">URL slug</Label>
            <Input
              id="page-slug-input"
              disabled={activePage.isHome}
              value={draft.slug}
              className="font-mono text-xs"
              onChange={(e) => applyDraftChange((prev) => ({ ...prev, slug: e.target.value }))}
            />
            {!slugValidation.valid && <p className="text-xs text-red-400">{slugValidation.error}</p>}
            {activePage.isHome && (
              <p className="text-[11px] text-muted-foreground">Public homepage always stays at /.</p>
            )}
          </div>

          {!activePage.isHome && (
            <>
              <div className="flex items-center justify-between pt-1">
                <Label htmlFor="page-nav-switch">Show in header navigation</Label>
                <Switch
                  id="page-nav-switch"
                  checked={draft.showInNav}
                  onCheckedChange={(v) => applyDraftChange((prev) => ({ ...prev, showInNav: v }))}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="page-nav-label">Navigation label (optional)</Label>
                <Input
                  id="page-nav-label"
                  placeholder={draft.title}
                  value={draft.navLabel}
                  onChange={(e) => applyDraftChange((prev) => ({ ...prev, navLabel: e.target.value }))}
                />
              </div>
            </>
          )}

          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleDuplicatePage(activePage.id)}
            >
              <Copy className="h-3.5 w-3.5" />
              Duplicate
            </Button>
            {!activePage.isHome && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleArchiveToggle(activePage)}
              >
                {activePage.archived ? (
                  <>
                    <ArchiveRestore className="h-3.5 w-3.5" />
                    Unarchive
                  </>
                ) : (
                  <>
                    <Archive className="h-3.5 w-3.5" />
                    Archive
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        <Separator />

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300">
              <History className="h-3.5 w-3.5" />
              Revision history
            </p>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {activePage.revisions.length} saved
            </span>
          </div>

          {activePage.revisions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Not published yet. Revisions appear here when you publish.
            </p>
          ) : (
            <div className="space-y-2">
              {activePage.revisions.map((rev) => {
                const isLive = activePage.publishedRevisionId === rev.id;
                return (
                  <div
                    key={rev.id}
                    className={cn(
                      "rounded-md border p-3 space-y-2",
                      isLive ? "border-neutral-600 bg-[#151518]" : "border-border bg-[#0d0d10]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        r{rev.revNumber}
                      </span>
                      <span className={cn("text-[11px]", isLive ? "text-emerald-400" : "text-muted-foreground")}>
                        {isLive ? "Published" : "Archived revision"}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-300">{rev.note}</p>
                    <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {new Date(rev.createdAt).toLocaleString()}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-[11px]"
                        onClick={() => setRestoreTarget({ revision: rev, mode: "draft" })}
                      >
                        Load to draft
                      </Button>
                      {!isLive && !activePage.archived && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          className="h-7 px-2.5 text-[11px]"
                          onClick={() => setRestoreTarget({ revision: rev, mode: "publish" })}
                        >
                          Switch live
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </TabsContent>
    </Tabs>
  ) : null;

  return (
    <div className="flex h-screen flex-col bg-background text-foreground overflow-hidden">
      {/* Workspace Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => safeNavigate("/admin")}
            className="px-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Console</span>
          </Button>
          <Separator orientation="vertical" className="h-5" />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open pages and outline"
            className="lg:hidden h-8 w-8"
            onClick={() => setMobileLeftOpen(true)}
          >
            <PanelLeftOpen className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={leftOpen ? "Collapse left panel" : "Expand left panel"}
            className="hidden lg:inline-flex h-8 w-8"
            onClick={() => setLeftOpen((v) => !v)}
          >
            {leftOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-foreground">
                {draft?.title || "Page editor"}
              </span>
              {activePage && (
                <span className="hidden md:inline font-mono text-xs text-muted-foreground">
                  {activePage.slug}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              {saving
                ? "Saving..."
                : dirty
                  ? "Unsaved draft changes"
                  : activePage?.publishedRevisionId
                    ? hasUnpublishedEdits
                      ? `Draft ahead of r${publishedRevision?.revNumber ?? "?"}`
                      : `Published r${publishedRevision?.revNumber ?? "?"}`
                    : "Private draft"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden md:flex items-center gap-1 mr-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Undo"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              className="h-8 w-8"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Redo"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              className="h-8 w-8"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="hidden sm:flex items-center rounded-md border border-border bg-[#0d0d10] p-0.5">
            <button
              type="button"
              aria-label="Desktop preview width"
              onClick={() => setViewport("desktop")}
              className={cn(
                "rounded px-2 py-1 text-xs transition-colors cursor-pointer",
                viewport === "desktop" ? "bg-neutral-800 text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Monitor className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Mobile preview width"
              onClick={() => setViewport("mobile")}
              className={cn(
                "rounded px-2 py-1 text-xs transition-colors cursor-pointer",
                viewport === "mobile" ? "bg-neutral-800 text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Smartphone className="h-3.5 w-3.5" />
            </button>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!dirty || saving || !slugValidation.valid}
            onClick={() => saveDraft()}
          >
            <Save className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Save Draft</span>
          </Button>

          <Button
            type="button"
            variant={previewMode ? "secondary" : "outline"}
            size="sm"
            onClick={() => {
              setEditingTextId(null);
              setPreviewMode((v) => !v);
            }}
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{previewMode ? "Exit Preview" : "Preview"}</span>
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={!activePage || activePage.archived || publishing || !slugValidation.valid}
            onClick={() => setPublishOpen(true)}
          >
            <Send className="h-3.5 w-3.5" />
            <span>Publish</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            aria-label="Open inspector"
            className="lg:hidden h-8 w-8"
            onClick={() => setMobileRightOpen(true)}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={rightOpen ? "Collapse inspector" : "Expand inspector"}
            className="hidden lg:inline-flex h-8 w-8"
            onClick={() => setRightOpen((v) => !v)}
          >
            {rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      {/* Main 3-Pane Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {leftOpen && !previewMode && (
          <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-border bg-card p-3">
            {leftPanelContent}
          </aside>
        )}

        {/* Center Canvas */}
        <main
          className="flex-1 overflow-y-auto bg-[#070709] p-4 sm:p-8"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedBlockId(null);
              setEditingTextId(null);
            }
          }}
        >
          {previewMode && (
            <div className="mx-auto mb-4 flex max-w-5xl items-center justify-between rounded-md border border-border bg-card px-4 py-2 text-xs">
              <span className="text-neutral-300">
                Private draft preview · <span className="font-mono text-muted-foreground">{draft?.slug}</span> ·{" "}
                {viewport === "desktop" ? "Desktop" : "Mobile (390px)"}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setViewport(viewport === "desktop" ? "mobile" : "desktop")}>
                  Switch to {viewport === "desktop" ? "Mobile" : "Desktop"}
                </Button>
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setPreviewMode(false)}>
                  Back to editor
                </Button>
              </div>
            </div>
          )}

          <div
            className={cn(
              "mx-auto min-h-[70vh] rounded-lg border border-border bg-background transition-all duration-150",
              viewport === "mobile" ? "w-full max-w-[390px] px-5 py-8" : "w-full max-w-5xl px-6 sm:px-12 py-12"
            )}
          >
            {loading ? (
              <div className="py-24 text-center text-xs text-muted-foreground">Loading workspace...</div>
            ) : !draft ? (
              <div className="py-24 text-center text-xs text-muted-foreground">Select a page to begin editing.</div>
            ) : previewMode ? (
              <PageRenderer blocks={draft.blocks} isPublic={false} viewport={viewport} />
            ) : (
              <div>
                {draft.blocks.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-24 text-center">
                    <p className="text-sm text-muted-foreground">This page has no blocks yet.</p>
                    <p className="mt-1 text-xs text-neutral-500">
                      Empty pages render cleanly without placeholder content when published.
                    </p>
                    <div className="mt-5">
                      <InsertBlockButton
                        label="Add first block"
                        onInsert={(type) => insertBlock(type, null, 0)}
                      />
                    </div>
                  </div>
                ) : (
                  <PageRenderer
                    blocks={draft.blocks}
                    isPublic={false}
                    viewport={viewport}
                    editor={{
                      selectedId: selectedBlockId,
                      editingTextId,
                      viewportMode: viewport,
                      onSelect: (id) => {
                        setSelectedBlockId(id);
                      },
                      onStartInlineEdit: (id) => {
                        setSelectedBlockId(id);
                        setEditingTextId(id);
                      },
                      onFinishInlineEdit: () => setEditingTextId(null),
                      onChangeInlineText: (id, nextText) => {
                        applyDraftChange((prev) => ({
                          ...prev,
                          blocks: updateBlock(prev.blocks, id, (b) => {
                            if (b.type === "heading" || b.type === "richtext") {
                              return { ...b, props: { ...b.props, text: nextText } };
                            }
                            if (b.type === "button") {
                              return { ...b, props: { ...b.props, label: nextText } };
                            }
                            return b;
                          })
                        }));
                      },
                      renderDropZone: (parentId, colIdx) => {
                        const targetKey =
                          colIdx !== undefined ? `${parentId}:col:${colIdx}` : parentId;
                        return (
                          <div
                            className={cn("mt-2 flex flex-wrap justify-center gap-2 rounded px-1", dragSourceId && "border border-dashed border-neutral-500")}
                            onDragOver={(e) => {
                              if (dragSourceId) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; }
                            }}
                            onDrop={(e) => {
                              if (!dragSourceId) return;
                              e.preventDefault();
                              e.stopPropagation();
                              applyDraftChange((prev) => ({
                                ...prev,
                                blocks: reorderBlockTo(prev.blocks, dragSourceId, targetKey, Number.POSITIVE_INFINITY)
                              }));
                              setDragSourceId(null);
                            }}>
                            {dragSourceId && <span className="self-center text-xs text-muted-foreground">Drop inside</span>}
                            <InsertBlockButton
                              compact
                              label="Add inside"
                              onInsert={(type) => insertBlock(type, targetKey)}
                            />
                          </div>
                        );
                      },
                      wrapBlock: (block, rendered, index, parentKey) => {
                        const isSelected = selectedBlockId === block.id;
                        return (
                          <div
                            onDragOver={(e) => {
                              if (dragSourceId) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; }
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (!dragSourceId || dragSourceId === block.id) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              const target = index + (e.clientY > rect.top + rect.height / 2 ? 1 : 0);
                              applyDraftChange((prev) => ({
                                ...prev,
                                blocks: reorderBlockTo(prev.blocks, dragSourceId, parentKey, target)
                              }));
                              setDragSourceId(null);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedBlockId(block.id);
                            }}
                            className={cn(
                              "group relative rounded-md transition-colors",
                            block.type === "card" && "h-full",
                              isSelected
                                ? "ring-1 ring-neutral-400"
                                : "hover:ring-1 hover:ring-neutral-700"
                            )}
                          >
                            {/* Floating Block Action Bar */}
                            <div
                              className={cn(
                                "absolute -top-3.5 right-2 z-10 flex items-center gap-0.5 rounded border border-border bg-card px-1 py-0.5 shadow-lg transition-opacity",
                                isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                              )}
                            >
                              <span
                                title="Drag to reorder. Use Move up or Move down with a keyboard."
                                draggable
                                onDragStart={(e) => {
                                  e.stopPropagation();
                                  e.dataTransfer.setData("text/plain", block.id);
                                  e.dataTransfer.effectAllowed = "move";
                                  setDragSourceId(block.id);
                                }}
                                onDragEnd={() => setDragSourceId(null)}
                                className="cursor-grab px-1 text-muted-foreground hover:text-foreground"
                              >
                                <GripVertical className="h-3 w-3" />
                              </span>
                              <button
                                type="button"
                                aria-label="Move block up"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyDraftChange((prev) => ({
                                    ...prev,
                                    blocks: moveBlock(prev.blocks, block.id, "up")
                                  }));
                                }}
                                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Move block down"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyDraftChange((prev) => ({
                                    ...prev,
                                    blocks: moveBlock(prev.blocks, block.id, "down")
                                  }));
                                }}
                                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Duplicate block"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const res = duplicateBlock(draft.blocks, block.id);
                                  applyDraftChange((prev) => ({ ...prev, blocks: res.blocks }));
                                  if (res.newId) setSelectedBlockId(res.newId);
                                }}
                                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Remove block"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  applyDraftChange((prev) => ({
                                    ...prev,
                                    blocks: removeBlock(prev.blocks, block.id)
                                  }));
                                  if (selectedBlockId === block.id) setSelectedBlockId(null);
                                }}
                                className="rounded p-1 text-muted-foreground hover:bg-red-950 hover:text-red-300 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                            {rendered}
                          </div>
                        );
                      }
                    }}
                  />
                )}

                {draft.blocks.length > 0 && (
                  <div className="mt-8 flex justify-center">
                    <InsertBlockButton
                      label="Add block"
                      onInsert={(type) => insertBlock(type, null)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </main>

        {rightOpen && !previewMode && (
          <aside className="hidden lg:flex w-80 shrink-0 flex-col border-l border-border bg-card p-4">
            {rightPanelContent}
          </aside>
        )}
      </div>

      {/* Mobile Drawers */}
      <Sheet open={mobileLeftOpen} onOpenChange={setMobileLeftOpen}>
        <SheetContent side="left">
          <SheetHeader>
            <SheetTitle>Pages & Outline</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto">{leftPanelContent}</div>
        </SheetContent>
      </Sheet>

      <Sheet open={mobileRightOpen} onOpenChange={setMobileRightOpen}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>Inspector</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto">{rightPanelContent}</div>
        </SheetContent>
      </Sheet>

      {/* Create Page Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create draft page</DialogTitle>
            <DialogDescription>
              New pages start as private drafts and stay out of public navigation unless enabled.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePage} className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-page-title">Title</Label>
              <Input
                id="new-page-title"
                required
                placeholder="Notes"
                value={newTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewTitle(val);
                  if (!newSlug || newSlug === "/" + newTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")) {
                    const generated = val.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
                    setNewSlug(generated ? "/" + generated : "");
                  }
                }}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-page-slug">URL slug</Label>
              <Input
                id="new-page-slug"
                required
                placeholder="/notes"
                className="font-mono text-xs"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between">
              <Label htmlFor="new-page-nav">Include in top navigation when published</Label>
              <Switch id="new-page-nav" checked={newShowInNav} onCheckedChange={setNewShowInNav} />
            </div>
            {newShowInNav && (
              <div className="space-y-2">
                <Label htmlFor="new-page-nav-label">Navigation label</Label>
                <Input
                  id="new-page-nav-label"
                  placeholder={newTitle || "Notes"}
                  value={newNavLabel}
                  onChange={(e) => setNewNavLabel(e.target.value)}
                />
              </div>
            )}
            {createError && <p className="text-xs text-red-400">{createError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create draft</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Publish Confirmation Dialog */}
      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish page revision</DialogTitle>
            <DialogDescription>
              This atomically creates a saved revision and makes it live at{" "}
              <span className="font-mono text-foreground">{draft?.slug}</span>.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="rounded-md border border-border bg-[#0d0d10] p-3 text-xs space-y-1">
              <p className="text-muted-foreground">
                Current live revision:{" "}
                <span className="font-mono text-foreground">
                  {publishedRevision ? `r${publishedRevision.revNumber}` : "Unpublished draft"}
                </span>
              </p>
              <p className="text-muted-foreground">
                Blocks in draft:{" "}
                <span className="font-mono text-foreground tabular-nums">{draft?.blocks.length ?? 0}</span>
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="publish-note">Revision note (optional)</Label>
              <Input
                id="publish-note"
                placeholder="Describe what changed..."
                value={publishNote}
                onChange={(e) => setPublishNote(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPublishOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={publishing} onClick={handleConfirmPublish}>
              {publishing ? "Publishing..." : "Confirm & publish"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deliberate Restore Confirmation Dialog */}
      <Dialog open={Boolean(restoreTarget)} onOpenChange={(o) => !o && setRestoreTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {restoreTarget?.mode === "publish"
                ? `Switch live site to r${restoreTarget.revision.revNumber}?`
                : `Load r${restoreTarget?.revision.revNumber} into draft?`}
            </DialogTitle>
            <DialogDescription>
              {restoreTarget?.mode === "publish"
                ? "This atomically switches the public route to this saved revision without altering your current draft."
                : "This replaces your current draft blocks with the snapshot from this revision. Public content stays unchanged until you publish."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleConfirmRestore}>
              {restoreTarget?.mode === "publish" ? "Switch live revision" : "Load into draft"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Concurrency Conflict Dialog */}
      <Dialog open={conflictVersion !== null} onOpenChange={(o) => !o && setConflictVersion(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Concurrent edit detected</DialogTitle>
            <DialogDescription>
              This page was saved in another session (server draft version {conflictVersion}). Choose how to resolve.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (activePage) {
                  setConflictVersion(null);
                  loadPages(activePage.id);
                }
              }}
            >
              Reload latest draft
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (conflictVersion !== null) saveDraft(conflictVersion);
              }}
            >
              Overwrite with my edits
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Unsaved Changes Navigation Guard */}
      <Dialog
        open={Boolean(pendingSwitchId || pendingNavPath)}
        onOpenChange={(o) => {
          if (!o) {
            setPendingSwitchId(null);
            setPendingNavPath(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unsaved draft changes</DialogTitle>
            <DialogDescription>
              You have unsaved edits on this page. Discard them or cancel to keep editing.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setPendingSwitchId(null);
                setPendingNavPath(null);
              }}
            >
              Stay in editor
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                const targetPage = pendingSwitchId;
                const targetPath = pendingNavPath;
                setPendingSwitchId(null);
                setPendingNavPath(null);
                setDirty(false);
                if (targetPage) {
                  const { page } = await api.getPage(targetPage);
                  setActivePage(page);
                  setDraft(pageToDraft(page));
                  setUndoStack([]);
                  setRedoStack([]);
                  setSelectedBlockId(null);
                } else if (targetPath) {
                  onNavigate(targetPath);
                }
              }}
            >
              Discard changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
