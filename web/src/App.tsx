import {
  ActionIcon, Alert, AppShell, Badge, Button, Group, Loader, NavLink, Stack, Text, Title, useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { useEffect, useState } from 'react';
import { BenchPage, NoProject } from './bench/BenchPage';
import { ExportStep } from './steps/ExportStep';
import { MapStep } from './steps/MapStep';
import { PlanStep } from './steps/PlanStep';
import { PreviewStep } from './steps/PreviewStep';
import { ProjectStep } from './steps/ProjectStep';
import { QuestionsStep } from './steps/QuestionsStep';
import { ScanStep } from './steps/ScanStep';
import { TeamStep } from './steps/TeamStep';
import { noOverrides, type Answers, type CodeMap, type Overrides, type ScanData, type Spec } from './types';
import { useToolkit } from './useToolkit';

const STEPS = ['Project', 'Scan results', 'Codebase map', 'Team', 'Questions', 'Plan', 'Preview', 'Export'];

export function App() {
  const [step, setStep] = useState(0);
  const [scan, setScan] = useState<ScanData | null>(null);
  const [base, setBase] = useState<Spec | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [overrides, setOverrides] = useState<Overrides>(noOverrides);
  const [codeMap, setCodeMap] = useState<CodeMap | null>(null);
  const [bench, setBench] = useState(false);
  const toolkit = useToolkit(base, answers, overrides);
  const issueCount = toolkit.preview?.issues.length ?? 0;
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');

  // the wizard state lives in memory only
  useEffect(() => {
    if (!base) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [base]);

  const onScanned = (nextScan: ScanData, spec: Spec) => {
    setScan(nextScan);
    setBase(spec);
    setAnswers({});
    setOverrides(noOverrides());
    setCodeMap(null);
    setStep(1);
  };

  const body = () => {
    if (bench) {
      return base
        ? <BenchPage key={base.project.path} path={base.project.path} toolkit={toolkit}
            onStep={(name) => { setBench(false); setStep(STEPS.indexOf(name)); }} />
        : <NoProject onScanned={onScanned} onChoose={() => { setBench(false); setStep(0); }} />;
    }
    if (step === 0 || !base || !scan) return <ProjectStep current={base?.project.path} onScanned={onScanned} />;
    switch (step) {
      case 1: return <ScanStep scan={scan} spec={base} onChange={setBase} />;
      case 2: return <MapStep spec={base} onChange={setBase} map={codeMap} onMap={setCodeMap} answers={answers} onAnswers={setAnswers} />;
      case 3: return <TeamStep spec={base} onChange={setBase} />;
      case 4: return <QuestionsStep questions={toolkit.questions} answers={answers} onChange={setAnswers} />;
      case 5: return <PlanStep toolkit={toolkit} spec={base} onSpec={setBase} overrides={overrides} onOverrides={setOverrides} />;
      case 6: return <PreviewStep preview={toolkit.preview} />;
      default: return <ExportStep toolkit={toolkit} />;
    }
  };

  return (
    <AppShell header={{ height: 60 }} navbar={{ width: 240, breakpoint: 0 }} padding="lg">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Group gap={8} wrap="nowrap">
              <div className="brand-mark">T</div>
              <Title order={4} className="brand-title">Tailorkit</Title>
            </Group>
            {base && <Badge variant="light" tt="none">{base.project.name}</Badge>}
            {toolkit.loading && <Loader size="xs" />}
          </Group>
          <Group gap="sm" wrap="nowrap">
            {toolkit.preview && <Text size="sm" c="dimmed">~{toolkit.preview.estimates.total.toLocaleString()} tokens</Text>}
            <ActionIcon variant="default" aria-label="Toggle color scheme" onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
              {scheme === 'dark' ? '☀' : '☾'}
            </ActionIcon>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        {STEPS.map((label, i) => (
          <NavLink
            key={label}
            className="nav-step"
            label={label}
            leftSection={<span className={'nav-num' + (base && i < step ? ' done' : '')}>{base && i < step ? '✓' : i + 1}</span>}
            rightSection={base && label === 'Preview' && issueCount > 0 ? <Badge size="xs" color={toolkit.preview?.blocked ? 'red' : 'yellow'}>{issueCount}</Badge> : undefined}
            active={!bench && i === step}
            disabled={i > 0 && !base}
            onClick={() => { setBench(false); setStep(i); }}
          />
        ))}
        <NavLink className="nav-step" label="Benchmark" leftSection={<span className="nav-num">%</span>} active={bench} onClick={() => setBench(true)} />
        <Text size="xs" c="dimmed" mt="auto" p="xs">
          {bench ? 'Writes only to .tailorkit/benchmark in your project. A run calls the Claude API.' : 'Runs on this machine only. Your project is read, never written.'}
        </Text>
      </AppShell.Navbar>

      <AppShell.Main className="app-main">
        <Stack maw={1200} gap="md" key={bench ? 'bench' : step} className="page-enter">
          {!bench && toolkit.error && <Alert color="red" title="The toolkit could not be built">{toolkit.error}</Alert>}
          {body()}
          {!bench && base && step > 0 && (
            <Group justify="space-between">
              <Button variant="default" onClick={() => setStep(step - 1)}>Back</Button>
              <Group>
                {STEPS[step] === 'Preview' && <Button variant="light" onClick={() => setBench(true)}>Benchmark first (optional)</Button>}
                {step < STEPS.length - 1 && <Button onClick={() => setStep(step + 1)}>Next: {STEPS[step + 1]}</Button>}
              </Group>
            </Group>
          )}
        </Stack>
      </AppShell.Main>
    </AppShell>
  );
}
