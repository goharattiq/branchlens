import { useState } from 'react';
import type { Repo } from '../../../shared/types';
import { DIFF_MODES } from '../lib/diffMode';
import { EDITORS, editorUrl, TEMPLATE_EXAMPLES, templateProblem } from '../lib/editor';
import { matchRepo } from '../lib/ghMatch';
import { comparisonLabel, parseGitHubUrl } from '../lib/github';
import { CODE_SIZES, usePrefs } from '../lib/prefs';
import { SHORTCUTS } from '../review/ShortcutHelp';
import { Icon } from '../ui/Icon';
import { ThemeToggle } from '../ui/ThemeToggle';
import { Field, Section, Segmented, Switch } from './controls';

/** Opens an extension page in a new tab (the settings page stays where it is). */
function openTab(path: string): void {
  const url = chrome.runtime.getURL(path);
  if (chrome.tabs?.create) void chrome.tabs.create({ url });
  else window.open(url, '_blank');
}

export function ReviewDefaultsSection() {
  const { prefs, update } = usePrefs();
  return (
    <Section
      id="review" icon="fileCode" title="Review defaults"
      description="How the Files changed tab opens. The toolbar changes the same settings, so this is also where they're remembered."
    >
      <Field label="View" hint="Unified and Split show the diff; Pre-flight shows only what the checks flag.">
        <Segmented
          label="Default view" value={prefs.diffMode} onChange={(v) => update({ diffMode: v })}
          options={DIFF_MODES.map((m) => ({ value: m.id, label: m.label, icon: m.icon }))}
        />
      </Field>
      <div className="switch-list">
        <Switch
          checked={prefs.ignoreWhitespace} onChange={(v) => update({ ignoreWhitespace: v })}
          label="Hide whitespace changes" hint="Like git diff -w. Files that only changed whitespace show as such."
        />
        <Switch checked={prefs.wrap} onChange={(v) => update({ wrap: v })} label="Wrap long lines" hint="Off: long lines scroll sideways instead." />
        <Switch checked={prefs.showTree} onChange={(v) => update({ showTree: v })} label="Show the file tree" hint="Toggle any time with t." />
        <Switch checked={prefs.hideViewed} onChange={(v) => update({ hideViewed: v })} label="Hide viewed files" hint="Viewed files leave the tree and the list until they change again." />
      </div>
    </Section>
  );
}

const SAMPLE_PATH = '/Users/you/projects/app';

export function EditorSection() {
  const { prefs, update } = usePrefs();
  const [draft, setDraft] = useState<string | null>(null);
  const template = draft ?? prefs.editorTemplate;
  const problem = prefs.editor === 'custom' ? templateProblem(template) : null;
  const preview = editorUrl(prefs.editor, SAMPLE_PATH, 'src/app.ts', 42, template);
  const commit = () => { if (draft !== null) { update({ editorTemplate: draft.trim() }); setDraft(null); } };

  return (
    <Section
      id="editor" icon="linkExternal" title="Open in editor"
      description="Files open from the branch's own worktree when it has one, otherwise from the repo's working copy, at the line you picked."
    >
      <Field label="Editor">
        <Segmented
          label="Editor" value={prefs.editor} onChange={(v) => update({ editor: v })}
          options={EDITORS.map((e) => ({ value: e.id, label: e.label }))}
        />
      </Field>
      {prefs.editor === 'custom' && (
        <div className="template-box">
          <label className="form-field">
            <span>URL template — <code>{'{path}'}</code> is the absolute file path, <code>{'{line}'}</code> the line</span>
            <input
              type="text" className="text-input mono" aria-label="URL template" spellCheck={false}
              placeholder="idea://open?file={path}&line={line}" value={template}
              aria-invalid={!!problem} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
              onKeyDown={(e) => { if (e.key === 'Enter') commit(); }}
            />
          </label>
          {problem && template && <p role="alert" className="field-error">{problem}</p>}
          <div className="template-examples">
            <span className="muted">Start from:</span>
            {TEMPLATE_EXAMPLES.map((x) => (
              <button
                key={x.label} type="button" className="button button-small"
                onClick={() => { setDraft(null); update({ editorTemplate: x.template }); }}
              >{x.label}</button>
            ))}
          </div>
        </div>
      )}
      {preview && (
        <p className="template-preview muted">
          Example link: <code>{preview}</code>
        </p>
      )}
      {prefs.editor === 'none' && <p className="muted">The open-in-editor buttons are hidden.</p>}
    </Section>
  );
}

export function GitHubSection({ repos }: { repos: Repo[] }) {
  const { prefs, update } = usePrefs();
  const [link, setLink] = useState('');
  const parsed = link.trim() ? parseGitHubUrl(link.trim()) : null;
  const match = parsed ? matchRepo(repos, parsed.slug) : null;

  const open = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsed) return;
    const q = new URLSearchParams({ tab: 'files', gh: parsed.slug });
    if (parsed.base) q.set('ghBase', parsed.base);
    if (parsed.compare) q.set('ghCompare', parsed.compare);
    openTab(`review.html?${q}`);
  };

  return (
    <Section
      id="github" icon="branch" title="GitHub"
      description="BranchLens matches a GitHub repository to the local repo whose remote points at it, and GitHub branch names to your local branches."
    >
      <Switch
        checked={prefs.githubButton} onChange={(v) => update({ githubButton: v })}
        label="“Review locally” button on github.com"
        hint="Shown on compare and pull request pages. It reads only the page address and the branch names in its header."
      />
      <form className="github-open" onSubmit={open} aria-label="Open a GitHub link locally">
        <label className="form-field">
          <span>Open a compare or pull request link against your checkout</span>
          <span className="github-open-row">
            <input
              type="url" className="text-input mono options-grow" aria-label="GitHub link" spellCheck={false}
              placeholder="https://github.com/owner/repo/compare/main...feature" value={link} onChange={(e) => setLink(e.target.value)}
            />
            <button type="submit" className="button primary" disabled={!parsed}>Open locally</button>
          </span>
        </label>
        {link.trim() && (
          <p className="github-open-result" role="status">
            {!parsed ? <span className="field-error">Not a GitHub compare or pull request link.</span> : (
              <>
                <Icon name={match ? 'check' : 'alert'} className={match ? 'ok' : 'warn'} />
                <span>
                  <code>{parsed.slug}</code> · {comparisonLabel(parsed)} →{' '}
                  {match ? <><strong>{match.repo.displayName}</strong>{match.by === 'name' ? ' (by folder name)' : ''}</> : 'no local repo matches yet'}
                  {parsed.kind === 'pull' && <span className="muted"> · a PR link carries no branch names, so your usual branches open</span>}
                </span>
              </>
            )}
          </p>
        )}
      </form>
    </Section>
  );
}

export function AppearanceSection() {
  const { prefs, update } = usePrefs();
  return (
    <Section id="appearance" icon="sun" title="Appearance">
      <Field label="Theme" hint="System follows your macOS light or dark setting.">
        <ThemeToggle />
      </Field>
      <Field label="Code size" hint="Text size in diffs.">
        <Segmented
          label="Code size" value={prefs.codeSize} onChange={(v) => update({ codeSize: v })}
          options={CODE_SIZES.map((n) => ({ value: n, label: `${n}px` }))}
        />
      </Field>
      <div className="code-preview" style={{ fontSize: prefs.codeSize, lineHeight: `${prefs.codeSize + 8}px` }} aria-hidden="true">
        <div className="code-preview-row del"><span>12</span><span>- const total = items.length;</span></div>
        <div className="code-preview-row add"><span>12</span><span>+ const total = items.filter(Boolean).length;</span></div>
      </div>
    </Section>
  );
}

export function ShortcutsSection() {
  return (
    <Section id="shortcuts" icon="keyboard" title="Keyboard shortcuts" description="On the Files changed tab. Press ? there to see them any time.">
      <ul className="shortcut-grid">
        {SHORTCUTS.map(([key, label]) => (
          <li key={key}><kbd>{key}</kbd><span>{label}</span></li>
        ))}
      </ul>
    </Section>
  );
}

export { openTab };
