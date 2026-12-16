import '@mantine/core/styles.css';
import '@xyflow/react/dist/style.css';
import './styles.css';

import { MantineProvider, createTheme } from '@mantine/core';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';

// Archify "Evidence Console" look: dark-first, one mono family, colour only where it carries meaning.
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const theme = createTheme({
  primaryColor: 'cyan',
  defaultRadius: 'md',
  fontFamily: MONO,
  fontFamilyMonospace: MONO,
  headings: { fontFamily: MONO, fontWeight: '700' },
  colors: {
    // Archify slate ramp: dark[7] is the canvas (#020617), dark[6] the panels (#0F172A), dark[4] the borders (#1E293B).
    dark: ['#E2E8F0', '#CBD5E1', '#94A3B8', '#64748B', '#1E293B', '#172033', '#0F172A', '#020617', '#020617', '#020617'],
  },
  components: {
    Card: { defaultProps: { radius: 'lg', padding: 'lg' } },
    Button: { defaultProps: { radius: 'md' } },
    Alert: { defaultProps: { radius: 'md' } },
    Badge: { defaultProps: { radius: 'sm' } },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <App />
    </MantineProvider>
  </React.StrictMode>,
);
