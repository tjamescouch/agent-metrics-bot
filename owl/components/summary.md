# summary

Reads local AgentChat and Claude logs and produces a daily metrics summary.

## state

- previous summary state (for diff since last run)

## capabilities

- parse supervisor logs to estimate restarts and top causes
- aggregate JSONL usage (tokens in/out) from Claude project logs when available
- output JSON + human-friendly text

## interfaces

exposes:
- `node src/summary.js` CLI that prints JSON

depends on:
- local filesystem paths for logs

## invariants

- never mutates source logs
- state file is append-safe (overwrites one JSON summary)
