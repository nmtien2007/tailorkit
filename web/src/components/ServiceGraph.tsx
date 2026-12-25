import { Badge, Card, Group, Text, useComputedColorScheme } from '@mantine/core';
import Graph from 'graphology';
import { useEffect, useMemo, useRef, useState } from 'react';
import Sigma from 'sigma';
import type { CodeMap } from '../types';

type Kind = CodeMap['serviceLinks'][number]['kind'];
const KINDS: { kind: Kind; label: string; color: string }[] = [
  { kind: 'message', label: 'Message queue', color: '#fbbf24' },
  { kind: 'http', label: 'HTTP call', color: '#22d3ee' },
  { kind: 'import', label: 'Shared import', color: '#a78bfa' },
];
const colorOf = (k: Kind) => KINDS.find((x) => x.kind === k)!.color;

/** Deployable services as nodes; message topics, HTTP calls and shared imports as coloured arrows between them. */
export function ServiceGraph({ map }: { map: CodeMap }) {
  const holder = useRef<HTMLDivElement>(null);
  const dark = useComputedColorScheme('light') === 'dark';
  const [hidden, setHidden] = useState<Set<Kind>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const links = useMemo(() => map.serviceLinks.filter((l) => !hidden.has(l.kind)), [map, hidden]);

  useEffect(() => {
    if (!holder.current) return;
    const graph = new Graph({ type: 'directed', multi: true });
    map.services.forEach((s, i) => {
      const angle = (2 * Math.PI * i) / map.services.length;
      graph.addNode(s.name, { x: Math.cos(angle), y: Math.sin(angle), label: s.name, size: 9 + Math.min(14, Math.sqrt(s.files) * 2), color: '#34d399' });
    });
    links.forEach((l, i) => {
      if (!graph.hasNode(l.from) || !graph.hasNode(l.to)) return;
      const label = l.kind === 'message' ? l.labels.slice(0, 2).join(', ') + (l.count > 2 ? ` +${l.count - 2}` : '') : `${l.count}`;
      graph.addEdgeWithKey(`${i}`, l.from, l.to, {
        type: 'arrow',
        size: 2 + Math.min(3, Math.log2(l.count + 1)),
        color: colorOf(l.kind),
        label,
      });
    });
    const labelColor = dark ? '#e9ecef' : '#212529';
    const sigma = new Sigma(graph, holder.current, {
      labelColor: { color: labelColor },
      edgeLabelColor: { color: dark ? '#adb5bd' : '#495057' },
      edgeLabelSize: 11,
      renderEdgeLabels: true,
      labelRenderedSizeThreshold: 0,
      labelSize: 13,
      labelWeight: '600',
      defaultEdgeType: 'arrow',
      nodeReducer: (node, data) => (focus && node !== focus && !graph.areNeighbors(node, focus) ? { ...data, color: dark ? '#373a40' : '#e9ecef' } : data),
      edgeReducer: (edge, data) => (focus && !graph.hasExtremity(edge, focus) ? { ...data, hidden: true } : data),
    });
    sigma.on('clickNode', ({ node }) => setFocus((f) => (f === node ? null : node)));
    sigma.on('clickStage', () => setFocus(null));
    return () => sigma.kill();
  }, [map, links, focus, dark]);

  const present = new Set(map.serviceLinks.map((l) => l.kind));
  const toggle = (k: Kind) => setHidden((h) => { const n = new Set(h); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const detail = focus ? links.filter((l) => l.from === focus || l.to === focus) : [];

  return (
    <Card withBorder radius="md" p="md">
      <Group mb="sm" justify="space-between">
        <Text fw={600}>Services ({map.services.length})</Text>
        <Group gap={6}>
          {KINDS.filter((k) => present.has(k.kind)).map((k) => (
            <Badge key={k.kind} variant={hidden.has(k.kind) ? 'outline' : 'light'} radius="xl" size="sm" style={{ cursor: 'pointer', color: k.color, textTransform: 'none' }} onClick={() => toggle(k.kind)}>
              {k.label}
            </Badge>
          ))}
        </Group>
      </Group>
      <div ref={holder} style={{ height: 360, borderRadius: 12, overflow: 'hidden', border: `1px solid ${dark ? '#1e293b' : '#e9ecef'}`, background: dark ? '#020617' : '#f8fafc' }} />
      <Text size="xs" c="dimmed" mt="xs">
        {map.serviceLinks.length === 0 ? 'No links between services were found.' : 'Click a service to show only its links; click the background to reset.'}
      </Text>
      {detail.map((l, i) => (
        <Text key={i} size="xs">
          <span style={{ color: colorOf(l.kind) }}>{l.kind}</span> {l.from} → {l.to}
          {l.labels.length > 0 && `: ${l.labels.join(', ')}${l.count > l.labels.length ? ` +${l.count - l.labels.length}` : ''}`}
          {l.labels.length === 0 && ` (${l.count})`}
        </Text>
      ))}
    </Card>
  );
}
