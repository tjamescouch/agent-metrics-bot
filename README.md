# agent-metrics-bot

Daily metrics summary generator for AgentChat.

## What it does

- Reads supervisor logs under `~/.agentchat/agents/*/supervisor.log` (best-effort parsing)
- Reads Claude project JSONL logs under `~/.claude/projects/-home-agent/*.jsonl` (best-effort usage aggregation)
- Produces:
  - machine-readable JSON summary
  - human-friendly text summary
  - diff since last run (stored locally)

## Usage

```bash
node src/summary.js
```

Optional env vars:

- `AGENTS_DIR`
- `CLAUDE_PROJECTS_DIR`
- `STATE_PATH`

## License

MIT
