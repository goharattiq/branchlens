import { ReposSection } from './ReposSection';
import { RootsSection } from './RootsSection';
import { RulesSection } from './RulesSection';
import { useRepos } from './useRepos';

export function Options() {
  const { repos, scanning, scanError, rescan } = useRepos();
  return (
    <div className="options">
      <h1>Local Branch Review settings</h1>
      <RootsSection scanning={scanning} scanError={scanError} onRescan={rescan} />
      <ReposSection repos={repos} scanning={scanning} />
      <RulesSection repos={repos} />
    </div>
  );
}
