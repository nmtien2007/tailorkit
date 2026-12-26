import dagre from '@dagrejs/dagre';
import { Badge, Button, Card, Group, Select, Text, useComputedColorScheme } from '@mantine/core';
import {
  BaseEdge, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import { useMemo, useState } from 'react';
import type { CodeMap } from '../types';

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
      className={`flow-node${data.active ? ' active' : ''}`}
      title={data.title}
      style={{ width: WIDTH, opacity: data.dim ? 0.25 : 1, borderLeft: `3px solid ${data.color}`, borderRadius: data.topic ? 28 : 8, paddingLeft: data.topic ? 16 : 10 }}
    >
      <Handle id="in" type="target" position={Position.Left} />
      <Handle id="back-out" type="source" position={Position.Left} style={{ opacity: 0 }} />
      <b style={{ display: 'block', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{data.title}</b>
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

/** Services and message topics as nodes: publisher -> topic -> consumer, plus direct HTTP calls and shared imports. */
export function ServiceGraph({ map, onOpen }: { map: CodeMap; onOpen?: (service: string) => void }) {
  const dark = useComputedColorScheme('light') === 'dark';
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);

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

  const { nodes, edges } = useMemo(() => {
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
    return {
      nodes: boxes.map((b): Node<BoxData> => ({
        id: b.id,
        type: 'box',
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
  const options = [
    { group: unit === 'service' ? 'Services' : 'Modules', items: actors.map((s) => ({ value: `s:${s.name}`, label: s.name })) },
    { group: 'Topics and queues', items: hidden.has('message') ? [] : map.channels.map((c) => ({ value: `t:${c.topic}`, label: c.topic })) },
  ];
  const service = actors.find((s) => `s:${s.name}` === focus);
  const channel = map.channels.find((c) => `t:${c.topic}` === focus);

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

  return (
    <Card withBorder radius="md" p="md">
      <Group mb="sm" justify="space-between" align="end">
        <Group align="end">
          <Text fw={600}>System: {actors.length} {unit}s, {map.channels.length} topics</Text>
          <Select size="xs" w={260} placeholder={`Find a ${unit} or topic`} searchable clearable limit={30} data={options} value={focus} onChange={setFocus} />
        </Group>
        <Group gap={6}>
          {KINDS.filter((k) => present.has(k.kind)).map((k) => (
            <Badge
              key={k.kind}
              component="button"
              aria-pressed={!hidden.has(k.kind)}
              variant={hidden.has(k.kind) ? 'outline' : 'light'}
              radius="xl"
              size="sm"
              style={{ cursor: 'pointer', color: k.color, textTransform: 'none' }}
              onClick={() => toggle(k.kind)}
            >
              {k.label}
            </Badge>
          ))}
        </Group>
      </Group>
      <div className="ev-map" style={{ height: 'calc(100vh - 230px)', minHeight: 420 }}>
        <ReactFlow
          key={nodes.map((n) => n.id).join()}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          colorMode={dark ? 'dark' : 'light'}
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, n) => setFocus(n.id)}
          onPaneClick={() => setFocus(null)}
          minZoom={0.1}
          zoomOnScroll={false}
          preventScrolling={false}
          fitView
        >
          <Controls showInteractive={false} />
          {nodes.length > 30 && <MiniMap pannable zoomable />}
        </ReactFlow>
      </div>
      <Text size="xs" c="dimmed" mt="xs">
        Click a {unit} or topic to trace its links. The diagram may be incomplete: HTTP calls are found only when the code spells out the service name in the URL
        {map.unresolvedMessages > 0 && `. Publish or consume calls with an unresolved topic name: ${map.unresolvedMessages}`}.
      </Text>

      {(service || channel) && (
        <div className="ev-passport" style={{ marginTop: 12 }}>
          <div className="ev-label">{service ? unit : 'Topic or queue'}</div>
          <Text fw={700} size="sm">{service?.name ?? channel?.topic}</Text>
          {service && <Text size="xs" c="dimmed">{service.root || '(project root)'}{service.entryPoints.length > 0 && ` · entry: ${service.entryPoints.join(', ')}`}</Text>}
          {service && onOpen && <Button size="compact-xs" variant="light" mt={6} onClick={() => onOpen(service.name)}>Show its files</Button>}
          <Group align="flex-start" grow mt="xs">
            {related().map(([title, ids]) => (
              <div key={title}>
                <div className="ev-label">{title} · {ids.length}</div>
                {ids.map((id) => (
                  <Text key={id} size="xs" className="ev-link" onClick={() => setFocus(id)}>{id.slice(2)}</Text>
                ))}
              </div>
            ))}
          </Group>
          {channel && channel.sites.length > 0 && (
            <>
              <div className="ev-label" style={{ marginTop: 8 }}>Found at</div>
              {channel.sites.map((s) => <Text key={s} size="xs" ff="monospace">{s}</Text>)}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
