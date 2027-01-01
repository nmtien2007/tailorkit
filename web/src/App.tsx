import { Home } from './home/Home';
import { SettingsPage } from './pages/SettingsPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { SettingsProvider } from './settings';
import { ProjectPage } from './project/ProjectPage';
import { useRoute } from './route';

export function App() {
  const [route, go] = useRoute();
  const screen = () => {
    if (route.id !== null) return <ProjectPage key={route.id} id={route.id} view={route.view} go={go} />;
    if (route.page === 'templates') return <TemplatesPage go={go} />;
    if (route.page === 'settings') return <SettingsPage go={go} />;
    return <Home go={go} />;
  };
  return <SettingsProvider>{screen()}</SettingsProvider>;
}
