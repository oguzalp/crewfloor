async function environment({ run, fetch: fetchHealth, env, log }) {
  let failures = 0;
  for (const [bin, args] of [
    [process.execPath, ['--version']],
    ['docker', ['compose', 'ps']],
    [env.CODEX_BIN || 'codex', ['--version']],
    [env.CLAUDE_BIN || 'claude', ['--version']],
  ]) {
    try {
      run(bin, args);
    } catch (error) {
      failures += 1;
      log(error.message);
    }
  }
  try {
    const response = await fetchHealth(`${apiUrl(env)}/api/v1/health`);
    if (!response.ok) throw new Error(`API health returned ${response.status}`);
    log('API health:', await response.text());
  } catch (error) {
    failures += 1;
    log(`API is not healthy: ${error.message}`);
  }
  log('Host logs: .local/runner.log. Provider keys remain in host .env.');
  return failures === 0;
}

const apiUrl = (env) => env.API_URL || 'http://127.0.0.1:4310';

/** Agent findings from the API (#145), read with the runner token; errors never include it. */
async function agentReport({ fetch: fetchReport, env }) {
  if (!env.RUNNER_TOKEN) return { error: 'RUNNER_TOKEN is not set; run pnpm setup' };
  try {
    const response = await fetchReport(`${apiUrl(env)}/api/v1/doctor`, {
      headers: { authorization: `Bearer ${env.RUNNER_TOKEN}` },
    });
    if (!response.ok) return { error: `the doctor API returned ${response.status}` };
    return await response.json();
  } catch (error) {
    return { error: `the API is unreachable (${error.message})` };
  }
}

function hint(fix) {
  if (fix.kind === 'patch')
    return Object.entries(fix.patch)
      .map(([k, v]) => `set ${k} ${v}`)
      .join(', ');
  if (fix.kind === 'subagent-model') return `set subagent ${fix.slug} model ${fix.model}`;
  if (fix.kind === 'remove-mcp-grant') return `remove the ${fix.server} grant`;
  if (fix.kind === 'unassign-skill') return `unassign skill ${fix.slug}`;
  return fix.steps[0];
}

function printAgents(report, log) {
  log('Agents:');
  if (report.error) return log(`  not checked: ${report.error}`);
  for (const f of report.findings)
    log(
      `  ${f.severity.padEnd(5)} ${f.agentName ?? f.projectName ?? '-'}  ${f.ruleId}  ${f.title} → ${hint(f.fix)}`,
    );
  for (const x of report.skipped) log(`  skip  ${x.agentName}  ${x.reason}`);
  if (!report.findings.length && !report.skipped.length) log('  no findings');
}

/**
 * Environment checks, then the agent findings. `--agents` runs only the agent section, `--json`
 * prints only its JSON, `--strict` fails on any warning or when agents could not be checked.
 * Without them, the exit status depends on the environment checks only, as before.
 */
export async function doctor({ run, fetch, env = process.env, log = console.log, args = [] }) {
  const json = args.includes('--json');
  const agentsOnly = json || args.includes('--agents');
  const strict = args.includes('--strict');
  let ok = agentsOnly || (await environment({ run, fetch, env, log }));
  const report = await agentReport({ fetch, env });
  if (json) log(JSON.stringify(report, null, 2));
  else printAgents(report, log);
  if (report.error) return ok && !agentsOnly && !strict;
  if (strict && report.findings.some((f) => f.severity === 'warn')) ok = false;
  return ok;
}
