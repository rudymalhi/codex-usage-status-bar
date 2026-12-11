const vscode = require("vscode");
const path = require("node:path");
const { readRateLimits } = require("./codex-client.cjs");
const { formatUsage } = require("./usage.cjs");
const { renderTooltip } = require("./tooltip.cjs");
const { createHistoryStore, renderHistoryHtml } = require("./history.cjs");

const DAYS_OFF_KEY = "codexUsage.daysOffThisMonth";

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function renderUsageGlyph(usage) {
  const sections = usage.card?.sections;
  if (!sections?.length) return "$(codex-usage-0)";
  const percent = Math.max(...sections.map(({ used }) => used));
  const level = Math.min(100, Math.max(0, Math.round(percent / 10) * 10));
  return `$(codex-usage-${level})`;
}

function activate(context) {
  const historyStore = createHistoryStore(
    context.globalStorageUri ? path.join(context.globalStorageUri.fsPath, "usage-history.jsonl") : undefined,
  );
  const item = vscode.window.createStatusBarItem(
    "codexUsage",
    vscode.StatusBarAlignment.Right,
    100,
  );
  item.name = "Codex Usage";
  item.command = "codexUsage.toggleTooltip";
  item.text = "$(codex-usage-0)";
  item.tooltip = "Loading Codex usage…";
  item.show();
  let timer;
  let activeRequest;
  let disposed = false;
  let lastUsage;
  let lastError;
  let tooltipPinned = false;
  let restoreTooltipTimer;
  let historyPanel;

  async function daysOffForMonth(date) {
    if (!context.globalState) return 0;
    const month = monthKey(date);
    const saved = context.globalState.get(DAYS_OFF_KEY);
    if (saved?.month !== month) {
      await context.globalState.update(DAYS_OFF_KEY, { month, count: 0 });
      return 0;
    }
    return Number.isInteger(saved.count) ? Math.min(31, Math.max(0, saved.count)) : 0;
  }

  async function setDaysOffThisMonth() {
    const currentCount = await daysOffForMonth(new Date());
    const value = await vscode.window.showInputBox({
      title: "Days off this month",
      prompt: "Number of days off to remove from the remaining working days (0–31).",
      value: String(currentCount),
      validateInput(input) {
        return /^(?:0|[1-9]\d*)$/.test(input) && Number(input) <= 31
          ? undefined
          : "Enter a whole number from 0 to 31.";
      },
    });
    if (value === undefined) return;
    await context.globalState?.update(DAYS_OFF_KEY, {
      month: monthKey(new Date()),
      count: Number(value),
    });
    activeRequest?.abort();
    activeRequest = undefined;
    await refresh();
  }

  async function updateHistoryPanel() {
    if (!historyPanel) return;
    const panel = historyPanel;
    try {
      const samples = await historyStore.read();
      if (historyPanel === panel) panel.webview.html = renderHistoryHtml(samples);
    } catch (error) {
      if (historyPanel === panel) {
        panel.webview.html = `<html><body>Could not read usage history: ${String(error.message).replace(/[&<>"']/g, "")}</body></html>`;
      }
    }
  }

  function showHistory() {
    if (!historyPanel) {
      historyPanel = vscode.window.createWebviewPanel(
        "codexUsageHistory",
        "Codex Usage History",
        vscode.ViewColumn.One,
        { enableScripts: true },
      );
      historyPanel.onDidDispose(() => { historyPanel = undefined; });
    }
    void updateHistoryPanel();
    historyPanel.reveal(vscode.ViewColumn.One);
  }

  function restoreTooltip() {
    if (lastUsage) {
      updateTooltip(lastUsage);
    } else if (lastError) {
      item.tooltip = `${lastError}\n\nThe extension will retry automatically, or run Codex Usage: Refresh. Command Palette: Codex Usage: Open Settings.`;
    } else {
      item.tooltip = "Loading Codex usage…";
    }
  }

  function togglePinnedTooltip() {
    clearTimeout(restoreTooltipTimer);
    if (tooltipPinned) {
      tooltipPinned = false;
      item.tooltip = undefined;
      restoreTooltipTimer = setTimeout(restoreTooltip, 150);
      return;
    }
    tooltipPinned = true;
    void vscode.commands.executeCommand("workbench.action.showHover");
  }

  function updateTooltip(usage) {
    const rendered = renderTooltip(usage, vscode.window.activeColorTheme.kind);
    if (rendered) {
      const tooltip = new vscode.MarkdownString(rendered, true);
      tooltip.supportHtml = true;
      tooltip.isTrusted = { enabledCommands: ["codexUsage.refresh", "codexUsage.openSettings", "codexUsage.showHistory"] };
      item.tooltip = tooltip;
    } else {
      item.tooltip = usage.tooltip;
    }
    item.accessibilityInformation = { label: usage.tooltip };
  }

  async function refresh() {
    if (activeRequest || disposed) return;
    const controller = new AbortController();
    activeRequest = controller;
    try {
      const config = vscode.workspace.getConfiguration("codexUsage");
      const result = await readRateLimits(config.get("executablePath", "codex"), {
        signal: controller.signal,
      });
      if (disposed || controller.signal.aborted) return;
      const workingDays = config.get("workingDays", [
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
      ]);
      const now = new Date();
      const daysOff = await daysOffForMonth(now);
      const usage = formatUsage(result, now, workingDays, daysOff);
      try {
        await historyStore.record(result, now.getTime());
      } catch (error) {
        console.error("Could not store Codex usage history.", error);
      }
      lastUsage = usage;
      lastError = undefined;
      item.text = renderUsageGlyph(usage);
      item.backgroundColor = usage.ahead ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
      updateTooltip(usage);
      void updateHistoryPanel();
    } catch (error) {
      if (disposed || controller.signal.aborted) return;
      lastUsage = undefined;
      lastError = error.message;
      item.text = "$(codex-usage-0)";
      item.backgroundColor = undefined;
      item.tooltip = `${error.message}\n\nThe extension will retry automatically, or run Codex Usage: Refresh. Command Palette: Codex Usage: Open Settings.`;
      item.accessibilityInformation = { label: item.tooltip };
    } finally {
      if (activeRequest === controller) activeRequest = undefined;
    }
  }

  function restart() {
    clearInterval(timer);
    activeRequest?.abort();
    activeRequest = undefined;
    const configured = vscode.workspace
      .getConfiguration("codexUsage")
      .get("refreshIntervalSeconds", 60);
    const seconds = Number.isFinite(configured) ? Math.max(30, Math.min(3600, configured)) : 60;
    timer = setInterval(() => void refresh(), seconds * 1000);
    void refresh();
  }

  context.subscriptions.push(
    item,
    vscode.commands.registerCommand("codexUsage.refresh", refresh),
    vscode.commands.registerCommand("codexUsage.toggleTooltip", togglePinnedTooltip),
    vscode.commands.registerCommand("codexUsage.showHistory", showHistory),
    vscode.commands.registerCommand("codexUsage.setDaysOffThisMonth", setDaysOffThisMonth),
    vscode.commands.registerCommand("codexUsage.openSettings", () =>
      vscode.commands.executeCommand(
        "workbench.action.openSettings",
        `@ext:${context.extension.id}`,
      ),
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration("codexUsage.executablePath") ||
        event.affectsConfiguration("codexUsage.refreshIntervalSeconds") ||
        event.affectsConfiguration("codexUsage.workingDays")
      ) {
        restart();
      }
    }),
    vscode.window.onDidChangeActiveColorTheme(() => {
      if (lastUsage) updateTooltip(lastUsage);
    }),
    {
      dispose() {
        disposed = true;
        historyPanel?.dispose();
        clearInterval(timer);
        clearTimeout(restoreTooltipTimer);
        activeRequest?.abort();
      },
    },
  );
  restart();
}

module.exports = { activate };
