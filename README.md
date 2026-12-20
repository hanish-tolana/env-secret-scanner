<p align="center">
  <img src="docs/icon.png" width="112" alt="envkeeper icon">
</p>

<h1 align="center">envkeeper</h1>

<p align="center">
  Keep your <code>.env</code> files in sync with <code>.env.example</code>, and keep secrets out of git.<br>
  One small command-line tool. No dependencies. Works on Windows, macOS and Linux.
</p>

<p align="center">
  <a href="https://hanish-tolana.github.io/envkeeper/"><b>Website and live playground</b></a> ·
  <a href="https://hanish-tolana.github.io/envkeeper/media/explainer.mp4">36-second explainer video</a> ·
  <a href="https://github.com/hanish-tolana/envkeeper/releases/latest">Downloads</a>
</p>

<p align="center">
  <a href="https://hanish-tolana.github.io/envkeeper/media/explainer.mp4"><img src="docs/preview.gif" width="720" alt="envkeeper blocks a commit that contains a Stripe key (click to watch the 36-second explainer)"></a>
</p>

Try it without installing anything: the [playground](https://hanish-tolana.github.io/envkeeper/#playground) runs the real envkeeper code in your browser. Paste or drop your own `.env`, `.env.example` or source files; nothing is uploaded.

---

## What it does

- **`envkeeper check`** compares `.env` with `.env.example`. It reports missing keys, keys nobody documented, required values left empty, duplicate keys and broken lines. It also catches real secrets that slipped into the example file.
- **`envkeeper scan`** looks for API keys, tokens, private keys and passwords in your files, or in exactly what you are about to commit. It also warns when a `.env` file is committed or not in `.gitignore`.
- **`envkeeper init`** writes a `.env.example` from your `.env`. It keeps the same keys, order and comments, without the values.
- **`envkeeper hook install`** adds a git pre-commit hook. From then on, a commit that would leak a secret is stopped before it happens.

Everything runs on your machine. envkeeper never sends anything anywhere, and it never prints a full secret: matches are shortened to their first few characters (`ghp_…`).

## Quick start

With Node.js 18 or newer, you don't need to install anything. Run it straight from GitHub:

```sh
npx github:hanish-tolana/envkeeper check
npx github:hanish-tolana/envkeeper scan
```

Or install it once:

```sh
npm install --global github:hanish-tolana/envkeeper
envkeeper --help
```

## Download (no Node.js needed)

Standalone programs for every system are attached to each [release](https://github.com/hanish-tolana/envkeeper/releases/latest):

| System | File |
| --- | --- |
| Windows (64-bit) | [envkeeper-windows-x64.exe](https://github.com/hanish-tolana/envkeeper/releases/latest/download/envkeeper-windows-x64.exe) |
| macOS, Apple silicon (M1 and later) | [envkeeper-macos-arm64](https://github.com/hanish-tolana/envkeeper/releases/latest/download/envkeeper-macos-arm64) |
| macOS, Intel | [envkeeper-macos-x64](https://github.com/hanish-tolana/envkeeper/releases/latest/download/envkeeper-macos-x64) |
| Linux x64 | [envkeeper-linux-x64](https://github.com/hanish-tolana/envkeeper/releases/latest/download/envkeeper-linux-x64) |
| Linux ARM64 | [envkeeper-linux-arm64](https://github.com/hanish-tolana/envkeeper/releases/latest/download/envkeeper-linux-arm64) |

`SHA256SUMS.txt` in the same release lets you check that a download is intact.

**Windows:** rename the file to `envkeeper.exe` and put it in a folder on your `PATH`, for example `%USERPROFILE%\bin`. To add that folder to your PATH, open *Start → "Edit environment variables for your account" → Path → Edit → New*. Then open a new terminal and run `envkeeper --version`. The program isn't code-signed yet, so SmartScreen may warn you the first time. Click *More info → Run anyway*.

**macOS and Linux:**

```sh
chmod +x envkeeper-macos-arm64
sudo mv envkeeper-macos-arm64 /usr/local/bin/envkeeper
```

On macOS the binary isn't notarized yet, so Gatekeeper blocks it the first time. Remove the download quarantine flag once:

```sh
xattr -d com.apple.quarantine /usr/local/bin/envkeeper
```

## Commands

### `envkeeper check`

```
envkeeper check [--env <file>] [--example <file>] [--strict]
```

```text
$ envkeeper check
envkeeper check  .env vs .env.example

  ✖ .env    SENTRY_DSN is missing (documented in .env.example:8)
  ✖ .env:7  SESSION_SECRET is required but empty
  ! .env:6  STRIPE_KEY is not documented in .env.example
  ! .env:9  PORT is defined 2 times (lines 3, 9); only one value will be used

2 errors, 2 warnings
```

To mark a key as **required**, put `# required` on the line above it or at the end of its line in `.env.example`:

```sh
# Database connection (required)
DATABASE_URL=
SESSION_SECRET= # required
SENTRY_DSN=
```

What it reports:

| Problem | Level |
| --- | --- |
| Key in the example but missing from `.env` | error |
| Required key that is empty in `.env` | error |
| Broken line, unclosed quote, invalid key name | error |
| Something in `.env.example` that looks like a real secret | error |
| Key in `.env` that the example doesn't mention | warning |
| Key defined more than once | warning |
| Key with `.` or `-` in its name, `#` inside an unquoted value, text after a closing quote | warning |

Errors give exit code 1. Warnings don't, unless you add `--strict`.

envkeeper reads files the way the popular `dotenv` packages do: `export KEY=value`, `#` comments, single quotes (taken literally), double quotes (with `\n`, `\t` and `\"` escapes, and multi-line values), backticks, CRLF line endings and a UTF-8 BOM. `=` inside a value is part of the value, and `KEY=` is an empty value.

Where it differs from the `dotenv` npm package, it is stricter on purpose, so that mistakes show up:

- A line without `=` is an error. dotenv skips it silently, and it also accepts `KEY: value`.
- A quote that is never closed is an error. dotenv takes the rest of the line, quote included, as the value.
- In `KEY="a" b`, envkeeper reads `a` and warns. dotenv keeps all of `"a" b`, quotes included.
- In `KEY=abc#def`, both cut the value at `#`, but envkeeper warns, because the `#` is often part of a password.
- Inside double quotes, dotenv only expands `\n` and `\r`. envkeeper also reads `\t`, `\"` and `\\`. envkeeper never prints values, so in practice this changes nothing.
- When a key appears twice, both use the last value, and envkeeper warns.
- A line of a key or certificate pasted without quotes (base64 ending in `=`) is an error, not a key named after part of your secret.

### `envkeeper scan`

```
envkeeper scan [paths...] [--staged] [--strict]
```

```text
$ envkeeper scan
✖ 3 possible secrets in 2 files

  src/config.js
    1:24  OpenAI API key     sk-p…  openai-api-key
    3:21  Hard-coded secret  Q7vA…  generic-secret

  src/deploy.sh
    1:32  JSON Web Token  eyJY…  jwt

! .env is not ignored by git, so it could be committed by accident; add it to .gitignore

Remove the secret, or if it is a false positive add "envkeeper:allow" in a comment
on that line, or list the file in .envkeeperignore.
```

- **No paths:** in a git repository, it scans every file git knows about, both tracked files and new files that aren't ignored. Outside a repository, it scans the current folder and skips `node_modules`, `.git` and private `.env` files.
- **Paths:** it scans those files and folders. A file you name is always scanned, even a `.env` file.
- **`--staged`:** it scans exactly what will be committed, which is the staged version of each file and not your working copy. Use this in a pre-commit hook. It also stops `.env`, `.env.local` and `.env.*.local` from being committed.
- Binary files and files larger than 1 MB are skipped. UTF-16 text files with a byte order mark (what Windows PowerShell writes) are scanned.
- Symbolic links are not followed, so a link can't make envkeeper read files outside your project. A link you name on the command line is followed.

In a git repository, `scan` also checks your private env files (`.env`, `.env.local`, `.env.*.local`):

- A committed one is an **error**. Fix it with `git rm --cached .env` and add the file to `.gitignore`.
- One that is present but not ignored is a **warning**.

### `envkeeper init`

```
envkeeper init [--from <file>] [--out <file>] [--keep-defaults] [--force]
```

```text
$ envkeeper init --keep-defaults
✔ Wrote .env.example (7 keys, kept 3 defaults)
```

| `.env` | `.env.example` (with `--keep-defaults`) |
| --- | --- |
| `NODE_ENV=development` | `NODE_ENV=development` |
| `PORT=3000` | `PORT=3000` |
| `DATABASE_URL=postgres://app:…@db/app` | `DATABASE_URL=` |
| `GITHUB_TOKEN=ghp_…` | `GITHUB_TOKEN=` |
| `SESSION_SECRET="…"` | `SESSION_SECRET=` |

Without `--keep-defaults`, every value is removed. With it, values are kept only when they clearly aren't secrets. A value is never kept if any of these is true:

- the key's name sounds secret (`*_PASSWORD`, `*_TOKEN`, `*_SECRET`, `API_KEY` and similar)
- it contains credentials, such as a password inside a URL
- it matches a scan rule
- it looks random
- it spans several lines

envkeeper also drops comments that contain a secret, and lines it can't parse. It never overwrites an existing file unless you pass `--force`.

### `envkeeper hook install` / `envkeeper hook uninstall`

```text
$ envkeeper hook install
✔ Installed pre-commit hook: .git/hooks/pre-commit
  Every commit now runs: "/usr/local/bin/envkeeper" scan --staged

$ git commit -m "add config"
✖ 1 possible secret in 1 file

  src/config.js
    1:24  OpenAI API key  sk-p…  openai-api-key
...
Commit blocked by envkeeper. To commit anyway (not recommended): git commit --no-verify
```

- The hook calls the exact envkeeper you installed it with: the standalone binary, or Node plus the script.
- It respects `core.hooksPath`.
- If you already have a pre-commit hook, envkeeper leaves it alone and shows the line to add to it. Or use `--force` to replace it. Your old hook is saved as `pre-commit.envkeeper-backup`, and `envkeeper hook uninstall` restores it.
- If you ran envkeeper through `npx`, the hook calls `npx --yes github:hanish-tolana/envkeeper` instead of a temporary path.

Tools such as [Husky](https://typicode.github.io/husky/) or [lefthook](https://github.com/evilmartians/lefthook) work too. Just call `envkeeper scan --staged` from their pre-commit step.

### `envkeeper rules`

Lists every detection rule. `--json` works on every command for scripts and CI.

## Use it in CI

```yaml
# .github/workflows/envkeeper.yml
name: envkeeper
on: [push, pull_request]
jobs:
  envkeeper:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
      - name: Look for secrets
        run: npx --yes github:hanish-tolana/envkeeper scan
      - name: Example file is valid and has no secrets
        run: npx --yes github:hanish-tolana/envkeeper check --env .env.example --example .env.example
```

With `--json`, the output is a single JSON object (`ok`, `findings`, `problems`, `errors`, `warnings`), so other tools can read it.

## Detection rules

| Rule id | Finds |
| --- | --- |
| `private-key` | `-----BEGIN … PRIVATE KEY-----` blocks (RSA, EC, DSA, OpenSSH, PGP, PKCS#8), and RSA, EC, Ed25519 and OpenSSH keys pasted without that line |
| `aws-access-key-id` | AWS access key IDs (`AKIA…`, `ASIA…`) |
| `aws-secret-access-key` | 40-character AWS secret keys next to an AWS key or the word "aws" |
| `github-token` | GitHub tokens (`ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`) |
| `github-fine-grained-token` | GitHub fine-grained tokens (`github_pat_…`) |
| `gitlab-token` | GitLab personal access tokens (`glpat-…`) |
| `slack-token` | Slack tokens (`xoxb-`, `xoxp-`, `xoxa-`, `xoxr-`, `xoxs-`, `xoxe-`) and app-level tokens (`xapp-`) |
| `slack-webhook` | Slack incoming webhook URLs |
| `stripe-secret-key` | Stripe live secret and restricted keys |
| `google-api-key` | Google API keys (`AIza…`) |
| `anthropic-api-key` | Anthropic API keys (`sk-ant-…`) |
| `openai-api-key` | OpenAI API keys (`sk-…`, `sk-proj-…`) |
| `twilio-api-key` | Twilio API keys (`SK` + 32 hex) |
| `twilio-auth-token` | Twilio auth tokens assigned to a Twilio variable |
| `sendgrid-api-key` | SendGrid API keys (`SG.…`) |
| `npm-token` | npm access tokens (`npm_…`) |
| `jwt` | JSON Web Tokens |
| `connection-string-password` | Passwords inside URLs like `postgres://user:password@host`. Local hosts and default passwords such as `postgres:postgres@localhost` are ignored |
| `generic-secret` | Random-looking values assigned to secret-sounding names (`password`, `secret`, `token`, `api_key`, `client_secret`, `private_key`, `access_key`, …) |

The generic rule skips placeholders such as `changeme`, `your-key-here`, `xxxx`, `${VAR}`, `${VAR:-default}`, `{{ var }}` and `<token>`. It also skips low-randomness values, plain words such as `"New password"` in translation files, and names such as `TOKEN_URL` or `PASSWORD_MIN_LENGTH`. In code files (`.js`, `.py`, `.go`, `.tf`, `.ps1` and so on), it only looks at quoted strings, so `password = req.body.password` isn't reported.

The rules for specific services skip template values with eight or more of the same character in a row, such as `ghp_xxxxxxxx…` in an example file, and the example keys from the AWS documentation (`…EXAMPLE`).

## False positives

- Add `envkeeper:allow` anywhere on the line, usually in a comment:

  ```js
  const sample = 'AKIA…'; // envkeeper:allow (documentation example)
  ```

- Or create a `.envkeeperignore` file in the repository root. It uses `.gitignore` syntax:

  ```gitignore
  # test fixtures with fake keys
  test/fixtures/
  *.snap
  !keep-this.snap
  ```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Everything is fine (warnings may have been printed) |
| `1` | Problems found: errors, secrets, or warnings with `--strict` |
| `2` | Usage error: unknown command or option, `--staged` outside git, and so on |

Set `NO_COLOR=1` or pass `--no-color` for plain output. `FORCE_COLOR=1` turns colors on in CI logs.

## Limitations

- Detection works by matching patterns. It catches the common, well-known credential formats and obvious hard-coded passwords. It can't know about every service, and it can't prove a value is safe. Use it as a fast first line of defence next to your platform's secret scanning (for example, GitHub secret scanning and push protection), not instead of it.
- It only scans what's in front of it, so it doesn't search git history for secrets committed earlier. If a secret was ever committed, rotate it. Removing it from the latest version isn't enough.
- Files larger than 1 MB and binary files are skipped.

## Development

```sh
npm test                    # runs the node:test suite, no dependencies to install
node bin/envkeeper.js scan  # run from source
npm run site                # copies the browser-safe modules into site/lib, then serve site/ with any static server
```

The website in `site/` is plain HTML, CSS and JavaScript with no build step. Its playground imports the same modules as the command-line tool (`check.js`, `init.js`, `textscan.js` and so on); `npm run site` copies them into `site/lib/` and fails if one of them imports a Node.js built-in. The `Publish website` workflow runs the tests and that step, then deploys `site/` to GitHub Pages. The explainer video is made from `media/` (see [media/README.md](media/README.md)).

The tests build fake credentials at runtime from small pieces. This repository never contains a string that looks like a real key, so it passes its own scan and GitHub push protection.

Releases: push a tag such as `v1.0.1`. The release workflow then runs the tests, compiles the standalone binaries with Bun and attaches them to a GitHub Release.

## License

[MIT](LICENSE)
