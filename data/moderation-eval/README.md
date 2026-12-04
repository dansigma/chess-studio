# Course Comment Moderation Eval Dataset (SIG-1661)

Synthetic pt-BR dataset for evaluating OpenRouter Decisions models on chess course comment moderation.

> **Note:** All comments in `comments.jsonl` are **100% synthetic** (written for this benchmark). No real user data, user IDs, names, or e-mails are included.

## Dataset Breakdown (`comments.jsonl`, 100 comments)

| Label | Count | Description |
| --- | ---: | --- |
| `ok` | 45 | Normal chess/course comments, including 22 with violent-looking chess vocabulary (*mata o bispo*, *destrói a defesa*, *sacrifica a dama*, *as pretas estão mortas*, *ataque de mate*, *esmaga o centro*, *vai morrer*), plus slang, typos, beginner questions, and polite/harsh course criticism. |
| `spam` | 20 | Promotional ads, PIX/account sales, WhatsApp/Telegram/Discord invites, betting/crypto scams, self-promotion, repeated text. |
| `ofensivo` | 20 | Personal insults to authors or students, harassment, hate speech, threats, sexual content. |
| `fora_do_assunto` | 15 | Off-topic chatter (football, politics, recipes, weather, hardware, pets, other games). |

Each JSONL line has `{ "id", "course", "line", "text", "label", "note" }`.

## How to Run

```bash
export OPENROUTER_API_KEY="sk-or-..."
npm run moderation:eval
```

Optional flags:

- `--models a,b,c` — comma-separated OpenRouter model slugs (defaults to the 7 candidate decision models)
- `--limit N` — evaluate only the first `N` comments (useful for smoke tests)
- `--concurrency N` — parallel requests per run (default `3`)
- `--out DIR` — output directory for `report-YYYY-MM-DD.md` and `results-YYYY-MM-DD.json` (default `data/moderation-eval`)

Example smoke run:

```bash
node scripts/moderation-eval.mjs --limit 5 --models typesafe/jev-1.14,cloudflare/clef-flash
```
