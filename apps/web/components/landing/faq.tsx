import { FaqItem } from './faq-item';
import { Container, SectionFolio } from './frame';

export type QA = { q: string; a: string };

export const faqs: QA[] = [
  {
    q: 'What is open-slide?',
    a: 'A slide framework where every deck is React or Svelte code on a 1920×1080 canvas — versioned in your repo and written by you or your agent.',
  },
  {
    q: 'How is it different from Reveal.js or Slidev?',
    a: 'They lean on Markdown or preset layouts. open-slide gives each page a full React or Svelte component: fewer guardrails, more control.',
  },
  {
    q: 'Which agents work with open-slide?',
    a: 'Any agent that edits React or Svelte, including Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Windsurf, and Zed.',
  },
  {
    q: 'Do I need to know React or Svelte?',
    a: 'No. Describe the slides, let your agent write them, then adjust visually in the browser. Knowing either framework just takes you further.',
  },
  {
    q: 'Is open-slide open source?',
    a: 'Yes. open-slide is MIT-licensed. The React runtime ships as @open-slide/react, the Svelte runtime as @open-slide/svelte, and the scaffolder as @open-slide/cli. Existing @open-slide/core installations continue to work. Source lives at github.com/open-slide/open-slide.',
  },
];

export function FAQ() {
  return (
    <section id="faq">
      <Container className="pb-24 sm:pb-32">
        <div data-reveal>
          <SectionFolio index={4} label="FAQ" />
        </div>

        <div className="mt-12 grid grid-cols-1 gap-x-10 gap-y-10 sm:mt-16 lg:grid-cols-12">
          <div data-reveal="stagger" className="flex flex-col gap-5 lg:col-span-4">
            <h2 className="display text-balance text-[36px] leading-[1.04] text-[color:var(--color-text)] sm:text-[48px] lg:text-[56px]">
              Questions, answered.
            </h2>
            <a
              href="https://github.com/open-slide/open-slide/issues"
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-center gap-1.5 self-start text-[15px] font-medium text-[color:var(--color-muted)] transition-colors hover:text-[color:var(--color-text)]"
            >
              Open an issue
              <span
                aria-hidden
                className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              >
                ↗
              </span>
            </a>
          </div>

          <dl
            data-reveal="stagger"
            className="divide-y divide-[color:var(--color-rule-soft)] border-y border-[color:var(--color-rule-soft)] lg:col-span-8"
          >
            {faqs.map((item, idx) => (
              <FaqItem key={item.q} item={item} index={idx} />
            ))}
          </dl>
        </div>
      </Container>
    </section>
  );
}
