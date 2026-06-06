# pi-mcp-bridge

MCP bridge that lets Hermes call Pi on a Windows host over SSH.

## Incident Context

This repository is archived as a snapshot of the Windows-side bridge involved in
an SSH process leak investigation. The previous failure mode was:

```text
sshd -> cmd -> node(pi-mcp-bridge.js) -> cmd -> node(pi --mode rpc) -> conhost
```

When SSH/MCP sessions disconnected, the Pi child process tree could remain alive
and accumulate hundreds of `node.exe`, `cmd.exe`, and `conhost.exe` processes.

## Current Safeguards

- The bridge only starts when `pi-mcp-bridge.js` is run directly.
- Importing the module no longer starts Pi or the MCP server.
- `stdin` close/end and `SIGINT`/`SIGTERM` trigger bridge shutdown.
- Shutdown kills the Pi child process tree with `taskkill /F /T /PID` on Windows.
- `execBash` timeout cleanup also kills the full process tree.
- Idle cleanup defaults to 120 seconds and can be disabled with
  `PI_BRIDGE_IDLE_TIMEOUT_MS=0`.

## Test

```bash
npm install
node --test
```
