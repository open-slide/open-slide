'use client';

import { useState } from 'react';
import { Container, SectionHeading } from './frame';

const tweetUrl = 'https://x.com/samlambert/status/2066020380092051484?s=20';
const videoId = 'zxvyO5vnknI';
const repoUrl = 'https://github.com/open-slide/open-slide';
const card =
  'rounded-[20px] border border-[color:var(--color-rule-soft)] bg-[color:var(--color-panel)] transition-colors duration-300';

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

const thread: [Tweet, Tweet] = [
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

export function UsedBy({ githubStars }: { githubStars?: string | null }) {
  const [question, answer] = thread;

  return (
    <section id="used-by">
      <Container className="pb-24 sm:pb-32">
        <SectionHeading
          index={3}
          label="In the wild"
          title="Used by people who create engaging slides."
        />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
          <div className="flex flex-col gap-4 lg:col-span-2">
            <a
              data-reveal
              href={tweetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`group relative flex flex-1 flex-col justify-between gap-10 p-6 hover:border-[color:var(--color-rule)] sm:p-8 ${card}`}
            >
              <XGlyph className="absolute right-6 top-6 size-4 text-[color:var(--color-dim)] transition-colors group-hover:text-[color:var(--color-text)] sm:right-8 sm:top-8" />

              <div className="flex gap-3 pr-8">
                <img
                  src={question.avatar}
                  alt=""
                  className="mt-0.5 size-8 shrink-0 rounded-full object-cover"
                />
                <div>
                  <Byline tweet={question} />
                  <p className="mt-0.5 text-[15px] leading-[1.5] text-[color:var(--color-text-soft)]">
                    {question.body}
                  </p>
                </div>
              </div>

              <div>
                <p className="display whitespace-nowrap text-[44px] leading-[1.02] text-[color:var(--color-text)] sm:text-[56px]">
                  <span className="block">open-slide</span>
                  <span className="block">
                    <span className="mr-[0.2em] text-[color:var(--color-accent)]">+</span>
                    cursor
                  </span>
                </p>
                <div className="mt-6 flex items-center gap-3">
                  <img
                    src={answer.avatar}
                    alt=""
                    className="size-8 shrink-0 rounded-full object-cover"
                  />
                  <Byline tweet={answer} />
                </div>
              </div>
            </a>

            <a
              data-reveal
              href={repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`group flex items-center justify-between gap-6 px-6 py-5 hover:border-[color:var(--color-rule)] sm:px-8 sm:py-6 ${card}`}
            >
              <div className="flex items-baseline gap-3.5">
                <span className="display nums text-[40px] leading-none text-[color:var(--color-text)] sm:text-[44px]">
                  {githubStars ?? 'MIT'}
                </span>
                <span className="whitespace-nowrap text-[14.5px] text-[color:var(--color-muted)]">
                  {githubStars ? 'stars on GitHub' : 'licensed, open source'}
                </span>
              </div>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium text-[color:var(--color-text-soft)] transition-colors group-hover:text-[color:var(--color-text)]">
                <span className="max-sm:sr-only">Star the repo</span>
                <span
                  aria-hidden
                  className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                >
                  ↗
                </span>
              </span>
            </a>
          </div>

          <figure data-reveal className={`m-0 overflow-hidden lg:col-span-3 ${card}`}>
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

function Byline({ tweet }: { tweet: Tweet }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[14.5px] font-semibold tracking-[-0.01em] text-[color:var(--color-text)]">
        {tweet.name}
      </span>
      {tweet.org && <OrgBadge org={tweet.org} />}
      <span className="font-[family-name:var(--font-mono)] text-[12.5px] text-[color:var(--color-muted)]">
        {tweet.handle}
      </span>
    </div>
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
