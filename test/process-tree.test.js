import { describe, it } from 'node:test';
import assert from 'node:assert';
import { spawn, execFile } from 'child_process';
import { promisify } from 'util';
import { killProcessTree } from '../lib/process-tree.js';

const execFileAsync = promisify(execFile);

async function countMarkedNodeOrCmd(marker) {
  const script = [
    'Get-CimInstance Win32_Process',
    `Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'cmd.exe') -and $_.CommandLine -match '${marker}' }`,
    'Measure-Object',
    '% Count',
  ].join(' | ');
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', script]);
  return Number(stdout.trim());
}

describe('killProcessTree()', () => {
  it('kills cmd.exe grandchildren on Windows', async () => {
    const marker = `pi_bridge_tree_kill_${Date.now()}`;
    const child = spawn(
      'cmd.exe',
      ['/c', 'node', '-e', `process.title='${marker}'; setInterval(()=>{},1000)`],
      { stdio: 'ignore', windowsHide: true },
    );

    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.ok(await countMarkedNodeOrCmd(marker) >= 1);

    await killProcessTree(child.pid);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    assert.equal(await countMarkedNodeOrCmd(marker), 0);
  });
});
