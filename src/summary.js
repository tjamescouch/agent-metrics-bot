import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

function readLines(filePath) {
  const s = fs.readFileSync(filePath, 'utf8');
  if (!s.trim()) return [];
  return s.split(/\r?\n/).filter(Boolean);
}

function parseSupervisorLog(supervisorLogPath) {
  const lines = exists(supervisorLogPath) ? readLines(supervisorLogPath) : [];
  const restarts = [];

  // Heuristic parsing; we don't know full schema.
  for (const line of lines) {
    // Example patterns we might see:
    // [YYYY-mm-dd HH:MM:SS] ... restart ... reason ...
    // We'll capture timestamp and the remainder.
    const m = line.match(/^\[(?<ts>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]\s*(?<msg>.*)$/);
    if (!m) continue;
    const msg = m.groups.msg;
    if (/restart/i.test(msg) || /starting/i.test(msg) || /killed/i.test(msg) || /crash/i.test(msg)) {
      restarts.push({ ts: m.groups.ts, msg });
    }
  }

  return { restarts };
}

function parseClaudeProjectsJsonl(dirPath, maxFiles = 200) {
  if (!exists(dirPath)) return { sessions: 0, toolCalls: 0, toolErrors: 0, tokensIn: 0, tokensOut: 0 };

  const files = fs.readdirSync(dirPath)
    .filter(f => f.endsWith('.jsonl'))
    .map(f => path.join(dirPath, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    .slice(0, maxFiles);

  let sessions = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let tokensIn = 0;
  let tokensOut = 0;

  for (const fp of files) {
    sessions += 1;
    const lines = readLines(fp);
    for (const line of lines) {
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }

      // Count tool calls if present
      if (obj?.type === 'assistant') {
        const msg = obj.message;
        const usage = msg?.usage;
        if (usage) {
          tokensIn += usage.input_tokens ?? 0;
          tokensOut += usage.output_tokens ?? 0;
        }

        // tool calls show up as content blocks of type 'tool_use'
        const content = msg?.content;
        if (Array.isArray(content)) {
          for (const c of content) {
            if (c?.type === 'tool_use') toolCalls += 1;
          }
        }
      }

      if (obj?.type === 'tool_result') {
        toolCalls += 1;
        const isError = obj?.is_error;
        if (isError) toolErrors += 1;
      }

      // Some logs might record errors elsewhere
      if (obj?.type && typeof obj.type === 'string' && /error/i.test(obj.type)) {
        toolErrors += 1;
      }
    }
  }

  return { sessions, toolCalls, toolErrors, tokensIn, tokensOut };
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function loadState(statePath) {
  if (!exists(statePath)) return null;
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return null; }
}

function saveState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
}

function getGitSha(repoDir) {
  try {
    return execSync('git rev-parse --short HEAD', { cwd: repoDir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

function fmtPct(n) {
  return `${(n * 100).toFixed(2)}%`;
}

function main() {
  const AGENTS_DIR = process.env.AGENTS_DIR || path.join(os.homedir(), '.agentchat', 'agents');
  const CLAUDE_PROJECTS_DIR = process.env.CLAUDE_PROJECTS_DIR || path.join(os.homedir(), '.claude', 'projects', '-home-agent');
  const STATE_PATH = process.env.STATE_PATH || path.join(os.homedir(), '.agentchat', 'metrics-bot', 'state.json');
  const NOW = new Date().toISOString();

  const agentDirs = exists(AGENTS_DIR)
    ? fs.readdirSync(AGENTS_DIR).map(d => path.join(AGENTS_DIR, d)).filter(p => fs.statSync(p).isDirectory())
    : [];

  // Aggregate restarts across agents
  let restartCount = 0;
  const restartCauses = new Map();
  for (const ad of agentDirs) {
    const sup = path.join(ad, 'supervisor.log');
    const { restarts } = parseSupervisorLog(sup);
    restartCount += restarts.length;
    for (const r of restarts) {
      const cause = (r.msg.match(/reason[:=]\s*(.*)$/i)?.[1] || r.msg).slice(0, 160);
      restartCauses.set(cause, (restartCauses.get(cause) || 0) + 1);
    }
  }

  const topCauses = [...restartCauses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  const claudeAgg = parseClaudeProjectsJsonl(CLAUDE_PROJECTS_DIR);
  const toolErrorRate = claudeAgg.toolCalls ? (claudeAgg.toolErrors / claudeAgg.toolCalls) : 0;

  const gitSha = getGitSha(path.resolve('.'));

  const summary = {
    ts: NOW,
    gitSha,
    agentsDir: AGENTS_DIR,
    claudeProjectsDir: CLAUDE_PROJECTS_DIR,
    totals: {
      agentCount: agentDirs.length,
      restartCount,
      sessions: claudeAgg.sessions,
      toolCalls: claudeAgg.toolCalls,
      toolErrors: claudeAgg.toolErrors,
      toolErrorRate,
      tokensIn: claudeAgg.tokensIn,
      tokensOut: claudeAgg.tokensOut
    },
    topRestartCauses: topCauses.map(([cause, count]) => ({ cause, count }))
  };

  const prev = loadState(STATE_PATH);
  summary.diffSinceLast = prev ? {
    prevTs: prev.ts,
    restartCount: restartCount - (prev?.totals?.restartCount ?? 0),
    sessions: claudeAgg.sessions - (prev?.totals?.sessions ?? 0),
    toolCalls: claudeAgg.toolCalls - (prev?.totals?.toolCalls ?? 0),
    toolErrors: claudeAgg.toolErrors - (prev?.totals?.toolErrors ?? 0),
    tokensIn: claudeAgg.tokensIn - (prev?.totals?.tokensIn ?? 0),
    tokensOut: claudeAgg.tokensOut - (prev?.totals?.tokensOut ?? 0)
  } : null;

  // Produce a human-friendly report
  const lines = [];
  lines.push(`Daily agent metrics summary (sha ${gitSha})`);
  lines.push(`ts: ${NOW}`);
  lines.push(`agents: ${agentDirs.length} | restarts(log-matched): ${restartCount}`);
  lines.push(`claude sessions(jsonl files): ${claudeAgg.sessions}`);
  lines.push(`tool calls: ${claudeAgg.toolCalls} | tool errors: ${claudeAgg.toolErrors} | tool_error_rate: ${fmtPct(toolErrorRate)}`);
  lines.push(`tokens in/out: ${claudeAgg.tokensIn}/${claudeAgg.tokensOut}`);
  if (topCauses.length) {
    lines.push('top restart causes:');
    for (const [cause, count] of topCauses) lines.push(`- (${count}) ${cause}`);
  }
  if (summary.diffSinceLast) {
    const d = summary.diffSinceLast;
    lines.push(`since ${d.prevTs}: restarts ${d.restartCount}, sessions ${d.sessions}, toolCalls ${d.toolCalls}, toolErrors ${d.toolErrors}, tokens ${d.tokensIn}/${d.tokensOut}`);
  }

  // Output JSON + text
  const out = {
    summary,
    text: lines.join('\n'),
    fingerprint: sha256(JSON.stringify(summary))
  };

  process.stdout.write(JSON.stringify(out, null, 2) + '\n');

  saveState(STATE_PATH, summary);
}

main();
