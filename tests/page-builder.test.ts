import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createBlock, isSafeUrl, sanitizeBlocks, normalizeAccentHex, type CardProps, type ColumnsProps, type ImageProps, type HeadingProps } from "../shared/cmsTypes";
import { createApplicationsSection } from "../shared/pagePresets";
import { createCmsStore } from "../server/cmsStore";
import { canInsertBlockAt, canReorderBlockTo, listMoveDestinations, siblingColumnBlocks, swapColumnBlocks, duplicateBlock, findBlock, flattenOutline, hasApplicationsSection, insertBlockAt, reorderBlockTo, resizeColumns } from "../src/lib/blockTree";
import { dragEdgeVelocity } from "../src/lib/dragEdgeScroll";
import { PageRenderer } from "../src/components/PageRenderer";

test("Applications appends to the homepage draft; existing public content stays unchanged until publish", () => {
  const cms = createCmsStore();
  const original = { ...createBlock("heading", "existing"), props: { level: 1 as const, text: "Existing homepage" } };
  const save = cms.saveDraft("home", { blocks: [original], expectedDraftVersion: 1 });
  const prior = cms.publishPage("home", { actorId: "fixture", expectedDraftVersion: save.draftVersion }).page;
  const applications = createApplicationsSection();
  const draft = cms.saveDraft("home", { blocks: [...prior.draftBlocks, applications], expectedDraftVersion: prior.draftVersion });
  assert.equal(draft.draftBlocks[0].id, "existing");
  assert.equal(draft.draftBlocks[1].id, applications.id);
  assert.equal(cms.getPublicSite().home.blocks.length, 1);
  assert.equal(cms.listPages().length, 1);
  assert.equal(hasApplicationsSection(draft.draftBlocks), true);
  assert.equal(hasApplicationsSection(cms.getPublicSite().home.blocks), false);
  const html = renderToStaticMarkup(createElement(PageRenderer, {blocks: draft.draftBlocks, isPublic: false, viewport: "mobile"}));
  assert.match(html, /grid-cols-1/);
  assert.match(html, /https:\/\/github.com\/itschase\/BlockTok/);
  assert.match(html, /https:\/\/everfall-limited-watcher.itschase.workers.dev/);
  assert.match(html, /<h3[^>]*>BlockTok<\/h3>/);
  assert.equal(flattenOutline(draft.draftBlocks).filter(x => x.block.type === "image").length, 2);
  const live = cms.publishPage("home", {actorId: "fixture", expectedDraftVersion: draft.draftVersion});
  assert.equal(live.revision.blocks.length, 2);
});

test("card media uses existing private-draft publishing rules", () => {
  const cms = createCmsStore();
  const asset = cms.saveMediaAsset({filename:"fixture.png",mimeType:"image/png",data:Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]),actorId:"fixture"});
  const card = createBlock("card", "card");
  const image = createBlock("image", "card-image");
  card.children = [{ ...image, props: { ...image.props as ImageProps, src: "/api/admin/media/"+asset.id, assetId: asset.id } }];
  const draft = cms.saveDraft("home",{blocks:[card],expectedDraftVersion:1});
  assert.equal(cms.getMediaAsset(asset.id,false), null);
  const html = renderToStaticMarkup(createElement(PageRenderer,{blocks:draft.draftBlocks,isPublic:false}));
  assert.match(html,/\/api\/admin\/media\//);
  const live = cms.publishPage("home",{actorId:"fixture",expectedDraftVersion:draft.draftVersion});
  assert.ok(cms.getMediaAsset(asset.id,false));
  assert.match(renderToStaticMarkup(createElement(PageRenderer,{blocks:live.revision.blocks})),/\/api\/public\/media\//);
});

test("column resize preserves order and drag handles valid, invalid, nested and empty targets", () => {
  const title = createBlock("heading", "h");
  const text = createBlock("richtext", "t");
  const columns = createBlock("columns", "grid");
  const card = createBlock("card", "nested");
  card.children = [title];
  columns.props = { count: 4, gap: "sm", columns: [[card], [], [], [text]] };
  assert.deepEqual(resizeColumns((columns.props as ColumnsProps).columns, 2).map(x=>x.map(b=>b.id)), [["nested"],["t"]]);
  const blocks = [columns];
  assert.equal(reorderBlockTo(blocks, "grid", "nested", 0), blocks);
  assert.equal(reorderBlockTo(blocks, "h", "grid:col:7", 0), blocks);
  const next = reorderBlockTo(blocks, "h", "grid:col:1", Infinity);
  assert.deepEqual((next[0].props as ColumnsProps).columns[1].map(b=>b.id),["h"]);
  assert.deepEqual(findBlock(next, "nested")?.children,[]);
  const reordered = reorderBlockTo([title, text, card], "h", null, 2);
  assert.deepEqual(reordered.map(b=>b.id),["t","h","nested"]);
  const duplicate = duplicateBlock(next, "grid").blocks;
  const ids = flattenOutline(duplicate).map(x=>x.block.id);
  assert.equal(new Set(ids).size, ids.length);
  const tooDeep = createBlock("section","a");
  tooDeep.children = [createApplicationsSection()];
  tooDeep.children[0].children?.push(createApplicationsSection());
  assert.equal(canInsertBlockAt(blocks,tooDeep,null),false);
  assert.equal(insertBlockAt(blocks, title, "missing"),blocks);
});

test("legacy columns, mobile modes, heading style and URL policies remain stable", () => {
  const cols = createBlock("columns", "matrix");
  const legacy = { ...cols, style:{...cols.style,stackOnMobile:false}, props:{count:3, gap:"md", columns:[[],[],[]]}};
  assert.match(renderToStaticMarkup(createElement(PageRenderer,{blocks:sanitizeBlocks([legacy]),isPublic:false,viewport:"mobile"})),/grid-cols-3/);
  const modern = {...legacy,props:{...legacy.props,mobileCount:2}};
  assert.match(renderToStaticMarkup(createElement(PageRenderer,{blocks:sanitizeBlocks([modern]),isPublic:false,viewport:"mobile"})),/grid-cols-2/);
  const heading = createBlock("heading");
  heading.props = {text:"Title",level:3,eyebrow:"Small label",size:"display"};
  assert.equal((sanitizeBlocks([heading])[0].props as HeadingProps).size,"display");
  assert.equal(isSafeUrl("/\\example.test"),false);
  assert.equal(isSafeUrl("javascript:alert(1)"),false);
  assert.equal(isSafeUrl("/applications"),true);
});

test("media shape, size and crop focus are retained and render a square circular frame", () => {
  const image = createBlock("image");
  image.props = { src: "/test.png", alt: "Logo", aspect: "16:9", fit: "contain", shape: "circle", displaySize: "small", position: "top" };
  const blocks = sanitizeBlocks([image]);
  const html = renderToStaticMarkup(createElement(PageRenderer, {blocks}));
  assert.match(html, /rounded-full/);
  assert.match(html, /aspect-square/);
  assert.match(html, /max-w-24/);
  assert.match(html, /object-top/);
  assert.match(html, /object-contain/);
  assert.doesNotMatch(html, /aspect-video/);
});

test("between-block slots keep the original parent; explicit drops and moves can cross containers", () => {
  const a = createBlock("heading", "first");
  const b = createBlock("card", "card");
  b.children = [createBlock("image", "logo")];
  const columns = createBlock("columns", "grid");
  columns.props = { count: 2, gap: "sm", columns: [[a, b], []] };
  const section = createBlock("section", "group");
  section.props = { label: "Applications" };
  section.children = [columns];
  const root = [section];
  assert.equal(reorderBlockTo(root, "first", "grid:col:1", Infinity, "siblings"), root);
  assert.equal(reorderBlockTo(root, "first", null, Infinity, "siblings"), root);
  assert.equal(reorderBlockTo(root, "first", "grid:col:0", 0), root);
  assert.equal(reorderBlockTo(root, "card", "grid:col:0", Infinity), root);
  assert.equal(canReorderBlockTo(root, "group", "grid:col:1", 0), false);
  assert.equal(listMoveDestinations(root, "group").length, 0);
  assert.ok(listMoveDestinations(root, "card").some(x => x.key === "grid:col:1" && x.label.includes("Applications")));
  const next = reorderBlockTo(root, "card", "grid:col:1", Infinity);
  const cols = (findBlock(next, "grid")?.props as ColumnsProps).columns;
  assert.deepEqual(cols.map(col => col.map(block => block.id)), [["first"], ["card"]]);
  assert.equal(cols[1][0].children?.[0].id, "logo");
  assert.equal((findBlock(root, "grid")?.props as ColumnsProps).columns[0].length, 2);
  const reordered = reorderBlockTo(root, "card", "grid:col:0", 0, "siblings");
  assert.deepEqual((findBlock(reordered, "grid")?.props as ColumnsProps).columns[0].map(b => b.id), ["card","first"]);
});

test("column swaps exchange exactly two complete blocks and preserve neighboring positions", () => {
  const card = createBlock("card", "card");
  card.children = [createBlock("image", "logo")];
  const heading = createBlock("heading", "title");
  const divider = createBlock("divider", "rule");
  const link = createBlock("button", "link");
  const a = createBlock("columns", "a");
  const b = createBlock("columns", "b");
  a.props = { count: 2, gap: "sm", columns: [[card, divider], [link, heading]] };
  b.props = { count: 2, gap: "sm", columns: [[createBlock("heading", "outside")], []] };
  const blocks = [a,b];
  assert.deepEqual(siblingColumnBlocks(blocks, "card").map(({ block }) => block.id), ["link", "title"]);
  assert.equal(swapColumnBlocks(blocks, "card", "rule"), blocks);
  assert.equal(swapColumnBlocks(blocks, "card", "outside"), blocks);
  const result = swapColumnBlocks(blocks, "card", "title");
  const columns = (result[0].props as ColumnsProps).columns;
  assert.deepEqual(columns.map(col => col.map(block => block.id)), [["title", "rule"], ["link", "card"]]);
  assert.equal(columns[1][1].children?.[0].id, "logo");
  assert.deepEqual(result[1], b);
});

test("drag scroll only activates at the visible canvas edges and speeds up near them", () => {
  const rect = { top: 120, bottom: 760, left: 250, right: 950 };
  assert.equal(dragEdgeVelocity(rect, 600, 440, 800), 0);
  assert.equal(dragEdgeVelocity(rect, 249, 124, 800), 0);
  assert.equal(dragEdgeVelocity(rect, 950, 755, 800), 0);
  assert.equal(dragEdgeVelocity(rect, 550, 119, 800), 0);
  assert.equal(dragEdgeVelocity(rect, 550, 760, 800), 0);
  assert.ok(dragEdgeVelocity(rect, 600, 122, 800) < dragEdgeVelocity(rect, 600, 154, 800));
  assert.ok(dragEdgeVelocity(rect, 600, 758, 800) > dragEdgeVelocity(rect, 600, 734, 800));
  assert.ok(dragEdgeVelocity({ ...rect, bottom: 900 }, 600, 798, 800) > 0);
  assert.equal(dragEdgeVelocity({ ...rect, top: 150, bottom: 170 }, 600, 160, 800), 0);
});

test("a borderless rounded image survives draft save and publication without changing legacy defaults", () => {
  const cms = createCmsStore();
  const image = createBlock("image", "rounded-logo");
  image.props = { src: "/logo.png", alt: "Logo", aspect: "1:1", fit: "contain", shape: "rounded", showBorder: false };
  const legacy = { ...image, id: "legacy-logo", props: { ...image.props, showBorder: undefined } };
  const draft = cms.saveDraft("home", { blocks: [image, legacy], expectedDraftVersion: 1 });
  const published = cms.publishPage("home", { actorId: "fixture", expectedDraftVersion: draft.draftVersion });
  for (const blocks of [draft.draftBlocks, published.revision.blocks, cms.getPublicSite().home.blocks]) {
    assert.equal((blocks[0].props as ImageProps).showBorder, false);
    const html = renderToStaticMarkup(createElement(PageRenderer, { blocks: [blocks[0]] }));
    assert.match(html, /rounded-md/);
    assert.match(html, /overflow-hidden/);
    assert.doesNotMatch(html, /border-border|bg-\[#0d0d10\]/);
    const original = renderToStaticMarkup(createElement(PageRenderer, { blocks: [blocks[1]] }));
    assert.match(original, /border-border/);
  }
  const invalid = { ...image, props: { ...image.props, showBorder: "false" } };
  assert.equal((sanitizeBlocks([invalid])[0].props as ImageProps).showBorder, undefined);
});

test("named and custom card accents persist, validate, and change only the top border", () => {
  const cms = createCmsStore();
  const makeCard = (id: string, accent: string, accentColor?: string) => ({
    ...createBlock("card", id), props: { label: id, accent, accentColor, radius: "medium" }
  });
  const draft = cms.saveDraft("home", { expectedDraftVersion: 1, blocks: [
    makeCard("custom", "custom", "  #3AF "), makeCard("rose", "rose", "#112233"),
    makeCard("legacy", "teal"), makeCard("invalid", "custom", "red"),
    makeCard("unknown", "__proto__")
  ] });
  cms.publishPage("home", { actorId: "fixture", expectedDraftVersion: draft.draftVersion });
  const [custom, rose, legacy, invalid, unknown] = cms.getPublicSite().home.blocks;
  const html = (block: typeof custom) => renderToStaticMarkup(createElement(PageRenderer, {blocks:[block]}));
  assert.equal((custom.props as CardProps).accentColor, "#33aaff");
  assert.match(html(custom), /style="border-top-color:#33aaff"/);
  assert.match(html(rose), /border-t-rose-400/);
  assert.doesNotMatch(html(rose), /border-top-color/);
  assert.match(html(legacy), /border-t-teal-400/);
  assert.match(html(invalid), /border-t-neutral-600/);
  assert.doesNotMatch(html(invalid), /border-top-color/);
  assert.equal((unknown.props as CardProps).accent, "neutral");
  assert.equal(normalizeAccentHex("fff"), "#ffffff");
  assert.equal(normalizeAccentHex("#abcd"), undefined);
  assert.equal(normalizeAccentHex("rgb(1,2,3)"), undefined);
});

test("single-card columns stretch and a trailing action gets bottom spacing without reordering content", () => {
  const columns = createBlock("columns", "grid");
  const card = createBlock("card", "card");
  const first = createBlock("button", "first");
  first.props = { label: "Inline action", href: "/about", variant: "secondary" };
  const footer = createBlock("button", "footer");
  footer.props = { label: "Final action", href: "/about", variant: "secondary" };
  card.children = [first, createBlock("richtext","description"), footer];
  columns.props = { count: 2, gap: "md", columns: [[card], [createBlock("repository","repo")]] };
  const html = renderToStaticMarkup(createElement(PageRenderer, {blocks:[columns],isPublic:false}));
  assert.match(html, /flex flex-1 flex-col/);
  assert.equal((html.match(/mt-auto/g) ?? []).length, 1);
  assert.ok(html.indexOf("Inline action") < html.indexOf("Write concise"));
  assert.ok(html.indexOf("Write concise") < html.indexOf("Final action"));
  const standalone = renderToStaticMarkup(createElement(PageRenderer, {blocks:[card],isPublic:false}));
  assert.doesNotMatch(standalone, /mt-auto/);
});
