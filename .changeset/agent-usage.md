---
"@nota/desktop": patch
---

Agents can learn Nota from the binary: `nota guide` prints the agent guide, errors carry a hint with the next step, and `nota append` / `nota edit --body -` edit notes like the MCP tools do. A local usage log (on by default, metadata only, `NOTA_USAGE=off` turns it off) records CLI commands and MCP tool calls with an optional intent; `nota usage` summarises it, `nota feedback` and the MCP tool `send_feedback` add feedback, and `NOTA_SERVER_USAGE=on` logs the server's `/mcp` calls.
