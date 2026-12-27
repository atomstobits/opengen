# OpenGen portable CLI (`@opengen-dev/cli`)

Standalone `@opengen-dev/cli` package exposing the `opengen` command. OpenGen code is Apache-2.0; bundled third-party notices are included. Node **22.12 or newer** is required. Node itself is not included.

Install from npm into an isolated prefix, or verify the release archive's SHA-256 against the supplied `.tgz.sha256` file before offline installation:

```sh
npm install --prefix "$HOME/.opengen/cli" @opengen-dev/cli@{{VERSION}} --ignore-scripts --no-audit --no-fund
# Offline from release bundle:
npm install --prefix "$HOME/.opengen/cli" /absolute/path/opengen-cli-{{VERSION}}.tgz --ignore-scripts --no-audit --no-fund --offline
"$HOME/.opengen/cli/node_modules/.bin/opengen" --help
```

The package has no install scripts, runtime package dependencies, binary downloads or automatic client configuration writes. Its executable can also run directly after extraction:

```sh
node /absolute/path/package/bin/opengen.mjs --help
node /absolute/path/package/bin/opengen.mjs doctor
```

The reviewed onboarding release bundle also includes a checksum-verified offline Node installer, the generated installable skill and a token-free Claude Code plugin. See the release bundle instructions for the checkout-free installation path.

`opengen` defaults to `https://opengen.dev`. Set `OPENGEN_API_URL` (or legacy `MEDIA_ROUTER_URL`) when targeting a self-hosted gateway, and optionally `OPENGEN_API_KEY` (or legacy `OPENGEN_TOKEN` / `MEDIA_ROUTER_TOKEN`) for scoped API-key overrides. Sign in through `opengen login`, review the permissions and paying workspace in your browser, then run `opengen doctor`, catalog discovery, and published pricing inspection (`opengen pricing`, which works without sign-in and supports `--model`, `--route`, `--provider`, `--region`, `--modality`, and `--operation` filters) before generation. Account sign-in grants no managed credit; add workspace credit at `https://opengen.dev/billing` or connect BYOK credentials before paid generation.

```sh
# Defaults to https://opengen.dev (set OPENGEN_API_URL for a self-hosted gateway)
opengen login
opengen doctor
opengen catalog search "gpt-image-2.5"
opengen catalog get openai/gpt-image-2.5-flare
opengen pricing --model openai/gpt-image-2.5-flare
opengen logout
```

## Without a browser on this machine

Your browser can be on another device. The tool then prints a link and a code. Open the link on your phone or another computer, check that the page shows the same code, and approve:

```sh
opengen login --device
```

Over SSH and on Linux without a display, `login` does this by itself. The code works for 15 minutes and for one sign-in. Only continue on the page if you ran the command yourself.

If there is also no terminal, for example because an agent runs the command, `login` does not wait. It prints the link and the code and ends. Finish with `login --resume`. An agent can also ask for this:

```sh
opengen login --no-wait
opengen login --resume
```

The first prints the link and the code as JSON and ends. The second waits for the approval. Without a terminal it returns `"status": "waiting"` after about two minutes; run it again until the code ends. Ctrl-C only stops the wait, so `login --resume` can still finish. Between the two, the unfinished sign-in is in `login-pending.json` next to the login profile, readable only by you.

While nobody has approved, `login` and `login --resume` end with exit code 1, so a script does not go on without a login. `login --no-wait` ends with 0 once it has printed the link and the code.

For scripts and CI, create an API key at [/app/keys](https://opengen.dev/app/keys) and set `OPENGEN_API_KEY`. Then no sign-in is needed.

## Where the login is kept

Use the installed executable's full path if it is not on your PATH. Login tokens stay in the existing private OpenGen profile (`$XDG_CONFIG_HOME/opengen/auth.json`, or `~/.config/opengen/auth.json`). Never put credentials in command arguments, URLs, Git or agent settings. Environment credentials are an explicit transport override and are never printed by status. No provider credentials belong in ordinary sign-in.

Client configuration is an explicit, separate action. `bind preview` is read-only; it does not install a client or select a global destination:

```sh
opengen bind preview --client cursor --config /absolute/path/to/project/.cursor/mcp.json --url https://your-opengen.example
```

Only after reviewing that destination and URL, use `bind apply` with the same options and the returned `--preview-id`. Existing unrelated settings are preserved; replacing a different OpenGen entry needs explicit `--replace` in both commands. Plain JSON for Cursor and Claude Code is supported; JSONC/TOML are manual. Bindings contain the remote MCP URL only; the client obtains its own browser authorization. This is not a local stdio MCP bridge.

`BUILD-MANIFEST.json` records sanitized source/input hashes, bundled dependency/license versions, builder version, external Node imports and packaged file hashes. It is not a signature or a security audit. Zod's optional JIT is disabled through its public `jitless` setting; the standalone executable is tested with Node's string-code-generation prohibition. Source maps, source files, repository paths, `.env`, tests, server/engine/provider code and build-tool binaries are excluded.
