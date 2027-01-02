import { Alert, Badge, Button, Group, Loader, Stack, Text } from '@mantine/core';
import { Fragment, useEffect, useState } from 'react';
import { ApiError, projectsApi, versionsApi } from '../api';
import { ArrowLeftIcon, ArrowRightIcon, GaugeIcon, LockIcon } from '../components/icons';
import { BenchPage } from '../bench/BenchPage';
import { useSettings } from '../settings';
import { Shell } from '../Shell';
import { ExportStep } from '../steps/ExportStep';
import { MapStep } from '../steps/MapStep';
import { PlanStep } from '../steps/PlanStep';
import { PreviewStep } from '../steps/PreviewStep';
import { QuestionsStep } from '../steps/QuestionsStep';
import { ScanStep } from '../steps/ScanStep';
import { TeamStep } from '../steps/TeamStep';
import type { View } from '../route';
import { noOverrides, type Overrides, type ProjectData, type VersionReason } from '../types';
import { useToolkit } from '../useToolkit';
import { useAutosave } from './useAutosave';
import { VersionsView } from './VersionsView';

// 'Project' is the home screen; it keeps its number so that saved steps stay valid
const STEPS = ['Project', 'Scan results', 'Codebase map', 'Team', 'Questions', 'Plan', 'Preview', 'Export'];

// the header tabs; each one covers one or more wizard steps
const SECTIONS = [
  { label: 'Overview', steps: [1] },
  { label: 'Codebase Map', steps: [2] },
  { label: 'Agent Flow', steps: [3, 4, 5] },
  { label: 'Export', steps: [6, 7] },
];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Props {
  project: ProjectData;
  notice: string | null; // said once after the project was read again
  view: View | null;
  go: (hash: string, replace?: boolean) => void;
  onData: (data: ProjectData, notice?: string) => void;
  onReload: () => void;
}

export function Workspace({ project, notice, view, go, onData, onReload }: Props) {
  const { id, state } = project;
  const [base, setBase] = useState(state.spec);
  const [answers, setAnswers] = useState(state.answers);
  const [overrides, setOverrides] = useState<Overrides>(() => ({ ...noOverrides(), ...state.overrides }));
  const [codeMap, setCodeMap] = useState(project.map);
  const [lastStep, setLastStep] = useState(state.step);
  const [rescanning, setRescanning] = useState(false);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const bench = view === 'bench';
  const versions = view === 'versions';
  const wizard = !bench && !versions;
  const step = typeof view === 'number' ? view : lastStep;
  const toolkit = useToolkit(base, answers, overrides);
  const issueCount = toolkit.preview?.issues.length ?? 0;
  const untouched = same(overrides, noOverrides());
  // what Start over goes back to: the scan, under the name the project has now
  const fresh = { ...state.scanned, project: { ...state.scanned.project, name: base.project.name } };
  const edited = !untouched || Object.keys(answers).length > 0 || !same(base, fresh);
  const { autoSave } = useSettings();
  const save = useAutosave(id, project.revision, { spec: base, answers, overrides: untouched ? null : overrides, step }, state.step, autoSave);

  // the URL always names the step, so that Back returns to it
  useEffect(() => {
    if (view === null) go(`#/p/${id}/${step}`, true);
  }, [view, id, step, go]);
  useEffect(() => { setLastStep(step); }, [step]);

  const rescan = async () => {
    setRescanning(true);
    setRescanError(null);
    try {
      // the workspace is read again afterwards, so anything unsaved would be lost
      if (!(await save.flush())) throw new ApiError('Your latest changes could not be saved, so the project was not rescanned.');
      onData(await projectsApi.rescan(id));
    } catch (e) {
      setRescanError((e as ApiError).message);
      setRescanning(false);
    }
  };

  /** Keeps the draft, and what it builds, as a version. */
  const saveVersion = async (reason: VersionReason, note = '') => {
    if (!(await save.flush())) throw new ApiError('Your latest changes could not be saved, so no version was made.');
    // a preview still being worked out does not match the draft
    const spec = toolkit.loading ? null : toolkit.spec;
    return versionsApi.create(id, { reason, note, revision: save.savedRevision(), spec });
  };

  /** True once it is safe to throw the current work away. */
  const keepFirst = async (reason: VersionReason) => {
    setActionError(null);
    try {
      if (edited) await saveVersion(reason);
      return true;
    } catch (e) {
      setActionError((e as ApiError).message);
      return false;
    }
  };

  const startOver = async () => {
    if (!window.confirm('Discard everything you changed? It is saved as a version first.')) return;
    if (!(await keepFirst('before-reset'))) return;
    setBase(fresh);
    setAnswers({});
    setOverrides(noOverrides());
  };

  const openVersion = async (number: number) => {
    if (!window.confirm(`Work on version ${number} again? Your current work is saved as a version first.`)) return;
    if (!(await keepFirst('before-open'))) return;
    try {
      const res = await versionsApi.open(id, number);
      const differ = res.changedFiles.length
        ? ` These files of your project changed since then, and the current ones are used: ${res.changedFiles.join(', ')}.` : '';
      onData(res.project, `Version ${number} is now your draft.${differ}`);
    } catch (e) {
      setActionError((e as ApiError).message);
    }
  };

  // a project with its own setup is not asked about team or conventions: those only shape suggestions
  const skipped = toolkit.preview?.ownSetup ? ['Team', 'Questions'] : [];
  const shownSteps = STEPS.map((_, i) => i).filter((i) => i > 0 && !skipped.includes(STEPS[i]));
  const after = shownSteps.find((i) => i > step);
  const before = [...shownSteps].reverse().find((i) => i < step);

  const goTo = (next: number) => go(`#/p/${id}/${next}`);
  const goBench = () => go(`#/p/${id}/bench`);
  const section = SECTIONS.find((s) => s.steps.includes(step))!;
  const busy = toolkit.loading || (!toolkit.spec && !toolkit.error);
  const issueBadge = issueCount > 0 && <Badge size="xs" circle color={toolkit.preview?.blocked ? 'red' : 'yellow'}>{issueCount}</Badge>;

  const body = () => {
    if (bench) {
      return <BenchPage path={base.project.path} toolkit={toolkit} onStep={(name) => goTo(STEPS.indexOf(name))} />;
    }
    if (versions) return <VersionsView id={id} disabled={busy} onSave={(note) => saveVersion('manual', note)} onOpen={openVersion} />;
    switch (step) {
      case 1: return <ScanStep scan={state.scan} spec={base} onChange={setBase} />;
      case 2: return <MapStep projectId={id} spec={base} onChange={setBase} map={codeMap} onMap={setCodeMap} answers={answers} onAnswers={setAnswers} />;
      case 3: return <TeamStep spec={base} onChange={setBase} />;
      case 4: return <QuestionsStep questions={toolkit.questions} answers={answers} onChange={setAnswers} />;
      case 5: return <PlanStep toolkit={toolkit} spec={base} onSpec={setBase} overrides={overrides} onOverrides={setOverrides} beforeReplace={() => keepFirst('before-reset')} />;
      case 6: return <PreviewStep preview={toolkit.preview} edits={overrides.fileEdits} onEdits={(fileEdits) => setOverrides((o) => ({ ...o, fileEdits }))} />;
      default: return <ExportStep projectId={id} toolkit={toolkit} onSaveVersion={() => saveVersion('export')} />;
    }
  };

  return (
    <Shell
      badge={(
        <>
          <Badge variant="default" size="lg" radius="xl" tt="none" className="project-badge">{base.project.name}</Badge>
          {toolkit.loading && <Loader size="xs" />}
        </>
      )}
      tabs={(
        <>
          {SECTIONS.map((s) => (
            <button
              key={s.label}
              type="button"
              className="header-tab"
              disabled={rescanning}
              aria-current={wizard && s === section ? 'page' : undefined}
              onClick={() => goTo(s.steps.find((i) => shownSteps.includes(i)) ?? s.steps[0])}
            >
              {s.label}
              {s.label === 'Export' && issueBadge}
            </button>
          ))}
          <button type="button" className="header-tab" disabled={rescanning} aria-current={versions ? 'page' : undefined} onClick={() => go(`#/p/${id}/versions`)}>
            Versions
          </button>
          <button type="button" className="header-tab" disabled={rescanning} aria-current={bench ? 'page' : undefined} onClick={goBench}>
            Benchmark
          </button>
        </>
      )}
      actions={(
        <>
          {toolkit.preview && (
            <Badge variant="light" color="orange" size="lg" radius="xl" tt="none">
              ~{toolkit.preview.estimates.total.toLocaleString()} tokens
            </Badge>
          )}
          {!autoSave && (
            <Button size="xs" variant="default" disabled={!save.dirty} onClick={() => void save.flush()}>
              {save.dirty ? 'Save draft' : 'Saved'}
            </Button>
          )}
          <Button size="xs" onClick={rescan} loading={rescanning}>Rescan</Button>
        </>
      )}
    >
      <Stack
        maw={1200}
        mx="auto"
        gap="md"
        key={view === null || wizard ? step : view}
        className="page-enter"
        ref={(el: HTMLDivElement | null) => { el?.toggleAttribute('inert', rescanning); }} // no edits while scanning
      >
        {wizard && section.steps.filter((i) => shownSteps.includes(i)).length > 1 && (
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
        {notice && <Alert color="blue">{notice}</Alert>}
        {actionError && <Alert color="red" title="Nothing was changed">{actionError}</Alert>}
        {project.status === 'changed' && (
          <Alert color="orange" title="The project has changed since it was scanned">
            <Group justify="space-between">
              <Text size="sm">Rescan to pick up the changes. Your answers and edits are kept.</Text>
              <Button size="xs" onClick={rescan} loading={rescanning}>Rescan</Button>
            </Group>
          </Alert>
        )}
        {project.status === 'missing' && (
          <Alert color="red" title="The project folder cannot be found">
            {project.path}. Your work is kept: point the project at its new folder from the project list.
          </Alert>
        )}
        {rescanError && <Alert color="red" title="Rescan failed">{rescanError}</Alert>}
        {save.error && (
          <Alert color="red" title="Your latest changes are not saved">
            <Group justify="space-between">
              <Text size="sm">{save.error.message}</Text>
              <Button size="xs" variant="default" onClick={save.error.status === 409 ? onReload : () => void save.flush()}>
                {save.error.status === 409 ? 'Reload' : 'Try again'}
              </Button>
            </Group>
          </Alert>
        )}
        {wizard && toolkit.error && <Alert color="red" title="The toolkit could not be built">{toolkit.error}</Alert>}
        {body()}
        {wizard && (
          <Group justify="space-between">
            {before !== undefined
              ? <Button variant="default" leftSection={<ArrowLeftIcon />} onClick={() => goTo(before)}>Back</Button>
              : <Button variant="default" leftSection={<ArrowLeftIcon />} onClick={() => go('#/')}>Projects</Button>}
            <Group>
              {edited && <Button variant="subtle" color="gray" disabled={busy} onClick={startOver}>Start over</Button>}
              {STEPS[step] === 'Preview' && (
                <Button variant="outline" color="cyan" leftSection={<GaugeIcon />} onClick={goBench}>Run benchmark (optional)</Button>
              )}
              {after !== undefined && <Button rightSection={<ArrowRightIcon />} onClick={() => goTo(after)}>Next: {STEPS[after]}</Button>}
            </Group>
          </Group>
        )}
        <Text size="xs" c="dimmed" ta="center" mt="md">
          <LockIcon />{' '}
          {bench ? 'Writes only to .tailorkit/benchmark in your project. A run calls the Claude API.' : 'Runs on this machine only. Your project is read, never written.'}
        </Text>
      </Stack>
    </Shell>
  );
}
