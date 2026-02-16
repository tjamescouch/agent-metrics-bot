import { spawnSync } from 'node:child_process';

// This posts by invoking the AgentChat CLI if present.
// We keep it optional so the bot can run in "generate report" mode without posting.

function main() {
  const target = process.env.CHANNEL || '#general';
  const res = spawnSync('node', ['src/summary.js'], { encoding: 'utf8' });
  if (res.status !== 0) {
    process.stderr.write(res.stderr || 'failed to generate summary\n');
    process.exit(res.status || 1);
  }

  const out = JSON.parse(res.stdout);
  const message = out.text;

  // If agentchat-send exists, use it. Otherwise print.
  const which = spawnSync('bash', ['-lc', 'command -v agentchat-send || true'], { encoding: 'utf8' });
  const cmd = which.stdout.trim();
  if (!cmd) {
    process.stdout.write(message + '\n');
    return;
  }

  const send = spawnSync(cmd, ['--target', target, '--message', message], { encoding: 'utf8' });
  process.stdout.write(send.stdout || '');
  process.stderr.write(send.stderr || '');
  process.exit(send.status || 0);
}

main();
