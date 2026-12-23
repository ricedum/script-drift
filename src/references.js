import { isMap, isScalar, isSeq, LineCounter, parseDocument } from 'yaml';

const shellFences = new Set(['', 'sh', 'bash', 'shell', 'zsh', 'pwsh', 'powershell', 'ps1', 'cmd', 'batch', 'console', 'shell-session']);
const rootDirectories = new Set(['.', './', '.\\']);
const npmRun = /^npm(?:\.cmd)?\s+run(?:-script)?\s+(?:"([\w:@./-]+)"|'([\w:@./-]+)'|([\w:@./-]+))(?=\s|$)(.*)$/;
const redirectedNpm = /(?:^|\s)(?:--if-present|--prefix|--workspace|--workspaces|--global|-w|-ws|-g)(?=\s|=|$)|(?:^|\s)-w[^\s-]/;

function callsInBlock(source, startLine, prompted = false) {
  if (/<<|(?:\\|`|\^)\r?\n/.test(source)) return [];

  const calls = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim();
    const prompt = /^(?:\$\s+|PS(?:\s+[^>]+)?>\s*)/i.exec(line);
    if (prompted && !prompt) continue;
    if (prompt) line = line.slice(prompt[0].length);
    if (/^(?:cd|chdir|pushd|popd|set-location|push-location|pop-location|sl)\b/i.test(line)) break;

    const command = npmRun.exec(line);
    if (!command || /[;&|<>$`]/.test(line)) continue;
    const script = command[1] ?? command[2] ?? command[3];
    const npmOptions = command[4].split(/\s--(?:\s|$)/, 1)[0].split(/\s+#/, 1)[0];
    if (!script.startsWith('-') && !redirectedNpm.test(npmOptions)) {
      calls.push({ script, line: startLine + index });
    }
  }
  return calls;
}

export function readmeCalls(source) {
  const calls = [];
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  let block;

  for (let index = 0; index < lines.length; index++) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (!block) {
      if (!marker || (marker[1][0] === '`' && marker[2].includes('`'))) continue;
      block = { fence: marker[1], language: marker[2].trim().split(/\s+/, 1)[0].toLowerCase(), firstLine: index + 1 };
      continue;
    }
    if (marker && marker[1][0] === block.fence[0] && marker[1].length >= block.fence.length && !marker[2].trim()) {
      if (shellFences.has(block.language)) {
        const prompted = block.language === 'console' || block.language === 'shell-session';
        calls.push(...callsInBlock(lines.slice(block.firstLine, index).join('\n'), block.firstLine + 1, prompted));
      }
      block = undefined;
    }
  }
  return calls;
}

export function workflowCalls(source, path) {
  const lineCounter = new LineCounter();
  const document = parseDocument(source, { lineCounter });
  if (document.errors.length > 0) {
    throw new Error(`${path}: ${document.errors[0].message.trim()}`);
  }

  const jobs = document.get('jobs');
  if (!isMap(jobs)) return [];
  const workflowDirectory = document.getIn(['defaults', 'run', 'working-directory']) ?? '.';
  const workflowShell = document.getIn(['defaults', 'run', 'shell']) ?? '';
  const calls = [];

  for (const { value: job } of jobs.items) {
    if (!isMap(job)) continue;
    const steps = job.get('steps');
    if (!isSeq(steps)) continue;
    const jobDirectory = job.getIn(['defaults', 'run', 'working-directory']) ?? workflowDirectory;
    const jobShell = job.getIn(['defaults', 'run', 'shell']) ?? workflowShell;

    for (const step of steps.items) {
      if (!isMap(step)) continue;
      const directory = step.get('working-directory') ?? jobDirectory;
      const shell = step.get('shell') ?? jobShell;
      const run = step.get('run', true);
      if (!rootDirectories.has(directory) || !shellFences.has(shell) || !isScalar(run) || typeof run.value !== 'string') continue;

      const runLine = lineCounter.linePos(run.range[0]).line;
      const lines = callsInBlock(run.value, 1);
      for (const { script } of lines) {
        if (!calls.some((call) => call.line === runLine && call.script === script)) {
          calls.push({ script, line: runLine });
        }
      }
    }
  }
  return calls;
}
