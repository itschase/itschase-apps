import { createBlock, type SectionProps, type ColumnsProps, type PageBlock } from "../../shared/cmsTypes";

function clone<T>(val: T): T {
  return structuredClone(val);
}

function assignFreshIds(block: PageBlock): PageBlock {
  const copy = clone(block);
  copy.id = createBlock(copy.type).id;
  if ((copy.type === "section" || copy.type === "card") && copy.children) {
    copy.children = copy.children.map(assignFreshIds);
  }
  if (copy.type === "columns") {
    const p = copy.props as ColumnsProps;
    p.columns = p.columns.map((col) => col.map(assignFreshIds));
  }
  return copy;
}

export function findBlock(blocks: PageBlock[], id: string): PageBlock | null {
  for (const b of blocks) {
    if (b.id === id) return b;
    if ((b.type === "section" || b.type === "card") && b.children) {
      const found = findBlock(b.children, id);
      if (found) return found;
    }
    if (b.type === "columns") {
      const p = b.props as ColumnsProps;
      for (const col of p.columns) {
        const found = findBlock(col, id);
        if (found) return found;
      }
    }
  }
  return null;
}

export function updateBlock(
  blocks: PageBlock[],
  id: string,
  updater: (block: PageBlock) => PageBlock
): PageBlock[] {
  return blocks.map((b) => {
    if (b.id === id) return updater(clone(b));
    if ((b.type === "section" || b.type === "card") && b.children) {
      return { ...b, children: updateBlock(b.children, id, updater) };
    }
    if (b.type === "columns") {
      const p = b.props as ColumnsProps;
      return {
        ...b,
        props: {
          ...p,
          columns: p.columns.map((col) => updateBlock(col, id, updater))
        }
      };
    }
    return b;
  });
}

export function removeBlock(blocks: PageBlock[], id: string): PageBlock[] {
  const filtered: PageBlock[] = [];
  for (const b of blocks) {
    if (b.id === id) continue;
    if ((b.type === "section" || b.type === "card") && b.children) {
      filtered.push({ ...b, children: removeBlock(b.children, id) });
    } else if (b.type === "columns") {
      const p = b.props as ColumnsProps;
      filtered.push({
        ...b,
        props: { ...p, columns: p.columns.map((col) => removeBlock(col, id)) }
      });
    } else {
      filtered.push(b);
    }
  }
  return filtered;
}

export function duplicateBlock(blocks: PageBlock[], id: string): { blocks: PageBlock[]; newId: string | null } {
  let newId: string | null = null;
  function walk(list: PageBlock[]): PageBlock[] {
    const out: PageBlock[] = [];
    for (const b of list) {
      if (b.id === id && list.length < 120) {
        const dup = assignFreshIds(b);
        newId = dup.id;
        out.push(b, dup);
        continue;
      }
      if ((b.type === "section" || b.type === "card") && b.children) {
        out.push({ ...b, children: walk(b.children) });
      } else if (b.type === "columns") {
        const p = b.props as ColumnsProps;
        out.push({ ...b, props: { ...p, columns: p.columns.map(walk) } });
      } else {
        out.push(b);
      }
    }
    return out;
  }
  return { blocks: walk(blocks), newId };
}

export function moveBlock(blocks: PageBlock[], id: string, direction: "up" | "down"): PageBlock[] {
  function walk(list: PageBlock[]): PageBlock[] {
    const idx = list.findIndex((b) => b.id === id);
    if (idx !== -1) {
      const target = direction === "up" ? idx - 1 : idx + 1;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    }
    return list.map((b) => {
      if ((b.type === "section" || b.type === "card") && b.children) {
        return { ...b, children: walk(b.children) };
      }
      if (b.type === "columns") {
        const p = b.props as ColumnsProps;
        return { ...b, props: { ...p, columns: p.columns.map(walk) } };
      }
      return b;
    });
  }
  return walk(blocks);
}

/**
 * parentKey formats:
 * - null -> root blocks
 * - "<sectionId>" -> section or card children
 * - "<columnsId>:col:<index>" -> columns[index]
 */
export function insertBlockAt(
  blocks: PageBlock[],
  newBlock: PageBlock,
  parentKey: string | null,
  index?: number
): PageBlock[] {
  if (!canInsertBlockAt(blocks, newBlock, parentKey)) return blocks;
  if (parentKey === null) {
    const next = [...blocks];
    const pos = index === undefined ? next.length : Math.max(0, Math.min(index, next.length));
    next.splice(pos, 0, newBlock);
    return next;
  }

  const colMatch = /^(.+):col:(\d+)$/.exec(parentKey);
  if (colMatch) {
    const [, colsId, colIdxStr] = colMatch;
    const colIdx = Number(colIdxStr);
    return updateBlock(blocks, colsId, (b) => {
      if (b.type !== "columns") return b;
      const p = b.props as ColumnsProps;
      const nextCols = p.columns.map((col, i) => {
        if (i !== colIdx) return col;
        const copy = [...col];
        const pos = index === undefined ? copy.length : Math.max(0, Math.min(index, copy.length));
        copy.splice(pos, 0, newBlock);
        return copy;
      });
      return { ...b, props: { ...p, columns: nextCols } };
    });
  }

  return updateBlock(blocks, parentKey, (b) => {
    if (b.type !== "section" && b.type !== "card") return b;
    const children = [...(b.children ?? [])];
    const pos = index === undefined ? children.length : Math.max(0, Math.min(index, children.length));
    children.splice(pos, 0, newBlock);
    return { ...b, children };
  });
}

export function canReorderBlockTo(
  blocks: PageBlock[], sourceId: string, targetParentKey: string | null, targetIndex: number,
  mode: "explicit" | "siblings" = "explicit"
): boolean {
  const source = findBlock(blocks, sourceId);
  const current = findBlockLocation(blocks, sourceId);
  if (!source || !current) return false;
  if (targetParentKey === current.key) {
    const length = current.key === null ? blocks.length : (() => {
      const [id, , column] = current.key.split(":");
      const parent = findBlock(blocks, id);
      return parent?.type === "columns" ? (parent.props as ColumnsProps).columns[Number(column)]?.length ?? 0 : parent?.children?.length ?? 0;
    })();
    const slot = Math.max(0, Math.min(targetIndex, length));
    return slot !== current.index && slot !== current.index + 1;
  }
  if (mode === "siblings") return false;
  const targetId = targetParentKey?.split(":")[0];
  return !(targetId && findBlock([source], targetId)) && canInsertBlockAt(blocks, source, targetParentKey);
}

export function reorderBlockTo(
  blocks: PageBlock[], sourceId: string, targetParentKey: string | null, targetIndex: number,
  mode: "explicit" | "siblings" = "explicit"
): PageBlock[] {
  if (!canReorderBlockTo(blocks, sourceId, targetParentKey, targetIndex, mode)) return blocks;
  const source = findBlock(blocks, sourceId)!;
  const current = findBlockLocation(blocks, sourceId)!;
  const index = targetParentKey === current.key && targetIndex > current.index ? targetIndex - 1 : targetIndex;
  return insertBlockAt(removeBlock(blocks, sourceId), source, targetParentKey, index);
}

export function listMoveDestinations(blocks: PageBlock[], sourceId: string) {
  const destinations: Array<{ key: string | null; label: string; blocks: PageBlock[] }> = [];
  const add = (key: string | null, label: string, children: PageBlock[]) => {
    destinations.push({ key, label, blocks: children });
  };
  function walk(list: PageBlock[], path: string) {
    list.forEach((block, index) => {
      if (block.id === sourceId) return; // Exclude the entire moving subtree.
      if (block.type === "section" || block.type === "card") {
        const name = (block.props as SectionProps).label || block.type;
        const label = path + " / " + name + " (" + (index + 1) + ")";
        add(block.id, label, block.children ?? []);
        walk(block.children ?? [], label);
      } else if (block.type === "columns") {
        (block.props as ColumnsProps).columns.forEach((col, i) => {
          const label = path + " / Grid " + (index + 1) + " · Column " + (i + 1);
          add(block.id + ":col:" + i, label, col);
          walk(col, label);
        });
      }
    });
  }
  add(null, "Page", blocks);
  walk(blocks, "Page");
  return destinations.filter(({ key, blocks: children }) =>
    canReorderBlockTo(blocks, sourceId, key, 0) ||
    canReorderBlockTo(blocks, sourceId, key, children.length)
  );
}

export function siblingColumnBlocks(blocks: PageBlock[], id: string): Array<{ block: PageBlock; column: number; index: number }> {
  const location = findBlockLocation(blocks, id);
  const match = location?.key?.match(/^(.+):col:(\d+)$/);
  if (!match) return [];
  const parent = findBlock(blocks, match[1]);
  if (parent?.type !== "columns") return [];
  return (parent.props as ColumnsProps).columns.flatMap((col, column) =>
    column === Number(match[2]) ? [] : col.map((block, index) => ({ block, column, index }))
  );
}

export function swapColumnBlocks(blocks: PageBlock[], id: string, otherId: string): PageBlock[] {
  if (!siblingColumnBlocks(blocks, id).some(({ block }) => block.id === otherId)) return blocks;
  const first = findBlock(blocks, id)!;
  const second = findBlock(blocks, otherId)!;
  const gridId = findBlockLocation(blocks, id)!.key!.split(":")[0];
  return updateBlock(blocks, gridId, (grid) => {
    const props = grid.props as ColumnsProps;
    return { ...grid, props: { ...props, columns: props.columns.map(col => col.map(block =>
      block.id === id ? second : block.id === otherId ? first : block
    )) } };
  });
}

export function flattenOutline(
  blocks: PageBlock[],
  depth = 0
): Array<{ block: PageBlock; depth: number; label: string }> {
  const items: Array<{ block: PageBlock; depth: number; label: string }> = [];
  for (const b of blocks) {
    let label = b.type.charAt(0).toUpperCase() + b.type.slice(1);
    if (b.type === "heading") {
      const t = (b.props as { text: string }).text.trim();
      label = t ? `Heading: ${t.slice(0, 26)}` : "Heading";
    } else if (b.type === "richtext") {
      const t = (b.props as { text: string }).text.trim();
      label = t ? `Text: ${t.slice(0, 26)}` : "Rich text";
    } else if (b.type === "button") {
      const t = (b.props as { label: string }).label.trim();
      label = t ? `Button: ${t.slice(0, 24)}` : "Button";
    } else if (b.type === "repository") {
      const p = b.props as { title: string; repository: string };
      label = p.title || p.repository || "GitHub repository";
    } else if (b.type === "section" || b.type === "card") {
      const t = (b.props as { label?: string }).label?.trim();
      label = t ? `${label}: ${t.slice(0, 24)}` : label;
    }
    items.push({ block: b, depth, label });
    if ((b.type === "section" || b.type === "card") && b.children) {
      items.push(...flattenOutline(b.children, depth + 1));
    } else if (b.type === "columns") {
      const cols = (b.props as ColumnsProps).columns;
      cols.forEach((col, i) => {
        for (const child of flattenOutline(col, depth + 1)) {
          items.push({ ...child, label: `Col ${i + 1} · ${child.label}` });
        }
      });
    }
  }
  return items;
}

function findBlockLocation(blocks: PageBlock[], id: string, key: string | null = null, depth = 0): { key: string | null; depth: number; index: number } | null {
  for (const [index, block] of blocks.entries()) {
    if (block.id === id) return { key, depth, index };
    if (block.children) {
      const found = findBlockLocation(block.children, id, block.id, depth + 1);
      if (found) return found;
    }
    if (block.type === "columns") {
      for (const [col, children] of (block.props as ColumnsProps).columns.entries()) {
        const found = findBlockLocation(children, id, block.id + ":col:" + col, depth + 1);
        if (found) return found;
      }
    }
  }
  return null;
}

function subtreeDepth(block: PageBlock): number {
  const children = block.type === "columns" ? (block.props as ColumnsProps).columns.flat() : block.children ?? [];
  return children.length ? 1 + Math.max(...children.map(subtreeDepth)) : 0;
}

export function canInsertBlockAt(blocks: PageBlock[], block: PageBlock, key: string | null): boolean {
  if (key === null) return blocks.length < 120 && subtreeDepth(block) <= 4;
  const [id, kind, rawCol] = key.split(":");
  const parent = findBlock(blocks, id);
  const location = findBlockLocation(blocks, id);
  if (!parent || !location || location.depth + 1 + subtreeDepth(block) > 4) return false;
  const column = kind === "col" && parent.type === "columns" ? (parent.props as ColumnsProps).columns[Number(rawCol)] : undefined;
  if (kind === "col") return Boolean(column && column.length < 120);
  return (parent.type === "section" || parent.type === "card") && (parent.children?.length ?? 0) < 120;
}

export function resizeColumns(columns: PageBlock[][], count: ColumnsProps["count"]): PageBlock[][] {
  return Array.from({ length: count }, (_, index) =>
    index === count - 1 ? columns.slice(index).flat() : columns[index] ?? []
  );
}

export function hasSectionPreset(blocks: PageBlock[], preset: SectionProps["preset"]): boolean {
  return flattenOutline(blocks).some(({ block }) => block.type === "section" && (block.props as SectionProps).preset === preset);
}

export function hasApplicationsSection(blocks: PageBlock[]): boolean {
  return hasSectionPreset(blocks, "applications");
}
