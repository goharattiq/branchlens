import { useMemo, useState } from 'react';
import { BUILTIN_CHECKS, compilePattern, DEFAULT_PREFLIGHT, type CustomCheck, type PreflightConfig, type Severity } from '../lib/preflight';
import { storage } from '../lib/storage';
import { Icon } from '../ui/Icon';
import { tip } from '../ui/Tooltip';
import { Section, Segmented, SeverityPill, Switch } from './controls';
import { errorMessage } from './errorMessage';
import { useStored } from './useStored';

const SEVERITIES: ReadonlyArray<{ value: Severity; label: string }> = [
  { value: 'error', label: 'Error' },
  { value: 'warning', label: 'Warning' },
  { value: 'info', label: 'Note' },
];

/** An example line per built-in check, shown under its description. */
const EXAMPLES: Record<string, string> = {
  'conflict-marker': '<<<<<<< HEAD',
  secret: 'const apiKey = "sk_live_51Hx…"',
  'focused-test': "it.only('saves the draft', …)",
  debugger: 'debugger;',
  console: "console.log('here', user)",
  'skipped-test': "describe.skip('legacy', …)",
  todo: '// TODO: handle the empty list',
  'trailing-space': 'return value;··',
};

let seq = 0;
const newId = () => `custom-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** Where a sample line matches, for the "Try it" box. */
function Matched({ text, re }: { text: string; re: RegExp }) {
  const m = re.exec(text);
  if (!m) return <span className="muted">No match</span>;
  const end = m.index + Math.max(1, m[0].length);
  return (
    <code className="try-result">
      {text.slice(0, m.index)}<mark className="diff-flag">{text.slice(m.index, end)}</mark>{text.slice(end)}
    </code>
  );
}

export function PreflightSection() {
  const stored = useStored('preflight');
  const cfg: PreflightConfig = stored.value ?? DEFAULT_PREFLIGHT;
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [pattern, setPattern] = useState('');
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [severity, setSeverity] = useState<Severity>('warning');
  const [sample, setSample] = useState('');
  const compiled = useMemo(() => (pattern ? compilePattern(pattern, ignoreCase) : null), [pattern, ignoreCase]);

  /** Read-modify-write, so a change made in another tab is never lost. */
  const save = async (fn: (c: PreflightConfig) => PreflightConfig) => {
    setError(null);
    try {
      const next = fn(await storage.get('preflight'));
      await storage.set('preflight', next);
      stored.setValue(next);
      return true;
    } catch (e) {
      setError(`Couldn't save: ${errorMessage(e)}`);
      return false;
    }
  };

  const toggle = (id: string, on: boolean) => void save((c) => ({
    ...c, disabled: on ? c.disabled.filter((d) => d !== id) : [...new Set([...c.disabled, id])],
  }));

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!(compiled instanceof RegExp)) return;
    const check: CustomCheck = { id: newId(), label: label.trim() || 'Custom check', pattern, ignoreCase, severity };
    if (await save((c) => ({ ...c, custom: [...c.custom, check] }))) {
      setLabel(''); setPattern(''); setIgnoreCase(false); setSample('');
    }
  };

  const on = BUILTIN_CHECKS.length - cfg.disabled.filter((d) => BUILTIN_CHECKS.some((b) => b.id === d)).length + cfg.custom.length;

  return (
    <Section
      id="preflight" icon="shieldCheck" title="Pre-flight checks"
      description="What the Pre-flight view looks for in the lines your branch adds. Errors are things a reviewer would block on; notes are reminders."
      aside={<span className="section-count">{on} on</span>}
    >
      <ul className="options-list check-list">
        {BUILTIN_CHECKS.map((c) => (
          <li key={c.id} className="check-row">
            <Switch
              checked={!cfg.disabled.includes(c.id)} onChange={(v) => toggle(c.id, v)} disabled={stored.value === undefined}
              label={<>{c.label} <SeverityPill severity={c.severity} /></>}
              hint={<>{c.description} <code className="check-example">{EXAMPLES[c.id]}</code></>}
            />
          </li>
        ))}
      </ul>

      <h3 className="options-subhead">Your own checks</h3>
      {cfg.custom.length === 0 ? (
        <p className="muted">
          Add a pattern for anything your team keeps catching in review, e.g. <code>\bFIXME\(</code>,{' '}
          <code>localhost:\d+</code> or <code>@ts-ignore</code>.
        </p>
      ) : (
        <ul className="options-list">
          {cfg.custom.map((c) => (
            <li key={c.id} className="options-row">
              <SeverityPill severity={c.severity} />
              <span className="options-repo-name">{c.label}</span>
              <code className="options-grow custom-pattern">/{c.pattern}/{c.ignoreCase ? 'i' : ''}</code>
              <button
                type="button" aria-label={`Delete ${c.label}`}
                {...tip('Delete', { dir: 'w', className: 'icon-only icon-danger' })}
                onClick={() => void save((x) => ({ ...x, custom: x.custom.filter((y) => y.id !== c.id) }))}
              ><Icon name="trash" size={14} /></button>
            </li>
          ))}
        </ul>
      )}

      <form className="check-form" onSubmit={(e) => void add(e)} aria-label="Add a check">
        <div className="check-form-grid">
          <label className="form-field">
            <span>Name</span>
            <input type="text" className="text-input" placeholder="Hard-coded localhost" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label className="form-field">
            <span>Pattern (regular expression)</span>
            <input
              type="text" className="text-input mono" placeholder="localhost:\d+" value={pattern} spellCheck={false}
              aria-invalid={compiled !== null && !(compiled instanceof RegExp)} onChange={(e) => setPattern(e.target.value)}
            />
          </label>
        </div>
        <div className="check-form-row">
          <Segmented<Severity> label="Severity" value={severity} options={SEVERITIES} onChange={setSeverity} />
          <label className="inline-check">
            <input type="checkbox" checked={ignoreCase} onChange={(e) => setIgnoreCase(e.target.checked)} />Ignore case
          </label>
          <span className="header-spacer" />
          <button type="submit" className="button primary" disabled={!(compiled instanceof RegExp)}>
            <Icon name="plus" />Add check
          </button>
        </div>
        {compiled !== null && !(compiled instanceof RegExp) && <p role="alert" className="field-error">{compiled.error}</p>}
        {compiled instanceof RegExp && (
          <div className="try-it">
            <input
              type="text" className="text-input mono" aria-label="Try a line" placeholder="Try a line of code…"
              value={sample} onChange={(e) => setSample(e.target.value)}
            />
            {sample && <Matched text={sample} re={compiled} />}
          </div>
        )}
      </form>
      {(error ?? stored.error) && <p role="alert" className="notice notice-error">{error ?? stored.error}</p>}
    </Section>
  );
}
