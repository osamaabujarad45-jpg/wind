# Fastship model routing and subscription value

Routing updated 6 December 2026; plan prices verified 27 November 2026. Dispatch with the owner rules in [AGENTS.md](../../AGENTS.md#subagent-models-and-effort--owner-rule-6-december-2026): the OpenAI Codex Hub primary review rule, speed mode (`serviceTier: priority`), multi-account parallel sharding, failover order and the lead's time limits all live there. Check current prices, allowance and account limits before proposing a purchase.

## Codex Hub 5-seat Business pool routing (verified 6 December 2026)

- **Architecture:** On this host, `codex_hub` routes through `codex_hub_guard` (`127.0.0.1:8318`, stripping huge `Retry-After` headers and auto-recovering transient 503 overload blips) into local CLIProxyAPI (`127.0.0.1:8317`) across 5 ChatGPT Business seats with `round-robin`, `session-affinity: true` (45m TTL), `session-affinity-subagents: false` (distinct parallel `delegate_task` runs spread across different seats), `session-affinity-rebind-on: "any"`, `model-level-cooling: true`, `transient-error-cooldown-seconds: -1`, and `request_max_retries = 0` / `stream_max_retries = 0` in Codex Hub config so model-wide `503` or 5/5 quota limits fail fast instead of sleeping for hours on `Retry-After`.
- **Speed mode:** All 11 Codex Hub models default to Speed/Fast mode (`serviceTier: priority`) in the hub catalog, `~/.codex-t3/hub/config.toml`, and proxy payload defaults.
- **How to maximize speed without losing review quality:** Use a fast non-OpenAI lead for exploration, edits and sandbox tests; pre-pack exact `base..head` diffs and callers into every review brief; and shard large or dual-approval reviews across 2–3 parallel `codex_hub` reviewers on **distinct OpenAI models** (`gpt-6.2-sol` + `gpt-6.1-sol` + `gpt-6.2-astra` / `gpt-6-astra` / `gpt-6.1-terra`) so each reviewer runs on its own Business seat with isolated `model-level-cooling`.
- **Same-seat quota caveat:** ChatGPT and Codex usage under the same sign-in draws from that seat's 5h/7d allowance. Changing Sol/Astra versions does not add seats, though `model-level-cooling` isolates per-model `503 server_is_overloaded` bursts. [GPT 6.1 Sol release](https://openai.com/index/introducing-gpt-6-1-sol/) · [Work and Codex usage](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex)

| Personal plan choice | When it is good value for Fastship |
| --- | --- |
| ChatGPT Plus, US $20/month | Occasional work that fits its included allowance. Keep worker briefs focused. |
| ChatGPT Pro 100, US $100/month | First upgrade to evaluate for sustained development if the measured Plus limits repeatedly interrupt releases. Measure a normal week of fast-mode work before paying for a higher plan. |
| ChatGPT Pro 200, US $200/month | Consider if Pro 100 still delays enough verified work to justify the difference. GPT 6.2 Sol Ultrafast is available in Codex and consumes included usage six times as fast as Standard for that model. |
| ChatGPT Pro 500, US $500/month | Consider only if measured release volume or time saved justifies it. It provides the largest listed personal allowance and more Ultrafast options. |
| Claude subscription | Keep its existing separate quota when it is useful for the Opus lead or restored Haiku design route. Compare measured interruptions and quality on Fastship before buying a larger Claude plan alongside ChatGPT. |

[ChatGPT Plus](https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus) · [ChatGPT Pro tiers](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) · [Work and Codex speed and billing](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [Claude Max plans](https://support.claude.com/en/articles/11049741-what-is-the-max-plan)

Keep a small record of the model, effort, provider, time to accepted result, manual corrections and quota interruptions for each reviewed scope. Use the `agent-orchestra` ledger when available. Compare those outcomes across similar scopes. The owner approved fast mode for every GPT subagent on 5 December 2026; other paid speed modes still need that approval. A subscription plan does not pay API or third-party provider charges. Keep paid fallback routes gated, and follow the subagent list and move-on policy in AGENTS.md.
