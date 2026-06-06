#!/usr/bin/env node
/**
 * pi-mcp-bridge — MCP server that bridges Hermes to Windows.
 *
 * Architecture:
 *   Hermes (MacBook) --SSH--> pi-mcp-bridge.js --RPC--> pi --mode rpc
 *
 * v2.0 改进:
 *   - pi_bash 改走 lib/exec-bash.js（直连 shell，有超时保护）
 *   - 所有 handler 被 try-catch 包裹，异常不崩溃
 *   - Pi 子进程退出后自动重启（最多 3 次）
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { spawn } from "child_process";
import { createInterface } from "readline";
import { fileURLToPath } from "url";
import path from "path";

// v2.0: 导入新的 handler 模块
import { handlePiBash, handlePiRead, handlePiWrite } from "./lib/handlers.js";
import { execBash } from "./lib/exec-bash.js";
import { killProcessTree, killProcessTreeSync } from "./lib/process-tree.js";

export { execBash };

// ─── Pi RPC Client ───────────────────────────────────────────────────────────

const MAX_RESTART = 3;
const IDLE_TIMEOUT_MS = Number(process.env.PI_BRIDGE_IDLE_TIMEOUT_MS ?? 120000);

class PiRpcClient {
  constructor() {
    /** @type {import('child_process').ChildProcess|null} */
    this.proc = null;
    /** @type {string} */
    this._lastResponse = "";
    /** @type {(() => void)|null} */
    this._agentEndResolve = null;
    this._restartCount = 0;
    this._closing = false;
    this._restartTimer = null;
    this._rl = null;
  }

  /** Spawn `pi --mode rpc` and wire up JSONL event dispatch. */
  start() {
    const piBin = process.env.PI_BIN ||
      "C:\\Users\\anyis\\AppData\\Local\\pi-node\\current\\pi.cmd";
    this.proc = spawn("cmd.exe", ["/c", piBin, "--mode", "rpc", "--no-session"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const rl = createInterface({ input: this.proc.stdout });
    this._rl = rl;

    rl.on("line", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      switch (msg.type) {
        case "message_update": {
          const d = msg.assistantMessageEvent;
          if (d?.type === "text_delta") this._lastResponse += d.delta;
          break;
        }

        case "agent_end":
          if (this._agentEndResolve) {
            const resolve = this._agentEndResolve;
            this._agentEndResolve = null;
            const text = this._lastResponse;
            this._lastResponse = "";
            resolve(text);
          }
          break;

        default:
          break;
      }
    });

    this.proc.stderr.on("data", (d) => {
      const line = d.toString().trim();
      if (line) console.error("[pi stderr]", line);
    });

    // v2.0: 自动重启 Pi 进程
    this.proc.on("exit", (code) => {
      console.error(`[pi] exited with code ${code}`);
      this.proc = null;
      this._rl = null;

      if (!this._closing && this._restartCount < MAX_RESTART) {
        this._restartCount++;
        console.error(`[pi] restarting (attempt ${this._restartCount}/${MAX_RESTART}) in 2s...`);
        this._restartTimer = setTimeout(() => this.start(), 2000);
      } else {
        console.error(`[pi] max restart attempts (${MAX_RESTART}) reached, giving up`);
        // 清理等待中的 agent 请求
        if (this._agentEndResolve) {
          const resolve = this._agentEndResolve;
          this._agentEndResolve = null;
          resolve("(Pi agent is unavailable after multiple restart attempts)");
        }
      }
    });
  }

  /** Send a JSON command to Pi's stdin. */
  _send(cmd) {
    if (this.proc && this.proc.stdin.writable) {
      this.proc.stdin.write(JSON.stringify(cmd) + "\n");
    }
  }

  /**
   * Full agent loop: send a prompt to Pi, wait for agent_end.
   */
  async prompt(text) {
    if (this._agentEndResolve) {
      throw new Error("Pi agent is already processing a prompt");
    }
    this._lastResponse = "";
    const promise = new Promise((resolve) => {
      this._agentEndResolve = resolve;
    });
    this._send({ type: "prompt", message: text });
    return promise;
  }

  /** Clean shutdown. */
  async close() {
    this._closing = true;
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }

    if (this._agentEndResolve) {
      const resolve = this._agentEndResolve;
      this._agentEndResolve = null;
      resolve("(Pi bridge shutting down)");
    }

    try { this._rl?.close(); } catch {}

    const proc = this.proc;
    this.proc = null;
    if (!proc) return;

    try { proc.stdin?.end(); } catch {}
    await killProcessTree(proc.pid);
  }

  closeSync() {
    this._closing = true;
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }

    if (this._agentEndResolve) {
      const resolve = this._agentEndResolve;
      this._agentEndResolve = null;
      resolve("(Pi bridge shutting down)");
    }

    try { this._rl?.close(); } catch {}

    const proc = this.proc;
    this.proc = null;
    if (!proc) return;

    try { proc.stdin?.end(); } catch {}
    killProcessTreeSync(proc.pid);
  }
}

// ─── Tool definitions ────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: "pi_ask",
    description:
      "Send a free-form prompt to Pi (the coding agent on Windows). " +
      "Pi has read, write, edit, and bash tools and will autonomously work " +
      "through multi-step tasks. Returns Pi's final text response.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "The task or question for Pi",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "pi_bash",
    description:
      "Run a shell command on the Windows machine and return stdout/stderr. " +
      "Fast path — no LLM involved. v2.0: 30s timeout, auto-kill on hang.",
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: "Shell command to execute",
        },
        timeoutMs: {
          type: "number",
          description: "Optional timeout in ms (default: 30000)",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "pi_read",
    description: "Read a text file from the Windows filesystem. Fast path.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Absolute or relative path to the file",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "pi_write",
    description:
      "Create or overwrite a text file on the Windows filesystem. " +
      "Creates parent directories automatically. Fast path.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Absolute or relative path for the new file",
        },
        content: {
          type: "string",
          description: "Text content to write",
        },
      },
      required: ["path", "content"],
    },
  },
];

// ─── Server ──────────────────────────────────────────────────────────────────

const pi = new PiRpcClient();
let activeRequests = 0;
let idleTimer = null;

const server = new Server(
  { name: "pi-mcp-bridge", version: "2.0.0" },
  { capabilities: { tools: {} } },
);

// tools/list
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

export async function handleToolCall(name, args = {}) {
  switch (name) {
    // ── pi_ask: full agent loop ────────────────────────────────
    case "pi_ask": {
      try {
        if (!pi.proc) {
          throw new Error("Pi agent is not running");
        }
        const response = await pi.prompt(args.prompt);
        const text = response || "(Pi returned no text)";
        return { content: [{ type: "text", text }] };
      } catch (err) {
        return {
          content: [{ type: "text", text: `Pi agent error: ${err.message}` }],
          isError: true,
        };
      }
    }

    // ── pi_bash: v2.0 使用 execBash（直连 shell + 超时） ──────
    case "pi_bash":
      return await handlePiBash(args);

    // ── pi_read: v2.0 使用 handler 模块 ────────────────────────
    case "pi_read":
      return await handlePiRead(args);

    // ── pi_write: v2.0 使用 handler 模块 ───────────────────────
    case "pi_write":
      return await handlePiWrite(args);

    default:
      return {
        content: [{ type: "text", text: `Unknown tool: ${name}` }],
        isError: true,
      };
  }
}

// tools/call
server.setRequestHandler(CallToolRequestSchema, async (req) => withActivity(async () => {
  const { name, arguments: args } = req.params;
  return await handleToolCall(name, args);
}));

// ── Graceful shutdown ────────────────────────────────────────────────────────
let shuttingDown = false;

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  await pi.close();
  process.exit(exitCode);
}

async function withActivity(fn) {
  activeRequests++;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  try {
    return await fn();
  } finally {
    activeRequests--;
    resetIdleTimer();
  }
}

function resetIdleTimer() {
  if (!IDLE_TIMEOUT_MS || shuttingDown || activeRequests > 0) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    console.error(`[pi-mcp-bridge] idle for ${IDLE_TIMEOUT_MS}ms, shutting down`);
    shutdown(0).catch(() => process.exit(1));
  }, IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
}

const isMain = process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  process.on("SIGINT", () => { shutdown(0).catch(() => process.exit(1)); });
  process.on("SIGTERM", () => { shutdown(0).catch(() => process.exit(1)); });
  process.stdin.on("end", () => { shutdown(0).catch(() => process.exit(1)); });
  process.stdin.on("close", () => { shutdown(0).catch(() => process.exit(1)); });
  process.on("beforeExit", () => { pi.closeSync(); });
  process.on("exit", () => { pi.closeSync(); });

// ── Boot ─────────────────────────────────────────────────────────────────────
const transport = new StdioServerTransport();
pi.start();
await server.connect(transport);
resetIdleTimer();
console.error("[pi-mcp-bridge] v2.0 ready (bash with timeout, auto-restart)");
}
