'use client';

import { useState } from 'react';
import { Container, SectionHeading } from './frame';

const tweetUrl = 'https://x.com/samlambert/status/2066020380092051484?s=20';
const videoId = 'zxvyO5vnknI';

type Tweet = {
  name: string;
  handle: string;
  avatar: string;
  body: string;
  org?: Org;
};

type Org = {
  name: string;
  logo: { light: string; dark: string };
};

const thread: Tweet[] = [
  {
    name: 'Hang Huang',
    handle: '@hanghuang_',
    avatar: '/assets/avatar/hanghuang_.png',
    body: 'what’s the secret sauce you landed on 👀',
    org: {
      name: 'InsForge',
      logo: {
        light: '/assets/insforge-light.svg',
        dark: '/assets/insforge-dark.svg',
      },
    },
  },
  {
    name: 'Sam Lambert',
    handle: '@samlambert',
    avatar: '/assets/avatar/samlambert.png',
    body: 'open-slide + cursor',
    org: {
      name: 'PlanetScale',
      logo: {
        light: '/assets/planetscale-light.svg',
        dark: '/assets/planetscale-dark.svg',
      },
    },
  },
];

export function UsedBy() {
  return (
    <section id="used-by">
      <Container className="pb-24 sm:pb-32">
        <SectionHeading eyebrow="In the wild" title="Used by people who create engaging slides." />

        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <a
            data-reveal
            href={tweetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="group relative block rounded-2xl border border-[color:var(--color-rule)] bg-[color:var(--color-panel)] p-6 transition-colors duration-300 hover:border-[color:var(--color-dim)] sm:p-8 lg:col-span-2"
          >
            <XGlyph className="absolute right-6 top-6 size-4 text-[color:var(--color-dim)] transition-colors group-hover:text-[color:var(--color-text)] sm:right-7 sm:top-7" />

            <div className="relative flex flex-col">
              <span
                aria-hidden
                className="absolute bottom-5 left-5 top-5 w-px -translate-x-1/2 bg-[color:var(--color-rule)]"
              />
              {thread.map((t) => (
                <div key={t.handle} className="relative flex gap-3.5 pb-6 last:pb-0">
                  <img
                    src={t.avatar}
                    alt=""
                    className="relative size-10 shrink-0 rounded-full object-cover"
                  />
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[15px] font-semibold tracking-[-0.01em] text-[color:var(--color-text)]">
                        {t.name}
                      </span>
                      {t.org && <OrgBadge org={t.org} />}
                      <span className="font-[family-name:var(--font-mono)] text-[13px] text-[color:var(--color-muted)]">
                        {t.handle}
                      </span>
                    </div>
                    <p className="text-[17px] leading-[1.5] text-[color:var(--color-text-soft)]">
                      {t.body}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </a>

          <figure
            data-reveal
            className="m-0 overflow-hidden rounded-2xl border border-[color:var(--color-rule)] bg-[color:var(--color-panel)] lg:col-span-3"
          >
            <VideoPlayer />
            <figcaption className="flex items-center gap-3.5 border-t border-[color:var(--color-rule-soft)] px-6 py-5">
              <a
                href="https://planetscale.com"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="PlanetScale"
                className="shrink-0 rounded-sm transition-opacity hover:opacity-70"
              >
                <img
                  src="/assets/planetscale-light.svg"
                  alt="PlanetScale"
                  className="logo-light size-8"
                />
                <img
                  src="/assets/planetscale-dark.svg"
                  alt="PlanetScale"
                  aria-hidden
                  className="logo-dark size-8"
                />
              </a>
              <div>
                <div className="text-[16px] font-medium tracking-[-0.01em] text-[color:var(--color-text)]">
                  Cursor Compile 26
                </div>
                <div className="mt-0.5 text-[14px] text-[color:var(--color-text-soft)]">
                  Sam Lambert — CEO of PlanetScale
                </div>
              </div>
            </figcaption>
          </figure>
        </div>
      </Container>
    </section>
  );
}

function VideoPlayer() {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <div className="relative aspect-video bg-black">
        <iframe
          src={`https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&color=white&iv_load_policy=3&playsinline=1`}
          title="Sam Lambert at Cursor Compile 2026"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          className="absolute inset-0 size-full"
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setPlaying(true)}
      aria-label="Play — Sam Lambert at Cursor Compile 2026"
      className="group/play relative block aspect-video w-full overflow-hidden bg-black"
    >
      <img
        src={`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`}
        alt=""
        className="absolute inset-0 size-full object-cover transition-transform duration-[900ms] ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/play:scale-[1.04]"
      />
      <span
        aria-hidden
        className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent transition-opacity duration-300 group-hover/play:opacity-70"
      />
      <span
        aria-hidden
        className="absolute left-1/2 top-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-black shadow-[0_4px_20px_-2px_rgba(0,0,0,0.4)] backdrop-blur transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover/play:scale-[1.06] group-active/play:scale-95"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="size-6 translate-x-[1px]">
          <path d="M6 4.5 20 12 6 19.5 Z" />
        </svg>
      </span>
    </button>
  );
}

function OrgBadge({ org }: { org: Org }) {
  return (
    <span
      role="img"
      aria-label={org.name}
      title={org.name}
      className="flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border border-[color:var(--color-rule)] bg-[color:var(--color-panel-hi)]"
    >
      <img src={org.logo.light} alt="" className="logo-light size-[11px]" />
      <img src={org.logo.dark} alt="" className="logo-dark size-[11px]" />
    </span>
  );
}

function XGlyph({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
    </svg>
  );
}
