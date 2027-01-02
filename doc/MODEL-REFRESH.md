# Monthly model check

GSAM's model dropdowns are fixed lists in the code. Once a month an agent checks them against what the
providers offer, opens a pull request for anything new, and asks John whether to move agents onto it.
John asked for this on 29 December 2026.

## Rules

- Never change an agent's model yourself. Adding a model to the list is the job; who uses it is John's call.
- Never change the default model (`DEFAULT_CLAUDE_LOCAL_MODEL`, `DEFAULT_CODEX_LOCAL_MODEL`) without John's yes.
- Never set `ANTHROPIC_API_KEY` on the GSAM server to get a live model list. It can move agents from the
  subscription onto pay-per-use billing.
- Pull request only. Do not merge, release or deploy. No heavy tests on the PC.
- Take model IDs and prices from the provider's own pages, never from memory. Put the date checked in a comment.

## Steps

1. **Codex.** On the PC run `node scripts/model-list-drift.mjs`. It lists models the Codex CLI offers that
   the dropdown lacks. An old CLI hides new models, so if the script warns that the CLI is not the latest, do not
   update it yourself: install the latest one in a scratch folder (`npm install --prefix <scratch> @openai/codex@latest`),
   run the script again with `CODEX_BIN=<scratch>/node_modules/.bin/codex`, and say so in the report.
   Cross-check with https://developers.openai.com/codex/models.md, which also lists retired models.
2. **Claude.** Read the model table at https://platform.claude.com/docs/en/about-claude/models/overview and
   compare it with `models` in `packages/adapters/claude-local/src/index.ts`. For each new ID, prove the
   installed Claude Code can run it: `claude -p --model <id> "Reply with the single word ok"`. If it cannot,
   the model needs a newer Claude Code: note the version in `minimumClaudeCliVersionForModel`
   (`packages/adapters/claude-local/src/server/cli-capabilities.ts`) and tell John.
3. **Edit the lists** for each new model:
   - Claude: `models` and the effort rule `claudeLocalReasoningEffortsForModel` in
     `packages/adapters/claude-local/src/index.ts`; `BEDROCK_MODELS` in `.../src/server/models.ts`.
   - Codex: `models`, `CODEX_LOCAL_FAST_MODE_SUPPORTED_MODELS` and `codexLocalReasoningEffortsForModel` in
     `packages/adapters/codex-local/src/index.ts` (efforts and fast mode come from the drift script's output
     and `codex debug models`).
   - Prices: `packages/shared/src/api-pricing.ts`, from https://platform.claude.com/docs/en/about-claude/pricing
     and https://developers.openai.com/api/docs/pricing.
   - Keep `claude-opus-4-8` first in the Claude list (a test depends on it). Add a line to the tests beside
     the existing ones.
4. **Retired models.** If a provider page marks a listed model retired, do not delete it. List it in the
   report with the agents still using it.
5. **Open the pull request** and wait for green checks.
6. **Ask John** with one decision card: the new models, what each costs against the current one, which agents
   you would move and why, and which you would leave. Nothing new found: close the task with one line, no card.
