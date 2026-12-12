import crypto from "node:crypto";
import {
  collectAssetIdsFromBlocks,
  sanitizeBlocks,
  validateSlug,
  type PageBlock,
  type PageDocument,
  type PageRevision,
  type PublicPagePayload,
  type PublicSitePayload
} from "../shared/cmsTypes";

export class CmsValidationError extends Error {
  status = 400;
}

export class CmsNotFoundError extends Error {
  status = 404;
}

export class CmsConflictError extends Error {
  status = 409;
  currentDraftVersion: number;
  constructor(message: string, currentDraftVersion: number) {
    super(message);
    this.currentDraftVersion = currentDraftVersion;
  }
}

export interface MediaAsset {
  id: string;
  filename: string;
  mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  size: number;
  createdAt: string;
  createdBy: string;
  published: boolean;
  data: Buffer;
}

const ALLOWED_MIME = new Set<MediaAsset["mimeType"]>([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif"
]);

const MAX_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MiB

export function matchesImageMagicBytes(mimeType: string, buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (mimeType === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/gif") {
    const header = buf.subarray(0, 6).toString("ascii");
    return header === "GIF87a" || header === "GIF89a";
  }
  if (mimeType === "image/webp") {
    return buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export interface CmsStore {
  listPages(includeArchived?: boolean): PageDocument[];
  getPage(id: string): PageDocument | null;
  createPage(input: { title: string; slug: string; navLabel?: string; showInNav?: boolean }): PageDocument;
  duplicatePage(id: string): PageDocument;
  saveDraft(
    id: string,
    input: {
      title?: string;
      slug?: string;
      navLabel?: string;
      showInNav?: boolean;
      blocks?: unknown;
      expectedDraftVersion: number;
    }
  ): PageDocument;
  publishPage(
    id: string,
    input: { actorId: string; note?: string; expectedDraftVersion?: number }
  ): { page: PageDocument; revision: PageRevision };
  restoreRevision(
    id: string,
    input: {
      revisionId: string;
      mode: "draft" | "publish";
      actorId: string;
      expectedDraftVersion?: number;
    }
  ): PageDocument;
  archivePage(id: string, archived: boolean): PageDocument;
  getPublicSite(): PublicSitePayload;
  getPublicPageBySlug(slug: string): PublicPagePayload | null;
  saveMediaAsset(input: {
    filename: string;
    mimeType: string;
    data: Buffer;
    actorId: string;
  }): Omit<MediaAsset, "data">;
  listMediaAssets(): Array<Omit<MediaAsset, "data">>;
  getMediaAsset(id: string, includePrivate: boolean): MediaAsset | null;
}

export function createCmsStore(
  pages = new Map<string, PageDocument>(),
  media = new Map<string, MediaAsset>()
): CmsStore {

  // Production seed: ONLY the almost-empty public homepage.
  // No test pages, no feature grids, no marketing copy, no automatic listings.
  const now = new Date().toISOString();
  const homeInitialRevision: PageRevision = {
    id: "rev-home-1",
    revNumber: 1,
    createdAt: now,
    createdBy: "system",
    note: "Initial blank homepage",
    title: "itschase",
    slug: "/",
    navLabel: "",
    showInNav: false,
    blocks: []
  };
  if (!pages.has("home")) pages.set("home", {
    id: "home",
    isHome: true,
    title: "itschase",
    slug: "/",
    navLabel: "",
    showInNav: false,
    archived: false,
    draftBlocks: [],
    draftVersion: 1,
    updatedAt: now,
    publishedRevisionId: homeInitialRevision.id,
    revisions: [homeInitialRevision]
  });

  function recomputePublishedMediaFlags() {
    const publishedAssets = new Set<string>();
    for (const page of pages.values()) {
      if (page.archived || !page.publishedRevisionId) continue;
      const rev = page.revisions.find((r) => r.id === page.publishedRevisionId);
      if (rev) {
        collectAssetIdsFromBlocks(rev.blocks, publishedAssets);
      }
    }
    for (const asset of media.values()) {
      asset.published = publishedAssets.has(asset.id);
    }
  }

  function ensureUniqueSlug(slug: string, excludePageId?: string) {
    for (const page of pages.values()) {
      if (page.id !== excludePageId && page.slug === slug) {
        throw new CmsValidationError(`A page already uses the slug "${slug}".`);
      }
    }
  }

  return {
    listPages(includeArchived = true) {
      return [...pages.values()]
        .filter((p) => includeArchived || !p.archived)
        .sort((a, b) => {
          if (a.isHome) return -1;
          if (b.isHome) return 1;
          return a.title.localeCompare(b.title);
        })
        .map((p) => clone(p));
    },

    getPage(id) {
      const page = pages.get(id);
      return page ? clone(page) : null;
    },

    createPage(input) {
      const title = typeof input.title === "string" ? input.title.trim().slice(0, 120) : "";
      if (!title) throw new CmsValidationError("Page title is required.");
      const slugCheck = validateSlug(input.slug || "", false);
      if (!slugCheck.valid) throw new CmsValidationError(slugCheck.error || "Invalid slug.");
      ensureUniqueSlug(slugCheck.slug);

      const id = "pg-" + crypto.randomUUID().slice(0, 12);
      const navLabel = typeof input.navLabel === "string" ? input.navLabel.trim().slice(0, 40) : "";
      const doc: PageDocument = {
        id,
        isHome: false,
        title,
        slug: slugCheck.slug,
        navLabel,
        showInNav: Boolean(input.showInNav),
        archived: false,
        draftBlocks: [],
        draftVersion: 1,
        updatedAt: new Date().toISOString(),
        publishedRevisionId: null,
        revisions: []
      };
      pages.set(id, doc);
      return clone(doc);
    },

    duplicatePage(id) {
      const source = pages.get(id);
      if (!source) throw new CmsNotFoundError("Page not found.");
      const baseSlug = source.isHome ? "/home" : source.slug;
      let candidate = `${baseSlug}-copy`;
      let counter = 2;
      while ([...pages.values()].some((p) => p.slug === candidate)) {
        candidate = `${baseSlug}-copy-${counter++}`;
      }
      const slugCheck = validateSlug(candidate, false);
      if (!slugCheck.valid) throw new CmsValidationError(slugCheck.error || "Unable to generate copy slug.");

      const copyId = "pg-" + crypto.randomUUID().slice(0, 12);
      const copy: PageDocument = {
        id: copyId,
        isHome: false,
        title: `${source.title} (Copy)`.slice(0, 120),
        slug: slugCheck.slug,
        navLabel: source.navLabel,
        showInNav: false,
        archived: false,
        draftBlocks: clone(source.draftBlocks),
        draftVersion: 1,
        updatedAt: new Date().toISOString(),
        publishedRevisionId: null,
        revisions: []
      };
      pages.set(copyId, copy);
      return clone(copy);
    },

    saveDraft(id, input) {
      const page = pages.get(id);
      if (!page) throw new CmsNotFoundError("Page not found.");
      if (input.expectedDraftVersion !== page.draftVersion) {
        throw new CmsConflictError(
          "This page was modified in another session. Reload the latest draft before saving.",
          page.draftVersion
        );
      }

      const nextTitle =
        typeof input.title === "string" ? input.title.trim().slice(0, 120) : page.title;
      if (!nextTitle) throw new CmsValidationError("Page title cannot be empty.");

      let nextSlug = page.slug;
      if (typeof input.slug === "string") {
        const slugCheck = validateSlug(input.slug, page.isHome);
        if (!slugCheck.valid) throw new CmsValidationError(slugCheck.error || "Invalid slug.");
        ensureUniqueSlug(slugCheck.slug, page.id);
        nextSlug = slugCheck.slug;
      }

      const nextNavLabel =
        typeof input.navLabel === "string" ? input.navLabel.trim().slice(0, 40) : page.navLabel;
      const nextShowInNav =
        typeof input.showInNav === "boolean" ? (page.isHome ? false : input.showInNav) : page.showInNav;
      const nextBlocks =
        input.blocks !== undefined ? sanitizeBlocks(input.blocks) : page.draftBlocks;

      page.title = nextTitle;
      page.slug = nextSlug;
      page.navLabel = nextNavLabel;
      page.showInNav = nextShowInNav;
      page.draftBlocks = nextBlocks;
      page.draftVersion += 1;
      page.updatedAt = new Date().toISOString();

      return clone(page);
    },

    publishPage(id, input) {
      const page = pages.get(id);
      if (!page) throw new CmsNotFoundError("Page not found.");
      if (page.archived) throw new CmsValidationError("Archived pages cannot be published.");
      if (
        typeof input.expectedDraftVersion === "number" &&
        input.expectedDraftVersion !== page.draftVersion
      ) {
        throw new CmsConflictError(
          "Draft changed before publishing. Review the latest draft before publishing.",
          page.draftVersion
        );
      }

      const revNumber = page.revisions.length > 0 ? page.revisions[0].revNumber + 1 : 1;
      const revision: PageRevision = {
        id: "rev-" + crypto.randomUUID().slice(0, 12),
        revNumber,
        createdAt: new Date().toISOString(),
        createdBy: input.actorId,
        note: (input.note || "").trim().slice(0, 160) || `Published revision ${revNumber}`,
        title: page.title,
        slug: page.slug,
        navLabel: page.navLabel,
        showInNav: page.showInNav,
        blocks: clone(page.draftBlocks)
      };

      page.revisions.unshift(revision);
      if (page.revisions.length > 50) page.revisions.length = 50;
      page.publishedRevisionId = revision.id;
      page.updatedAt = revision.createdAt;
      recomputePublishedMediaFlags();

      return { page: clone(page), revision: clone(revision) };
    },

    restoreRevision(id, input) {
      const page = pages.get(id);
      if (!page) throw new CmsNotFoundError("Page not found.");
      const target = page.revisions.find((r) => r.id === input.revisionId);
      if (!target) throw new CmsNotFoundError("Revision not found.");

      if (input.mode === "draft") {
        if (
          typeof input.expectedDraftVersion === "number" &&
          input.expectedDraftVersion !== page.draftVersion
        ) {
          throw new CmsConflictError(
            "Draft changed in another session. Reload before restoring into draft.",
            page.draftVersion
          );
        }
        page.draftBlocks = clone(target.blocks);
        page.title = target.title;
        page.navLabel = target.navLabel;
        if (!page.isHome) {
          page.showInNav = target.showInNav;
        }
        page.draftVersion += 1;
        page.updatedAt = new Date().toISOString();
        return clone(page);
      }

      if (page.archived) {
        throw new CmsValidationError("Unarchive this page before publishing a revision.");
      }
      // Atomic switch to saved revision
      page.publishedRevisionId = target.id;
      page.updatedAt = new Date().toISOString();
      recomputePublishedMediaFlags();
      return clone(page);
    },

    archivePage(id, archived) {
      const page = pages.get(id);
      if (!page) throw new CmsNotFoundError("Page not found.");
      if (page.isHome) throw new CmsValidationError("The public homepage cannot be archived.");
      page.archived = archived;
      page.updatedAt = new Date().toISOString();
      recomputePublishedMediaFlags();
      return clone(page);
    },

    getPublicSite() {
      const home = pages.get("home")!;
      const homeRev = home.revisions.find((r) => r.id === home.publishedRevisionId) ?? null;

      const nav = [...pages.values()]
        .filter((p) => !p.isHome && !p.archived && p.publishedRevisionId !== null)
        .map((p) => {
          const rev = p.revisions.find((r) => r.id === p.publishedRevisionId);
          return rev && rev.showInNav
            ? {
                id: p.id,
                slug: rev.slug,
                label: rev.navLabel || rev.title
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => a.label.localeCompare(b.label));

      return {
        siteName: "itschase",
        nav,
        home: {
          id: home.id,
          isHome: true,
          title: homeRev?.title ?? home.title,
          slug: "/",
          blocks: homeRev ? clone(homeRev.blocks) : [],
          publishedRevisionId: home.publishedRevisionId
        }
      };
    },

    getPublicPageBySlug(rawSlug) {
      const normalized = rawSlug === "/" ? "/" : "/" + rawSlug.replace(/^\/+|\/+$/g, "").toLowerCase();
      for (const page of pages.values()) {
        if (page.archived || !page.publishedRevisionId) continue;
        const rev = page.revisions.find((r) => r.id === page.publishedRevisionId);
        if (!rev) continue;
        if (rev.slug === normalized) {
          return {
            id: page.id,
            isHome: page.isHome,
            title: rev.title,
            slug: rev.slug,
            blocks: clone(rev.blocks),
            publishedRevisionId: page.publishedRevisionId
          };
        }
      }
      return null;
    },

    saveMediaAsset({ filename, mimeType, data, actorId }) {
      if (!ALLOWED_MIME.has(mimeType as MediaAsset["mimeType"])) {
        throw new CmsValidationError("Only PNG, JPEG, WebP, and GIF images are allowed.");
      }
      if (!Buffer.isBuffer(data) || data.length === 0) {
        throw new CmsValidationError("Image file cannot be empty.");
      }
      if (data.length > MAX_MEDIA_BYTES) {
        throw new CmsValidationError("Image file exceeds the 2 MiB size limit.");
      }
      if (!matchesImageMagicBytes(mimeType, data)) {
        throw new CmsValidationError("File contents do not match the declared image format.");
      }

      const id = "media-" + crypto.randomUUID().slice(0, 12);
      const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "upload";
      const asset: MediaAsset = {
        id,
        filename: safeName,
        mimeType: mimeType as MediaAsset["mimeType"],
        size: data.length,
        createdAt: new Date().toISOString(),
        createdBy: actorId,
        published: false,
        data
      };
      media.set(id, asset);
      const { data: _omitted, ...meta } = asset;
      return meta;
    },

    listMediaAssets() {
      return [...media.values()]
        .map(({ id, filename, mimeType, size, createdAt, createdBy, published }) => ({ id, filename, mimeType, size, createdAt, createdBy, published }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    getMediaAsset(id, includePrivate) {
      const asset = media.get(id);
      if (!asset) return null;
      if (!asset.published && !includePrivate) return null;
      return asset;
    }
  };
}

const globalCms = globalThis as typeof globalThis & { __itschaseCmsStore?: CmsStore };
export const cmsStore = (globalCms.__itschaseCmsStore ??= createCmsStore());
