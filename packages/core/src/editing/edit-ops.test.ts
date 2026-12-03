import { describe, expect, it } from 'vitest';
import { applyEdit, type InstanceRef, safeAssetIdentifier } from './edit-ops.ts';
import { sourceRevision } from './source-revision.ts';

describe('applyEdit / set-style', () => {
  // Every JSX opening tag in these synthetic sources sits at column 0;
  // the line numbers below are that tag's line (1-indexed).
  it('inserts a new style attribute when none exists', () => {
    const src = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: '#ef4444' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe(
      ['export default [() => (', "<h1 style={{ color: '#ef4444' }}>Hello</h1>", ')];', ''].join(
        '\n',
      ),
    );
  });

  it('updates an existing style key in place', () => {
    const src = ['export default [() => (', "<h1 style={{ color: 'red' }}>Hi</h1>", ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: '#00ff00' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ color: '#00ff00' }}");
  });

  it('adds a new key alongside existing keys', () => {
    const src = ['export default [() => (', "<h1 style={{ color: 'red' }}>Hi</h1>", ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'fontSize', value: '24px' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ color: 'red', fontSize: '24px' }}");
  });

  it('falls back to prevText for text style edits with a stale source location', () => {
    const src = [
      'export default [() => (',
      '<div>',
      '  <h1>',
      '    Claude',
      '    <br />',
      "    <em style={{ color: 'var(--osd-accent)' }}>Code.</em>",
      '  </h1>',
      '</div>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      { kind: 'set-style', key: 'fontSize', value: '24px', prevText: 'Claude\nCode.' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1 style={{ fontSize: '24px' }}>");
  });

  it('removes a key when value is null', () => {
    const src = [
      'export default [() => (',
      "<h1 style={{ color: 'red', fontSize: '24px' }}>Hi</h1>",
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'fontSize', value: null }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ color: 'red' }}");
    expect(r.source).not.toContain('fontSize');
  });

  it('removes the entire style attribute when the last property is cleared', () => {
    const src = ['export default [() => (', "<h1 style={{ color: 'red' }}>Hi</h1>", ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: null }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<h1>Hi</h1>');
    expect(r.source).not.toContain('style');
  });

  it('preserves variable-valued properties when editing other keys', () => {
    const src = [
      'export default [() => (',
      '<h1 style={{ fontSize: someVar, color: "red" }}>Hi</h1>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'blue' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ fontSize: someVar, color: 'blue' }}");
  });

  it('preserves dynamic style expressions when adding an override', () => {
    const src = ['export default [() => (', '<h1 style={someStyle}>Hi</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'red' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ ...(someStyle), color: 'red' }}");
  });

  it('adds style keys after spreads so they override spread values', () => {
    const src = ['export default [() => (', '<h1 style={{ ...base }}>Hi</h1>', ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'red' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ ...base, color: 'red' }}");
  });

  it('updates explicit style keys while preserving spreads', () => {
    const src = [
      'export default [() => (',
      "<h1 style={{ ...base, color: 'red' }}>Hi</h1>",
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'blue' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ ...base, color: 'blue' }}");
  });

  it('removes explicit style keys while still overriding spread values', () => {
    const src = [
      'export default [() => (',
      "<h1 style={{ ...base, color: 'red' }}>Hi</h1>",
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: null }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('style={{ ...base, color: undefined }}');
  });

  it('places new style attributes after prop spreads', () => {
    const src = ['export default [() => (', '<h1 {...props}>Hi</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'red' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1 {...props} style={{ color: 'red' }}>Hi</h1>");
  });

  it('moves existing style attributes after later prop spreads', () => {
    const src = [
      'export default [() => (',
      "<h1 style={{ fontSize: '24px' }} {...props}>Hi</h1>",
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'color', value: 'red' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1 {...props} style={{ fontSize: '24px', color: 'red' }}>Hi</h1>");
  });

  it('escapes special characters in style values', () => {
    const src = ['export default [() => (', '<h1>Hi</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-style', key: 'fontFamily', value: "Pacifico's" }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("fontFamily: 'Pacifico\\'s'");
  });
});

describe('applyEdit / set-text', () => {
  it('replaces a JSXText child', () => {
    const src = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<h1>Goodbye</h1>');
  });

  it('replaces a string-literal expression child', () => {
    const src = ['export default [() => (', "<h1>{'Hello'}</h1>", ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1>{'Goodbye'}</h1>");
  });

  it('emits an expression container when value contains JSX-unsafe chars', () => {
    const src = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: '1 < 2 > 0' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1>{'1 < 2 > 0'}</h1>");
  });

  it('preserves inserted line breaks as JSX breaks', () => {
    const src = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [
      { kind: 'set-text', value: 'Hello\nworld', prevText: 'Hello' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<h1>Hello<br />world</h1>');
  });

  it('descends through wrapper elements to find the text leaf', () => {
    const src = ['export default [() => (', '<div><span>Hello</span></div>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<div><span>Goodbye</span></div>');
  });

  it('disambiguates between sibling text leaves via prevText', () => {
    const src = ['export default [() => (', '<h1>Hello <span>world</span></h1>', ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'planet', prevText: 'world' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<h1>Hello <span>planet</span></h1>');
  });

  it('falls back to prevText for multiline content edits with a stale source location', () => {
    const src = [
      'const fill = {',
      "  color: 'var(--osd-text)',",
      '};',
      'export default [() => (',
      '<section style={fill}>',
      '<p>Alpha<br />Beta</p>',
      '</section>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [
      { kind: 'set-text', value: 'Alpha\nBeta\nGamma', prevText: 'Alpha\nBeta' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<p>Alpha<br />Beta<br />Gamma</p>');
  });

  it('applies selected text style to an existing inline leaf', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Not autocomplete.',
      '  <br />',
      "  An <em style={{ color: 'var(--osd-accent)' }}>agent</em> that does the work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const prevText = 'Not autocomplete.\nAn agent that does the work.';
    const start = prevText.indexOf('agent');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'agent'.length,
        key: 'color',
        value: '#bb7025',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<em style={{ color: '#bb7025' }}>agent</em>");
  });

  it('does not style sibling content when a selected leaf has mixed parent content', () => {
    const src = [
      'export default [() => (',
      '<h1><span>Hello <strong>world</strong></span></h1>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'Hello'.length,
        key: 'color',
        value: '#bb7025',
        prevText: 'Hello world',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain(
      "<span><span style={{ color: '#bb7025' }}>Hello</span> <strong>world</strong></span>",
    );
    expect(r.source).not.toContain("<span style={{ color: '#bb7025' }}>Hello <strong>world");
  });

  it('applies selected text style across inline and plain text leaves', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Not autocomplete.',
      '  <br />',
      "  An <em style={{ color: 'var(--osd-accent)' }}>agent</em> that does the work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const prevText = 'Not autocomplete.\nAn agent that does the work.';
    const start = prevText.indexOf('agent');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'agent that'.length,
        key: 'color',
        value: '#bb7025',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<em style={{ color: '#bb7025' }}>agent</em>");
    expect(r.source).toContain("<span style={{ color: '#bb7025' }}>{' that'}</span> does");
  });

  it('applies selected text style inside folded JSX text', () => {
    const src = [
      'export default [() => (',
      '<p>',
      '  Claude Code reads your codebase, plans, edits files, runs commands, checks the result, and',
      '  iterates — keeping you in the loop on the decisions that matter.',
      '</p>',
      ')];',
      '',
    ].join('\n');
    const prevText =
      'Claude Code reads your codebase, plans, edits files, runs commands, checks the result, and iterates — keeping you in the loop on the decisions that matter.';
    const start = prevText.indexOf('iterates');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'iterates'.length,
        key: 'fontWeight',
        value: '700',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontWeight: '700' }}>iterates</span>");
  });

  it('updates selected text style after a plain text leaf has been wrapped', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Not autocomplete.',
      '  <br />',
      "  An <em style={{ color: '#bb7025' }}>agent</em><span style={{ color: '#bb7025' }}>{' that'}</span> does the work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const prevText = 'Not autocomplete.\nAn agent that does the work.';
    const start = prevText.indexOf('agent');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'agent that'.length,
        key: 'color',
        value: '#111111',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<em style={{ color: '#111111' }}>agent</em>");
    expect(r.source).toContain("<span style={{ color: '#111111' }}>{' that'}</span> does");
  });

  it('removes selected text style from a fully selected inline leaf', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      "  <span style={{ fontWeight: '700' }}>agent</span> work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'agent'.length,
        key: 'fontWeight',
        value: null,
        prevText: 'agent work.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<span>agent</span> work.');
  });

  it('resets selected text style inside an inherited bold range', () => {
    const src = [
      'export default [() => (',
      "<h2 style={{ fontWeight: '700' }}>An agent that works.</h2>",
      ')];',
      '',
    ].join('\n');
    const prevText = 'An agent that works.';
    const start = prevText.indexOf('agent');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'agent'.length,
        key: 'fontWeight',
        value: null,
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontWeight: '400' }}>agent</span>");
  });

  it('falls back to prevText when a stale source location no longer points at JSX', () => {
    const src = [
      'export default [() => (',
      '<h1>',
      "  <span style={{ fontStyle: 'italic' }}>Claude</span>",
      '  <br />',
      "  <em style={{ color: 'var(--osd-accent)' }}>Code.</em>",
      '</h1>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 99, 0, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'Claude'.length,
        key: 'fontSize',
        value: '180px',
        prevText: 'Claude\nCode.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontStyle: 'italic', fontSize: '180px' }}>");
  });

  it('falls back to prevText for direct JSX text with a stale source location', () => {
    const src = [
      'export default [() => (',
      '<h1>',
      '  Claude',
      '  <br />',
      "  <em style={{ color: 'var(--osd-accent)' }}>Code.</em>",
      '</h1>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 99, 0, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'Claude'.length,
        key: 'fontSize',
        value: '180px',
        prevText: 'Claude\nCode.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontSize: '180px' }}>Claude</span>");
  });

  it('falls back to prevText when a stale location points at an outer JSX element', () => {
    const src = [
      'export default [() => (',
      '<div>',
      '  <h1>',
      '    Claude',
      '    <br />',
      "    <em style={{ color: 'var(--osd-accent)' }}>Code.</em>",
      '  </h1>',
      '</div>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'Claude'.length,
        key: 'fontSize',
        value: '180px',
        prevText: 'Claude\nCode.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontSize: '180px' }}>Claude</span>");
  });

  it('styles the whole element when selected map text is expression-backed', () => {
    const src = [
      'const items = [',
      "  { title: 'Read files' },",
      "  { title: 'Run tools' },",
      '];',
      'export default [() => (',
      '<div>',
      '  {items.map((item) => (',
      '    <div key={item.title}>',
      '      <div style={{ fontWeight: 400 }}>{item.title}</div>',
      '    </div>',
      '  ))}',
      '</div>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 9, 6, [
      {
        kind: 'set-text-range-style',
        start: 0,
        end: 'Run tools'.length,
        key: 'fontSize',
        value: '79px',
        prevText: 'Run tools',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("style={{ fontWeight: 400, fontSize: '79px' }}");
  });

  it('refuses to widen a partial range over expression-backed map text', () => {
    const src = [
      'const steps = [',
      "  { label: 'Read' },",
      "  { label: 'Plan' },",
      '];',
      'export default [() => (',
      '<div>',
      '  {steps.map((step) => (',
      '    <div key={step.label} style={{ fontWeight: 400 }}>{step.label}</div>',
      '  ))}',
      '</div>',
      ')];',
      '',
    ].join('\n');
    const styleRange = (start: number, end: number) =>
      applyEdit(src, 8, 4, [
        {
          kind: 'set-text-range-style',
          start,
          end,
          key: 'fontSize',
          value: '81px',
          prevText: 'Plan',
        },
      ]);
    const partial = styleRange(1, 3);
    expect(partial.ok).toBe(false);
    if (!partial.ok) expect(partial.error).toMatch(/style the whole element/);
    const whole = styleRange(0, 4);
    if (!whole.ok) throw new Error(`expected ok, got ${whole.error}`);
    expect(whole.source).toContain("style={{ fontWeight: 400, fontSize: '81px' }}");
  });

  it('edits rich text content without flattening inline style', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Not autocomplete.',
      '  <br />',
      "  An <em style={{ color: 'var(--osd-accent)' }}>agent</em> that does the work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text',
        value: 'Not autocomplete.\nAn agent that does the real work.',
        prevText: 'Not autocomplete.\nAn agent that does the work.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<em style={{ color: 'var(--osd-accent)' }}>agent</em>");
    expect(r.source).toContain('that does the real work.');
    expect(r.source).toContain('<br />');
  });

  it('edits rich text line breaks as newlines', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Not autocomplete.',
      '  <br />',
      "  An <em style={{ color: 'var(--osd-accent)' }}>agent</em> that does the work.",
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text',
        value: 'Not autocomplete. An agent that does the work.',
        prevText: 'Not autocomplete.\nAn agent that does the work.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).not.toContain('<br />');
    expect(r.source).toContain("{' '}");
    expect(r.source).toContain("<em style={{ color: 'var(--osd-accent)' }}>agent</em>");
  });

  it('matches visible rich text when a string literal has whitespace before a line break', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      "  an <span>agent <span>harness</span></span> is{' '}",
      '  <span>',
      '    {\'"everything \'}<br />in an AI agent except the model itself."',
      '  </span>',
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const prevText = 'an agent harness is "everything\nin an AI agent except the model itself."';
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text',
        value: 'an agent harness is "everything\nin a coding agent except the model itself."',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('in a coding agent except the model itself.');
    expect(r.source).toContain('<br />');
  });

  it('matches rich text content after line break positions changed in a pending edit', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      '  Permissions, t<br />hen hooks.',
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text',
        value: 'Permissions, t\nhen hooks!',
        prevText: 'Permissions, then hooks.',
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('hen hooks!');
    expect(r.source).toContain('<br />');
  });

  it('styles visible rich text when a string literal has whitespace before a line break', () => {
    const src = [
      'export default [() => (',
      '<h2>',
      "  an <span>agent <span>harness</span></span> is{' '}",
      '  <span>',
      '    {\'"everything \'}<br />in an AI agent except the model itself."',
      '  </span>',
      '</h2>',
      ')];',
      '',
    ].join('\n');
    const prevText = 'an agent harness is "everything\nin an AI agent except the model itself."';
    const start = prevText.indexOf('in an AI');
    const r = applyEdit(src, 2, 0, [
      {
        kind: 'set-text-range-style',
        start,
        end: start + 'in an AI'.length,
        key: 'fontWeight',
        value: '700',
        prevText,
      },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<span style={{ fontWeight: '700' }}>in an AI</span>");
  });

  it('bails when prevText is missing for an ambiguous element', () => {
    const src = ['export default [() => (', '<h1>Hello <span>world</span></h1>', ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/multiple text candidates/);
  });

  it('bails when prevText matches no candidate', () => {
    const src = ['export default [() => (', '<h1>Hello <span>world</span></h1>', ')];', ''].join(
      '\n',
    );
    const r = applyEdit(src, 2, 0, [
      { kind: 'set-text', value: 'Goodbye', prevText: 'nothing-like-this' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/no text candidate matches/);
  });

  it('bails when prevText matches multiple identical candidates', () => {
    const src = ['export default [() => (', '<h1>X<span>X</span></h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Y', prevText: 'X' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/cannot disambiguate/);
  });

  it('edits the JSXText child of a component invocation', () => {
    const src = ['export default [() => (', '<Title>Hello</Title>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<Title>Goodbye</Title>');
  });

  it('bails when element child is a dynamic expression', () => {
    const src = ['export default [() => (', '<h1>{name}</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
  });

  it('bails when a self-closing element has no editable text', () => {
    const src = ['export default [() => (', '<MyComp title="x" />', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [{ kind: 'set-text', value: 'Goodbye' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/no editable text/);
  });

  it('falls through to call sites when the element is a {children} slot', () => {
    // The host `<div>` at line 2 only renders `{children}`; the actual
    // text lives at the unique call site below.
    const src = [
      'const Eyebrow = ({ children }) => (',
      '  <div>{children}</div>',
      ');',
      'export default [() => (',
      '  <Eyebrow>Hello</Eyebrow>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'Goodbye', prevText: 'Hello' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<Eyebrow>Goodbye</Eyebrow>');
    expect(r.source).toContain('<div>{children}</div>');
  });

  it('disambiguates between sibling call sites of a children-slot component', () => {
    const src = [
      'const Eyebrow = ({ children }) => (',
      '  <div>{children}</div>',
      ');',
      'export default [() => (',
      '  <section>',
      '    <Eyebrow>One</Eyebrow>',
      '    <Eyebrow>Two</Eyebrow>',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'Second', prevText: 'Two' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<Eyebrow>One</Eyebrow>');
    expect(r.source).toContain('<Eyebrow>Second</Eyebrow>');
  });

  it('bails on a children-slot element when prevText is missing and call sites differ', () => {
    const src = [
      'const Eyebrow = ({ children }) => (',
      '  <div>{children}</div>',
      ');',
      'export default [() => (',
      '  <section>',
      '    <Eyebrow>One</Eyebrow>',
      '    <Eyebrow>Two</Eyebrow>',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'X' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/multiple text candidates/);
  });

  it('routes a prop pass-through edit to the matching call site', () => {
    // `<h2>{title}</h2>` has no editable text of its own — find the
    // `title="..."` literal at the (only) call site and rewrite it.
    const src = [
      'const Card = ({ title }: { title: string }) => (',
      '  <h2>{title}</h2>',
      ');',
      'export default [() => (',
      '  <Card title="Hello" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'Goodbye', prevText: 'Hello' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<Card title="Goodbye" />');
    expect(r.source).toContain('<h2>{title}</h2>');
  });

  it('disambiguates among sibling call sites of a reused prop component', () => {
    const src = [
      'const Card = ({ title }: { title: string }) => (',
      '  <h2>{title}</h2>',
      ');',
      'export default [() => (',
      '  <section>',
      '    <Card title="First" />',
      '    <Card title="Second" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'Edited', prevText: 'Second' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<Card title="First" />');
    expect(r.source).toContain('<Card title="Edited" />');
  });

  it('escapes a prop value that needs an expression container', () => {
    const src = [
      'const Card = ({ label }: { label: string }) => (',
      '  <h2>{label}</h2>',
      ');',
      'export default [() => (',
      '  <Card label="plain" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [
      { kind: 'set-text', value: 'with "quotes"', prevText: 'plain' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain(`<Card label={'with "quotes"'} />`);
  });

  it('bails on a prop pass-through when the prop is not destructured', () => {
    const src = [
      'const Card = (props) => (',
      '  <h2>{title}</h2>',
      ');',
      'export default [() => (',
      '  <Card title="Hello" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 2, 2, [{ kind: 'set-text', value: 'X', prevText: 'Hello' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/no editable text/);
  });

  it('routes a `.map()` MemberExpression child to the matching array entry', () => {
    const src = [
      'const surfaces = [',
      "  { tag: 'CLI', label: 'Terminal' },",
      "  { tag: 'IDE', label: 'VS Code' },",
      '];',
      'export default [() => (',
      '  <>',
      '    {surfaces.map((s) => (',
      '      <div key={s.tag}>{s.label}</div>',
      '    ))}',
      '  </>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 8, 6, [{ kind: 'set-text', value: 'Shell', prevText: 'Terminal' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("label: 'Shell'");
    expect(r.source).toContain("label: 'VS Code'");
  });

  it('routes a `.map()` Identifier child (destructured) to the matching array entry', () => {
    const src = [
      'const items = [',
      "  { name: 'First' },",
      "  { name: 'Second' },",
      '];',
      'export default [() => (',
      '  <>',
      '    {items.map(({ name }) => (',
      '      <span key={name}>{name}</span>',
      '    ))}',
      '  </>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 8, 6, [{ kind: 'set-text', value: 'Edited', prevText: 'Second' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("name: 'First'");
    expect(r.source).toContain("name: 'Edited'");
  });

  it('handles an inline array literal in a `.map()` callee', () => {
    const src = [
      'export default [() => (',
      '  <>',
      "    {[{ word: 'a' }, { word: 'b' }].map((x) => (",
      '      <em key={x.word}>{x.word}</em>',
      '    ))}',
      '  </>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 4, 6, [{ kind: 'set-text', value: 'A!', prevText: 'a' }]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("word: 'A!'");
    expect(r.source).toContain("word: 'b'");
  });

  it('bails on a `.map()` child when the prop is not a literal', () => {
    const src = [
      'const greet = "hi";',
      'const items = [{ name: greet }];',
      'export default [() => (',
      '  <>',
      '    {items.map((x) => (',
      '      <span>{x.name}</span>',
      '    ))}',
      '  </>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 6, 6, [{ kind: 'set-text', value: 'X', prevText: 'hi' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/no editable text/);
  });

  it('bails on a prop pass-through when the call site uses a non-literal value', () => {
    const src = [
      'const heading = "Hello";',
      'const Card = ({ title }: { title: string }) => (',
      '  <h2>{title}</h2>',
      ');',
      'export default [() => (',
      '  <Card title={heading} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 2, [{ kind: 'set-text', value: 'X', prevText: 'Hello' }]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/no editable text/);
  });
});

describe('applyEdit / reused component text', () => {
  const at = (src: string, needle: string): [number, number] => {
    const offset = src.indexOf(needle);
    if (offset < 0) throw new Error(`Missing target: ${needle}`);
    const before = src.slice(0, offset);
    return [before.split('\n').length, offset - before.lastIndexOf('\n') - 1];
  };
  const loc = (src: string, needle: string) => at(src, needle).join(':');
  const editText = (
    src: string,
    needle: string,
    prevText: string,
    value: string,
    instance?: InstanceRef,
  ) => applyEdit(src, ...at(src, needle), [{ kind: 'set-text', value, prevText }], instance);
  const ok = (result: ReturnType<typeof applyEdit>) => {
    if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
    return result.source;
  };

  const steps = [
    'const Step = ({ n, title }: { n: number; title: string }) => (',
    '  <h3>',
    '    {n}. {title}',
    '  </h3>',
    ');',
    'export default [() => (',
    '  <section>',
    '    <Step n={1} title="Juliet" />',
    '    <Step n={2} title="Kilo" />',
    '  </section>',
    ')];',
    '',
  ].join('\n');

  it('writes a title beside fixed text to its own call site', () => {
    const out = ok(editText(steps, '<h3>', '2. Kilo', '2. Kilo edited'));
    expect(out).toContain('<Step n={2} title="Kilo edited" />');
    expect(out).toContain('<Step n={1} title="Juliet" />');
    expect(out).toContain('    {n}. {title}');
  });

  it('writes a title beside a decorated span to its own call site', () => {
    const src = [
      'const Card = ({ title }: { title: string }) => (',
      "  <h3><span style={{ color: 'red' }}>●</span> {title}</h3>",
      ');',
      'export default [() => (',
      '  <section>',
      '    <Card title="One" />',
      '    <Card title="Two" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const out = ok(editText(src, '<h3>', '● Two', '● Two!'));
    expect(out).toContain('<Card title="Two!" />');
    expect(out).toContain('<Card title="One" />');
    expect(out).toContain("<span style={{ color: 'red' }}>●</span> {title}</h3>");
  });

  it('splits an edit across two props and keeps a number a number', () => {
    const out = ok(editText(steps, '<h3>', '2. Kilo', '9. Kilo!'));
    expect(out).toContain('<Step n={9} title="Kilo!" />');
    expect(out).toContain('    {n}. {title}');
  });

  it('edits the fixed text of a component in the component', () => {
    const out = ok(editText(steps, '<h3>', '2. Kilo', '2: Kilo'));
    expect(out).toContain('{n}: {title}');
    expect(out).toContain('<Step n={2} title="Kilo" />');
  });

  it('refuses an edit that would drop fixed text along with a prop', () => {
    const r = editText(steps, '<h3>', '2. Kilo', 'Kilo');
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/shared by every copy/);
  });

  const mapped = [
    'const cards = [',
    "  { title: 'One', body: 'First' },",
    "  { title: 'Two', body: 'Second' },",
    '] as const;',
    'const Card = ({ title, body }: { title: string; body: string }) => (',
    '  <div>',
    '    <h3>{title}</h3>',
    '    <p>{body}</p>',
    '  </div>',
    ');',
    'export default [() => (',
    '  <section>',
    '    {cards.map((card) => (',
    '      <Card key={card.title} title={card.title} body={card.body} />',
    '    ))}',
    '  </section>',
    ')];',
    '',
  ].join('\n');

  it('follows a mapped component prop back to its array entry', () => {
    const out = ok(editText(mapped, '<h3>', 'Two', 'Two!'));
    expect(out).toContain("{ title: 'Two!', body: 'Second' }");
    expect(out).toContain("{ title: 'One', body: 'First' }");
    expect(out).toContain('<h3>{title}</h3>');
  });

  it('finds mapped data declared below the component that renders it', () => {
    const src = [
      'const List = () => (',
      '  <ul>',
      '    {rows.map((row) => (',
      '      <li key={row.id}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ');',
      "const rows = [{ id: 1, label: 'First' }, { id: 2, label: 'Second' }];",
      'export default [List];',
      '',
    ].join('\n');
    expect(ok(editText(src, '<li', 'Second', 'Later'))).toContain("{ id: 2, label: 'Later' }");
  });

  it('counts copies with computed text when picking an identical one by position', () => {
    const src = [
      "const rows = [{ label: total() }, { label: 'Same' }, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (',
      '      <li key={index}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    const out = ok(editText(src, '<li', 'Same', 'Changed', { calls: [], ordinal: 2 }));
    expect(out).toContain("{ label: 'Same' }, { label: 'Changed' }]");
  });

  it('follows spread props back to the array entry', () => {
    const src = mapped.replace('title={card.title} body={card.body}', '{...card}');
    const out = ok(editText(src, '<p>', 'Second', 'Second!'));
    expect(out).toContain("{ title: 'Two', body: 'Second!' }");
  });

  it('follows props that are read without destructuring', () => {
    const src = [
      'function Card(props: { title: string; body: string }) {',
      '  const { body } = props;',
      '  return (',
      '    <div>',
      '      <h3>{props.title}</h3>',
      '      <p>{body}</p>',
      '    </div>',
      '  );',
      '}',
      'export default [() => (',
      '  <section>',
      '    <Card title="One" body="First" />',
      '    <Card title="Two" body="Second" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    expect(ok(editText(src, '<h3>', 'Two', 'Two!'))).toContain(
      '<Card title="Two!" body="Second" />',
    );
    expect(ok(editText(src, '<p>', 'First', 'First!'))).toContain(
      '<Card title="One" body="First!" />',
    );
  });

  it('follows a memo-wrapped component and a mapped list of strings', () => {
    const src = [
      "const tags = ['Fast', 'Small'];",
      'const Tag = memo(({ label }: { label: string }) => <li>{label}</li>);',
      'export default [() => (',
      '  <ul>',
      '    {tags.map((tag) => (',
      '      <Tag key={tag} label={tag} />',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    expect(ok(editText(src, '<li>', 'Small', 'Tiny'))).toContain("['Fast', 'Tiny']");
  });

  const repeated = [
    'const Card = ({ title }: { title: string }) => (',
    '  <h3>{title}</h3>',
    ');',
    'const First = () => (',
    '  <section>',
    '    <Card title="Same" />',
    '    <Card title="Same" />',
    '  </section>',
    ');',
    "const more = [{ title: 'Same' }, { title: 'Same' }, { title: 'Other' }];",
    'const Second = () => (',
    '  <section>',
    '    {more.map((item) => (',
    '      <Card key={item.title} title={item.title} />',
    '    ))}',
    '  </section>',
    ');',
    'export default [First, Second];',
    '',
  ].join('\n');

  it('cannot tell identical copies apart without knowing the instance', () => {
    const r = editText(repeated, '<h3>', 'Same', 'Changed');
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/cannot disambiguate/);
  });

  it('writes to the call site that rendered the edited copy', () => {
    const second = repeated.indexOf(
      '<Card title="Same" />',
      repeated.indexOf('<Card title="Same" />') + 1,
    );
    const before = repeated.slice(0, second);
    const call = `${before.split('\n').length}:${second - before.lastIndexOf('\n') - 1}`;
    const out = ok(editText(repeated, '<h3>', 'Same', 'Changed', { calls: [call], ordinal: 0 }));
    expect(out).toContain('    <Card title="Same" />\n    <Card title="Changed" />');
    expect(out).toContain("[{ title: 'Same' }, { title: 'Same' }, { title: 'Other' }]");
  });

  it('writes to the array entry at the position of the edited copy', () => {
    const call = loc(repeated, '<Card key=');
    const out = ok(editText(repeated, '<h3>', 'Same', 'Changed', { calls: [call], ordinal: 1 }));
    expect(out).toContain("[{ title: 'Same' }, { title: 'Changed' }, { title: 'Other' }]");
    expect(out).toContain('    <Card title="Same" />\n    <Card title="Same" />');
  });

  it('leaves computed text alone and still edits the words around it', () => {
    const src = [
      'const Stat = ({ value }: { value: number }) => (',
      '  <div>{value.toFixed(1)} items</div>',
      ');',
      'export default [() => <Stat value={3} />];',
      '',
    ].join('\n');
    const computed = editText(src, '<div>', '3.0 items', '4.0 items');
    expect(computed.ok).toBe(false);
    if (computed.ok) throw new Error('expected failure');
    expect(computed.error).toMatch(/computed in code/);
    expect(ok(editText(src, '<div>', '3.0 items', '3.0 units'))).toContain(
      '<div>{value.toFixed(1)} units</div>',
    );
  });

  it('edits a label that sits next to a childless component', () => {
    const src = ['export default [() => (', '  <div><Dot /> Label</div>', ')];', ''].join('\n');
    expect(ok(editText(src, '<div>', ' Label', ' Renamed'))).toContain(
      '<div><Dot /> Renamed</div>',
    );
  });

  const refused = (result: ReturnType<typeof applyEdit>, reason: RegExp) => {
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure');
    expect(result.error).toMatch(reason);
  };

  it('does not pick an identical row by position when a row can be skipped', () => {
    const src = [
      "const rows = [{ label: 'Same' }, { label: 'Same' }, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (index === 0 ? null : <li key={index}>{row.label}</li>))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<li', 'Same', 'Changed', { calls: [], ordinal: 0 }),
      /cannot disambiguate/,
    );
  });

  it('keeps an edit on computed text away from the same words spelled out elsewhere', () => {
    const src = [
      'export default [() => (',
      '  <section>',
      '    <h3>{formatTitle()}</h3>',
      '    <p>Pricing</p>',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<h3>', 'Pricing', 'Plans', { calls: [], ordinal: 0 }),
      /no editable text/,
    );
  });

  const labelled = [
    'const Card = ({ children }) => <h3>Label: {children}</h3>;',
    'export default [() => (',
    '  <section>',
    '    <Card>One</Card>',
    '    <Card>Two</Card>',
    '  </section>',
    ')];',
    '',
  ].join('\n');

  it('refuses an edit that would drop fixed text along with call-site children', () => {
    refused(editText(labelled, '<h3>', 'Label: One', 'New'), /shared by every copy/);
  });

  it('writes call-site children that sit beside fixed text', () => {
    const out = ok(editText(labelled, '<h3>', 'Label: One', 'Label: Uno'));
    expect(out).toContain('<Card>Uno</Card>');
    expect(out).toContain('<h3>Label: {children}</h3>');
  });

  it('stops following children through a component that renders itself', () => {
    const src = [
      'const Card = ({ depth, children }) =>',
      '  depth ? <Card depth={0}>{children}</Card> : <h3>{children}</h3>;',
      'export default [() => <Card depth={1}>Title</Card>];',
      '',
    ].join('\n');
    expect(() => editText(src, '<h3>', 'Title', 'Renamed')).not.toThrow();
  });

  it('refuses an edit when computed text could be either side of the fixed text', () => {
    const src = ['export default [() => <h3>{left()}X{right()}</h3>];', ''].join('\n');
    refused(editText(src, '<h3>', 'XXY', 'ZXY'), /computed in code/);
  });

  const doubled = [
    'const Card = ({ title }: { title: string }) => <h3>{title} / {title}</h3>;',
    'export default [() => <Card title="Same" />];',
    '',
  ].join('\n');

  it('refuses to change one of two showings of the same prop', () => {
    refused(editText(doubled, '<h3>', 'Same / Same', 'New / Same'), /more than once/);
  });

  it('writes a prop shown twice once when both showings change alike', () => {
    expect(ok(editText(doubled, '<h3>', 'Same / Same', 'New / New'))).toContain(
      '<Card title="New" />',
    );
  });

  it('does not trace props through a factory that may replace them', () => {
    const src = [
      'const Card = withTitle(({ title }) => <h3>{title}</h3>);',
      'export default [() => <Card title="Same" />];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /no editable text/);
  });

  it('reads a binding from the block that can see it', () => {
    const src = [
      'function Card() {',
      "  const data = { title: 'Outer' };",
      '  {',
      "    const data = { title: 'Inner' };",
      '    log(data);',
      '  }',
      '  return <h3>{data.title}</h3>;',
      '}',
      'export default [() => <Card />];',
      '',
    ].join('\n');
    const out = ok(editText(src, '<h3>', 'Outer', 'Changed'));
    expect(out).toContain("const data = { title: 'Changed' };");
    expect(out).toContain("const data = { title: 'Inner' };");
  });

  it('does not trace a binding that is assigned again', () => {
    const src = [
      'function Card() {',
      "  let data = { title: 'Same' };",
      "  data = { title: 'Same' };",
      '  return <h3>{data.title}</h3>;',
      '}',
      'export default [() => <Card />];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /no editable text/);
  });

  it('writes the spread that overrides an earlier prop', () => {
    const src = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <Card title="First" {...{ title: \'Same\' }} />];',
      '',
    ].join('\n');
    expect(ok(editText(src, '<h3>', 'Same', 'Changed'))).toContain(
      '<Card title="First" {...{ title: \'Changed\' }} />',
    );
  });

  it('leaves a prop alone when a later spread may override it', () => {
    const src = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [({ rest }) => <Card title="Same" {...rest} />];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /no editable text/);
  });

  it('refuses to rewrite one literal that two calls both read', () => {
    const src = [
      "const data = { title: 'Same' };",
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => (',
      '  <section>',
      '    <Card {...data} />',
      '    <Card {...data} />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<h3>', 'Same', 'Changed', { calls: [loc(src, '<Card {')], ordinal: 0 }),
      /shared by every copy/,
    );
  });

  it('refuses call sites that no longer describe the edited element', () => {
    const moved = { calls: [loc(steps, '<section>')], ordinal: 0 };
    refused(editText(steps, '<h3>', '2. Kilo', '2. Kilo edited', moved), /slide changed/);
    const missing = { calls: [], ordinal: 0 };
    refused(editText(steps, '<h3>', '2. Kilo', '2. Kilo edited', missing), /slide changed/);
  });

  it('keeps a computed leading space out of the fixed text beside it', () => {
    const src = ['export default [() => <h3>{left()}X{right()}</h3>];', ''].join('\n');
    expect(ok(editText(src, '<h3>', ' XY', ' ZY'))).toContain('<h3>{left()}Z{right()}</h3>');
  });

  const echoed = [
    'const Card = ({ children }) => <h3>{children} / {children}</h3>;',
    'export default [() => <Card>Same</Card>];',
    '',
  ].join('\n');

  it('refuses to change one of two showings of the same children', () => {
    refused(editText(echoed, '<h3>', 'Same / Same', 'New / Same'), /more than once/);
  });

  it('writes children shown twice once when both showings change alike', () => {
    expect(ok(editText(echoed, '<h3>', 'Same / Same', 'New / New'))).toContain('<Card>New</Card>');
  });

  it('refuses a prop literal that a loop renders for every row', () => {
    const src = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => (',
      '  <section>',
      '    {rows.map((_, index) => (',
      '      <Card key={index} title="Same" />',
      '    ))}',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<h3>', 'Same', 'Changed', { calls: [loc(src, '<Card key')], ordinal: 1 }),
      /shared by every copy/,
    );
  });

  const halfComputed = [
    "const rows = [{ label: 'Same' }, { label: makeLabel() }];",
    'export default [() => (',
    '  <ul>',
    '    {rows.map((row, index) => (',
    '      <li key={index}>{row.label}</li>',
    '    ))}',
    '  </ul>',
    ')];',
    '',
  ].join('\n');

  it('does not hand a computed row its identical neighbour', () => {
    refused(
      editText(halfComputed, '<li', 'Same', 'Changed', { calls: [], ordinal: 1 }),
      /computed in code/,
    );
    expect(
      ok(editText(halfComputed, '<li', 'Same', 'Changed', { calls: [], ordinal: 0 })),
    ).toContain("{ label: 'Changed' }, { label: makeLabel() }");
  });

  it('does not trace a name that a catch clause rebinds', () => {
    const src = [
      "const data = { title: 'Same' };",
      'function Card() {',
      '  try {',
      '    return load();',
      '  } catch (data) {',
      '    return <h3>{data.title}</h3>;',
      '  }',
      '}',
      'export default [() => <Card />];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /no editable text/);
  });

  it('does not trace a binding written through destructuring or reordered in place', () => {
    const destructured = [
      'function Card() {',
      "  let data = { title: 'Same' };",
      "  [data] = [{ title: 'Same' }];",
      '  return <h3>{data.title}</h3>;',
      '}',
      'export default [() => <Card />];',
      '',
    ].join('\n');
    refused(editText(destructured, '<h3>', 'Same', 'Changed'), /no editable text/);

    const reversed = [
      "const rows = [{ label: 'One' }, { label: 'Two' }];",
      'rows.reverse();',
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row) => (',
      '      <li key={row.label}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    refused(editText(reversed, '<li', 'Two', 'Changed'), /no editable text/);
  });

  it('does not count off rows of an array that spreads in others', () => {
    const src = [
      "const rows = [...extra, { label: 'Same' }, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (',
      '      <li key={index}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<li', 'Same', 'Changed', { calls: [], ordinal: 1 }),
      /cannot disambiguate/,
    );
  });

  it('refuses to change one of two showings of a line break in children', () => {
    const src = [
      'const Card = ({ children }) => <h3>{children} / {children}</h3>;',
      'export default [() => <Card>A<br />B</Card>];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'A\nB / A\nB', 'A B / A\nB'), /more than once/);
  });

  it('refuses children that a loop renders for every row', () => {
    const src = [
      'const Card = ({ children }) => <h3>{children}</h3>;',
      'export default [() => (',
      '  <section>',
      '    {rows.map((_, index) => (',
      '      <Card key={index}>Same</Card>',
      '    ))}',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /shared by every copy/);
  });

  it('does not trace a binding that a for-of loop assigns', () => {
    const src = [
      'function Card() {',
      "  let data = { title: 'Same' };",
      "  for (data of [{ title: 'Same' }]) {}",
      '  return <h3>{data.title}</h3>;',
      '}',
      'export default [() => <Card />];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /no editable text/);
  });

  it('refuses rows of a list whose other rows the trace cannot see', () => {
    const spread = [
      "const rows = [...extra, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (',
      '      <li key={index}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    refused(editText(spread, '<li', 'Same', 'Changed'), /partly built in code/);

    const grouped = [
      "const groups = [{ items: load() }, { items: [{ label: 'Same' }] }];",
      'export default [() => (',
      '  <ul>',
      '    {groups.map((group) => group.items.map((row) => <li key={row.label}>{row.label}</li>))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    refused(editText(grouped, '<li', 'Same', 'Changed'), /partly built in code/);
  });

  const wrapped = (wrapper: string) =>
    [
      wrapper,
      "const rows = [{ label: 'Same' }, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (',
      '      <Frame key={index}><li>{row.label}</li></Frame>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');

  it('does not count copies through a wrapper that may repeat its children', () => {
    const src = wrapped("import { Frame } from './frame';");
    refused(
      editText(src, '<li>', 'Same', 'Changed', { calls: [], ordinal: 1 }),
      /cannot disambiguate/,
    );
    const twice = wrapped('const Frame = ({ children }) => <>{children}{children}</>;');
    refused(
      editText(twice, '<li>', 'Same', 'Changed', { calls: [loc(twice, '<Frame')], ordinal: 1 }),
      /cannot disambiguate/,
    );
  });

  it('counts copies through a wrapper that shows its children once', () => {
    const src = wrapped('const Frame = ({ children }) => <div>{children}</div>;');
    const out = ok(
      editText(src, '<li>', 'Same', 'Changed', { calls: [loc(src, '<Frame')], ordinal: 1 }),
    );
    expect(out).toContain("[{ label: 'Same' }, { label: 'Changed' }]");
  });

  it('does not count copies through a wrapper that a nearer binding replaces', () => {
    const src = [
      'const Frame = ({ children }) => <div>{children}</div>;',
      "const rows = [{ label: 'Same' }, { label: 'Same' }];",
      'export default [() => {',
      '  const Frame = ({ children }) => <>{children}{children}</>;',
      '  return (',
      '    <ul>',
      '      {rows.map((row, index) => (',
      '        <Frame key={index}><li>{row.label}</li></Frame>',
      '      ))}',
      '    </ul>',
      '  );',
      '}];',
      '',
    ].join('\n');
    refused(
      editText(src, '<li>', 'Same', 'Changed', { calls: [], ordinal: 1 }),
      /cannot disambiguate/,
    );
  });

  const nested = (page: string) =>
    [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'const Group = () => <Card title="Same" />;',
      `export default [() => ${page}];`,
      '',
    ].join('\n');

  it('refuses a prop literal inside a component that is rendered more than once', () => {
    const twice = nested('<section><Group /><Group /></section>');
    const second = { calls: [loc(twice, '<Group />'), loc(twice, '<Card')], ordinal: 1 };
    refused(editText(twice, '<h3>', 'Same', 'Changed', second), /shared by every copy/);
    refused(editText(twice, '<h3>', 'Same', 'Changed'), /shared by every copy/);
  });

  it('writes a prop literal inside a component that is rendered once', () => {
    const once = nested('<section><Group /></section>');
    expect(ok(editText(once, '<h3>', 'Same', 'Changed'))).toContain('<Card title="Changed" />');
  });

  it('refuses children written in the body of a loop statement or a helper', () => {
    const looped = [
      'const Card = ({ children }) => <h3>{children}</h3>;',
      'const Only = () => {',
      '  const cards = [];',
      '  for (let i = 0; i < 2; i++) cards.push(<Card key={i}>Same</Card>);',
      '  return <section>{cards}</section>;',
      '};',
      'export default [Only];',
      '',
    ].join('\n');
    refused(editText(looped, '<h3>', 'Same', 'Changed'), /shared by every copy/);

    const helper = [
      'const Card = ({ children }) => <h3>{children}</h3>;',
      'const card = () => <Card>Same</Card>;',
      'export default [() => <section>{card()}{card()}</section>];',
      '',
    ].join('\n');
    refused(editText(helper, '<h3>', 'Same', 'Changed'), /shared by every copy/);
  });

  it('does not hand a computed row its identical neighbour when rows can be skipped', () => {
    const src = [
      "const rows = [{ show: true, label: 'Same' }, { show: true, label: String('Same') }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => row.show && <li key={index}>{row.label}</li>)}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    for (const ordinal of [0, 1]) {
      refused(
        editText(src, '<li', 'Same', 'Changed', { calls: [], ordinal }),
        /cannot disambiguate/,
      );
    }
  });

  const repeatedRows = (first: string, second: string) =>
    [
      `const groups = [{ label: '${first}' }, { label: '${second}' }];`,
      'export default [() => (',
      '  <ul>',
      '    {groups.map((group) => [0, 1].map((i) => <li key={i}>{group.label}</li>))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');

  it('refuses a row that an inner loop shows more than once', () => {
    refused(
      editText(repeatedRows('Same', 'Same'), '<li', 'Same', 'Changed', { calls: [], ordinal: 1 }),
      /cannot disambiguate/,
    );
    refused(
      editText(repeatedRows('One', 'Two'), '<li', 'Two', 'Changed', { calls: [], ordinal: 2 }),
      /shared by every copy/,
    );
  });

  it('refuses a position that names a copy showing other text', () => {
    const src = [
      "const rows = [{ label: 'One' }, { label: 'Two' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row) => (',
      '      <li key={row.label}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    for (const ordinal of [1, 2]) {
      refused(editText(src, '<li', 'One', 'Changed', { calls: [], ordinal }), /slide changed/);
    }
    expect(ok(editText(src, '<li', 'One', 'Changed', { calls: [], ordinal: 0 }))).toContain(
      "[{ label: 'Changed' }, { label: 'Two' }]",
    );
  });

  it('takes pages from the default export alone', () => {
    const called = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'const Group = () => <Card title="Same" />;',
      'const helpers = [Group];',
      'export default [() => <section>{Group()}{Group()}</section>];',
      '',
    ].join('\n');
    refused(editText(called, '<h3>', 'Same', 'Changed'), /shared by every copy/);

    const named = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'const Only = () => <Card title="Same" />;',
      'const pages = [Only];',
      'export default pages;',
      '',
    ].join('\n');
    expect(ok(editText(named, '<h3>', 'Same', 'Changed'))).toContain('<Card title="Changed" />');
  });

  it('refuses a call kept in a variable, which may be shown more than once', () => {
    const src = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'const tile = <Card title="Same" />;',
      'export default [() => <section>{tile}{tile}</section>];',
      '',
    ].join('\n');
    refused(editText(src, '<h3>', 'Same', 'Changed'), /shared by every copy/);
  });

  const held = (wrapper: string, page: string) =>
    [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      wrapper,
      `export default [() => ${page}];`,
      '',
    ].join('\n');

  it('refuses a call inside a wrapper that shows it more than once', () => {
    const children = held(
      'const Twice = ({ children }) => <>{children}{children}</>;',
      '<Twice><Card title="Same" /></Twice>',
    );
    refused(editText(children, '<h3>', 'Same', 'Changed'), /shared by every copy/);
    const prop = held(
      'const Poster = ({ footer }) => <div>{footer}<footer>{footer}</footer></div>;',
      '<Poster footer={<Card title="Same" />} />',
    );
    refused(editText(prop, '<h3>', 'Same', 'Changed'), /shared by every copy/);
  });

  it('writes a call inside a wrapper that shows it once', () => {
    const children = held(
      'const Frame = ({ children }) => <div>{children}</div>;',
      '<Frame><Card title="Same" /></Frame>',
    );
    expect(ok(editText(children, '<h3>', 'Same', 'Changed'))).toContain('<Card title="Changed" />');
    const prop = held(
      'const Poster = ({ footer }) => <div>{footer}</div>;',
      '<Poster footer={<Card title="Same" />} />',
    );
    expect(ok(editText(prop, '<h3>', 'Same', 'Changed'))).toContain('<Card title="Changed" />');
    const imported = held(
      "import { Step } from '@open-slide/core';",
      '<Step><Card title="Same" /></Step>',
    );
    expect(ok(editText(imported, '<h3>', 'Same', 'Changed'))).toContain('<Card title="Changed" />');
  });

  it('styles the clicked element even when its text is spelled out elsewhere', () => {
    const src = [
      'const Card = ({ title }: { title: string }) => (',
      '  <h3>{title}</h3>',
      ');',
      'export default [() => (',
      '  <section>',
      '    <p>Pricing</p>',
      '    <Card title="Pricing" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, ...at(src, '<h3>'), [
      { kind: 'set-style', key: 'color', value: 'red', prevText: 'Pricing' },
    ]);
    const out = ok(r);
    expect(out).toContain("<h3 style={{ color: 'red' }}>{title}</h3>");
    expect(out).toContain('<p>Pricing</p>');
  });

  it('keeps an edit on the named copy when its text cannot be traced', () => {
    const src = [
      'const Badge = ({ children }) => null;',
      'const Card = ({ title }: { title: string }) => (',
      '  <h3><Badge>Ignored</Badge>{title}</h3>',
      ');',
      'export default [() => (',
      '  <section>',
      '    <p>Same</p>',
      '    <Card title="Same" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const result = editText(src, '<h3>', 'Same', 'Changed', {
      calls: [loc(src, '<Card title')],
      ordinal: 0,
    });
    expect(result.ok).toBe(false);
  });

  it('refuses an edit made before the source changed', () => {
    const src = [
      'const Card = ({ title }: { title: string }) => <h3>{title}</h3>;',
      'export default [() => <Card title="Same" />];',
      '',
    ].join('\n');
    refused(
      editText(src, '<h3>', 'Same', 'Changed', {
        calls: [loc(src, '<Card title')],
        ordinal: 0,
        stale: true,
      }),
      /slide changed/,
    );
  });

  it('lines computed text up with the exact spacing it rendered', () => {
    const src = 'export default [() => <h3>{left()} X {right()}</h3>];\n';
    expect(ok(editText(src, '<h3>', 'A  X B', 'A  Z B'))).toContain(
      '<h3>{left()} Z {right()}</h3>',
    );
  });

  it('settles text with many computed parts without backtracking', () => {
    const parts = Array.from({ length: 24 }, (_, i) => `{v${i}()}`).join(' ');
    const src = `export default [() => <h3>${parts} !</h3>];\n`;
    const started = performance.now();
    const result = editText(src, '<h3>', `${' '.repeat(60)}?`, 'x');
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.ok).toBe(false);
  });

  it('keeps typed entities literal next to computed text', () => {
    const src = 'export default [() => <div>{value.toFixed(1)} items</div>];\n';
    expect(ok(editText(src, '<div>', '1.0 items', '1.0 items &amp; more'))).toContain(
      "<div>{value.toFixed(1)}{' items &amp; more'}</div>",
    );
  });

  it('refuses a data literal that an untraced copy may read as well', () => {
    const src = [
      "const data = { title: 'Same' };",
      'const Card = ({ title }: { title: string }) => <h3>{title}</h3>;',
      'export default [() => (',
      '  <section>',
      '    <Card {...data} />',
      '    <Card title={String(data.title)} />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    refused(
      editText(src, '<h3>', 'Same', 'Changed', { calls: [loc(src, '<Card {')], ordinal: 0 }),
      /shared by every copy/,
    );
  });

  it('stops picking rows by position once an alias reorders the array', () => {
    const src = [
      "const rows = [{ label: 'Same' }, { label: 'Same' }];",
      'const alias = rows;',
      'alias.reverse();',
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => (',
      '      <li key={index}>{row.label}</li>',
      '    ))}',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    const result = editText(src, '<li', 'Same', 'Changed', { calls: [], ordinal: 0 });
    expect(result.ok).toBe(false);
  });

  it('does not trace a component reading `key` to the JSX key', () => {
    const src = [
      "const Card = ({ key = 'Same' }: { key?: string }) => <h3>{key}</h3>;",
      'export default [() => <Card key="Same" />];',
      '',
    ].join('\n');
    const result = editText(src, '<h3>', 'Same', 'Changed', {
      calls: [loc(src, '<Card key')],
      ordinal: 0,
    });
    expect(result.ok).toBe(false);
  });
  it('refuses a stale instance edit instead of falling back to matching static text', () => {
    const src = [
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <section><p>Same</p><Card title="Other" /></section>];',
      '',
    ].join('\n');
    const instance = { calls: [loc(src, '<Card')], ordinal: 0, stale: true };
    refused(editText(src, '<h3>', 'Same', 'Changed', instance), /slide changed/);
    const staticHeading = src.replace('<h3>{title}</h3>', '<h3>Same</h3>');
    refused(editText(staticHeading, '<h3>', 'Same', 'Changed', instance), /slide changed/);
    const moved = applyEdit(src, 9, 0, [{ kind: 'set-text', value: 'Changed', prevText: 'Same' }], {
      calls: ['9:0'],
      ordinal: 0,
      stale: true,
    });
    refused(moved, /slide changed/);
  });

  it('still saves plain text outside any component after the source changed', () => {
    const src = 'export default [() => <section><p>Same</p></section>];\n';
    const stale = { calls: [], ordinal: 0, revision: sourceRevision('before') };
    expect(ok(editText(src, '<p>', 'Same', 'Changed', stale))).toContain('<p>Changed</p>');
    const mapped = [
      "const rows = ['Same', 'Same'];",
      'export default [() => <ul>{rows.map((row) => <li>{row}</li>)}</ul>];',
      '',
    ].join('\n');
    refused(editText(mapped, '<li>', 'Same', 'Changed', { ...stale, ordinal: 1 }), /slide changed/);
  });

  it('refuses an instance edit made against a source revision other than the file', () => {
    const rows = (...labels: string[]) =>
      [
        `const rows = [${labels.map((label) => `{ id: '${label}', title: 'Same' }`).join(', ')}];`,
        'const Card = ({ title }) => <h3>{title}</h3>;',
        'export default [() => (',
        '  <section>',
        '    {rows.map((row) => <Card key={row.id} {...row} />)}',
        '  </section>',
        ')];',
        '',
      ].join('\n');
    const rendered = rows('A', 'B', 'C');
    const saved = rows('B', 'C');
    const second = { calls: [loc(saved, '<Card')], ordinal: 1 };
    expect(ok(editText(saved, '<h3>', 'Same', 'Changed', second))).toContain(
      "{ id: 'C', title: 'Changed' }",
    );
    refused(
      editText(saved, '<h3>', 'Same', 'Changed', {
        ...second,
        revision: sourceRevision(rendered),
      }),
      /slide changed/,
    );
    expect(
      ok(
        editText(rendered, '<h3>', 'Same', 'Changed', {
          calls: [loc(rendered, '<Card')],
          ordinal: 1,
          revision: sourceRevision(rendered),
        }),
      ),
    ).toContain("{ id: 'B', title: 'Changed' }");
  });

  it('does not count copies through a wrapper that shows its children again under an alias', () => {
    const src = [
      "const rows = ['Same', 'Same'];",
      'const Frame = ({ children }) => {',
      '  const again = children;',
      '  return <>{children}{again}</>;',
      '};',
      'export default [() => <ul>{rows.map((row) => <Frame><li>{row}</li></Frame>)}</ul>];',
      '',
    ].join('\n');
    refused(
      editText(src, '<li>', 'Same', 'Changed', { calls: [loc(src, '<Frame')], ordinal: 1 }),
      /cannot disambiguate/,
    );
    const spread = src.replace(
      '({ children }) => {\n  const again = children;\n  return <>{children}{again}</>;\n}',
      '(props) => <div {...props}>{props.children}</div>',
    );
    refused(
      editText(spread, '<li>', 'Same', 'Changed', { calls: [loc(spread, '<Frame')], ordinal: 1 }),
      /cannot disambiguate/,
    );
  });

  it('refuses to rewrite data that other code reads as well', () => {
    const read = [
      "const data = { title: 'Same' };",
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <><Card {...data} /><p>{data.title}</p></>];',
      '',
    ].join('\n');
    refused(
      editText(read, '<h3>', 'Same', 'Changed', { calls: [loc(read, '<Card')], ordinal: 0 }),
      /shared by every copy/,
    );
    const helper = [
      "const data = { title: 'Same' };",
      'const readTitle = () => data.title;',
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <><Card {...data} /><Card title={readTitle()} /></>];',
      '',
    ].join('\n');
    refused(
      editText(helper, '<h3>', 'Same', 'Changed', { calls: [loc(helper, '<Card')], ordinal: 0 }),
      /shared by every copy/,
    );
    const alias = [
      "const data = { title: 'Same' };",
      'const view = data;',
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <><Card {...view} /><p>{view.title}</p></>];',
      '',
    ].join('\n');
    refused(
      editText(alias, '<h3>', 'Same', 'Changed', { calls: [loc(alias, '<Card')], ordinal: 0 }),
      /shared by every copy/,
    );
  });

  it('refuses data also displayed through a map parameter or component prop', () => {
    const src = [
      "const rows = [{ title: 'Same' }];",
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [()=> <>{rows.map(row => <div><Card title={row.title}/><p>{row.title}</p></div>)}</>];',
    ].join('\n');
    for (const deck of [
      src,
      src
        .replace('<p>{row.title}</p>', '')
        .replace('<h3>{title}</h3>', '<><h3>{title}</h3><p>{title}</p></>'),
    ]) {
      refused(
        editText(deck, '<h3>', 'Same', 'New', { calls: [loc(deck, '<Card')], ordinal: 0 }),
        /shared by every copy/,
      );
    }
  });

  it('keeps data editable when other code reads only other fields of it', () => {
    const src = [
      "const data = { title: 'Same', tone: 'red' };",
      'const Card = ({ title }) => <h3>{title}</h3>;',
      'export default [() => <><Card {...data} /><p style={{ color: data.tone }}>Note</p></>];',
      '',
    ].join('\n');
    expect(
      ok(editText(src, '<h3>', 'Same', 'Changed', { calls: [loc(src, '<Card')], ordinal: 0 })),
    ).toContain("{ title: 'Changed', tone: 'red' }");
    const counted = [
      "const rows = [{ label: 'Same' }, { label: 'Same' }];",
      'export default [() => (',
      '  <ul>',
      '    {rows.map((row, index) => <li key={index}>{row.label}</li>)}',
      '    <p>{rows.length} rows</p>',
      '  </ul>',
      ')];',
      '',
    ].join('\n');
    expect(ok(editText(counted, '<li', 'Same', 'Changed', { calls: [], ordinal: 1 }))).toContain(
      "[{ label: 'Same' }, { label: 'Changed' }]",
    );
  });

  it('round-trips negative numbers it wrote into props and data', () => {
    let prop = [
      'const Card = ({ n }) => <h3>{n}</h3>;',
      'export default [() => <><Card n={1} /><Card n={5} /></>];',
      '',
    ].join('\n');
    const first = () => ({ calls: [loc(prop, '<Card')], ordinal: 0 });
    prop = ok(editText(prop, '<h3>', '1', '-1', first()));
    expect(prop).toContain('<Card n={-1} />');
    prop = ok(editText(prop, '<h3>', '-1', '2', first()));
    expect(prop).toContain('<Card n={2} /><Card n={5} />');

    let data = [
      'const rows = [1, 5];',
      'export default [() => <ul>{rows.map((n) => <li key={n}>{n}</li>)}</ul>];',
      '',
    ].join('\n');
    data = ok(editText(data, '<li', '1', '-1.5', { calls: [], ordinal: 0 }));
    expect(data).toContain('const rows = [-1.5, 5];');
    data = ok(editText(data, '<li', '-1.5', '2', { calls: [], ordinal: 0 }));
    expect(data).toContain('const rows = [2, 5];');
  });
});

describe('applyEdit / combined ops', () => {
  it('applies style and text ops in one pass', () => {
    const src = ['export default [() => (', '<h1>Hello</h1>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [
      { kind: 'set-style', key: 'fontWeight', value: '700' },
      { kind: 'set-text', value: 'Bold!' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("<h1 style={{ fontWeight: '700' }}>Bold!</h1>");
  });

  it('returns an unchanged source when ops are empty', () => {
    const src = '<h1>Hi</h1>';
    const r = applyEdit(src, 1, 0, []);
    if (!r.ok) throw new Error('expected ok');
    expect(r.source).toBe(src);
  });
});

describe('safeAssetIdentifier', () => {
  it('camel-cases dashes and spaces', () => {
    expect(safeAssetIdentifier('my-logo.svg', new Set())).toBe('myLogo');
    expect(safeAssetIdentifier('hello world.png', new Set())).toBe('helloWorld');
  });

  it('prefixes identifiers that would start with a digit', () => {
    expect(safeAssetIdentifier('2026-photo.jpg', new Set())).toBe('asset2026Photo');
  });

  it('falls back to "asset" for names with no usable characters', () => {
    expect(safeAssetIdentifier('---.png', new Set())).toBe('asset');
  });

  it('appends a counter when the candidate collides with an existing name', () => {
    const taken = new Set(['logo', 'logo2']);
    expect(safeAssetIdentifier('logo.svg', taken)).toBe('logo3');
  });
});

describe('applyEdit / set-attr-asset', () => {
  it('inserts an import and rewrites the src attribute on a fresh <img>', () => {
    const src = [
      "import logo from './assets/logo.svg';",
      'export default [() => (',
      '<img src={logo} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'set-attr-asset', attr: 'src', assetPath: './assets/photo.png' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("import photo from './assets/photo.png';");
    expect(r.source).toContain('<img src={photo} />');
    // Original import is preserved.
    expect(r.source).toContain("import logo from './assets/logo.svg';");
  });

  it('reuses an existing import when the path is already imported', () => {
    const src = [
      "import logo from './assets/logo.svg';",
      "import photo from './assets/photo.png';",
      'export default [() => (',
      '<img src={logo} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 4, 0, [
      { kind: 'set-attr-asset', attr: 'src', assetPath: './assets/photo.png' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<img src={photo} />');
    // No duplicate import added.
    const occurrences = r.source.match(/from '\.\/assets\/photo\.png'/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('inserts a fresh src attribute on an <img> that has none', () => {
    const src = [
      "import alt from './assets/alt.svg';",
      'export default [() => (',
      '<img alt="" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'set-attr-asset', attr: 'src', assetPath: './assets/alt.svg' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<img src={alt} alt="" />');
  });

  it('rejects asset paths outside ./assets/', () => {
    const src = ['export default [() => (', '<img src="x" />', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [
      { kind: 'set-attr-asset', attr: 'src', assetPath: '../foo.png' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/\.\/assets\//);
  });
});

describe('applyEdit / replace-placeholder-with-image', () => {
  it('rewrites <ImagePlaceholder> to <img> and adds an import', () => {
    const src = [
      "import { ImagePlaceholder } from '@open-slide/core';",
      'export default [() => (',
      '<ImagePlaceholder hint="Product hero" width={1280} height={720} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: './assets/hero.png' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain("import hero from './assets/hero.png';");
    expect(r.source).toContain(
      "<img src={hero} alt='Product hero' style={{ width: 1280, height: 720, objectFit: 'cover', objectPosition: '50% 50%' }} />",
    );
    expect(r.source).not.toContain('<ImagePlaceholder');
  });

  it('reuses an existing import for the same asset path', () => {
    const src = [
      "import { ImagePlaceholder } from '@open-slide/core';",
      "import hero from './assets/hero.png';",
      'export default [() => (',
      '<ImagePlaceholder hint="Hero" width={800} height={600} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 4, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: './assets/hero.png' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain('<img src={hero}');
    const occurrences = r.source.match(/from '\.\/assets\/hero\.png'/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('omits width/height when the placeholder did not specify them', () => {
    const src = [
      "import { ImagePlaceholder } from '@open-slide/core';",
      'export default [() => (',
      '<ImagePlaceholder hint="Logo" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: './assets/logo.svg' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain(
      "<img src={logo} alt='Logo' style={{ objectFit: 'cover', objectPosition: '50% 50%' }} />",
    );
    expect(r.source).not.toMatch(/width:\s/);
    expect(r.source).not.toMatch(/height:\s/);
  });

  it("fills missing height with '100%' when only width is provided", () => {
    const src = [
      "import { ImagePlaceholder } from '@open-slide/core';",
      'export default [() => (',
      '<ImagePlaceholder hint="Cover" width={800} />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: './assets/cover.png' },
    ]);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toContain(
      "<img src={cover} alt='Cover' style={{ width: 800, height: '100%', objectFit: 'cover', objectPosition: '50% 50%' }} />",
    );
  });

  it('rejects when the targeted JSX is not an ImagePlaceholder', () => {
    const src = ['export default [() => (', '<div>hi</div>', ')];', ''].join('\n');
    const r = applyEdit(src, 2, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: './assets/a.png' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.status).toBe(422);
    expect(r.error).toMatch(/placeholder/);
  });

  it('rejects asset paths outside ./assets/', () => {
    const src = [
      "import { ImagePlaceholder } from '@open-slide/core';",
      'export default [() => (',
      '<ImagePlaceholder hint="x" />',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 0, [
      { kind: 'replace-placeholder-with-image', assetPath: '../bad.png' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('expected failure');
    expect(r.error).toMatch(/\.\/assets\//);
  });
});

describe('applyEdit / remove-element', () => {
  const remove = [{ kind: 'remove-element' as const }];

  it('drops a JSX child together with its line', () => {
    const src = [
      'export default [() => (',
      '  <div>',
      '    <h1>Title</h1>',
      '    <p>Body</p>',
      '  </div>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 4, remove);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe(
      ['export default [() => (', '  <div>', '    <p>Body</p>', '  </div>', ')];', ''].join('\n'),
    );
  });

  it('removes a multi-line child', () => {
    const src = [
      'export default [() => (',
      '  <div>',
      '    <section style={{ color: "red" }}>',
      '      <span>a</span>',
      '    </section>',
      '    <p>Body</p>',
      '  </div>',
      ')];',
      '',
    ].join('\n');
    const r = applyEdit(src, 3, 4, remove);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe(
      ['export default [() => (', '  <div>', '    <p>Body</p>', '  </div>', ')];', ''].join('\n'),
    );
  });

  it('keeps surrounding inline text', () => {
    const src = 'export default [() => <p>Hello <b>big</b> world</p>];\n';
    const r = applyEdit(src, 1, 31, remove);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe('export default [() => <p>Hello  world</p>];\n');
  });

  it('replaces an expression-position element with null', () => {
    const src = 'export default [() => (\n  <div>{show && <b>x</b>}</div>\n)];\n';
    const r = applyEdit(src, 2, 16, remove);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe('export default [() => (\n  <div>{show && null}</div>\n)];\n');
  });

  it('refuses to guess an enclosing element for an inexact location', () => {
    const src = 'export default [() => (\n  <div>{show && <b>x</b>}</div>\n)];\n';
    const r = applyEdit(src, 2, 15, remove);
    expect(r.ok).toBe(false);
  });

  it('replaces a returned root element with null', () => {
    const src = 'export default [() => (\n  <div>hi</div>\n)];\n';
    const r = applyEdit(src, 2, 2, remove);
    if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
    expect(r.source).toBe('export default [() => (\n  null\n)];\n');
  });
});
