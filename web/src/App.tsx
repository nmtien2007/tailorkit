import {
  ActionIcon, Alert, AppShell, Badge, Button, Group, Loader, Stack, Text, Title, useComputedColorScheme,
  useMantineColorScheme,
} from '@mantine/core';
import { Fragment, useEffect, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, GaugeIcon, LockIcon } from './components/icons';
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

// the header tabs; each one covers one or more wizard steps
const SECTIONS = [
  { label: 'Overview', steps: [0, 1] },
  { label: 'Codebase Map', steps: [2] },
  { label: 'Agent Flow', steps: [3, 4, 5] },
  { label: 'Export', steps: [6, 7] },
];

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

  // a project with its own setup is not asked about team or conventions: those only shape suggestions
  const skipped = toolkit.preview?.ownSetup ? ['Team', 'Questions'] : [];
  const shownSteps = STEPS.map((_, i) => i).filter((i) => !skipped.includes(STEPS[i]));
  const after = shownSteps.find((i) => i > step);
  const before = [...shownSteps].reverse().find((i) => i < step) ?? 0;

  const goTo = (next: number) => {
    setBench(false);
    setStep(next);
  };
  const section = SECTIONS.find((s) => s.steps.includes(step))!;
  const issueBadge = issueCount > 0 && <Badge size="xs" circle color={toolkit.preview?.blocked ? 'red' : 'yellow'}>{issueCount}</Badge>;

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
    <AppShell header={{ height: { base: 100, md: 60 } }} padding="lg">
      <AppShell.Header>
        <div className="app-header">
          <Group gap="sm" wrap="nowrap" className="header-start">
            <Group gap={8} wrap="nowrap">
              <div className="brand-mark">T</div>
              <Title order={4}>Tailorkit</Title>
            </Group>
            {base && <Badge variant="default" size="lg" radius="xl" tt="none" className="project-badge">{base.project.name}</Badge>}
            {toolkit.loading && <Loader size="xs" />}
          </Group>

          <nav className="header-tabs" aria-label="Sections">
            {SECTIONS.map((s) => (
              <button
                key={s.label}
                type="button"
                className="header-tab"
                aria-current={!bench && s === section ? 'page' : undefined}
                disabled={!base && s.steps[0] > 0}
                onClick={() => goTo(s.steps.find((i) => shownSteps.includes(i)) ?? s.steps[0])}
              >
                {s.label}
                {s.label === 'Export' && base && issueBadge}
              </button>
            ))}
            <button type="button" className="header-tab" aria-current={bench ? 'page' : undefined} onClick={() => setBench(true)}>
              Benchmark
            </button>
          </nav>

          <Group gap="sm" wrap="nowrap" className="header-end">
            {toolkit.preview && (
              <Badge variant="light" color="orange" size="lg" radius="xl" tt="none">
                ~{toolkit.preview.estimates.total.toLocaleString()} tokens
              </Badge>
            )}
            {base && <Button size="xs" onClick={() => goTo(0)}>Rescan</Button>}
            <ActionIcon variant="default" radius="xl" size="lg" aria-label="Toggle color scheme" onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
              {scheme === 'dark' ? '☀' : '☾'}
            </ActionIcon>
          </Group>
        </div>
      </AppShell.Header>

      <AppShell.Main className="app-main">
        <Stack maw={1200} mx="auto" gap="md" key={bench ? 'bench' : step} className="page-enter">
          {!bench && base && section.steps.filter((i) => shownSteps.includes(i)).length > 1 && (
            <Group gap={6} component="nav" aria-label={`${section.label} steps`}>
              {section.steps.filter((i) => shownSteps.includes(i)).map((i, n) => (
                <Fragment key={i}>
                  {n > 0 && <span className="step-link" aria-hidden="true" />}
                  <Button
                    size="sm"
                    radius="xl"
                    variant={i === step ? 'light' : 'default'}
                    aria-current={i === step ? 'step' : undefined}
                    leftSection={<span className={'nav-num' + (i < step ? ' done' : '')}>{i < step ? '✓' : n + 1}</span>}
                    rightSection={STEPS[i] === 'Preview' ? issueBadge : undefined}
                    onClick={() => goTo(i)}
                  >
                    {STEPS[i]}
                  </Button>
                </Fragment>
              ))}
            </Group>
          )}
          {!bench && toolkit.error && <Alert color="red" title="The toolkit could not be built">{toolkit.error}</Alert>}
          {body()}
          {!bench && base && step > 0 && (
            <Group justify="space-between">
              <Button variant="default" leftSection={<ArrowLeftIcon />} onClick={() => setStep(before)}>Back</Button>
              <Group>
                {STEPS[step] === 'Preview' && (
                  <Button variant="outline" color="cyan" leftSection={<GaugeIcon />} onClick={() => setBench(true)}>Run benchmark (optional)</Button>
                )}
                {after !== undefined && <Button rightSection={<ArrowRightIcon />} onClick={() => setStep(after)}>Next: {STEPS[after]}</Button>}
              </Group>
            </Group>
          )}
          <Text size="xs" c="dimmed" ta="center" mt="md">
            <LockIcon />{' '}
            {bench ? 'Writes only to .tailorkit/benchmark in your project. A run calls the Claude API.' : 'Runs on this machine only. Your project is read, never written.'}
          </Text>
        </Stack>
      </AppShell.Main>
    </AppShell>
  );
}
