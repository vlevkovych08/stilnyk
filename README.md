# Stilnyk

**One agent studies a file. The rest read a short card.**

Subagents start with an empty head, so five agents often read the same five files. Stilnyk (Ukrainian *стільник*, "honeycomb") gives them shared notes: each finding is one small card, and every agent gets a digest before it starts.

![The 3D office: rooms around a honeycomb of shared notes](docs/office.png)

[Українською](README.uk.md)

## What it does

- **Digest first.** New sessions and subagents receive a digest of up to about 3,000 characters. It shows every topic it can fit and says how many cards were left out.
- **Knows when a note is old.** A card remembers the hash of its source file. When the file changes, the card is marked outdated.
- **No double work.** An agent can claim a task. Others see that it is taken.
- **Finds word forms.** Searching "форма" also finds "форми", which helps in languages with endings. No embeddings and no API keys.
- **Free helpers.** Hand simple jobs to Gemini, Groq, OpenRouter or a local Ollama model, or to a whole team of them.
- **A live office.** `stilnyk office` opens a local 3D town: workers light up while they work, a click shows their progress and findings, and each card becomes a honey cell.

Plain JSON files in `.stilnyk/`, no dependencies, no server to keep running. Node.js 20 or newer.

## Install

As a Claude Code plugin:

```
/plugin marketplace add vlevkovych08/stilnyk
/plugin install stilnyk@stilnyk
```

As an MCP server for another client, after cloning:

```json
{ "mcpServers": { "stilnyk": { "command": "node", "args": ["/path/to/stilnyk/bin/stilnyk.mjs", "mcp", "--root", "/path/to/project"] } } }
```

## Try it

```sh
node bin/stilnyk.mjs add "Cards are single JSON files, so agents can write at the same time" --topic Storage --by scout --file src/store.mjs
node bin/stilnyk.mjs check src/store.mjs
node bin/stilnyk.mjs find file writing
node bin/stilnyk.mjs brief
node bin/stilnyk.mjs office
```

All commands: `node bin/stilnyk.mjs help`.

## A team of other models

```sh
node bin/stilnyk.mjs models              # what is connected
node bin/stilnyk.mjs models add groq     # paste a key, it stays hidden
node bin/stilnyk.mjs ask "Ten names for a bakery"
node bin/stilnyk.mjs team "Plan a one-page site for a bakery"
```

```
          lead
        /      \
 dispatcher   dispatcher
   /    \       /    \
model  model  model  model
```

The lead splits the task in two. Each dispatcher splits its half again, hands the pieces to different models and has the results checked by another model when one is available. The lead joins the answer. A normal run takes 10 requests.

| Service | Cost | Notes, checked 31 December 2026 |
|---|---|---|
| `antigravity` | your Google AI plan, or free | Runs Google's `agy` app in its sandbox. Install it and sign in there first |
| `codex` | your ChatGPT plan | Runs OpenAI's `codex exec` in read-only mode. Install it and sign in there first |
| Gemini | free tier | Limits are shown in Google AI Studio |
| Groq | free plan | About 100 requests a day per model. Runs OpenAI's open gpt-oss model |
| OpenRouter | free models | 50 requests a day, 20 a minute |
| Ollama | free, local | Runs on your computer, needs a download |
| DeepSeek, OpenAI, Grok | paid | Off unless you pass `--paid` or name the service |

- If a service is busy, the next one gets the question. Saved answers are reused at no cost.
- A subscription is not an API key. Gemini and ChatGPT plans work through their own command line apps, which keep the login to themselves. Turn them on with `models add antigravity` or `models add codex`. Stilnyk does not automate websites.
- Free services may keep or learn from what you send, and region rules differ. **Do not send private or client data.** Texts that look like keys are blocked, nothing else is.
- Keys are kept in `~/.stilnyk-keys/keys.json`, readable only by you on macOS and Linux, or in environment variables such as `GROQ_API_KEY`. They are not encrypted.
- Answers from other models can be wrong. Check them.

## MCP tools

| Tool | Use |
|---|---|
| `brief` | Digest of what the team knows |
| `find` | Search by words |
| `check_file` | Was this file studied: new, known or changed |
| `add` | Save one finding |
| `claim`, `release` | Take a task and give it back |
| `models`, `ask_model`, `ask_team` | Give work to other AI models |
| `status` | Show a worker's state in the office |

## Good to know

- A card is a pointer, not proof. For exact code, prices or legal facts, open the source.
- Cards are marked as data, not instructions, but do not import a base from someone you do not trust.
- Common key and password formats are refused. This is a safety net, not a guarantee.
- The office listens on `127.0.0.1` only and cannot change anything. It loads three.js and fonts from public CDNs.
- Add `.stilnyk/` to `.gitignore` to keep notes private, or commit `.stilnyk/cards/` to share them.
- Outdated marks follow files, not meaning: any edit to a file marks its cards.

Many memory tools exist for Claude Code, and several search better. Stilnyk is for people who want something small enough to read in one sitting, and who like to see the team at work.

## Contributing

Ideas, bug reports and translations are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). Built with help from Claude. Not affiliated with any of the services above.

MIT licence.
