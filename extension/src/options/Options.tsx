import { Icon, Logo } from '../ui/Icon';
import { ThemeToggle } from '../ui/ThemeToggle';
import { ReposSection } from './ReposSection';
import { RootsSection } from './RootsSection';
import { RulesSection } from './RulesSection';
import { useRepos } from './useRepos';

export function Options() {
  const { repos, scanning, scanError, rescan } = useRepos();
  return (
    <div className="options">
      <header className="options-header">
        <Logo size={28} />
        <h1>BranchLens settings</h1>
      </header>
      <RootsSection scanning={scanning} scanError={scanError} onRescan={rescan} />
      <ReposSection repos={repos} scanning={scanning} />
      <RulesSection repos={repos} />
      <section className="options-section">
        <div className="options-section-header">
          <h2><Icon name="sun" />Appearance</h2>
          <p className="muted">System follows your macOS light or dark setting.</p>
        </div>
        <div className="options-section-body">
          <ThemeToggle />
        </div>
      </section>
    </div>
  );
}
