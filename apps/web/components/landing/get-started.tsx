import { ButtonLink } from './button';
import { CopyCommand } from './copy-command';
import { Container, SectionFolio, SlideStop } from './frame';

export function GetStarted() {
  return (
    <section id="install">
      <Container className="pb-20 sm:pb-24">
        <div
          data-reveal
          className="ember-slide flex flex-col rounded-[22px] px-6 py-6 sm:rounded-[36px] sm:px-10 sm:py-8 lg:aspect-[16/9] lg:px-14 lg:py-11"
        >
          <SectionFolio index={5} label="Get started" />

          <div className="flex flex-1 flex-col items-center justify-center gap-9 py-16 text-center sm:py-20 lg:py-0">
            <div className="flex flex-col items-center gap-6">
              <h2 className="display max-w-[14ch] text-balance text-[42px] leading-[1] sm:text-[64px] lg:text-[84px]">
                Author a deck in the next minute
                <SlideStop />
              </h2>
              <p className="max-w-[44ch] text-pretty text-[16px] leading-[1.55] text-white/90 sm:text-[18px]">
                One command, zero config. Free and open source under the MIT license. Your agent
                takes it from here.
              </p>
            </div>

            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <ButtonLink href="/docs" size="lg" variant="paper" arrow>
                Read the docs
              </ButtonLink>
              <CopyCommand
                command="npx @open-slide/cli init"
                location="footer-cta"
                size="lg"
                tone="ember"
              />
            </div>
          </div>

          <div aria-hidden className="caption flex items-center justify-between">
            <span>MIT licensed</span>
            <span>1920 × 1080</span>
          </div>
        </div>
      </Container>
    </section>
  );
}
