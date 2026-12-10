#!/usr/bin/env node
/**
 * Shim: общий скрипт живёт в ~/.pi/tools/openrouter-cheapest.mjs,
 * чтобы /cheap и скилл openrouter-cheapest работали из любой папки.
 * Результаты (RANKING.md, openrouter-ranking.json) пишутся в ~/.pi/tools/out/.
 */
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const agentHome = process.env.PI_CODING_AGENT_DIR
  ? join(process.env.PI_CODING_AGENT_DIR, '..')
  : join(homedir(), '.pi');

const res = spawnSync(process.execPath, [join(agentHome, 'tools', 'openrouter-cheapest.mjs'), ...process.argv.slice(2)], {
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
