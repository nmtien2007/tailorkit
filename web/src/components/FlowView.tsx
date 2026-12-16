import dagre from '@dagrejs/dagre';
import { Badge, Button, Card, Group, SegmentedControl, Select, Stack, Text, useComputedColorScheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  BaseEdge, Controls, Handle, Position, ReactFlow, getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import { buildGraph, scenarios, simulate } from '../flow';
import { itemFile } from '../toolkitFiles';
import type { Preview } from '../types';

// Archify semantic colours: one colour per kind of thing, never decorative.
const KIND_COLORS: Record<string, string> = {
  user: '#94a3b8', // external
  main: '#22d3ee', // entry point
  command: '#fbbf24',
  agent: '#34d399',
  skill: '#a78bfa',
  'wiki-files': '#fb923c',
};
const UPSTREAM = '#a78bfa';
const DOWNSTREAM = '#34d399';
const kindColor = (id: string) => KIND_COLORS[id.split(':')[0]] ?? KIND_COLORS.user;

type Role = 'focus' | 'up' | 'down' | null;
type BoxData = { title: string; subtitle: string; active: boolean; color: string; role: Role; dim: boolean };
type WireData = { active: boolean; reverse: boolean; moving: boolean; tone: string | null; dim: boolean };

/** Everything reachable from `start` along (or against) the declared edges. */
function reach(edges: { source: string; target: string }[], start: string, forward: boolean): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const at = queue.pop()!;
    for (const e of edges) {
      const [from, to] = forward ? [e.source, e.target] : [e.target, e.source];
      if (from === at && !seen.has(to) && to !== start) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
}

function Box({ data }: NodeProps<Node<BoxData>>) {
  return (
    <div
      className={`flow-node${data.active ? ' active' : ''}`}
      style={{
        borderLeft: `3px solid ${data.color}`,
        opacity: data.dim ? 0.3 : 1,
        ...(data.role && { borderColor: data.role === 'focus' ? data.color : data.role === 'up' ? UPSTREAM : DOWNSTREAM }),
      }}
    >
      <Handle type="target" position={Position.Left} />
      <b>{data.title}</b>
      <small className="ev-label">{data.subtitle}</small>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/** Edge with a dot travelling along it while it carries the current simulation message. */
function Wire(props: EdgeProps<Edge<WireData>>) {
  const [path] = getBezierPath(props);
  const { active, reverse, moving, tone, dim } = props.data!;
  const color = tone ?? 'var(--ev-focus)';
  return (
    <>
      <BaseEdge path={path} style={{ ...props.style, opacity: dim ? 0.15 : 1, ...((active || tone) && { stroke: color, strokeWidth: 2.5 }) }} />
      {active && moving && (
        <circle r="5" fill={color}>
          <animateMotion dur="1s" repeatCount="indefinite" path={path} keyPoints={reverse ? '1;0' : '0;1'} keyTimes="0;1" calcMode="linear" />
        </circle>
      )}
    </>
  );
}

const nodeTypes = { box: Box };
const edgeTypes = { wire: Wire };

export function FlowView({ preview }: { preview: Preview }) {
  const graph = useMemo(() => buildGraph(preview), [preview]);
  const options = useMemo(() => scenarios(preview), [preview]);
  const [scenario, setScenario] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState('1');
  const [selected, setSelected] = useState<string | null>(null);
  const dark = useComputedColorScheme('light') === 'dark';
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  const steps = useMemo(() => (scenario ? simulate(preview, scenario) : []), [preview, scenario]);
  const step = steps[index];

  // configuration changed: restart from the beginning
  useEffect(() => {
    setIndex(0);
    setPlaying(false);
  }, [preview, scenario]);

  useEffect(() => {
    if (!playing) return;
    if (index >= steps.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setIndex(index + 1);
      if (steps[index + 1].decision) setPlaying(false);
    }, 1800 / Number(speed));
    return () => clearTimeout(timer);
  }, [playing, index, speed, steps]);

  const positions = useMemo(() => {
    const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 16, ranksep: 90 }).setDefaultEdgeLabel(() => ({}));
    graph.nodes.forEach((n) => g.setNode(n.id, { width: 190, height: 52 }));
    graph.edges.forEach((e) => g.setEdge(e.source, e.target));
    dagre.layout(g);
    return new Map(graph.nodes.map((n) => [n.id, { x: g.node(n.id).x - 95, y: g.node(n.id).y - 26 }]));
  }, [graph]);

  // Authored reach only: what the selected node is fed by (upstream) and what it feeds (downstream). Not shown while simulating.
  const lens = useMemo(
    () => (selected && graph.nodes.some((n) => n.id === selected) ? { up: reach(graph.edges, selected, false), down: reach(graph.edges, selected, true) } : null),
    [graph, selected],
  );
  const showLens = !step && !!lens;
  const roleOf = (id: string): Role => (!showLens ? null : id === selected ? 'focus' : lens!.up.has(id) ? 'up' : lens!.down.has(id) ? 'down' : null);

  const nodes: Node<BoxData>[] = graph.nodes.map((n) => ({
    id: n.id,
    type: 'box',
    position: positions.get(n.id)!,
    data: {
      title: n.title,
      subtitle: n.subtitle,
      active: step ? step.nodes.includes(n.id) : n.id === selected,
      color: kindColor(n.id),
      role: roleOf(n.id),
      dim: showLens && !roleOf(n.id),
    },
  }));
  const edges: Edge<WireData>[] = graph.edges.map((e) => {
    const inUp = showLens && (lens!.up.has(e.source) || e.source === selected) && (lens!.up.has(e.target) || e.target === selected);
    const inDown = showLens && (lens!.down.has(e.target) || e.target === selected) && (lens!.down.has(e.source) || e.source === selected);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'wire',
      style: e.inferred ? { strokeDasharray: '5 4' } : undefined,
      data: {
        active: step?.edge === e.id,
        reverse: !!step?.reverse,
        moving: !reducedMotion,
        tone: inUp ? UPSTREAM : inDown ? DOWNSTREAM : null,
        dim: showLens && !inUp && !inDown,
      },
    };
  });
  const selectedNode = graph.nodes.find((n) => n.id === selected);
  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? id;

  const [kind, name] = (selected ?? '').split(':');
  const file = name ? itemFile(preview.files, `${kind}s` as 'agents' | 'skills' | 'commands', name) : undefined;

  return (
    <Stack>
      <Text size="sm" c="dimmed">
        This is the flow <b>as designed</b>, derived from the configuration. Tailorkit runs no agents and calls no AI, so real agents may behave
        differently. Solid lines are declared in the files; dashed lines are inferred.
      </Text>
      <Group align="end">
        <Select label="Simulate" placeholder="Choose a scenario" clearable searchable data={options} value={scenario} onChange={setScenario} />
        <Button variant="default" disabled={!step || index === 0} onClick={() => { setPlaying(false); setIndex(index - 1); }}>Back</Button>
        <Button
          disabled={!step}
          onClick={() => {
            if (!playing && index >= steps.length - 1) setIndex(0);
            else if (!playing && step?.decision) setIndex(index + 1);
            setPlaying(!playing);
          }}
        >
          {playing ? 'Pause' : step?.decision ? 'I decided, continue' : 'Play'}
        </Button>
        <Button variant="default" disabled={!step || index >= steps.length - 1} onClick={() => { setPlaying(false); setIndex(index + 1); }}>Forward</Button>
        <SegmentedControl data={[{ value: '0.5', label: '0.5×' }, { value: '1', label: '1×' }, { value: '2', label: '2×' }]} value={speed} onChange={setSpeed} />
      </Group>
      {step && (
        <Group gap="xs">
          <Badge color={step.decision ? 'orange' : 'cyan'}>{index + 1}/{steps.length}</Badge>
          <Text size="sm">{step.text}</Text>
          {step.tokens && <Text size="xs" c="dimmed">~{step.tokens} tokens</Text>}
        </Group>
      )}
      <Card withBorder p={0} h={520} style={{ background: dark ? '#020617' : undefined }}>
        <ReactFlow
          key={graph.nodes.map((n) => n.id).join()}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          colorMode={dark ? 'dark' : 'light'}
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, n) => setSelected(n.id)}
          minZoom={0.2}
          zoomOnScroll={false}
          preventScrolling={false}
          fitView
        >
          <Controls showInteractive={false} />
        </ReactFlow>
      </Card>
      {selectedNode && lens && (
        <div className="ev-passport">
          <div className="ev-label">Selected</div>
          <Text fw={700} size="sm" style={{ color: kindColor(selectedNode.id) }}>{selectedNode.title} <span className="ev-label">{selectedNode.subtitle}</span></Text>
          <Group align="flex-start" grow mt="xs">
            <div>
              <div className="ev-label" style={{ color: UPSTREAM }}>Fed by · {lens.up.size}</div>
              {[...lens.up].map((id) => <Text key={id} size="xs" className="ev-link" onClick={() => setSelected(id)}>{titleOf(id)}</Text>)}
            </div>
            <div>
              <div className="ev-label" style={{ color: DOWNSTREAM }}>Feeds · {lens.down.size}</div>
              {[...lens.down].map((id) => <Text key={id} size="xs" className="ev-link" onClick={() => setSelected(id)}>{titleOf(id)}</Text>)}
            </div>
          </Group>
          <Text size="xs" c="dimmed" mt="xs">Read from the declared and inferred links above; nothing is executed.</Text>
        </div>
      )}
      {file && (
        <Card withBorder>
          <Text fw={600} size="sm">{file.path} · {file.tokens} tokens</Text>
          <pre className="code">{file.content}</pre>
        </Card>
      )}
    </Stack>
  );
}
