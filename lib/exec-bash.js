import { spawn } from 'child_process';
import { killProcessTree } from './process-tree.js';

/**
 * Run a command through Windows cmd.exe with timeout protection.
 *
 * On Windows, killing only cmd.exe can leave grandchildren running. Use
 * taskkill /T through killProcessTree() so node/conhost descendants are
 * collected too.
 *
 * @param {string} command
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{output: string, exitCode: number}>}
 */
export async function execBash(command, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 30000;

  if (!command || !command.trim()) {
    return { output: 'Error: empty command', exitCode: 1 };
  }

  return new Promise((resolve, reject) => {
    let isResolved = false;
    const proc = spawn('cmd.exe', ['/c', command], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      if (isResolved) return;
      isResolved = true;
      killProcessTree(proc.pid).catch(() => {});
      reject(new Error(`Command timed out after ${timeoutMs}ms: ${command.substring(0, 80)}`));
    }, timeoutMs);

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });

    proc.on('error', (err) => {
      if (isResolved) return;
      isResolved = true;
      clearTimeout(timer);
      resolve({ output: `Error: ${err.message}`, exitCode: 1 });
    });

    proc.on('close', (code) => {
      if (isResolved) return;
      isResolved = true;
      clearTimeout(timer);
      const output = stdout + (stderr ? '\n' + stderr : '');
      resolve({ output, exitCode: code ?? 1 });
    });
  });
}
