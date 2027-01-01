/** A folder or a file of the mapped project. Chains of single-folder directories are merged ("src/app"). */
export type Tree = { path: string; name: string; dirs: Tree[]; files: string[]; count: number };

export function buildTree(files: string[], root: string): Tree {
  type Raw = { dirs: Map<string, Raw>; files: string[] };
  const top: Raw = { dirs: new Map(), files: [] };
  for (const file of files) {
    let at = top;
    for (const part of (root ? file.slice(root.length + 1) : file).split('/').slice(0, -1)) {
      if (!at.dirs.has(part)) at.dirs.set(part, { dirs: new Map(), files: [] });
      at = at.dirs.get(part)!;
    }
    at.files.push(file);
  }
  const convert = (raw: Raw, path: string, name: string): Tree => {
    const dirs = [...raw.dirs].map(([part, child]) => {
      let label = part;
      let next = child;
      while (next.files.length === 0 && next.dirs.size === 1) {
        const [[only, deeper]] = next.dirs;
        label += `/${only}`;
        next = deeper;
      }
      return convert(next, path ? `${path}/${label}` : label, label);
    });
    return { path, name, dirs, files: raw.files, count: raw.files.length + dirs.reduce((n, d) => n + d.count, 0) };
  };
  return convert(top, root, root);
}

export type Cluster = { path: string; label: string; files: string[]; open: boolean };

const OPEN_ALL_UP_TO = 40; // files; smaller projects are readable fully open
const MIN_BOXES = 6;
const MAX_BOXES = 30;

export const allFiles = (tree: Tree): string[] => [...tree.files, ...tree.dirs.flatMap(allFiles)];
const boxesIn = (tree: Tree) => tree.dirs.length + (tree.files.length ? 1 : 0);

/** The folders that start expanded: the top level, going deeper only while that shows very few boxes. */
export function defaultExpanded(tree: Tree): Set<string> {
  const out = new Set<string>();
  if (tree.count <= OPEN_ALL_UP_TO) {
    const all = (t: Tree) => { out.add(t.path); t.dirs.forEach(all); };
    all(tree);
    return out;
  }
  let frontier = tree.dirs;
  let boxes = boxesIn(tree);
  while (boxes < MIN_BOXES) {
    const [next] = frontier.filter((d) => d.dirs.length && boxes - 1 + boxesIn(d) <= MAX_BOXES).sort((a, b) => b.count - a.count);
    if (!next) break;
    out.add(next.path);
    boxes += boxesIn(next) - 1;
    frontier = [...frontier.filter((d) => d !== next), ...next.dirs];
  }
  return out;
}

/** The boxes on screen: a collapsed folder stands for everything below it; an expanded one shows its own files and its subfolders. */
export function clustersOf(tree: Tree, expanded: (path: string) => boolean, open: (path: string) => boolean): Cluster[] {
  const box = (t: Tree, files: string[], open: boolean): Cluster => ({ path: t.path, label: t.path || '(project root)', files, open });
  const inside = (t: Tree): Cluster[] => [
    ...(t.files.length ? [box(t, t.files, open(t.path))] : []),
    ...t.dirs.flatMap((d) => (expanded(d.path) ? inside(d) : [box(d, allFiles(d), false)])),
  ];
  return inside(tree);
}

export const foldersIn = (tree: Tree): Tree[] => [tree, ...tree.dirs.flatMap(foldersIn)];

/** The folders holding a file, outermost first (the project root included). */
export function ancestorsOf(tree: Tree, file: string): string[] {
  const next = tree.dirs.find((d) => file.startsWith(`${d.path}/`));
  return [tree.path, ...(next ? ancestorsOf(next, file) : [])];
}

/** The outermost expanded folders without a box of their own, so the canvas needs another way to collapse them. */
export function expandedBare(tree: Tree, expanded: (path: string) => boolean): string[] {
  return tree.dirs.filter((d) => expanded(d.path)).flatMap((d) => (d.files.length ? expandedBare(d, expanded) : [d.path]));
}

export type Item = {
  id: string; // "d:<folder>" (the box), "f:<file>" or "m:<folder>" (the files left out of a very large folder)
  kind: 'open' | 'closed' | 'file' | 'more';
  label: string;
  path: string;
  count: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

const FILE = { width: 120, height: 74 };
const CLOSED = { width: 220, height: 56 };
const PAD = 18;
const HEADER = 36;
const STAGGER = 22;
const GAP = 56;
const MAX_FILES = 40; // per folder

/** Folder boxes packed into centred rows close to the canvas shape, the most connected one in the middle. */
export function layout(clusters: Cluster[], edges: [string, string][], keep: string | null, aspect: number, force = true) {
  const standIn = new Map<string, string>(); // file -> the node that stands for it
  const boxOf = new Map<string, string>(); // file -> folder
  const built = clusters.map((c) => {
    const { open } = c;
    const first = c.files.slice(0, MAX_FILES);
    const shown = keep && c.files.includes(keep) && !first.includes(keep) ? [...first.slice(0, -1), keep] : first;
    const more = c.files.length - shown.length;
    const cells = shown.length + (more ? 1 : 0);
    const columns = Math.max(1, Math.ceil(Math.sqrt(cells * 1.6)));
    const width = open ? Math.max(CLOSED.width, columns * FILE.width + PAD * 2) : CLOSED.width;
    const height = open ? HEADER + Math.ceil(cells / columns) * (FILE.height + 8) + (columns > 1 ? STAGGER : 0) + PAD / 2 : CLOSED.height;
    const left = (width - columns * FILE.width) / 2;
    const cell = (i: number) => ({
      x: left + (i % columns) * FILE.width,
      y: HEADER + Math.floor(i / columns) * (FILE.height + 8) + ((i % columns) % 2) * STAGGER,
    });
    c.files.forEach((f) => {
      boxOf.set(f, c.path);
      standIn.set(f, !open ? `d:${c.path}` : shown.includes(f) ? `f:${f}` : `m:${c.path}`);
    });
    return { cluster: c, open, shown, more, cell, width, height };
  });

  const counts = new Map<string, { source: string; target: string; count: number }>();
  const weight = new Map<string, number>(); // links leaving or entering each folder
  for (const [a, b] of edges) {
    const source = standIn.get(a);
    const target = standIn.get(b);
    if (!source || !target || source === target) continue;
    const key = `${source} ${target}`;
    if (!counts.has(key)) counts.set(key, { source, target, count: 0 });
    counts.get(key)!.count++;
    if (boxOf.get(a) !== boxOf.get(b)) {
      for (const f of [a, b]) weight.set(boxOf.get(f)!, (weight.get(boxOf.get(f)!) ?? 0) + 1);
    }
  }

  // busiest first, then alternately right and left of it, so the hubs end up in the middle
  const ordered: typeof built = [];
  [...built].sort((a, b) => (weight.get(b.cluster.path) ?? 0) - (weight.get(a.cluster.path) ?? 0))
    .forEach((box, i) => (i % 2 ? ordered.push(box) : ordered.unshift(box)));
  const area = ordered.reduce((n, b) => n + (b.width + GAP) * (b.height + GAP), 0);
  const limit = Math.max(Math.sqrt(area * aspect), ...ordered.map((b) => b.width));
  const rows: (typeof built)[] = [[]];
  let used = 0;
  for (const box of ordered) {
    if (used && used + box.width > limit * 1.08) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(box);
    used += box.width + GAP;
  }
  const widthOf = (row: typeof built) => row.reduce((n, b) => n + b.width + GAP, -GAP);
  const width = Math.max(0, ...rows.map(widthOf));

  const items: Item[] = [];
  let y = 0;
  for (const row of rows) {
    const height = Math.max(...row.map((b) => b.height));
    let x = (width - widthOf(row)) / 2;
    for (const box of row) {
      const top = y + (height - box.height) / 2;
      const { path, label, files } = box.cluster;
      items.push({ id: `d:${path}`, kind: box.open ? 'open' : 'closed', label, path, count: files.length, x, y: top, width: box.width, height: box.height });
      if (box.open) {
        box.shown.forEach((f, i) => {
          const at = box.cell(i);
          items.push({ id: `f:${f}`, kind: 'file', label: f.split('/').pop()!, path: f, count: 1, x: x + at.x, y: top + at.y, ...FILE });
        });
        if (box.more) {
          const at = box.cell(box.shown.length);
          items.push({ id: `m:${path}`, kind: 'more', label: `+${box.more} more`, path, count: box.more, x: x + at.x, y: top + at.y, ...FILE });
        }
      }
      x += box.width + GAP;
    }
    y += height + GAP;
  }
  const links = [...counts.values()];
  if (force) spread(items, links, aspect);
  const boxes = items.filter((i) => i.id.startsWith('d:'));
  const left = Math.min(0, ...boxes.map((b) => b.x));
  const top = Math.min(0, ...boxes.map((b) => b.y));
  if (boxes.length) {
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    items.forEach((i) => { i.x -= force ? minX : left; i.y -= force ? minY : top; });
  }
  return {
    items,
    links,
    width: Math.max(0, ...boxes.map((b) => b.x + b.width)),
    height: Math.max(0, ...boxes.map((b) => b.y + b.height)),
  };
}

/** Moves whole boxes (with their files): linked boxes pull together, all drift to the centre, none may overlap. */
function spread(items: Item[], links: { source: string; target: string; count: number }[], aspect: number) {
  type Body = { box: Item; members: Item[]; dx: number; dy: number };
  const bodies: Body[] = [];
  const owner = new Map<string, Body>();
  for (const item of items) {
    if (item.id.startsWith('d:')) bodies.push({ box: item, members: [], dx: 0, dy: 0 });
    bodies[bodies.length - 1].members.push(item);
    owner.set(item.id, bodies[bodies.length - 1]);
  }
  const centre = (b: Body) => ({ x: b.box.x + b.box.width / 2, y: b.box.y + b.box.height / 2 });
  const move = (b: Body, x: number, y: number) => b.members.forEach((m) => { m.x += x; m.y += y; });
  const mid = bodies.reduce((m, b) => ({ x: m.x + centre(b).x / bodies.length, y: m.y + centre(b).y / bodies.length }), { x: 0, y: 0 });
  // open the rows up so the boxes have room to find their places
  bodies.forEach((b) => move(b, (centre(b).x - mid.x) * 0.35, (centre(b).y - mid.y) * 0.35));
  const GUTTER = 70;
  // the last rounds only separate: with many links the pull would otherwise leave boxes stacked
  for (let round = 0; round < 400; round++) {
    const settling = round >= 220;
    const cooling = 1 - round / 260;
    for (const l of settling ? [] : links) {
      const a = owner.get(l.source)!;
      const b = owner.get(l.target)!;
      if (a === b) continue;
      const pull = 0.004 * Math.min(4, l.count) * cooling;
      const x = (centre(b).x - centre(a).x) * pull;
      const y = (centre(b).y - centre(a).y) * pull;
      a.dx += x; a.dy += y; b.dx -= x; b.dy -= y;
    }
    for (const b of bodies) {
      if (!settling) move(b, b.dx + (mid.x - centre(b).x) * 0.012, b.dy + (mid.y - centre(b).y) * 0.012 * aspect);
      b.dx = 0;
      b.dy = 0;
    }
    bodies.forEach((a, i) => bodies.slice(i + 1).forEach((b) => {
      const x = centre(b).x - centre(a).x;
      const y = centre(b).y - centre(a).y;
      const overlapX = (a.box.width + b.box.width) / 2 + GUTTER - Math.abs(x);
      const overlapY = (a.box.height + b.box.height) / 2 + GUTTER - Math.abs(y);
      if (overlapX <= 0 || overlapY <= 0) return;
      // separate along the cheaper axis
      if (overlapX / aspect < overlapY) {
        const push = (overlapX / 2) * (x < 0 ? -1 : 1);
        move(a, -push, 0); move(b, push, 0);
      } else {
        const push = (overlapY / 2) * (y < 0 ? -1 : 1);
        move(a, 0, -push); move(b, 0, push);
      }
    }));
  }
}
