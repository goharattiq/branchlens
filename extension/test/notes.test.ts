import { describe, expect, it } from 'vitest';
import { notesKey, notesToMarkdown, sortNotes, type Note } from '../src/lib/notes';

const note = (over: Partial<Note>): Note => ({
  id: 'x', path: 'a.ts', side: 'new', line: 1, text: 't', quote: '', createdAt: 0, ...over,
});

describe('notes', () => {
  it('keys notes by comparison', () => {
    expect(notesKey('/r/.git', 'main', 'feat')).not.toBe(notesKey('/r/.git', 'main', 'other'));
  });

  it('sorts by file, line, then base side before compare side', () => {
    const sorted = sortNotes([
      note({ id: '3', path: 'b.ts', line: 1 }),
      note({ id: '2', path: 'a.ts', line: 9 }),
      note({ id: '1n', path: 'a.ts', line: 2, side: 'new' }),
      note({ id: '1o', path: 'a.ts', line: 2, side: 'old' }),
    ]);
    expect(sorted.map((n) => n.id)).toEqual(['1o', '1n', '2', '3']);
  });

  it('exports a Markdown checklist grouped by file, quoting each line', () => {
    const md = notesToMarkdown([
      note({ path: 'src/b.ts', line: 4, text: 'Rename this', quote: '  const x = 1;' }),
      note({ path: 'src/a.ts', line: 10, side: 'old', text: 'Was this\nneeded?', quote: 'old `code`' }),
    ], 'Review notes: feat → main');
    expect(md).toBe([
      '## Review notes: feat → main',
      '',
      '### `src/a.ts`',
      '',
      '- [ ] **L10 (base)** Was this',
      '  needed?',
      '  `old ˋcodeˋ`',
      '',
      '### `src/b.ts`',
      '',
      '- [ ] **L4** Rename this',
      '  `const x = 1;`',
      '',
    ].join('\n'));
  });
});
