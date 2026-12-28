import { describe, expect, it } from 'vitest';
import { applyEditBatch, type BatchEdit } from './batch-edit.ts';
import type { EditOp } from './edit-ops.ts';

type Step = [marker: string, occurrence: number, index: number];

function locate(source: string, marker: string, occurrence = 0) {
  let offset = -1;
  for (let i = 0; i <= occurrence; i++) offset = source.indexOf(marker, offset + 1);
  if (offset < 0) throw new Error(`Missing target: ${marker}#${occurrence}`);
  const before = source.slice(0, offset);
  return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') - 1 };
}

// The first step is the edited element; the rest are its located ancestors.
function instanceEdit(source: string, steps: Step[], ops: EditOp[]): BatchEdit {
  const trail = steps.map(([marker, occurrence, index]) => ({
    ...locate(source, marker, occurrence),
    index,
  }));
  return { line: trail[0].line, column: trail[0].column, ops, trail };
}

const text = (value: string, prevText: string): EditOp[] => [{ kind: 'set-text', value, prevText }];

const cards = (titles: string[]) =>
  [
    'const Card = ({ title }: { title: string }) => (',
    '  <article>',
    '    <h3>{title}</h3>',
    '  </article>',
    ');',
    'export default [() => (',
    '  <section>',
    ...titles.map((title) => `    <Card title="${title}" />`),
    '  </section>',
    ')];',
    '',
  ].join('\n');

const cardTrail = (card: number): Step[] => [
  ['<h3', 0, 0],
  ['<article', 0, 0],
  ['<Card', card, card],
  ['<section', 0, 0],
];

describe('instance-scoped text edits', () => {
  it('edits the clicked card when every card shows the same title', () => {
    const source = cards(['Same', 'Same', 'Same']);
    const result = applyEditBatch(source, [
      instanceEdit(source, cardTrail(1), text('Changed', 'Same')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(cards(['Same', 'Changed', 'Same']));
  });

  it('cannot tell identical cards apart without a trail', () => {
    const source = cards(['Same', 'Same']);
    const result = applyEditBatch(source, [
      { ...locate(source, '<h3'), ops: text('Changed', 'Same') },
    ]);
    expect(result.results[0].ok).toBe(false);
    expect(result.source).toBe(source);
  });

  it('ignores a trail that was read from another element', () => {
    const source = cards(['One', 'Two']);
    const trail = instanceEdit(source, cardTrail(1), []).trail;
    const result = applyEditBatch(source, [
      { ...locate(source, '<article'), ops: text('Changed', 'Two'), trail },
    ]);
    expect(result.source).not.toContain('<h3>Changed');
    expect(result.source).toContain('<Card title="One" />');
  });

  it('keeps a chained edit on the same card after its text matches a sibling', () => {
    const source = cards(['One', 'Two']);
    const result = applyEditBatch(source, [
      instanceEdit(source, cardTrail(0), text('Two', 'One')),
      { ...instanceEdit(source, cardTrail(0), text('Two!', 'Two')), dependsOn: 0 },
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toBe(cards(['Two!', 'Two']));
  });

  it('follows a prop through a `.map()` to the array entry at that index', () => {
    const source = [
      'const CARDS = [',
      "  { title: 'Same', body: 'one' },",
      "  { title: 'Same', body: 'two' },",
      '];',
      'const Card = ({ title, body }: { title: string; body: string }) => (',
      '  <article>',
      '    <h3>{title}</h3>',
      '    <p>{body}</p>',
      '  </article>',
      ');',
      'export default [() => (',
      '  <section>{CARDS.map((card) => <Card key={card.body} title={card.title} body={card.body} />)}</section>',
      ')];',
      '',
    ].join('\n');
    const result = applyEditBatch(source, [
      instanceEdit(
        source,
        [
          ['<h3', 0, 0],
          ['<article', 0, 0],
          ['<Card', 0, 1],
          ['<section', 0, 0],
        ],
        text('Changed', 'Same'),
      ),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain("{ title: 'Same', body: 'one' },");
    expect(result.source).toContain("{ title: 'Changed', body: 'two' },");
  });

  it('follows spread props and a props object', () => {
    const source = [
      "const CARDS = [{ title: 'One' }, { title: 'Two' }] as const;",
      'function Card(props: { title: string }) {',
      '  return <h3>{props.title}</h3>;',
      '}',
      'export default [() => (',
      '  <section>{CARDS.map((card, i) => <Card key={i} {...card} />)}</section>',
      ')];',
      '',
    ].join('\n');
    const result = applyEditBatch(source, [
      instanceEdit(
        source,
        [
          ['<h3', 0, 0],
          ['<Card', 0, 1],
          ['<section', 0, 0],
        ],
        text('Second', 'Two'),
      ),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain("[{ title: 'One' }, { title: 'Second' }] as const");
  });

  it('follows a list item rendered without a component', () => {
    const source = [
      'export default [() => {',
      "  const items = [{ label: 'One' }, { label: 'Two' }];",
      '  return (',
      '    <ul>',
      '      {items.map((item) => (',
      '        <li key={item.label}><span>{item.label}</span></li>',
      '      ))}',
      '    </ul>',
      '  );',
      '}];',
      '',
    ].join('\n');
    const result = applyEditBatch(source, [
      instanceEdit(
        source,
        [
          ['<span', 0, 0],
          ['<li', 0, 1],
          ['<ul', 0, 0],
        ],
        text('Second', 'Two'),
      ),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain("[{ label: 'One' }, { label: 'Second' }]");
  });

  it('gives a card that renders the default its own prop', () => {
    const source = [
      "const Card = ({ title = 'Untitled' }: { title?: string }) => <h3>{title}</h3>;",
      'export default [() => (',
      '  <section>',
      '    <Card />',
      '    <Card />',
      '    <Card title="Named" />',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const result = applyEditBatch(source, [
      instanceEdit(
        source,
        [
          ['<h3', 0, 0],
          ['<Card', 1, 1],
          ['<section', 0, 0],
        ],
        text('Mine', 'Untitled'),
      ),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain("title = 'Untitled'");
    expect(result.source).toContain(
      ['    <Card />', '    <Card title="Mine" />', '    <Card title="Named" />'].join('\n'),
    );
  });

  const numbered = [
    'const Card = ({ n, title }: { n: number; title: string }) => (',
    '  <h3>{n}. {title}</h3>',
    ');',
    'export default [() => (',
    '  <section>',
    '    <Card n={1} title="One" />',
    '    <Card n={2} title="Two" />',
    '  </section>',
    ')];',
    '',
  ].join('\n');
  const numberedTrail: Step[] = [
    ['<h3', 0, 0],
    ['<Card', 1, 1],
    ['<section', 0, 0],
  ];

  it('changes only the prop inside text the element builds from several values', () => {
    const result = applyEditBatch(numbered, [
      instanceEdit(numbered, numberedTrail, text('2. Second', '2. Two')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(numbered.replace('title="Two"', 'title="Second"'));
  });

  it('keeps a number a number and leaves the shared wording alone', () => {
    const result = applyEditBatch(numbered, [
      instanceEdit(numbered, numberedTrail, text('7. Seventh', '2. Two')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(
      numbered.replace('<Card n={2} title="Two" />', '<Card n={7} title="Seventh" />'),
    );
  });

  it('reports an edit to wording that every instance renders', () => {
    const result = applyEditBatch(numbered, [
      instanceEdit(numbered, numberedTrail, text('2: Two', '2. Two')),
    ]);
    expect(result.results).toEqual([{ ok: true, shared: true }]);
    expect(result.source).toContain('<Card n={1} title="One" />');
    expect(result.source).toContain('<Card n={2} title="Two" />');
    expect(result.source).not.toContain('{n}. {title}');
  });

  it('writes through a children slot to the call site', () => {
    const source = [
      'const Title = ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>;',
      'export default [() => (',
      '  <section>',
      '    <Title>Same</Title>',
      '    <Title>Same</Title>',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const trail: Step[] = [
      ['<h2', 0, 0],
      ['<Title', 1, 1],
      ['<section', 0, 0],
    ];
    const renamed = applyEditBatch(source, [instanceEdit(source, trail, text('Changed', 'Same'))]);
    expect(renamed.results).toEqual([{ ok: true }]);
    expect(renamed.source).toContain(
      ['    <Title>Same</Title>', '    <Title>Changed</Title>'].join('\n'),
    );

    const styled = applyEditBatch(source, [
      instanceEdit(source, trail, [
        {
          kind: 'set-text-range-style',
          start: 0,
          end: 2,
          key: 'fontWeight',
          value: '700',
          prevText: 'Same',
        },
      ]),
    ]);
    expect(styled.results).toEqual([{ ok: true }]);
    expect(styled.source).toContain(
      [
        '    <Title>Same</Title>',
        "    <Title><span style={{ fontWeight: '700' }}>Sa</span>me</Title>",
      ].join('\n'),
    );
  });

  it('edits a constant the element renders', () => {
    const source = ["const TITLE = 'Hello';", 'export default [() => <h1>{TITLE}</h1>];', ''].join(
      '\n',
    );
    const result = applyEditBatch(source, [
      instanceEdit(source, [['<h1', 0, 0]], text('Hello there', 'Hello')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain("const TITLE = 'Hello there';");
  });

  it('refuses to rewrite a value it cannot read', () => {
    const source = [
      'const Card = ({ title }: { title: string }) => <h3>{title.toUpperCase()}!</h3>;',
      'export default [() => <Card title="One" />];',
      '',
    ].join('\n');
    const trail: Step[] = [
      ['<h3', 0, 0],
      ['<Card', 0, 0],
    ];
    const blocked = applyEditBatch(source, [instanceEdit(source, trail, text('TWO!', 'ONE!'))]);
    expect(blocked.results[0].ok).toBe(false);
    expect(blocked.source).toBe(source);

    const wording = applyEditBatch(source, [instanceEdit(source, trail, text('ONE?', 'ONE!'))]);
    expect(wording.results).toEqual([{ ok: true, shared: true }]);
    expect(wording.source).toContain('<h3>{title.toUpperCase()}?</h3>');
  });

  it('keeps later trails valid after an earlier edit moves the source', () => {
    const source = cards(['One', 'Two']);
    const result = applyEditBatch(source, [
      instanceEdit(source, cardTrail(0), text('A much longer first title', 'One')),
      instanceEdit(source, cardTrail(1), text('Second', 'Two')),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }]);
    expect(result.source).toBe(cards(['A much longer first title', 'Second']));
  });
});

describe('instance-scoped text edits / several values in one element', () => {
  const named = [
    'const Person = ({ first, last }: { first: string; last: string }) => (',
    '  <h3>{first}{last}</h3>',
    ');',
    'export default [() => (',
    '  <section>',
    '    <Person first="Ada" last="Lovelace" />',
    '    <Person first="Alan" last="Turing" />',
    '  </section>',
    ')];',
    '',
  ].join('\n');
  const trail: Step[] = [
    ['<h3', 0, 0],
    ['<Person', 1, 1],
    ['<section', 0, 0],
  ];

  it('extends the value the caret was in when two values touch', () => {
    const result = applyEditBatch(named, [
      instanceEdit(named, trail, text('AlanTurings', 'AlanTuring')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(named.replace('last="Turing"', 'last="Turings"'));
  });

  it('keeps the value that still reads the same when a split is ambiguous', () => {
    const source = named.replace('{first}{last}', '{first}. {last}');
    const result = applyEditBatch(source, [
      instanceEdit(source, trail, text('Alan. M. Turing', 'Alan. Turing')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(source.replace('last="Turing"', 'last="M. Turing"'));
  });
});

describe('instance-scoped image replacement', () => {
  const image = (assetPath = './assets/fresh.png'): EditOp[] => [
    { kind: 'set-attr-asset', attr: 'src', assetPath },
  ];
  const gallery = (cards: string[], component = 'const Card = ({ src }) => <img src={src} />;') =>
    [
      "import one from './assets/one.png';",
      "import two from './assets/two.png';",
      component,
      'export default [() => (',
      '  <section>',
      ...cards.map((card) => `    ${card}`),
      '  </section>',
      ')];',
      '',
    ].join('\n');
  const withImport = (source: string) =>
    source.replace(
      "import two from './assets/two.png';\n",
      "import two from './assets/two.png';\nimport fresh from './assets/fresh.png';\n\n",
    );
  const cardTrail = (card: number): Step[] => [
    ['<img', 0, 0],
    ['<Card', card, card],
    ['<section', 0, 0],
  ];

  it('replaces the image the clicked card passes', () => {
    const source = gallery(['<Card src={one} />', '<Card src={one} />']);
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(1), image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(withImport(gallery(['<Card src={one} />', '<Card src={fresh} />'])));
  });

  it('replaces a string url and reuses an existing import', () => {
    const source = gallery(['<Card src="https://example.com/a.png" />', '<Card src={one} />']);
    const result = applyEditBatch(source, [
      instanceEdit(source, cardTrail(0), image('./assets/two.png')),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(gallery(['<Card src={two} />', '<Card src={one} />']));
  });

  it('gives a card that passes no image its own prop', () => {
    const component = 'const Card = ({ src = one, title }) => <img src={src} alt={title} />;';
    const source = gallery(['<Card title="A" />', '<Card title="B" />'], component);
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(1), image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(
      withImport(gallery(['<Card title="A" />', '<Card title="B" src={fresh} />'], component)),
    );
  });

  it('writes behind a fallback expression', () => {
    const component = 'const Card = (props) => <img src={props.src ?? one} />;';
    const source = gallery(['<Card />', '<Card src={two} />'], component);
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(0), image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(
      withImport(gallery(['<Card src={fresh} />', '<Card src={two} />'], component)),
    );
  });

  const list = (entries: string[], item: string, extra = '') =>
    [
      "import one from './assets/one.png';",
      "import two from './assets/two.png';",
      `const ITEMS = [${entries.join(', ')}];`,
      extra,
      'export default [() => (',
      '  <section>',
      `    {ITEMS.map((item, i) => (${item}))}`,
      '  </section>',
      ')];',
      '',
    ].join('\n');

  it('replaces the list entry behind a mapped image', () => {
    const item = '<img key={i} src={item.src} />';
    const source = list(['{ src: one }', '{ src: one }'], item);
    const trail: Step[] = [
      ['<img', 0, 1],
      ['<section', 0, 0],
    ];
    const result = applyEditBatch(source, [instanceEdit(source, trail, image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(withImport(list(['{ src: one }', '{ src: fresh }'], item)));
  });

  it('replaces an entry of a list of images', () => {
    const source = list(['one', 'two'], '<img key={i} src={item} />');
    const trail: Step[] = [
      ['<img', 0, 0],
      ['<section', 0, 0],
    ];
    const result = applyEditBatch(source, [instanceEdit(source, trail, image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(withImport(list(['fresh', 'two'], '<img key={i} src={item} />')));
  });

  it('follows a mapped component down to the list entry', () => {
    const component = 'const Card = ({ src, title }) => <img src={src} alt={title} />;';
    const item = '<Card key={i} {...item} />';
    const source = list(["{ title: 'A', src: one }", "{ title: 'B' }", '{ src }'], item, component);
    const trail = (index: number): Step[] => [
      ['<img', 0, 0],
      ['<Card', 0, index],
      ['<section', 0, 0],
    ];
    const result = applyEditBatch(source, [
      instanceEdit(source, trail(0), image()),
      instanceEdit(source, trail(1), image('./assets/two.png')),
      instanceEdit(source, trail(2), image('./assets/two.png')),
    ]);
    expect(result.results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(result.source).toBe(
      withImport(
        list(
          ["{ title: 'A', src: fresh }", "{ title: 'B', src: two }", '{ src: two }'],
          item,
          component,
        ),
      ),
    );
  });

  it('changes a mapped call site for every item and says so', () => {
    const component = 'const Card = ({ src }) => <img src={src} />;';
    const item = '<Card key={i} src={one} />';
    const source = list(["'a'", "'b'"], item, component);
    const trail: Step[] = [
      ['<img', 0, 0],
      ['<Card', 0, 1],
      ['<section', 0, 0],
    ];
    const result = applyEditBatch(source, [instanceEdit(source, trail, image())]);
    expect(result.results).toEqual([{ ok: true, shared: true }]);
    expect(result.source).toBe(
      withImport(list(["'a'", "'b'"], '<Card key={i} src={fresh} />', component)),
    );
  });

  it('leaves an object shared through a const alone and changes the element', () => {
    const component = [
      'const media = { src: one };',
      'const Card = ({ media }) => <img src={media.src} />;',
    ].join('\n');
    const source = gallery(['<Card media={media} />', '<Card media={media} />'], component);
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(1), image())]);
    expect(result.results).toEqual([{ ok: true, shared: true }]);
    expect(result.source).toBe(
      withImport(
        gallery(
          ['<Card media={media} />', '<Card media={media} />'],
          component.replace('src={media.src}', 'src={fresh}'),
        ),
      ),
    );
  });

  it('writes into an object the card passes inline', () => {
    const component = 'const Card = ({ media }) => <img src={media.src} />;';
    const source = gallery(
      ['<Card media={{ src: one }} />', '<Card media={{ src: one }} />'],
      component,
    );
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(0), image())]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(
      withImport(
        gallery(['<Card media={{ src: fresh }} />', '<Card media={{ src: one }} />'], component),
      ),
    );
  });

  it('changes the image in place when the element names it directly', () => {
    const source = gallery(['<Card />', '<Card />'], 'const Card = () => <img src={one} />;');
    const result = applyEditBatch(source, [instanceEdit(source, cardTrail(0), image())]);
    expect(result.results).toEqual([{ ok: true, shared: true }]);
    expect(result.source).toBe(
      withImport(gallery(['<Card />', '<Card />'], 'const Card = () => <img src={fresh} />;')),
    );
  });

  it('changes the component for every card without a trail', () => {
    const source = gallery(['<Card src={one} />', '<Card src={two} />']);
    const result = applyEditBatch(source, [{ ...locate(source, '<img'), ops: image() }]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toContain('<img src={fresh} />');
    expect(result.source).toContain('<Card src={one} />');
  });
});

describe('instance-scoped text edits / defaults behind a list', () => {
  it('adds the edited default to the list entry, not the mapped call site', () => {
    const source = [
      "const ITEMS = [{ n: 1 }, { n: 2, title: 'Two' }];",
      "const Card = ({ n, title = 'Untitled' }) => <h3>{title}</h3>;",
      'export default [() => (',
      '  <section>',
      '    {ITEMS.map((item) => (<Card key={item.n} {...item} />))}',
      '  </section>',
      ')];',
      '',
    ].join('\n');
    const trail: Step[] = [
      ['<h3', 0, 0],
      ['<Card', 0, 0],
      ['<section', 0, 0],
    ];
    const result = applyEditBatch(source, [
      instanceEdit(source, trail, [{ kind: 'set-text', value: 'One', prevText: 'Untitled' }]),
    ]);
    expect(result.results).toEqual([{ ok: true }]);
    expect(result.source).toBe(source.replace('{ n: 1 }', "{ n: 1, title: 'One' }"));
  });
});
