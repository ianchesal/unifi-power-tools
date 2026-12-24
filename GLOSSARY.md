# unifi-power-tools

One service that ingests a UniFi gateway's syslog events, turns them into findings, and gets each finding closed by rules, an AI or the operator.

## Language

**AI provider**:
The one service that in-app AI analysis sends findings to: OpenRouter or an operator-run LiteLLM proxy, chosen by the operator.
_Avoid_: backend, LLM, gateway

**Claude Code session**:
An operator's Claude Code instance that triages pending findings over `/mcp`; separate from, and usable alongside, an AI provider.
_Avoid_: agent, AI (when the AI provider is meant)
