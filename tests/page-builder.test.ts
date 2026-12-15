import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createBlock, isSafeUrl, sanitizeBlocks, type ColumnsProps, type ImageProps, type HeadingProps } from "../shared/cmsTypes";
import { createApplicationsSection } from "../shared/pagePresets";
import { createCmsStore } from "../server/cmsStore";
import { canInsertBlockAt, duplicateBlock, findBlock, flattenOutline, hasApplicationsSection, insertBlockAt, reorderBlockTo, resizeColumns } from "../src/lib/blockTree";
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
