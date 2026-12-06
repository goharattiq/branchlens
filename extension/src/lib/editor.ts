import type { BranchList, Repo } from '../../../shared/types';
import type { Editor } from './storage';

export interface EditorOption {
  id: Editor;
  label: string;
  /** URL template; `{path}` is the absolute path (segments URL-encoded), `{line}` the line number. */
  template?: string;
}

export const EDITORS: ReadonlyArray<EditorOption> = [
  { id: 'vscode', label: 'VS Code', template: 'vscode://file{path}:{line}:1' },
  { id: 'cursor', label: 'Cursor', template: 'cursor://file{path}:{line}:1' },
  { id: 'windsurf', label: 'Windsurf', template: 'windsurf://file{path}:{line}:1' },
  { id: 'zed', label: 'Zed', template: 'zed://file{path}:{line}' },
  { id: 'custom', label: 'Custom' },
  { id: 'none', label: 'Off' },
];

/** Starting points for a custom template, shown in Settings. */
export const TEMPLATE_EXAMPLES: ReadonlyArray<{ label: string; template: string }> = [
  { label: 'JetBrains IDEs', template: 'idea://open?file={path}&line={line}' },
  { label: 'Sublime Text', template: 'subl://open?url=file://{path}&line={line}' },
  { label: 'MacVim', template: 'mvim://open?url=file://{path}&line={line}' },
];

export const editorLabel = (e: Editor) => EDITORS.find((x) => x.id === e)?.label ?? 'editor';

/** Schemes a custom template may never use: they would run code or load content in the page. */
const BLOCKED_SCHEMES = /^(javascript|data|vbscript|blob|chrome|chrome-extension|about|file):/i;

/** Why a custom template can't be used, or null when it's fine. */
export function templateProblem(template: string): string | null {
  const t = template.trim();
  if (!t) return 'Enter a URL.';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) return 'Start with the editor\'s URL scheme, e.g. idea://';
  if (BLOCKED_SCHEMES.test(t)) return 'That kind of URL can\'t open an editor.';
  if (!t.includes('{path}')) return 'Include {path} where the file path goes.';
  return null;
}

/**
 * The folder whose files are the compare branch: the worktree that has it checked out, else the
 * repo's main working tree (whose file may then be another version — the editor shows what is on disk).
 */
export function checkoutFor(repo: Repo, branches: BranchList | null, compare: string): string {
  const wt = branches?.branches.find((b) => b.name === compare)?.worktreePath;
  return wt ?? repo.path;
}

/**
 * A URL that opens `relPath` (inside `checkout`) at `line` in the chosen editor, or null when opening
 * is turned off or the custom template is unusable.
 */
export function editorUrl(editor: Editor, checkout: string, relPath: string, line = 1, customTemplate = ''): string | null {
  const template = usableTemplate(editor, customTemplate);
  if (!template) return null;
  return fill(template, `${checkout.replace(/\/+$/, '')}/${relPath}`, line);
}

/** The editor's URL template, or null when opening is off or the custom template is unusable. */
function usableTemplate(editor: Editor, customTemplate: string): string | null {
  const template = editor === 'custom' ? customTemplate.trim() : EDITORS.find((e) => e.id === editor)?.template;
  if (!template || (editor === 'custom' && templateProblem(template))) return null;
  return template;
}

function fill(template: string, absPath: string, line: number): string {
  const encoded = absPath.split('/').map(encodeURIComponent).join('/');
  return template.split('{path}').join(encoded).split('{line}').join(String(Math.max(1, line)));
}

/**
 * A URL that opens the folder `dir` in the chosen editor. The built-in editors take a folder as a bare
 * path, so their `:line:col` suffix is dropped; a custom template is filled as it is (line 1).
 */
export function editorFolderUrl(editor: Editor, dir: string, customTemplate = ''): string | null {
  const template = usableTemplate(editor, customTemplate);
  if (!template) return null;
  const bare = editor === 'custom' ? template : template.replace(/:\{line\}(:1)?$/, '');
  return fill(bare, dir.replace(/\/+$/, ''), 1);
}
