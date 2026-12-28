import type { ReactNode } from 'react';
import { AgentIconList } from './agent-icon-list';
import { Container, SectionHeading } from './frame';

type Step = {
  title: string;
  code: {
    prompt: string;
    line: string;
    tail: ReactNode;
  };
};

const steps: Step[] = [
  {
    title: 'Spin up a workspace',
    code: {
      prompt: '$',
      line: 'npx @open-slide/cli init',
      tail: '✓ ready in 3s',
    },
  },
  {
    title: 'Ask your agent',
    code: {
      prompt: '›',
      line: '/create-slide for Q2 roadmap',
      tail: <AgentIconList />,
    },
  },
  {
    title: 'Present it live',
    code: {
      prompt: 'F',
      line: 'to go fullscreen',
      tail: 'P for presenter view',
    },
  },
];

const SLASH_COMMAND = /\/[a-z][a-z-]*/g;

function renderLine(line: string) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of line.matchAll(SLASH_COMMAND)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(line.slice(last, start));
    const cmd = match[0];
    parts.push(
      <span key={`cmd-${start}`}>
        <span className="text-[color:var(--color-accent)]">/</span>
        <span className="text-[color:var(--color-accent-soft)]">{cmd.slice(1)}</span>
      </span>,
    );
    last = start + cmd.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return <>{parts}</>;
}

export function HowItWorks() {
  return (
    <section id="how-it-works">
      <Container className="pt-10 pb-24 sm:pt-14 sm:pb-32">
        <SectionHeading index={1} label="How it works" title="Three steps to a live deck." />

        <ol className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {steps.map((s, i) => (
            <li
              key={s.title}
              data-reveal
              className="flex flex-col rounded-[20px] border border-[color:var(--color-rule-soft)] bg-[color:var(--color-panel)] p-6 transition-colors duration-300 hover:border-[color:var(--color-rule)] sm:p-7"
            >
              <span aria-hidden className="flex items-center gap-[5px]">
                {steps.map((other, j) => (
                  <span
                    key={other.title}
                    className={`w-[15px] ${j === i ? 'slide-mark' : 'slide-mark-hollow'}`}
                  />
                ))}
              </span>

              <h3 className="display mt-10 mb-7 text-[26px] leading-[1.1] sm:mt-12 sm:text-[28px]">
                {s.title}
              </h3>

              <div className="mt-auto rounded-xl bg-[color:var(--color-panel-hi)] px-4 py-3.5 font-[family-name:var(--font-mono)] text-[13px]">
                <div className="flex items-center gap-2">
                  <span className="text-[color:var(--color-accent)]">{s.code.prompt}</span>
                  <span className="truncate text-[color:var(--color-text)]">
                    {renderLine(s.code.line)}
                  </span>
                </div>
                <div className="mt-3 text-[10.5px] font-medium uppercase tracking-[0.14em] text-[color:var(--color-muted)]">
                  {s.code.tail}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}
