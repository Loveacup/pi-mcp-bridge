/**
 * MCP tool handler 错误容错测试 — RED 阶段
 * 
 * 验证 pi_bash handler:
 * 1. 使用 execBash（有超时）而非 pi.bash()（无超时）
 * 2. 被 try-catch 包裹，坏命令返回 isError 而非抛异常
 * 3. 超时不卡死 MCP server
 * 
 * 运行: node --test test/handler.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';

// 导入新模块（目前不存在 → RED）
let handlePiBash;
try {
  const mod = await import('../lib/handlers.js');
  handlePiBash = mod.handlePiBash;
} catch (e) {
  console.error('[RED] lib/handlers.js 模块未找到 — 符合预期');
}

describe('handlePiBash() — 错误容错', () => {
  it('简单命令返回正常结果', async () => {
    if (!handlePiBash) throw new Error('模块未加载 — RED 阶段');
    
    const result = await handlePiBash({ command: 'echo ok' });
    assert.equal(result.isError, false);
    assert.ok(result.content[0].text.includes('ok'));
  });

  it('非零退出码返回 isError=true（不抛异常）', async () => {
    if (!handlePiBash) throw new Error('模块未加载 — RED 阶段');

    const result = await handlePiBash({ command: 'exit /b 1' });
    assert.equal(result.isError, true,
      `非零退出码应 isError=true，实际: ${JSON.stringify(result)}`);
    assert.ok(result.content, '应有 content 字段');
  });

  it('超时命令返回 isError=true（不抛异常）', async () => {
    if (!handlePiBash) throw new Error('模块未加载 — RED 阶段');

    const result = await handlePiBash({ 
      command: 'ping -n 15 127.0.0.1 > nul',
      timeoutMs: 2000 
    });

    assert.equal(result.isError, true, '超时应 isError=true');
    assert.ok(
      result.content[0].text.toLowerCase().includes('timeout') ||
      result.content[0].text.toLowerCase().includes('timed out') ||
      result.content[0].text.toLowerCase().includes('error'),
      `错误信息应说明原因: ${result.content[0].text.substring(0, 100)}`
    );
  });

  it('空命令返回 isError=true', async () => {
    if (!handlePiBash) throw new Error('模块未加载 — RED 阶段');

    const result = await handlePiBash({ command: '' });
    assert.equal(result.isError, true);
  });
});
