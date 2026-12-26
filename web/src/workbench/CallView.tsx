import dagre from '@dagrejs/dagre';
import { Checkbox, Loader, Select, Text } from '@mantine/core';
import {
  Background, BackgroundVariant, Handle, MarkerType, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore,
  type Edge, type Node, type NodeProps,
} from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../api';
import { folderColors } from '../folderColors';
import { buildTree } from '../folderTree';
import type { CallGraphData, CallNode, CodeMap, FileDetail } from '../types';
import { ColorOf, Explorer, FileGlyph, Snippet, baseName, download, useUnfolded } from './shared';

const WIDTH = 280;
const HEIGHT = 136;
const MAX_CARDS = 10;

/** One function's flow: who calls it, then what it calls, nearest first. */
function flowOf(data: CallGraphData, root: string) {
  // ids start with the file path: callers from tests are the least interesting, so they come last
  const callers = data.edges.filter(([, b]) => b === root).map(([a]) => a).sort((a, b) => Number(/(^|\/)tests?[/_]/.test(a)) - Number(/(^|\/)tests?[/_]/.test(b)));
  const kept = new Set([root, ...callers.slice(0, 3)]);
  const queue = [root];
  while (queue.length && kept.size < MAX_CARDS) {
    const at = queue.shift()!;
    for (const [a, b] of data.edges) {
      if (a === at && !kept.has(b) && kept.size < MAX_CARDS) {
        kept.add(b);
        queue.push(b);
      }
    }
  }
  // a topic is only useful with both of its ends
  for (const [a, b] of data.edges) {
    if (a.startsWith('topic:') && kept.has(a)) kept.add(b);
    if (b.startsWith('topic:') && kept.has(b)) kept.add(a);
  }
  return kept;
}

/** A card's category, guessed from the function's name and file. */
function roleOf(f: CallNode, entry: boolean) {
  if (f.kind === 'topic') return { name: 'Topic or queue', color: '#b45309', icon: '✉' };
  const text = `${f.file} ${f.name}`.toLowerCase();
  if (f.complexity >= 10) return { name: 'High complexity', color: '#b91c1c', icon: '⚠' };
  if (entry || f.name === 'main') return { name: 'Entry', color: '#15803d', icon: '⇥' };
  if (/auth|middleware|guard|valid|token/.test(text)) return { name: 'Middleware', color: '#1d4ed8', icon: '‹›' };
  if (/db|database|repo|stor|query|model|fetch|save|load/.test(text)) return { name: 'Database', color: '#4338ca', icon: '⛁' };
  if (/notif|mail|webhook|publish|send|emit|event/.test(text)) return { name: 'Notification', color: '#0e7490', icon: '🔔' };
  if (/util|helper|hash|format|parse|config/.test(text)) return { name: 'Utility', color: '#0f766e', icon: '🔧' };
  return { name: 'Processing', color: '#7e22ce', icon: '⚙' };
}
const levelOf = (cc: number) =>
  cc >= 10 ? { name: 'High', color: '#f87171' } : cc >= 4 ? { name: 'Med', color: '#fbbf24' } : { name: 'Low', color: '#4ade80' };

type CardData = { fn: CallNode; role: ReturnType<typeof roleOf>; selected: boolean; dim: boolean };

function Card({ data }: NodeProps<Node<CardData>>) {
  const { fn, role, selected, dim } = data;
  const level = levelOf(fn.complexity);
  if (fn.kind === 'topic') {
    return (
      <div className={`wb-fn wb-topic${selected ? ' on' : ''}`} style={{ width: WIDTH, height: HEIGHT, opacity: dim ? 0.3 : 1 }}>
        <Handle type="target" position={Position.Left} style={{ background: role.color }} />
        <header style={{ background: role.color }}>{role.icon} {role.name}</header>
        <b title={fn.name}>{fn.name}</b>
        <span className="wb-file">{fn.syntax}</span>
        <Handle type="source" position={Position.Right} style={{ background: role.color }} />
      </div>
    );
  }
  return (
    <div className={`wb-fn${selected ? ' on' : ''}`} style={{ width: WIDTH, height: HEIGHT, opacity: dim ? 0.3 : 1 }}>
      <Handle type="target" position={Position.Left} style={{ background: role.color }} />
      <header style={{ background: role.color }}>{role.icon} {role.name}</header>
      <b title={fn.signature}>{fn.signature}</b>
      <span className="wb-file"><FileGlyph size={11} /> {baseName(fn.file)}</span>
      <span className="wb-cc" style={{ color: level.color, background: `${level.color}22` }}>{level.name} • CC: {fn.complexity}</span>
      <Handle type="source" position={Position.Right} style={{ background: role.color }} />
    </div>
  );
}
const nodeTypes = { fn: Card };

function Zoom() {
  const flow = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  return (
    <Panel position="bottom-left">
      <div className="wb-zoom">
        <button type="button" title="Zoom out" onClick={() => void flow.zoomOut()}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" title="Zoom in" onClick={() => void flow.zoomIn()}>+</button>
        <button type="button" onClick={() => void flow.fitView({ duration: 300 })}>⛶ Fit</button>
      </div>
    </Panel>
  );
}

/** Edges that close a cycle. */
function cyclic(edges: [string, string][]) {
  const next = new Map<string, string[]>();
  edges.forEach(([a, b]) => next.set(a, [...(next.get(a) ?? []), b]));
  const reaches = (from: string, to: string) => {
    const seen = new Set<string>();
    const queue = [from];
    while (queue.length) {
      const at = queue.pop()!;
      if (at === to) return true;
      for (const n of next.get(at) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    }
    return false;
  };
  return new Set(edges.filter(([a, b]) => reaches(b, a)).map(([a, b]) => `${a} ${b}`));
}

interface Props {
  map: CodeMap;
  project: string;
  projectName: string;
  file: string;
  onFile: (file: string) => void;
}

function Calls({ map, project, projectName, file, onFile }: Props) {
  const [data, setData] = useState<CallGraphData | null>(null);
  const [root, setRoot] = useState<string | null>(null); // the function whose flow is shown
  const [whole, setWhole] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [detail, setDetail] = useState<FileDetail | null>(null);
  const [show, setShow] = useState({ hideInternal: false, cycles: false, group: false });

  const { colorOf } = useMemo(() => folderColors(map.nodes.map((n) => n.id)), [map]);
  const tree = useMemo(() => buildTree(map.nodes.map((n) => n.id), ''), [map]);
  const unfolded = useUnfolded(tree);

  useEffect(() => {
    let stale = false;
    setData(null);
    setError(null);
    setPicked(null);
    setRoot(null);
    api.calls(project, file).then(
      (d) => { if (!stale) setData(d); },
      (e) => { if (!stale) setError((e as ApiError).message); },
    );
    return () => { stale = true; };
  }, [project, file]);

  const byId = new Map(data?.nodes.map((n) => [n.id, n]));
  // start where a message is sent or handled, else at main(), else at the function that calls the most
  const own = data?.nodes.filter((n) => n.file === file) ?? [];
  const calls = (id: string) => data!.edges.filter(([a]) => a === id).length;
  const start = (root && byId.get(root)) || own.find((n) => data!.edges.some(([a, b]) => (a === n.id && b.startsWith('topic:')) || (b === n.id && a.startsWith('topic:'))))
    || own.find((n) => n.name === 'main') || [...own].sort((a, b) => calls(b.id) - calls(a.id))[0];
  const visible = useMemo(
    () => (data && start && !whole ? flowOf(data, start.id) : new Set(data?.nodes.map((n) => n.id))),
    [data, start, whole],
  );
  const selected = (picked && byId.get(picked)) || start;

  useEffect(() => {
    let stale = false;
    setDetail(null);
    if (selected?.file) api.file(project, selected.file).then((d) => { if (!stale) setDetail(d); }, () => {});
    return () => { stale = true; };
  }, [project, selected?.file]);

  const shownEdges = (data?.edges ?? []).filter(([a, b]) => visible.has(a) && visible.has(b) && (!show.hideInternal || byId.get(a)!.file !== byId.get(b)!.file));
  const loops = cyclic(shownEdges);

  const positions = useMemo(() => {
    const g = new dagre.graphlib.Graph({ compound: true }).setGraph({ rankdir: 'LR', nodesep: 30, ranksep: 130 }).setDefaultEdgeLabel(() => ({}));
    data?.nodes.filter((n) => visible.has(n.id)).forEach((n) => {
      g.setNode(n.id, { width: WIDTH, height: HEIGHT });
      if (show.group) {
        g.setNode(`m:${n.file}`, {});
        g.setParent(n.id, `m:${n.file}`);
      }
    });
    data?.edges.forEach(([a, b]) => { if (visible.has(a) && visible.has(b)) g.setEdge(a, b); });
    dagre.layout(g);
    return new Map(data?.nodes.filter((n) => visible.has(n.id)).map((n) => [n.id, { x: g.node(n.id).x - WIDTH / 2, y: g.node(n.id).y - HEIGHT / 2 }]));
  }, [data, visible, show.group]);

  const near = new Set(picked ? [picked] : []);
  shownEdges.forEach(([a, b]) => {
    if (a === picked) near.add(b);
    if (b === picked) near.add(a);
  });
  const called = new Set(data?.edges.map(([, b]) => b));
  const nodes: Node<CardData>[] = (data?.nodes ?? []).filter((fn) => visible.has(fn.id)).map((fn) => ({
    id: fn.id,
    type: 'fn',
    position: positions.get(fn.id)!,
    width: WIDTH,
    height: HEIGHT,
    data: {
      fn,
      role: roleOf(fn, map.entryPoints.includes(fn.file) && !called.has(fn.id)),
      selected: fn.id === selected?.id,
      dim: !!picked && !near.has(fn.id),
    },
  }));
  const edges: Edge[] = shownEdges.map(([a, b]) => {
    const loop = show.cycles && loops.has(`${a} ${b}`);
    const color = loop ? '#fbbf24' : roleOf(byId.get(a)!, false).color;
    const bright = loop ? color : `color-mix(in srgb, ${color} 55%, #a5b4fc)`;
    const lit = !picked || a === picked || b === picked;
    return {
      id: `${a} ${b}`,
      source: a,
      target: b,
      animated: loop,
      style: { stroke: bright, strokeWidth: loop || (picked && lit) ? 3 : 2, opacity: lit ? 1 : 0.15 },
      markerEnd: { type: MarkerType.ArrowClosed, color: '#a5b4fc' },
    };
  });

  const callers = selected ? (data?.edges ?? []).filter(([, b]) => b === selected.id).map(([a]) => byId.get(a)!) : [];
  const callees = selected ? (data?.edges ?? []).filter(([a]) => a === selected.id).map(([, b]) => byId.get(b)!) : [];

  return (
    <ColorOf.Provider value={colorOf}>
      <div className="wb-bar">
        <div>
          <b>Call graph: {baseName(file)}</b>
          <small>Calls are matched by name across imports, so treat them as a best guess.</small>
        </div>
        <div className="wb-grow" />
        <Select size="xs" w={320} searchable aria-label="Function" placeholder="Function" disabled={whole} allowDeselect={false}
          value={start?.id ?? null} onChange={(id) => { setRoot(id); setPicked(null); }} data={own.map((n) => ({ value: n.id, label: n.signature }))} />
        <span className="ev-chip">Hierarchical (left to right)</span>
        <span className="ev-chip">{nodes.length} nodes • {shownEdges.length} edges • {new Set(nodes.map((n) => n.data.fn.file).filter(Boolean)).size} files</span>
        <button type="button" className="wb-btn" disabled={!data} onClick={() => download(`${projectName}-calls.json`, 'application/json', JSON.stringify(data, null, 2))}>⤓ JSON</button>
      </div>

      <div className="wb-body">
        <aside className="wb-side">
          <div className="ev-scroll">
            <b>Codebase explorer</b>
            <Explorer tree={tree} isOpen={unfolded.isOpen} selected={file} onPick={onFile} onToggle={(p, open) => unfolded.set([p], open)} />
          </div>
          <div className="wb-card">
            <b>Filters</b>
            <Checkbox size="xs" label="Show the whole file" checked={whole} onChange={(e) => setWhole(e.currentTarget.checked)} />
            <Checkbox size="xs" label="Hide internal calls" checked={show.hideInternal} onChange={(e) => setShow({ ...show, hideInternal: e.currentTarget.checked })} />
            <Checkbox size="xs" label="Highlight cycles" checked={show.cycles} onChange={(e) => setShow({ ...show, cycles: e.currentTarget.checked })} />
            <Checkbox size="xs" label="Group by module" checked={show.group} onChange={(e) => setShow({ ...show, group: e.currentTarget.checked })} />
          </div>
        </aside>

        <div className="ev-map wb-canvas wb-dots">
          {error && <Text c="red" p="md">{error}</Text>}
          {!data && !error && <Loader m="xl" />}
          {data && !data.nodes.length && <Text c="dimmed" p="md">No functions were found in this file. Pick another one on the left.</Text>}
          {data && data.nodes.length > 0 && (
            <ReactFlow
              key={`${file} ${show.group} ${whole} ${start?.id}`}
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              colorMode="dark"
              nodesConnectable={false}
              onNodeClick={(_, n) => setPicked(n.id)}
              onNodeDoubleClick={(_, n) => { if (!n.data.fn.file) return; if (n.data.fn.file === file) { setRoot(n.id); setPicked(null); } else onFile(n.data.fn.file); }}
              onPaneClick={() => setPicked(null)}
              minZoom={0.05}
              fitView
              fitViewOptions={{ padding: 0.12, maxZoom: 1.1, minZoom: 0.45 }}
            >
              <Background variant={BackgroundVariant.Dots} gap={24} size={1.5} />
              <Zoom />
              <MiniMap pannable zoomable nodeColor={(n) => (n as Node<CardData>).data.role.color} />
            </ReactFlow>
          )}
        </div>

        <aside className="wb-side wb-inspector">
          <div className="ev-scroll">
            {selected?.kind === 'topic' ? (
              <>
                <div className="wb-title"><div><b>Topic or queue:</b><b>{selected.name}</b><small>{selected.syntax}</small></div></div>
                {([['Published by', callers], ['Consumed by', callees]] as const).map(([title, list]) => (
                  <div key={title}>
                    <b>{title}</b>
                    {list.map((c) => <button key={c.id} type="button" className="ev-row" onClick={() => setPicked(c.id)}>{c.signature} · {baseName(c.file)}:{c.line}</button>)}
                    {!list.length && <Text size="xs" c="dimmed">none found</Text>}
                  </div>
                ))}
              </>
            ) : selected ? (
              <>
                <div className="wb-title"><div><b>Node Details:</b><b>{selected.name}</b><small>{selected.file}:{selected.line}</small></div></div>
                <b>Complexity breakdown</b>
                <div className="wb-meter" title={`Cyclomatic complexity ${selected.complexity}`}>
                  {['#22c55e', '#eab308', '#f97316', '#ef4444', '#ef4444'].map((c, i) => (
                    <i key={i} style={{ background: selected.complexity > [0, 3, 6, 9, 14][i] ? c : undefined }} />
                  ))}
                </div>
                <Text size="xs" c="dimmed" mb="sm">Cyclomatic complexity {selected.complexity}, {selected.end - selected.line + 1} lines</Text>
                <b>Tree-sitter syntax tree</b>
                <div className="wb-syntax">{selected.syntax}</div>
                <b>Callers</b>
                {callers.map((c) => <button key={c.id} type="button" className="ev-row" onClick={() => setPicked(c.id)}>{c.signature}</button>)}
                {!callers.length && <Text size="xs" c="dimmed">none found</Text>}
                <b>Calls</b>
                {callees.map((c) => <button key={c.id} type="button" className="ev-row" onClick={() => setPicked(c.id)}>{c.signature}</button>)}
                {!callees.length && <Text size="xs" c="dimmed">none found</Text>}
                <b>Preview</b>
                {detail && <Snippet text={detail.content} from={selected.line} lines={Math.min(40, selected.end - selected.line + 1)} />}
              </>
            ) : (
              <Text size="sm" c="dimmed">Click a function to see its details.</Text>
            )}
          </div>
        </aside>
      </div>
    </ColorOf.Provider>
  );
}

export function CallView(props: Props) {
  return (
    <ReactFlowProvider>
      <Calls {...props} />
    </ReactFlowProvider>
  );
}
