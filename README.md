# Codex Usage Status Bar

A dependency-free VS Code extension that shows Codex quota usage in the status
bar. The Blossom pie shows the most-used quota window in 10% steps; hover for
percentages, credits, and reset times. Individual business budgets determine
the fill when available. Open the hover by clicking the status item, then use
the Settings icon in its header.

Usage refreshes every 60 seconds. The status bar highlights usage ahead of the
elapsed quota period. Elapsed time uses configured weekdays and your local
timezone; individual budget periods are estimated from the preceding calendar
month in UTC. Use **Codex Usage: Set Days Off This Month** to subtract planned
days off from the remaining working days in the monthly budget estimate. The
count resets automatically when the local calendar month changes. Credit
amounts come from Codex and are never inferred from quota
percentages. History stores the actual credits used for account budgets, so a
budget change during the period does not rescale recorded consumption.
Successful refreshes are saved locally, and **Codex Usage: Show Usage History**
opens a graph of recorded credit usage. It defaults to the
current month, with options for the last 7, 30, or 90 days and all history. It
always compares the selected range with its previous period. Use the **View
usage history** link in the tooltip to open it. History is retained in
extension storage without an automatic time limit. When multiple rate-limit
buckets report credits used, the graph can isolate one bucket or overlay them.

The OpenAI Blossom mark identifies the displayed Codex data. See the
[OpenAI brand guidelines](https://openai.com/brand/).

## Install

1. Install the [Codex CLI](https://developers.openai.com/codex/cli) and run
   `codex login` with your ChatGPT account.
2. In VS Code, choose **Extensions: Install from VSIX…** and select
   `codex-usage-status-bar-0.3.1.vsix`.
3. If VS Code cannot find `codex`, set **Codex Usage: Executable Path** to the
   path from `command -v codex` (`where.exe codex` on Windows).

Works in desktop VS Code, including remote workspaces. The extension reads the
account logged in on your local machine. Browser VS Code and API-key accounts
are not supported.

## Settings and commands

| Setting | Default | Description |
| --- | --- | --- |
| `codexUsage.executablePath` | `codex` | CLI executable path |
| `codexUsage.refreshIntervalSeconds` | `60` | Refresh interval (30–3600 seconds) |
| `codexUsage.workingDays` | Monday–Friday | Weekdays used for elapsed-time estimates |

Settings are machine-scoped. Set `codexUsage.workingDays` to an empty list to
disable elapsed-time comparisons. The Command Palette includes **Codex Usage:
Refresh**, **Codex Usage: Set Days Off This Month**, **Codex Usage: Show Usage
History**, and **Codex Usage: Open Settings**. Errors appear in the hover; failed
requests are retried on the next refresh.

## Develop and package

Open the folder in VS Code and press **F5**. Run `npm test` and
`npm run package` to check and package the extension. Packaging creates a local
VSIX and does not publish it.

To run the test suite before each commit, enable the repository hook once with
`git config core.hooksPath .githooks`.

## Publish

The Marketplace publisher ID is `rudy-malhi`. Register it in the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/manage), then
upload the VSIX or publish from the CLI with a Marketplace token that has
**Manage** permission:

```sh
npx --yes @vscode/vsce@4.1.0 login rudy-malhi
npm run publish:marketplace
```

For GitHub releases, configure Marketplace Trusted Publishing for this
repository and `publish.yml`, then push a tag matching `package.json`'s version.
See [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace).

To publish an existing tag manually, open **Actions → Publish extension → Run
workflow** on `main` and enter the tag, such as `v0.3.1`. The tag must match the
version in its `package.json`.

The release workflow also publishes the same VSIX to Open VSX through
[Trusted Publishing](https://github.com/eclipse-openvsx/openvsx/wiki/Trusted-Publishing).
In Open VSX under **Settings → Trusted Publishers**, select the `rudy-malhi`
namespace and the `codex-usage-status-bar` extension. Register `rudymalhi` as
the GitHub owner, `codex-usage-status-bar` as the repository, and `publish.yml`
as the workflow filename. Leave the environment field empty.

Open VSX requires a signed Publisher Agreement, ownership of the namespace,
and an active version of the extension before you can register a trusted publisher.

## Privacy and protocol

The extension calls `account/rateLimits/read` through
`codex app-server --listen stdio://`, using the existing Codex CLI login. It
does not read credential files, start model turns, or send workspace contents.
Usage snapshots are kept on your device in extension global storage and are not
automatically deleted. Requests time out after 20 seconds; concurrent refreshes
are skipped. See the [Codex app-server protocol](https://developers.openai.com/codex/app-server).
