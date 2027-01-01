type Agent = {
  name: string;
  file: string;
  url: string;
  colored?: boolean;
};

const agents: Agent[] = [
  { name: 'Claude Code', file: 'claude', url: 'https://claude.com/claude-code', colored: true },
  { name: 'Codex', file: 'codex-light', url: 'https://openai.com/codex' },
  { name: 'Cursor', file: 'cursor-light', url: 'https://cursor.com' },
  {
    name: 'Gemini CLI',
    file: 'gemini',
    url: 'https://github.com/google-gemini/gemini-cli',
    colored: true,
  },
  { name: 'OpenCode', file: 'opencode-mono', url: 'https://opencode.ai' },
  { name: 'Windsurf', file: 'windsurf-light', url: 'https://windsurf.com' },
  { name: 'Zed', file: 'zed-light', url: 'https://zed.dev' },
];

export function AgentLogos() {
  return (
    <ul className="grid w-full grid-cols-7">
      {agents.map((agent) => (
        <li key={agent.file} className="flex justify-center">
          <a
            href={agent.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={agent.name}
            title={agent.name}
            className="group/agent pressable flex size-10 items-center justify-center rounded-xl hover:bg-[color:var(--color-panel)] hover:shadow-[var(--shadow-edge)] sm:size-14"
          >
            <img
              src={`/assets/${agent.file}.svg`}
              alt=""
              className={`agent-mono h-6 w-auto transition-[filter,opacity] duration-300 group-hover/agent:opacity-100 sm:h-7 ${
                agent.colored ? 'group-hover/agent:[filter:none]' : ''
              }`}
            />
          </a>
        </li>
      ))}
    </ul>
  );
}
