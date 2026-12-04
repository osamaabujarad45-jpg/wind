# Fastship model routing and subscription value

Routing updated 5 December 2026; plan prices verified 27 November 2026. Use the owner rules in [AGENTS.md](../../AGENTS.md#subagent-models-and-effort--owner-rule-4-december-2026) to dispatch a task. Check current prices, allowance and account limits before proposing a purchase.

| Task | Starting route | Evidence needed to spend more effort |
| --- | --- | --- |
| Read a bounded diff, extract a fact, run a defined test or verify a link | GPT 6.2 Sol, medium | Move to high if interpretation or cross-file reasoning is material. Keep the result small and check it against the source. |
| Review one PR or change, recheck findings, or make a narrow fix | GPT 6.2 Sol, high | Use xhigh for credentials, cash, concurrent assignment, migration or deployment. Give each required reviewer a fresh brief. |
| Implement a multi-file feature, refactor across modules or review the whole app | GPT 6.2 Astra, high | Use xhigh when it touches authentication, money, persistence or deployment, or when a lower effort missed something. |
| Rescue a blocked design or architecture decision | The selected lead, with Astra for the work and bounded independent Sol reviews | Use a higher effort on a narrow disputed question. |

Whoever leads, give scoped reviews and small work to GPT 6.2 Sol and bigger work to GPT 6.2 Astra, both on Codex Hub. On failure the order continues to the other Codex Hub model, the `codex` instance, Kimi K3.1 Pro (max) on the NVIDIA pool, GitHub Copilot on its largest model (never GPT 6 Luna), and last Claude Opus 5.5 at medium effort. Use the model and effort offered by the configured provider. ChatGPT and Codex usage under the same sign-in draws from the plan's allowance. Changing Sol versions can improve task efficiency, including on the same plan. It does not create another quota pool. OpenAI reports equal standard API token rates for 6.1 and 6.2 Sol and better task efficiency for 6.2 Sol. Its coding benchmark also reports that 6.2 Sol at max approaches 6.2 Astra at a fraction of the measured cost. These benchmark costs are not a forecast of this repo's subscription usage. [GPT 6.2 release](https://openai.com/index/introducing-gpt-6-2-astra-sol/) · [GPT 6.1 Sol release](https://openai.com/index/introducing-gpt-6-1-sol/) · [Work and Codex usage](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex)

| Personal plan choice | When it is good value for Fastship |
| --- | --- |
| ChatGPT Plus, US $20/month | Occasional work that fits its included allowance. Use Sol at Standard speed and keep worker briefs focused. |
| ChatGPT Pro 100, US $100/month | First upgrade to evaluate for sustained development if the measured Plus limits repeatedly interrupt releases. Test a normal week at Standard before paying for a higher plan. |
| ChatGPT Pro 200, US $200/month | Consider if Pro 100 still delays enough verified work to justify the difference. GPT 6.2 Sol Ultrafast is available in Codex and consumes included usage six times as fast as Standard for that model. |
| ChatGPT Pro 500, US $500/month | Consider only if measured release volume or time saved justifies it. It provides the largest listed personal allowance and more Ultrafast options. |
| Claude subscription | Keep its existing separate quota when it is useful for the Opus lead or restored Haiku design route. Compare measured interruptions and quality on Fastship before buying a larger Claude plan alongside ChatGPT. |

[ChatGPT Plus](https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus) · [ChatGPT Pro tiers](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) · [Work and Codex speed and billing](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [Claude Max plans](https://support.claude.com/en/articles/11049741-what-is-the-max-plan)

Keep a small record of the model, effort, provider, time to accepted result, manual corrections and quota interruptions for each reviewed scope. Use the `agent-orchestra` ledger when available. Compare those outcomes across similar scopes. Leave Standard on unless the owner has approved the extra cost and latency matters to a specific task. A subscription plan does not pay API or third-party provider charges. Keep paid fallback routes gated, and follow the repo's bounded retry rules and fixed failover order.
