import { Checkbox, Select, Text } from '@mantine/core';
import {
  Background, BackgroundVariant, BaseEdge, Handle, MarkerType, MiniMap, NodeToolbar, Panel, Position, ReactFlow, ReactFlowProvider,
  useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps, type ReactFlowInstance,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { FolderIcon } from '../components/icons';
import { folderColors } from '../folderColors';
import { allFiles, ancestorsOf, buildTree, clustersOf, defaultExpanded, expandedBare, foldersIn, layout, type Item } from '../folderTree';
import { languageOf } from '../languages';
import type { CodeMap, FileDetail } from '../types';
import { ColorOf, Explorer, FileGlyph, FileRow, Snippet, Zoom, baseName, download, useUnfolded } from './shared';

const UPSTREAM = '#a78bfa'; // what the file depends on
const DOWNSTREAM = '#22d3ee'; // what depends on it
const OPEN_ALL_UP_TO = 40; // files; a smaller project starts fully open
const MAX_SERVICE_FILES = 40;
const MAX_LINKS = 100; // strongest links drawn until a node is hovered or selected
/** true: files shown; 'through': subfolders shown, own files still boxed; false: the whole folder is one box. */
type Folded = Map<string, boolean | 'through'>;

/** Makes the folders in `chain` visible without spilling the files of the ones merely passed through. */
function through(state: Folded, chain: string[], last: boolean): Folded {
  const next = new Map(state);
  chain.forEach((p, i) => {
    if (last && i === chain.length - 1) next.set(p, true);
    else if (next.get(p) !== true) next.set(p, 'through');
  });
  return next;
}

const TEST = /(^|\/)(tests?|__tests__|spec)(\/|$)|(_test|\.test|\.spec)\.\w+$|(^|\/)test_/;

type BoxData = { item: Item; color: string; active: boolean; dim: boolean; badge: string | null; tip: string[] | null; onClose: () => void };

function Anchor({ top }: { top: number | string }) {
  const style = { left: '50%', top, opacity: 0, pointerEvents: 'none' as const };
  return (
    <>
      <Handle type="target" position={Position.Left} style={style} />
      <Handle type="source" position={Position.Right} style={style} />
    </>
  );
}

function Box({ data }: NodeProps<Node<BoxData>>) {
  const { item, color, active, dim, badge, tip, onClose } = data;
  if (item.kind === 'open') {
    return (
      <div className={`ev-group${active ? ' on' : ''}`} style={{ width: item.width, height: item.height }}>
        <button type="button" className="ev-folder" title={`Close ${item.label}`} onClick={onClose}>
          <FolderIcon size={13} /> {item.label}
        </button>
      </div>
    );
  }
  if (item.kind === 'closed') {
    return (
      <div className="ev-closed" title={`Open ${item.label}`} style={{ width: item.width, height: item.height, opacity: dim ? 0.25 : 1, borderColor: color }}>
        <Anchor top="50%" />
        <b><FolderIcon size={14} /> {item.label}</b>
        <small>{item.count} files · click to open</small>
      </div>
    );
  }
  return (
    <div className={`ev-file${active ? ' on' : ''}`} style={{ width: item.width, height: item.height, opacity: dim ? 0.25 : 1, color }}>
      <Anchor top={21} />
      <div className="ev-dot">
        {item.kind === 'file' ? <><FileGlyph size={18} /><i>{languageOf(item.label).short}</i></> : '…'}
      </div>
      <div className="ev-name">{item.label}</div>
      {badge && <div className="ev-entry">{badge}</div>}
      {tip && (
        <NodeToolbar isVisible position={Position.Right} offset={4}>
          <div className="ev-tip">
            <b>{item.label}</b>
            <ul>{tip.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        </NodeToolbar>
      )}
    </div>
  );
}
const nodeTypes = { box: Box };

type Spot = { x: number; y: number; rx: number; ry: number };
type CurveData = { from: Spot; to: Spot };

/** A gentle curve from rim to rim, whichever way the two nodes lie. */
function curvePath(from: Spot, to: Spot) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = Math.min(70, length * 0.16);
  const c = { x: (from.x + to.x) / 2 - (dy / length) * bend, y: (from.y + to.y) / 2 + (dx / length) * bend };
  const rim = (s: Spot) => {
    const t = 1 / Math.max(Math.hypot((c.x - s.x) / s.rx, (c.y - s.y) / s.ry), 1);
    return { x: s.x + (c.x - s.x) * t, y: s.y + (c.y - s.y) * t };
  };
  const a = rim(from);
  const b = rim(to);
  return { d: `M ${a.x} ${a.y} Q ${c.x} ${c.y} ${b.x} ${b.y}`, x: (a.x + 2 * c.x + b.x) / 4, y: (a.y + 2 * c.y + b.y) / 4 };
}

function Curve({ data, style, markerEnd, label }: EdgeProps<Edge<CurveData>>) {
  const { d, x, y } = curvePath(data!.from, data!.to);
  return <BaseEdge path={d} style={style} markerEnd={markerEnd} label={label} labelX={x} labelY={y} />;
}
const edgeTypes = { curve: Curve };

function Source({ detail }: { detail: FileDetail }) {
  const [tab, setTab] = useState<'Functions' | 'Classes' | 'Imports'>('Functions');
  const isClass = (k: string) => ['class', 'interface', 'type'].includes(k);
  const lists = {
    Functions: detail.definitions.filter((d) => !isClass(d.kind)),
    Classes: detail.definitions.filter((d) => isClass(d.kind)),
    Imports: detail.imports.map((i) => ({ signature: i, line: 0, kind: 'import' })),
  };
  return (
    <>
      <div className="ev-label">Tree-sitter AST parsed</div>
      <div className="ev-tabs">
        {(Object.keys(lists) as (keyof typeof lists)[]).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>{t} ({lists[t].length})</button>
        ))}
      </div>
      <div className="ev-defs">{lists[tab].map((d) => <div key={`${d.line}:${d.signature}`}>{d.signature}</div>)}</div>
      <Snippet text={detail.content} from={lists[tab][0]?.line || 1} />
    </>
  );
}

interface Props {
  map: CodeMap;
  project: string;
  projectName: string;
  selected: string | null;
  folder: string | null;
  onSelect: (file: string | null) => void;
  onCalls: (file: string) => void;
}

function Dependencies({ map, project, projectName, selected: focus, folder, onSelect, onCalls }: Props) {
  const [allLinks, setAllLinks] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [mode, setMode] = useState('force');
  const [locked, setLocked] = useState(false);
  const [show, setShow] = useState({ imports: true, tests: true, cycles: false });
  const [detail, setDetail] = useState<FileDetail | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();
  const { colorOf, folders } = useMemo(() => folderColors(map.nodes.map((n) => n.id)), [map]);
  const files = useMemo(() => map.nodes.map((n) => n.id).filter((f) => show.tests || !TEST.test(f)), [map, show.tests]);
  const tree = useMemo(() => buildTree(files, ''), [files]);
  const unfolded = useUnfolded(tree);
  // where to open: the picked file, or the service folder chosen in the system view
  const [origin] = useState((): { toggled: Folded; goTo: string | null } => {
    if (focus) return { toggled: through(new Map(), ancestorsOf(tree, focus), true), goTo: `f:${focus}` };
    const inFolder = folder === null ? undefined : files.find((f) => !folder || f.startsWith(`${folder}/`));
    if (!inFolder) return { toggled: new Map(), goTo: null };
    const chain = ancestorsOf(tree, inFolder);
    const depth = chain.findIndex((p) => p === folder || p.startsWith(`${folder}/`));
    const path = chain.slice(0, depth + 1);
    const opened = through(new Map(), path, true);
    // a small service shows all its files at once
    const target = foldersIn(tree).find((t) => t.path === path[path.length - 1]);
    if (target && allFiles(target).length <= MAX_SERVICE_FILES) foldersIn(target).forEach((t) => opened.set(t.path, true));
    return { toggled: opened, goTo: `d:${target?.path ?? ''}` };
  });
  const [toggled, setToggled] = useState<Folded>(origin.toggled);
  const goTo = useRef<string | null>(origin.goTo);
  const aim = useRef<string | null>(null);
  const defaults = useMemo(() => defaultExpanded(tree), [tree]);
  const expanded = (p: string) => (toggled.get(p) ?? defaults.has(p)) !== false;
  const small = files.length <= OPEN_ALL_UP_TO;
  const clusters = useMemo(
    () => clustersOf(tree, (p) => (toggled.get(p) ?? defaults.has(p)) !== false, (p) => (toggled.get(p) ?? small) === true),
    [tree, toggled, defaults, small],
  );
  const bare = expandedBare(tree, expanded);
  const aspect = Math.max(0.8, (window.innerWidth - 620) / Math.max(480, window.innerHeight - 130));
  const { items, links } = useMemo(
    () => layout(clusters, map.edges, focus, aspect, mode === 'force'),
    [clusters, map, focus, aspect, mode],
  );
  const byId = new Map(items.map((i) => [i.id, i]));
  const cycleEdges = useMemo(() => new Set(map.cycles.flatMap((c) => c.map((f, i) => `f:${f} f:${c[(i + 1) % c.length]}`))), [map]);

  const centreOn = (id: string) => {
    // a folder holding only subfolders has no box: go to the first one inside it
    const item = byId.get(id) ?? items.find((i) => i.id.startsWith(`${id}/`));
    if (!item) return;
    void flow.setCenter(item.x + item.width / 2, item.y + item.height / 2, { zoom: Math.max(0.85, flow.getZoom()), duration: 350 });
  };
  useEffect(() => {
    if (!goTo.current) return;
    aim.current = goTo.current; // the canvas may remount and fit everything afterwards
    centreOn(goTo.current);
    goTo.current = null;
  });
  // a file picked outside the canvas (the search box) may sit in a collapsed folder
  useEffect(() => {
    if (!focus || byId.has(`f:${focus}`)) return;
    const chain = ancestorsOf(tree, focus);
    unfolded.set(chain, true);
    setToggled((t) => through(t, chain, true));
    goTo.current = `f:${focus}`;
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let stale = false;
    setDetail(null);
    if (focus) api.file(project, focus).then((d) => { if (!stale) setDetail(d); }, () => {});
    return () => { stale = true; };
  }, [project, focus]);

  const setOpen = (path: string, open: boolean) => {
    setToggled((t) => new Map(t).set(path, open));
    setHover(null);
    goTo.current = `d:${path}`;
  };
  const reveal = (path: string | null) => {
    onSelect(path);
    if (!path) return;
    const chain = ancestorsOf(tree, path);
    unfolded.set(chain, true);
    setToggled((t) => through(t, chain, true));
    goTo.current = `f:${path}`;
  };
  const showFolder = (path: string, open: boolean) => {
    unfolded.set([path], open);
    if (!open) return;
    setToggled((t) => through(t, ancestorsOf(tree, `${path}/_`).slice(0, -1), false));
    goTo.current = `d:${path}`;
  };

  const focusId = focus && `f:${focus}`;
  const lensId = hover ?? (focusId && byId.has(focusId) ? focusId : null); // a file in a closed folder dims nothing
  const near = new Set(lensId ? [lensId] : []);
  for (const l of links) {
    if (l.source === lensId) near.add(l.target);
    if (l.target === lensId) near.add(l.source);
  }
  const lensFolder = lensId?.startsWith('f:') ? lensId.slice(2).split('/').slice(0, -1).join('/') : null;
  const scoreOf = new Map(map.nodes.map((n) => [n.id, n]));
  const tipFor = (item: Item) => {
    const out = links.filter((l) => l.source === item.id).length;
    const inn = links.filter((l) => l.target === item.id).length;
    return [
      item.path.split('/').slice(0, -1).join('/') || '(project root)',
      `${out + inn} connections (${out} outgoing, ${inn} incoming)`,
      `Degree centrality: ${((out + inn) / Math.max(1, map.nodes.length - 1)).toFixed(2)}`,
      `PageRank: ${scoreOf.get(item.path)?.score.toFixed(3) ?? '0'}`,
    ];
  };
  const nodes: Node<BoxData>[] = items.map((item) => ({
    id: item.id,
    type: 'box',
    position: { x: item.x, y: item.y },
    width: item.width,
    height: item.height,
    zIndex: item.kind === 'open' ? -1 : item.id === lensId ? 3 : 1,
    data: {
      item,
      color: colorOf(item.kind === 'file' ? item.path : `${item.path}/_`),
      active: item.kind === 'open' ? item.path === lensFolder : item.id === lensId,
      dim: !!lensId && !near.has(item.id),
      badge: item.kind === 'file' && map.entryPoints.includes(item.path) ? 'entry point' : null,
      tip: item.id === hover && item.kind === 'file' ? tipFor(item) : null,
      onClose: () => setOpen(item.path, false),
    },
  }));
  const spot = (i: Item): Spot =>
    i.kind === 'closed'
      ? { x: i.x + i.width / 2, y: i.y + i.height / 2, rx: i.width / 2, ry: i.height / 2 + 4 }
      : { x: i.x + i.width / 2, y: i.y + 21, rx: 25, ry: 25 };
  const styled = links.map((l) => {
    const lit = !!lensId && (l.source === lensId || l.target === lensId);
    const cyclic = show.cycles && cycleEdges.has(`${l.source} ${l.target}`);
    const color = cyclic ? '#fbbf24' : !lit ? '#6b769c' : l.source === lensId ? UPSTREAM : DOWNSTREAM;
    return {
      ...l, lit: lit || cyclic, color, from: spot(byId.get(l.source)!), to: spot(byId.get(l.target)!),
      width: (lit || cyclic ? 2.6 : 1.1) + Math.min(2, Math.log2(l.count) / 2),
      opacity: lit || cyclic ? 1 : lensId ? 0.1 : !allLinks || links.length <= 80 ? 0.55 : 0.32,
    };
  });
  const strongest = new Set([...styled].sort((a, b) => b.count - a.count).slice(0, MAX_LINKS));
  const drawn = !show.imports ? [] : allLinks ? styled : styled.filter((l) => l.lit || strongest.has(l));
  const hidden = show.imports ? styled.length - drawn.length : 0;
  const edges: Edge<CurveData>[] = drawn.map((l) => ({
    id: `${l.source} ${l.target}`,
    type: 'curve',
    source: l.source,
    target: l.target,
    data: { from: l.from, to: l.to },
    label: l.lit && l.count > 1 ? `${l.count}` : undefined,
    className: l.lit ? 'ev-lit' : undefined,
    style: { stroke: l.color, strokeWidth: l.width, opacity: l.opacity },
    markerEnd: { type: MarkerType.ArrowClosed, color: l.color },
    zIndex: l.lit ? 2 : 0,
  }));

  const start = async (instance: ReactFlowInstance<Node<BoxData>, Edge<CurveData>>) => {
    await instance.fitView({ padding: 0.06, maxZoom: 1.1, minZoom: 0.4 });
    if (aim.current) centreOn(aim.current);
    aim.current = null;
  };

  const exportSvg = () => {
    const w = Math.max(...items.map((i) => i.x + i.width)) + 40;
    const h = Math.max(...items.map((i) => i.y + i.height)) + 40;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const parts = items.filter((i) => i.kind === 'open' || i.kind === 'closed')
      .map((i) => `<rect x="${i.x}" y="${i.y}" width="${i.width}" height="${i.height}" rx="12" fill="#121a2b" stroke="#283150"/><text x="${i.x + 14}" y="${i.y + 22}" fill="#e6e9f5">${esc(i.label)}</text>`);
    drawn.forEach((l) => parts.push(`<path d="${curvePath(l.from, l.to).d}" fill="none" stroke="${l.color}" stroke-width="${l.width}" opacity="${l.opacity}"/>`));
    items.filter((i) => i.kind === 'file').forEach((i) => parts.push(
      `<circle cx="${i.x + i.width / 2}" cy="${i.y + 21}" r="20" fill="#0c101f" stroke="${colorOf(i.path)}" stroke-width="2"/><text x="${i.x + i.width / 2}" y="${i.y + 58}" text-anchor="middle" fill="#e6e9f5">${esc(i.label)}</text>`));
    download(`${projectName}-dependencies.svg`, 'image/svg+xml',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -20 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif" font-size="12"><rect x="-20" y="-20" width="${w}" height="${h}" fill="#090d19"/>${parts.join('')}</svg>`);
  };

  const selected = focus ? scoreOf.get(focus) : undefined;
  const uses = focus ? [...new Set(map.edges.filter(([a, b]) => a === focus && b !== focus).map(([, b]) => b))].sort() : [];
  const usedBy = focus ? [...new Set(map.edges.filter(([a, b]) => b === focus && a !== focus).map(([a]) => a))].sort() : [];
  const unparsed = Object.values(map.unsupported).reduce((n, v) => n + v, 0);
  const parsed = Math.round((100 * map.nodes.length) / Math.max(1, map.nodes.length + unparsed));

  return (
    <ColorOf.Provider value={colorOf}>
      <div className="wb-bar">
        <div>
          <b>Codebase Graph Explorer</b>
          <small>tree-sitter + networkx</small>
        </div>
        <span className="ev-chip">Nodes: {map.nodes.length}{map.truncated ? '+' : ''}</span>
        <span className="ev-chip">Edges: {map.edges.length}</span>
        <span className="ev-chip">Clusters: {clusters.length}</span>
        <button type="button" className="ev-chip warn" aria-pressed={show.cycles} title="Highlight import cycles" onClick={() => setShow({ ...show, cycles: !show.cycles })}>
          Circular loops: {map.cycles.length}
        </button>
        <span className="ev-chip good">Tree-sitter parsed: {parsed}%</span>
        <div className="wb-grow" />
        <Select size="xs" w={230} aria-label="Layout" allowDeselect={false} value={mode} onChange={(v) => setMode(v!)}
          data={[{ value: 'force', label: 'Layout: Clustered force' }, { value: 'rows', label: 'Layout: Packed rows' }]} />
        <button type="button" className="wb-btn" disabled={clusters.every((c) => c.open)}
          onClick={() => setToggled((t) => new Map([...t, ...clusters.map((c) => [c.path, true] as const)]))}>
          Expand one level
        </button>
        <button type="button" className="wb-btn" disabled={!toggled.size} onClick={() => setToggled(new Map())}>Reset folders</button>
        <button type="button" className="wb-btn" onClick={exportSvg}>⤓ SVG</button>
        <button type="button" className="wb-btn" onClick={() => download(`${projectName}-map.json`, 'application/json', JSON.stringify(map, null, 2))}>⤓ JSON</button>
      </div>

      <div className="wb-body">
        <aside className="wb-side">
          <div className="ev-scroll">
            <Explorer tree={tree} isOpen={unfolded.isOpen} selected={focus} onPick={reveal}
              onToggle={showFolder} />
          </div>
          <div className="wb-card">
            <b>Show</b>
            <Checkbox size="xs" label="Imports" checked={show.imports} onChange={(e) => setShow({ ...show, imports: e.currentTarget.checked })} />
            <Checkbox size="xs" label={hidden ? `All links (${hidden} weaker hidden)` : 'All links'} checked={allLinks} onChange={(e) => setAllLinks(e.currentTarget.checked)} />
            <Checkbox size="xs" label="Test files" checked={show.tests} onChange={(e) => setShow({ ...show, tests: e.currentTarget.checked })} />
            <Checkbox size="xs" label="Highlight cycles" checked={show.cycles} onChange={(e) => setShow({ ...show, cycles: e.currentTarget.checked })} />
            <hr />
            <b>Legend</b>
            <div className="wb-legend">
              {folders.map((f) => <span key={f}><i style={{ background: colorOf(f ? `${f}/_` : '_') }} />{f || '(project root)'}</span>)}
              <span><i style={{ background: UPSTREAM }} />depends on</span>
              <span><i style={{ background: DOWNSTREAM }} />used by</span>
            </div>
          </div>
        </aside>

        <div ref={canvas} className="ev-map wb-canvas">
          <ReactFlow
            key={`${mode} ${items.map((i) => i.id).join()}`}
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            colorMode="dark"
            nodesDraggable={false}
            nodesConnectable={false}
            panOnDrag={!locked}
            zoomOnScroll={!locked}
            onInit={start}
            onNodeClick={(_, n) => {
              const item = n.data.item;
              if (item.kind === 'closed') setOpen(item.path, true);
              else if (item.kind === 'file') onSelect(item.path);
              else onSelect(null);
            }}
            onNodeDoubleClick={(_, n) => { if (n.data.item.kind === 'file') onCalls(n.data.item.path); }}
            onNodeMouseEnter={(_, n) => { if (n.data.item.kind === 'file' || n.data.item.kind === 'closed') setHover(n.id); }}
            onNodeMouseLeave={() => setHover(null)}
            onPaneClick={() => onSelect(null)}
            minZoom={0.05}
          >
            <Background variant={BackgroundVariant.Lines} gap={32} />
            {bare.length > 0 && (
              <Panel position="top-left" className="ev-opened">
                {bare.map((p) => <button key={p} type="button" className="ev-folder" title={`Close ${p}`} onClick={() => setOpen(p, false)}>{p} ✕</button>)}
              </Panel>
            )}
            <Zoom locked={locked} onLock={() => setLocked(!locked)} />
            {items.length > 60 && <MiniMap pannable zoomable />}
          </ReactFlow>
        </div>

        <aside className="wb-side wb-inspector">
          <div className="ev-scroll">
            {selected ? (
              <>
                <div className="wb-title">
                  <div>
                    <b>Node Inspector: {baseName(selected.id)}</b>
                    <small>File node</small>
                  </div>
                  <button type="button" aria-label="Close inspector" onClick={() => onSelect(null)}>✕</button>
                </div>
                <span className="ev-chip good">● 1st-degree focus</span>
                <dl className="ev-facts">
                  <dt>Path</dt><dd>{selected.id}</dd>
                  <dt>In-degree</dt><dd>{usedBy.length}</dd>
                  <dt>Out-degree</dt><dd>{uses.length}</dd>
                  <dt>NetworkX PageRank</dt><dd>{selected.score.toFixed(3)}</dd>
                  <dt>Betweenness centrality</dt><dd>{selected.betweenness.toFixed(3)}</dd>
                </dl>
                <button type="button" className="wb-btn primary" onClick={() => onCalls(selected.id)}>Open call graph →</button>
                {detail && <Source key={selected.id} detail={detail} />}
                <div className="ev-columns">
                  {([['Incoming', usedBy], ['Outgoing', uses]] as const).map(([title, list]) => (
                    <div key={title}>
                      <b>{title}</b>
                      {list.map((f) => <FileRow key={f} file={f} onPick={reveal} />)}
                      {!list.length && <Text size="xs" c="dimmed">none</Text>}
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="wb-title"><div><b>Node Inspector</b><small>Click a file to inspect it; double-click for its call graph.</small></div></div>
                <b>Entry points</b>
                {map.entryPoints.map((f) => <FileRow key={f} file={f} onPick={reveal} />)}
                <div style={{ height: 12 }} />
                <b>Most depended on</b>
                {map.hotspots.slice(0, 10).map((f) => <FileRow key={f} file={f} onPick={reveal} />)}
              </>
            )}
          </div>
        </aside>
      </div>
    </ColorOf.Provider>
  );
}

export function DependencyView(props: Props) {
  return (
    <ReactFlowProvider>
      <Dependencies {...props} />
    </ReactFlowProvider>
  );
}
