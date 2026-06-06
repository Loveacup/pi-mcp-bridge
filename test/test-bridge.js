/**
 * pi-mcp-bridge 稳定性测试
 * 
 * 运行: node --test test/test-bridge.js
 * Node 20+ 原生 test runner
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import { spawn } from 'child_process';

// ═══════════════════════════════════════════════════════════════
// TEST 1: bash 命令超时保护
// ═══════════════════════════════════════════════════════════════
describe('execBash() — 直接 shell 执行', () => {
  // 动态导入 bridge 模块中的 execBash
  // 注意：此函数目前不存在于 bridge 中，测试会先 FAIL
  let execBash;

  beforeEach(async () => {
    // 尝试导入新函数（目前不存在，预期失败）
    const bridge = await import('../pi-mcp-bridge.js');
    execBash = bridge.execBash;
  });

  it('应该在 3 秒内执行完简单命令', async () => {
    const start = Date.now();
    const result = await execBash('echo hello-world-test');
    const elapsed = Date.now() - start;

    assert.ok(result.output.includes('hello-world-test'), 
      '应该包含输出文本');
    assert.equal(result.exitCode, 0, 
      '简单命令退出码应为 0');
    assert.ok(elapsed < 3000, 
      `执行应在 3s 内完成，实际 ${elapsed}ms`);
  });

  it('应该在超时后杀死挂起的命令并返回错误', async () => {
    // powershell Start-Sleep 模拟挂起
    try {
      await execBash('ping -n 8 127.0.0.1 > nul', { timeoutMs: 2000 });
      assert.fail('应该抛出超时错误');
    } catch (err) {
      assert.ok(err.message.includes('timeout') || err.message.includes('timed out'),
        `错误信息应包含 timeout，实际: ${err.message}`);
    }
  });

  it('应该返回非零退出码但不抛异常', async () => {
    const result = await execBash('cmd /c "exit 1"');
    assert.equal(result.exitCode, 1, 
      '退出码应为 1');
    assert.ok(typeof result.output === 'string',
      '应该返回输出字符串');
  });

  it('应该捕获不存在的命令并返回错误', async () => {
    const result = await execBash('this_command_does_not_exist_xyz');
    assert.notEqual(result.exitCode, 0,
      '不存在的命令退出码不应为 0');
  });
});

// ═══════════════════════════════════════════════════════════════
// TEST 2: tool handler 错误处理（不崩溃 MCP server）
// ═══════════════════════════════════════════════════════════════
describe('MCP tool handler — 错误容错', () => {
  let handleToolCall;

  beforeEach(async () => {
    const bridge = await import('../pi-mcp-bridge.js');
    handleToolCall = bridge.handleToolCall;
  });

  it('pi_bash: 坏命令应返回 isError 而非抛异常', async () => {
    const result = await handleToolCall('pi_bash', {
      command: 'cmd /c "exit 42"'
    });
    
    assert.ok(result.content, '应该有 content 字段');
    assert.equal(result.isError, true,
      `非零退出码应标记 isError，实际: ${JSON.stringify(result)}`);
  });

  it('pi_bash: 超时命令应返回错误而非抛异常', async () => {
    const result = await handleToolCall('pi_bash', {
      command: 'ping -n 8 127.0.0.1 > nul',
      timeoutMs: 2000
    });

    assert.equal(result.isError, true,
      '超时应标记 isError');
    assert.ok(
      result.content[0].text.includes('timeout') || 
      result.content[0].text.includes('timed out') ||
      result.content[0].text.includes('Error'),
      `错误信息应说明原因，实际: ${result.content[0].text.substring(0, 100)}`
    );
  });

  it('pi_bash: 空命令应返回错误', async () => {
    const result = await handleToolCall('pi_bash', { command: '' });
    assert.equal(result.isError, true);
  });

  it('pi_ask: 也应被 try-catch 保护', async () => {
    // pi_ask 在 Pi 不可用时应返回错误而非崩溃
    const result = await handleToolCall('pi_ask', {
      prompt: 'test prompt'
    });
    // 无论成功与否，不应抛未捕获异常
    assert.ok(result.content, '应有 content 字段');
  });
});

// ═══════════════════════════════════════════════════════════════
// TEST 3: 隔离验证 — execBash 不依赖 Pi agent
// ═══════════════════════════════════════════════════════════════
describe('execBash() 独立性', () => {
  it('不应依赖 Pi 进程存在', async () => {
    // 即使 Pi agent 没运行，execBash 也应正常工作
    // 因为它直接用 child_process，不经过 Pi
    const bridge = await import('../pi-mcp-bridge.js');
    const { execBash } = bridge;

    const result = await execBash('echo independent-test');
    assert.ok(result.output.includes('independent-test'),
      'execBash 应独立工作，不依赖 Pi');
  });
});
