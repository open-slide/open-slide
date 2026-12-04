import { FaqItem } from './faq-item';
import { Container, SectionFolio } from './frame';

export type QA = { q: string; a: string };

export const faqs: QA[] = [
  {
    q: 'What is open-slide?',
    a: 'open-slide is a React-first slide framework where each slide is a .tsx file rendered on a fixed 1920×1080 canvas. Decks are arbitrary code — versioned in your repo, reviewable in pull requests, and authored alongside (or by) AI agents like Claude Code, Cursor, Codex, and Gemini.',
  },
  {
    q: 'How is open-slide different from Reveal.js, Slidev, or Spectacle?',
    a: 'Other frameworks lean on Markdown, a DSL, or a constrained component library. open-slide gives each slide a full React component on a 1920×1080 canvas, so you can compose any layout, animation, or data visualization you can write in code. The trade-off is fewer guardrails, more control — designed for teams who already think in components.',
  },
  {
    q: 'Which AI coding agents work with open-slide?',
    a: 'Any agent that edits React works. open-slide ships skills for Claude Code, and the same files are editable by Codex, Cursor, Gemini CLI, OpenCode, Windsurf, Zed, and any other tool that can read and write .tsx files. There is no proprietary protocol — agents work because slides are just code.',
  },
  {
    q: 'Do I need to know React to use open-slide?',
    a: 'Basic React knowledge helps, but agents can author the React for you. Many users describe slides in natural language and let the agent generate the .tsx file, then iterate visually using the in-browser inspector. Knowing React unlocks the ceiling; not knowing it is fine for the floor.',
  },
  {
    q: 'How do I get started with open-slide?',
    a: 'Run `npx @open-slide/cli init` to scaffold a workspace. The CLI sets up the @open-slide/core runtime, the dev server, and example slides. Open the dev server in your browser, ask your agent to draft a deck, and iterate with the visual inspector or by leaving @slide-comment markers in the source.',
  },
  {
    q: 'Can I search across decks I have already deployed?',
    a: 'Yes. The Open Slide extension for Raycast searches titles, themes, speaker notes, and page copy across every deployed site you add, then opens the deck at the page that matched. Paste a deployed URL and the extension scans it — nothing to add to your deck repo. Install it at raycast.com/ridemountainpig/open-slide.',
  },
  {
    q: 'Is open-slide open source?',
    a: 'Yes. open-slide is MIT-licensed. The runtime ships as @open-slide/core on npm and the scaffolder as @open-slide/cli. Source lives at github.com/open-slide/open-slide.',
  },
];

export function FAQ() {
  return (
    <section id="faq">
      <Container className="pb-24 sm:pb-32">
        <div data-reveal>
          <SectionFolio index={4} label="FAQ" />
        </div>

        <div className="mt-16 grid grid-cols-1 gap-x-10 gap-y-10 sm:mt-24 lg:grid-cols-12">
          <div data-reveal="stagger" className="flex flex-col gap-5 lg:col-span-4">
            <h2 className="display text-balance text-[36px] leading-[1.04] text-[color:var(--color-text)] sm:text-[48px] lg:text-[56px]">
              Questions, answered.
            </h2>
            <p className="max-w-[30ch] text-pretty text-[15.5px] leading-[1.6] text-[color:var(--color-text-soft)]">
              Something else on your mind?{' '}
              <a
                href="https://github.com/open-slide/open-slide/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[color:var(--color-text)] underline decoration-[color:var(--color-rule)] underline-offset-4 transition-colors hover:decoration-[color:var(--color-dim)]"
              >
                Open an issue
              </a>
              .
            </p>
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
