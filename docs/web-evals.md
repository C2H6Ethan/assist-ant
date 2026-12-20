# Testing the web search

`evals/web/` asks the real web agent a fixed set of questions and has a second model grade each answer: does it answer, is every claim in what was read, and does it say what it could not find. Each run records what was read, the time, the steps and why it ended.

- `evals/web/questions.json`: made-up questions of many kinds, the same for everyone.
- `evals/web/questions.local.json`: your own, same form, never committed.
- Checks describe a good answer. They never name a price or a date, because those change.
- A run uses your Claude plan. Results go to `evals/web/results/`.

## Run it

Start the browser and the filter, check them, then run (`CLAUDE_TOKEN` is the file with your Claude token):

```
export CONFIG_DIR=... DATA_DIR=... SECRETS_DIR=... APP_UID=$(id -u) APP_GID=$(id -g)
docker compose -p aaeval up -d --build --wait browser proxy
docker compose -p aaeval --profile selftest run --rm selftest
docker compose -p aaeval run --rm --no-deps --build \
  -v "$PWD/src:/app/src:ro" -v "$PWD/evals:/app/evals" \
  -v "$CLAUDE_TOKEN:/run/claude:ro" -e CLAUDE_TOKEN_FILE=/run/claude \
  core node evals/web/run.ts baseline
docker compose -p aaeval down
```

To compare two runs question by question, with the judge not knowing which is which, use `node evals/web/compare.ts before method` in place of the last line.

Running the same name again continues a run that stopped. Name questions after the label to run only those.
