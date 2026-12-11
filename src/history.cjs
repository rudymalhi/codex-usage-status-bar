const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const DAY_MS = 24 * 60 * 60 * 1000;

function createHistoryStore(filePath) {
  let samples = [];
  let ready = Promise.resolve();
  let writeQueue = Promise.resolve();
  let needsDelimiter = false;

  if (filePath) {
    ready = fs.readFile(filePath, "utf8").then((content) => {
      needsDelimiter = content.length > 0 && !content.endsWith("\n");
      samples = content
        .split("\n")
        .filter(Boolean)
        .flatMap((line) => {
          try {
            const sample = JSON.parse(line);
            return Number.isFinite(sample.at) && Array.isArray(sample.sections) ? [sample] : [];
          } catch {
            return [];
          }
        });
    }).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  return {
    async record(usage, at = Date.now()) {
      await ready;
      if (!usage?.card?.sections?.length) return;
      const sample = {
        at,
        sections: usage.card.sections.map(({ label, used }) => ({ label, used })),
      };
      writeQueue = writeQueue.catch(() => {}).then(async () => {
        if (filePath) {
          await fs.mkdir(path.dirname(filePath), { recursive: true });
          await fs.appendFile(filePath, `${needsDelimiter ? "\n" : ""}${JSON.stringify(sample)}\n`, "utf8");
          needsDelimiter = false;
        }
        samples.push(sample);
      });
      await writeQueue;
    },
    async read() {
      await ready;
      await writeQueue;
      return samples.slice();
    },
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function renderChart(samples, { start, end, previousStart, previousEnd, previousLabel, title }) {
  const width = 900;
  const height = 270;
  const left = 48;
  const right = 18;
  const top = 20;
  const bottom = 38;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const labels = [...new Set(samples.flatMap((sample) => sample.sections.map((section) => section.label)))];
  const colors = ["#4c9daf", "#e4a247", "#8e75c2", "#58a77d", "#d06a72"];
  const x = (time, previous = false) => {
    const rangeStart = previous ? previousStart : start;
    const rangeEnd = previous ? previousEnd : end;
    return left + ((time - rangeStart) / Math.max(1, rangeEnd - rangeStart)) * plotWidth;
  };
  const y = (used) => top + (1 - used / 100) * plotHeight;
  const nodes = [`<text x="${left}" y="14" class="title">${escapeHtml(title)}</text>`];

  for (const tick of [0, 25, 50, 75, 100]) {
    const cy = y(tick);
    nodes.push(`<path d="M${left} ${cy}H${width - right}" class="grid"/>`);
    nodes.push(`<text x="${left - 8}" y="${cy + 4}" text-anchor="end" class="axis">${tick}%</text>`);
  }

  const xTicks = 5;
  for (let tick = 0; tick <= xTicks; tick++) {
    const time = start + ((end - start) * tick) / xTicks;
    const cx = x(time);
    const date = new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    nodes.push(`<path d="M${cx} ${top}V${height - bottom}" class="grid vertical"/>`);
    nodes.push(`<text x="${cx}" y="${height - 12}" text-anchor="middle" class="axis">${escapeHtml(date)}</text>`);
  }

  let hasPreviousData = false;
  labels.forEach((label, index) => {
    const color = colors[index % colors.length];
    for (const previous of [false, true]) {
      const periodStart = previous ? previousStart : start;
      const periodEnd = previous ? previousEnd : end;
      const points = samples
        .filter((sample) => sample.at >= periodStart && sample.at <= periodEnd)
        .map((sample) => ({ at: sample.at, value: sample.sections.find((section) => section.label === label)?.used }))
        .filter((point) => Number.isFinite(point.value))
        .sort((a, b) => a.at - b.at);
      if (!points.length) continue;
      if (previous) hasPreviousData = true;
      const pathData = points.map((point, pointIndex) => `${pointIndex ? "L" : "M"}${x(point.at, previous).toFixed(1)} ${y(point.value).toFixed(1)}`).join("");
      nodes.push(`<path d="${pathData}" fill="none" stroke="${color}" stroke-width="2"${previous ? ' stroke-dasharray="6 5" opacity="0.7"' : ""}/>`);
    }
  });

  const legend = labels.map((label, index) => {
    const color = colors[index % colors.length];
    const xPos = left + index * 170;
    return `<circle cx="${xPos}" cy="${height - 1}" r="4" fill="${color}"/><text x="${xPos + 9}" y="${height + 3}" class="axis">${escapeHtml(label)}</text>`;
  });
  const xPos = left + labels.length * 170;
  legend.push(`<path d="M${xPos - 3} ${height - 1}h18" stroke="currentColor" stroke-dasharray="5 4"/><text x="${xPos + 19}" y="${height + 3}" class="axis">${escapeHtml(previousLabel)}</text>`);
  nodes.push(...legend);
  if (!hasPreviousData) nodes.push(`<text x="${left}" y="${height - 24}" class="axis">No snapshots recorded in the previous period</text>`);
  return `<svg viewBox="0 0 ${width} ${height + 18}" role="img" aria-label="${escapeHtml(title)}">${nodes.join("")}</svg>`;
}

function rangePeriods(samples, now) {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  const previousMonthLastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const previousMonthEnd = new Date(
    now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), previousMonthLastDay),
    now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds(),
  ).getTime();
  const ranges = [{
    id: "this-month", label: "This month", title: "This month compared with the same dates last month",
    start: monthStart, end: now.getTime(), previousStart: previousMonthStart, previousEnd: previousMonthEnd,
    previousLabel: "Previous month",
  }];
  for (const days of [7, 30, 90]) {
    const duration = days * DAY_MS;
    ranges.push({
      id: `days-${days}`, label: `Last ${days} days`, title: `Last ${days} days compared with the previous ${days} days`,
      start: now.getTime() - duration, end: now.getTime(), previousStart: now.getTime() - duration * 2,
      previousEnd: now.getTime() - duration, previousLabel: `Previous ${days} days`,
    });
  }
  const firstSample = samples[0]?.at ?? now.getTime();
  const allDuration = Math.max(DAY_MS, now.getTime() - firstSample);
  ranges.push({
    id: "all-history", label: "All history", title: "All history compared with the previous period",
    start: firstSample, end: now.getTime(), previousStart: firstSample - allDuration,
    previousEnd: firstSample, previousLabel: "Previous period",
  });
  return ranges;
}

function renderHistoryHtml(samples) {
  const now = Date.now();
  const ranges = rangePeriods(samples, new Date(now));
  const charts = ranges.map((range) => ({
    ...range,
    chart: renderChart(samples, range),
  }));
  const nonce = randomBytes(16).toString("base64");
  const empty = samples.length ? "" : "<p>No usage history has been recorded yet. History is collected after each successful refresh.</p>";
  const options = ranges.map(({ id, label }) => `<option value="${id}"${id === "this-month" ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
  const graphSections = charts.map(({ id, chart }) => `<div data-range-chart="${id}"${id === "this-month" ? "" : " hidden"}>${chart}</div>`).join("");
  return `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'"><style nonce="${nonce}">
    body{padding:18px 24px;color:var(--vscode-foreground);background:var(--vscode-editor-background);font:var(--vscode-font-size) var(--vscode-font-family)}h1{font-size:20px;font-weight:600}p,.note{color:var(--vscode-descriptionForeground)}label{margin-right:8px}select{color:var(--vscode-dropdown-foreground);background:var(--vscode-dropdown-background);border:1px solid var(--vscode-dropdown-border);padding:4px 8px}svg{display:block;width:100%;max-width:1100px;overflow:visible}.grid{stroke:var(--vscode-panel-border);stroke-width:1}.vertical{opacity:.35}.axis{fill:var(--vscode-descriptionForeground);font-size:11px}.title{fill:var(--vscode-foreground);font-size:13px;font-weight:600}[hidden]{display:none!important}</style></head><body><h1>Codex usage history</h1><p class="note">All recorded snapshots are kept locally in extension storage. The dashed line always shows the previous period.</p><label for="range">Date range</label><select id="range">${options}</select>${empty}<main>${graphSections}</main><script nonce="${nonce}">
    const range = document.getElementById("range");
    range.addEventListener("change", () => {
      document.querySelectorAll("[data-range-chart]").forEach((chart) => {
        chart.hidden = chart.dataset.rangeChart !== range.value;
      });
    });
  </script></body></html>`;
}

module.exports = { createHistoryStore, renderHistoryHtml };
