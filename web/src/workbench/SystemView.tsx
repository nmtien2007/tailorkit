import dagre from '@dagrejs/dagre';
import { Checkbox, Select, Text } from '@mantine/core';
import {
  Background, BackgroundVariant, BaseEdge, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow,
  type Edge, type EdgeProps, type Node, type NodeProps, type ReactFlowInstance,
} from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { CodeMap } from '../types';
import { Zoom, download } from './shared';

type Kind = 'message' | 'http' | 'import';
const KINDS: { kind: Kind; label: string; color: string }[] = [
  { kind: 'message', label: 'Message queue', color: '#fbbf24' },
  { kind: 'http', label: 'HTTP call', color: '#22d3ee' },
  { kind: 'import', label: 'Shared import', color: '#a78bfa' },
];
const colorOf = (k: Kind) => KINDS.find((x) => x.kind === k)!.color;
const SERVICE_COLOR = '#34d399';
const WIDTH = 210;
const HEIGHT = 56;

type BoxData = { title: string; subtitle: string; color: string; topic: boolean; active: boolean; dim: boolean };

function Box({ data }: NodeProps<Node<BoxData>>) {
  return (
    <div
      className={`ev-closed ev-actor${data.active ? ' on' : ''}`}
      title={data.title}
      style={{ width: WIDTH, height: HEIGHT, opacity: data.dim ? 0.25 : 1, borderLeftColor: data.color, borderRadius: data.topic ? 28 : 12 }}
    >
      <Handle id="in" type="target" position={Position.Left} />
      <Handle id="back-out" type="source" position={Position.Left} style={{ opacity: 0 }} />
      <b>{data.title}</b>
      <small>{data.subtitle}</small>
      <Handle id="out" type="source" position={Position.Right} />
      <Handle id="back-in" type="target" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}
type Point = { x: number; y: number };
type RouteData = { via: Point[] };

/** Follows the bend points dagre reserved for the edge, so long and backward links go around the boxes. */
function Route({ sourceX, sourceY, targetX, targetY, data, label, style, markerEnd }: EdgeProps<Edge<RouteData>>) {
  const points = [{ x: sourceX, y: sourceY }, ...data!.via, { x: targetX, y: targetY }];
  const path = points.slice(1).reduce((d, to, i) => {
    const mid = (points[i].x + to.x) / 2;
    return `${d} C ${mid} ${points[i].y}, ${mid} ${to.y}, ${to.x} ${to.y}`;
  }, `M ${sourceX} ${sourceY}`);
  const at = points[Math.floor(points.length / 2)];
  return <BaseEdge path={path} label={label} labelX={at.x} labelY={at.y} style={style} markerEnd={markerEnd} />;
}
const nodeTypes = { box: Box };
const edgeTypes = { route: Route };

type Link = { source: string; target: string; kind: Kind; label?: string };

interface Props {
  map: CodeMap;
  projectName: string;
  onOpen: (service: string) => void;
}

/** Services and message topics as nodes: publisher -> topic -> consumer, plus direct HTTP calls and shared imports. */
function System({ map, projectName, onOpen }: Props) {
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const flow = useReactFlow();

  const links = useMemo(() => {
    const all: Link[] = [];
    for (const c of map.channels) {
      for (const p of c.producers) all.push({ source: `s:${p}`, target: `t:${c.topic}`, kind: 'message' });
      for (const s of c.consumers) all.push({ source: `t:${c.topic}`, target: `s:${s}`, kind: 'message' });
    }
    for (const l of map.serviceLinks) {
      if (l.kind !== 'message') all.push({ source: `s:${l.from}`, target: `s:${l.to}`, kind: l.kind, label: `${l.count}` });
    }
    return all;
  }, [map]);

  // without services, the modules that send or receive stand in for them
  const actors = useMemo(() => {
    if (map.services.length) return map.services;
    const busy = new Set(map.channels.flatMap((c) => [...c.producers, ...c.consumers]));
    return map.modules.filter((m) => busy.has(m.name)).map((m) => ({ name: m.name, root: m.path, files: m.files, languages: [] as string[], entryPoints: [] as string[] }));
  }, [map]);
  const unit = map.services.length ? 'service' : 'module';

  const { nodes, edges, size } = useMemo(() => {
    const shown = links.filter((l) => !hidden.has(l.kind));
    const boxes = actors.map((s) => ({
      id: `s:${s.name}`, title: s.name, subtitle: s.languages.length ? `${s.files} files · ${s.languages.join(', ')}` : `${s.files} files`, color: SERVICE_COLOR, topic: false,
    }));
    if (!hidden.has('message')) {
      for (const c of map.channels) {
        const gap = !c.producers.length ? ' · no publisher found' : !c.consumers.length ? ' · no consumer found' : '';
        boxes.push({ id: `t:${c.topic}`, title: c.topic, subtitle: c.brokers.join(', ') + gap, color: colorOf('message'), topic: true });
      }
    }
    const g = new dagre.graphlib.Graph({ multigraph: true }).setGraph({ rankdir: 'LR', nodesep: 18, ranksep: 90 }).setDefaultEdgeLabel(() => ({}));
    boxes.forEach((b) => g.setNode(b.id, { width: WIDTH, height: HEIGHT }));
    shown.forEach((l, i) => g.setEdge(l.source, l.target, {}, `${i}`));
    dagre.layout(g);
    const near = new Set(focus ? [focus] : []);
    for (const l of shown) {
      if (l.source === focus) near.add(l.target);
      if (l.target === focus) near.add(l.source);
    }
    const { width = 0, height = 0 } = g.graph();
    return {
      size: { width, height },
      nodes: boxes.map((b): Node<BoxData> => ({
        id: b.id,
        type: 'box',
        width: WIDTH,
        height: HEIGHT,
        position: { x: g.node(b.id).x - WIDTH / 2, y: g.node(b.id).y - HEIGHT / 2 },
        data: { ...b, active: b.id === focus, dim: !!focus && !near.has(b.id) },
      })),
      edges: shown.map((l, i): Edge => {
        const lit = !focus || l.source === focus || l.target === focus;
        const backward = g.node(l.target).x < g.node(l.source).x;
        return {
          id: `${i}`,
          type: 'route',
          source: l.source,
          target: l.target,
          sourceHandle: backward ? 'back-out' : 'out',
          targetHandle: backward ? 'back-in' : 'in',
          // dagre's first and last points sit on the box borders; the handles replace them
          data: { via: g.edge({ v: l.source, w: l.target, name: `${i}` }).points.slice(1, -1) },
          label: lit ? l.label : undefined,
          style: { stroke: colorOf(l.kind), strokeWidth: focus && lit ? 2.5 : 1.5, opacity: lit ? 1 : 0.1 },
          markerEnd: { type: MarkerType.ArrowClosed, color: colorOf(l.kind) },
        };
      }),
    };
  }, [map, actors, links, hidden, focus]);

  const present = new Set(links.map((l) => l.kind));
  const toggle = (k: Kind) => {
    setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });
    setFocus(null);
  };
  const topics = hidden.has('message') ? [] : map.channels.map((c) => ({ value: `t:${c.topic}`, label: c.topic }));
  const groups = [
    { group: unit === 'service' ? 'Services' : 'Modules', color: SERVICE_COLOR, items: actors.map((s) => ({ value: `s:${s.name}`, label: s.name })) },
    { group: 'Topics and queues', color: colorOf('message'), items: topics },
  ].filter((g) => g.items.length > 0);
  const service = actors.find((s) => `s:${s.name}` === focus);
  const channel = map.channels.find((c) => `t:${c.topic}` === focus);
  const selected = service?.name ?? channel?.topic;

  const pick = (id: string | null) => {
    setFocus(id);
    const at = nodes.find((n) => n.id === id)?.position;
    if (at) void flow.setCenter(at.x + WIDTH / 2, at.y + HEIGHT / 2, { zoom: Math.max(0.85, flow.getZoom()), duration: 350 });
  };
  const row = (id: string, color: string) => (
    <button key={id} type="button" className={`ev-row${id === focus ? ' on' : ''}`} title={id.slice(2)} onClick={() => pick(id)}>
      <i className="wb-swatch" style={{ background: color }} />
      <span>{id.slice(2)}</span>
    </button>
  );
  const colorById = (id: string) => (id.startsWith('t:') ? colorOf('message') : SERVICE_COLOR);
  const degree = (id: string) => edges.filter((e) => e.source === id || e.target === id).length;

  const related = (): [string, string[]][] => {
    if (channel) {
      return [['Published by', channel.producers.map((p) => `s:${p}`)], ['Consumed by', channel.consumers.map((c) => `s:${c}`)]];
    }
    if (!service) return [];
    const name = service.name;
    return [
      ['Publishes', map.channels.filter((c) => c.producers.includes(name)).map((c) => `t:${c.topic}`)],
      ['Consumes', map.channels.filter((c) => c.consumers.includes(name)).map((c) => `t:${c.topic}`)],
      ['Calls over HTTP', links.filter((l) => l.kind === 'http' && l.source === focus).map((l) => l.target)],
      ['Called over HTTP by', links.filter((l) => l.kind === 'http' && l.target === focus).map((l) => l.source)],
      ['Imports code from', links.filter((l) => l.kind === 'import' && l.source === focus).map((l) => l.target)],
    ];
  };

  const start = (instance: ReactFlowInstance<Node<BoxData>, Edge>) => void instance.fitView({ padding: 0.06, maxZoom: 1.1, minZoom: 0.4 });

  const exportSvg = () => {
    const w = size.width + 40;
    const h = size.height + 40;
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const at = new Map(nodes.map((n) => [n.id, n.position]));
    const parts = edges.map((e) => {
      const from = at.get(e.source)!;
      const to = at.get(e.target)!;
      const points = [{ x: from.x + WIDTH / 2, y: from.y + HEIGHT / 2 }, ...(e.data as RouteData).via, { x: to.x + WIDTH / 2, y: to.y + HEIGHT / 2 }];
      return `<polyline points="${points.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${e.style!.stroke}" stroke-width="1.5"/>`;
    });
    nodes.forEach(({ position: { x, y }, data: d }) => parts.push(
      `<rect x="${x}" y="${y}" width="${WIDTH}" height="${HEIGHT}" rx="${d.topic ? 28 : 12}" fill="#131a2a" stroke="${d.color}"/><text x="${x + 16}" y="${y + 24}" fill="#e6e9f5" font-weight="bold">${esc(d.title)}</text><text x="${x + 16}" y="${y + 42}" fill="#8d97b5">${esc(d.subtitle)}</text>`));
    download(`${projectName}-system.svg`, 'image/svg+xml',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -20 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif" font-size="12"><rect x="-20" y="-20" width="${w}" height="${h}" fill="#090d19"/>${parts.join('')}</svg>`);
  };

  return (
    <>
      <div className="wb-bar">
        <div>
          <b>Codebase Graph Explorer</b>
          <small>services, queues and HTTP calls</small>
        </div>
        <span className="ev-chip">{unit === 'service' ? 'Services' : 'Modules'}: {actors.length}</span>
        <span className="ev-chip">Topics: {map.channels.length}</span>
        <span className="ev-chip">Links: {links.length}</span>
        {map.unresolvedMessages > 0 && (
          <span className="ev-chip warn static" title="Publish or consume calls whose topic name could not be resolved">Unresolved topics: {map.unresolvedMessages}</span>
        )}
        <div className="wb-grow" />
        <Select size="xs" w={230} aria-label={`Find a ${unit} or topic`} placeholder={`Find a ${unit} or topic`} searchable clearable limit={30} data={groups} value={focus} onChange={pick} />
        <button type="button" className="wb-btn" onClick={exportSvg}>⤓ SVG</button>
        <button type="button" className="wb-btn" onClick={() => download(`${projectName}-map.json`, 'application/json', JSON.stringify(map, null, 2))}>⤓ JSON</button>
      </div>

      <div className="wb-body">
        <aside className="wb-side">
          <div className="ev-scroll">
            {groups.map((g) => (
              <div key={g.group}>
                <div className="ev-label">{g.group}</div>
                {g.items.map((i) => row(i.value, g.color))}
              </div>
            ))}
          </div>
          <div className="wb-card">
            <b>Show</b>
            {KINDS.filter((k) => present.has(k.kind)).map((k) => (
              <Checkbox key={k.kind} size="xs" label={k.label} checked={!hidden.has(k.kind)} onChange={() => toggle(k.kind)} />
            ))}
            <hr />
            <b>Legend</b>
            <div className="wb-legend">
              <span><i style={{ background: SERVICE_COLOR }} />{unit}</span>
              {KINDS.filter((k) => present.has(k.kind)).map((k) => <span key={k.kind}><i style={{ background: k.color }} />{k.label}</span>)}
            </div>
          </div>
        </aside>

        <div className="ev-map wb-canvas">
          <ReactFlow
            key={nodes.map((n) => n.id).join()}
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
            onNodeClick={(_, n) => setFocus(n.id)}
            onPaneClick={() => setFocus(null)}
            minZoom={0.05}
          >
            <Background variant={BackgroundVariant.Lines} gap={32} />
            <Zoom locked={locked} onLock={() => setLocked(!locked)} />
            {nodes.length > 30 && <MiniMap pannable zoomable />}
          </ReactFlow>
        </div>

        <aside className="wb-side wb-inspector">
          <div className="ev-scroll">
            {selected ? (
              <>
                <div className="wb-title">
                  <div>
                    <b>Node Inspector: {selected}</b>
                    <small>{service ? `${unit[0].toUpperCase()}${unit.slice(1)} node` : 'Topic or queue node'}</small>
                  </div>
                  <button type="button" aria-label="Close inspector" onClick={() => setFocus(null)}>✕</button>
                </div>
                <span className="ev-chip good">● 1st-degree focus</span>
                <dl className="ev-facts">
                  {service && <><dt>Path</dt><dd>{service.root || '(project root)'}</dd><dt>Files</dt><dd>{service.files}</dd></>}
                  {service && service.entryPoints.length > 0 && <><dt>Entry</dt><dd>{service.entryPoints.join(', ')}</dd></>}
                  {channel && <><dt>Brokers</dt><dd>{channel.brokers.join(', ')}</dd></>}
                  <dt>Connections</dt><dd>{degree(focus!)}</dd>
                </dl>
                {service && <button type="button" className="wb-btn primary" onClick={() => onOpen(service.name)}>Show its files →</button>}
                {related().map(([title, ids]) => (
                  <div key={title}>
                    <b>{title} · {ids.length}</b>
                    {ids.map((id) => row(id, colorById(id)))}
                    {!ids.length && <Text size="xs" c="dimmed">none</Text>}
                  </div>
                ))}
                {channel && channel.sites.length > 0 && (
                  <>
                    <b>Found at</b>
                    {channel.sites.map((s) => <Text key={s} size="xs" ff="monospace">{s}</Text>)}
                  </>
                )}
              </>
            ) : (
              <>
                <div className="wb-title"><div><b>Node Inspector</b><small>Click a {unit} or topic to trace its links.</small></div></div>
                <b>Most connected</b>
                {[...nodes].sort((a, b) => degree(b.id) - degree(a.id)).slice(0, 10).map((n) => row(n.id, n.data.color))}
                <Text size="xs" c="dimmed" mt="sm">The diagram may be incomplete: HTTP calls are found only when the code spells out the service name in the URL.</Text>
              </>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}

export function SystemView(props: Props) {
  return (
    <ReactFlowProvider>
      <System {...props} />
    </ReactFlowProvider>
  );
}
