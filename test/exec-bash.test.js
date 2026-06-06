/**
 * execBash() 单元测试 — RED → GREEN
 * 
 * 运行: node --test test/exec-bash.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

const mod = await import('../lib/exec-bash.js');
const { execBash } = mod;

describe('execBash() — 带超时的 shell 执行器', () => {
  it('简单命令应在 3s 内正确执行', async () => {
    const start = Date.now();
    const result = await execBash('echo hello-from-test');
    const elapsed = Date.now() - start;

    assert.ok(result.output.includes('hello-from-test'));
    assert.equal(result.exitCode, 0);
    assert.ok(elapsed < 3000, `实际耗时 ${elapsed}ms`);
  });

  it('挂起命令应在超时后被杀死', async () => {
    // ping -n N 是 Windows 上可靠的延时方式
    try {
      await execBash('ping -n 8 127.0.0.1 > nul', { timeoutMs: 2000 });
      assert.fail('应该抛出超时错误');
    } catch (err) {
      assert.ok(
        err.message.toLowerCase().includes('timeout') ||
        err.message.toLowerCase().includes('timed out'),
        `错误应含 timeout: ${err.message}`
      );
    }
  });

  it('非零退出码不抛异常，正常返回 {output, exitCode}', async () => {
    const result = await execBash('exit /b 42');
    assert.equal(result.exitCode, 42,
      `期望 exitCode=42，实际=${result.exitCode}, output=${result.output.substring(0, 50)}`);
  });

  it('不存在命令应返回非零退出码', async () => {
    const result = await execBash('no_such_command_xyz');
    assert.notEqual(result.exitCode, 0);
  });

  it('空命令应快速返回错误', async () => {
    const result = await execBash('');
    assert.notEqual(result.exitCode, 0);
  });
});
