import type { ReactNode } from 'react';
import { AgentLogos } from './agents';
import { Container, SectionHeading } from './frame';
import { AgentApplyVisual, VisualEditorVisual } from './inspector';
import { PrimitivesVisual } from './primitives';
import { PromptComposer } from './prompt-composer';

const mono = 'font-[family-name:var(--font-mono)] text-[13px] text-[color:var(--color-text)]';

export function Features() {
  return (
    <section id="features">
      <Container className="pb-24 sm:pb-32">
        <SectionHeading index={2} label="Features" title="Just React, plus a visual editor." />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <FeatureCard
            wide
            title="A slide is a file."
            body="One React component per page."
            visual={<PrimitivesVisual />}
          />

          <FeatureCard
            title="Prompt to deck."
            body={
              <>
                <span className={mono}>/create-slide</span> drafts every page.
              </>
            }
            visual={<PromptComposer />}
          />

          <FeatureCard
            title="Bring your own agent."
            body="If it edits React, it works."
            visual={<AgentLogos />}
          />

          <FeatureCard
            title="Comment. The agent applies."
            body={
              <>
                Leave a note, run <span className={mono}>/apply-comments</span>.
              </>
            }
            visual={<AgentApplyVisual />}
          />

          <FeatureCard
            title="Click. Tweak. Save."
            body="Text, type, and color, right on the canvas."
            visual={<VisualEditorVisual />}
          />
        </div>
      </Container>
    </section>
  );
}

function FeatureCard({
  title,
  body,
  visual,
  wide = false,
}: {
  title: string;
  body: ReactNode;
  visual: ReactNode;
  wide?: boolean;
}) {
  return (
    <article
      data-reveal
      className={`flex flex-col overflow-hidden rounded-[20px] border border-[color:var(--color-rule-soft)] bg-[color:var(--color-panel)] transition-colors duration-300 hover:border-[color:var(--color-rule)] ${
        wide ? 'lg:col-span-2' : ''
      }`}
    >
      <div className="flex flex-1 items-center justify-center bg-[color:var(--color-panel-hi)] p-6 sm:p-8">
        <div className="w-full">{visual}</div>
      </div>
      <div
        className={`flex flex-col gap-1.5 px-6 py-5 sm:px-7 sm:py-6 ${
          wide ? 'sm:flex-row sm:items-baseline sm:justify-between sm:gap-6' : ''
        }`}
      >
        <h3 className="display text-[23px] leading-[1.15] text-[color:var(--color-text)]">
          {title}
        </h3>
        <p className="text-[14.5px] leading-[1.55] text-[color:var(--color-muted)]">{body}</p>
      </div>
    </article>
  );
}
