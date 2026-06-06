/**
 * handlers.js — MCP tool handler 函数
 * 
 * 每个 handler 被 try-catch 包裹，异常返回 isError 而非崩溃。
 */
import { execBash } from './exec-bash.js';
import fs from 'fs/promises';
import path from 'path';

/**
 * pi_bash handler — 直接 shell 执行（不经过 Pi agent）
 * @param {{ command: string, timeoutMs?: number }} args
 * @returns {Promise<{content: Array<{type: string, text: string}>, isError?: boolean}>}
 */
export async function handlePiBash(args) {
  try {
    const timeoutMs = args.timeoutMs ?? 30000;
    const { output, exitCode } = await execBash(args.command, { timeoutMs });

    return {
      content: [{ type: 'text', text: exitCode === 0 ? output : `[exit ${exitCode}]\n${output}` }],
      isError: exitCode !== 0,
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
}

/**
 * pi_read handler — 读文件
 */
export async function handlePiRead(args) {
  try {
    const content = await fs.readFile(args.path, 'utf-8');
    return { content: [{ type: 'text', text: content }] };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
}

/**
 * pi_write handler — 写文件
 */
export async function handlePiWrite(args) {
  try {
    await fs.mkdir(path.dirname(args.path), { recursive: true });
    await fs.writeFile(args.path, args.content, 'utf-8');
    return {
      content: [{ type: 'text', text: `OK — wrote ${args.path}` }],
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
}
