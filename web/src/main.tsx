import '@mantine/core/styles.css';
import '@xyflow/react/dist/style.css';
import './styles.css';

import { MantineProvider, createTheme } from '@mantine/core';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';

// Navy and violet, dark-first. Sans for the interface, mono only for code. System fonts: nothing is downloaded.
const SANS = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const theme = createTheme({
  primaryColor: 'brand',
  primaryShade: { light: 6, dark: 7 },
  defaultRadius: 'md',
  fontFamily: SANS,
  fontFamilyMonospace: MONO,
  headings: { fontFamily: SANS, fontWeight: '700' },
  colors: {
    brand: ['#f1efff', '#e0dcff', '#c2b9ff', '#a294ff', '#8a79fb', '#7b66f8', '#6d55f2', '#5f46e0', '#503ac4', '#4230a6'],
    // text 0-3, border 4, hover 5, panel 6, canvas 7
    dark: ['#e6e9f5', '#c3c9de', '#949dba', '#646e8c', '#283150', '#1c2338', '#131929', '#0c101f', '#090d19', '#060913'],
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
