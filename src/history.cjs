const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");

const DAY_MS = 24 * 60 * 60 * 1000;

function durationLabel(minutes) {
  if (!Number.isFinite(minutes) || minutes <= 0) return "window";
  if (minutes % 10080 === 0) return `${minutes / 10080}w`;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function amount(value) {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function bucketSnapshots(result) {
  const mapped = result?.rateLimitsByLimitId;
  const entries = mapped && typeof mapped === "object" && Object.keys(mapped).length
    ? Object.entries(mapped)
    : [[result?.rateLimits?.limitId || "codex", result?.rateLimits]];
  return entries.flatMap(([id, bucket]) => {
    if (!bucket || typeof bucket !== "object") return [];
    const sections = [];
    for (const [key, title] of [["primary", "Primary"], ["secondary", "Secondary"]]) {
      const window = bucket[key];
      if (!Number.isFinite(window?.usedPercent)) continue;
      sections.push({
        key,
        label: `${title} · ${durationLabel(window.windowDurationMins)}`,
        unit: "percent",
        used: Math.min(100, Math.max(0, window.usedPercent)),
      });
    }
    const creditsUsed = amount(bucket.individualLimit?.used);
    if (creditsUsed !== null) {
      sections.push({
        key: "credits",
        label: "Credits used",
        unit: "credits",
        used: creditsUsed,
        limit: amount(bucket.individualLimit?.limit),
      });
    }
    return sections.length ? [{
      id: String(bucket.limitId || id),
      name: String(bucket.limitName || bucket.limitId || id),
      sections,
    }] : [];
  });
}

function normalizeSample(sample) {
  if (Array.isArray(sample.buckets)) return sample;
  if (Array.isArray(sample.sections)) {
    return {
      at: sample.at,
      buckets: [{
        id: "codex",
        name: "Codex",
        sections: sample.sections.map((section) => ({
          key: section.label,
          label: section.label,
          unit: "percent",
          used: section.used,
        })),
      }],
    };
  }
  return null;
}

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
            const sample = normalizeSample(JSON.parse(line));
            return Number.isFinite(sample?.at) ? [sample] : [];
          } catch {
            return [];
          }
        });
    }).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  return {
    async record(result, at = Date.now()) {
      await ready;
      const buckets = bucketSnapshots(result);
      if (!buckets.length) return;
      const sample = { at, buckets };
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

const SERIES_COLORS = [
  "var(--vscode-charts-blue, #519aba)",
  "var(--vscode-charts-orange, #e4a247)",
  "var(--vscode-charts-purple, #b180d7)",
  "var(--vscode-charts-green, #58a77d)",
  "var(--vscode-charts-red, #e36a73)",
  "var(--vscode-charts-yellow, #c0a640)",
  "#38a6a6",
  "#d673ac",
];

function collectSeries(samples) {
  const buckets = new Map();
  const series = new Map();
  for (const sample of samples) {
    for (const bucket of sample.buckets || []) {
      const credits = bucket.sections?.find((section) => section.unit === "credits" && Number.isFinite(section.used));
      if (!credits) continue;
      const existingName = buckets.get(bucket.id);
      if (!existingName || (bucket.name && bucket.name !== bucket.id)) {
        buckets.set(bucket.id, bucket.name || bucket.id);
      }
      if (!series.has(bucket.id)) {
        series.set(bucket.id, {
          bucketId: bucket.id,
          color: SERIES_COLORS[series.size % SERIES_COLORS.length],
          points: [],
        });
      }
      series.get(bucket.id).points.push({ at: sample.at, used: credits.used });
    }
  }
  return { buckets, series: [...series.values()] };
}

function renderChart(series, bucketNames, range) {
  const { start, end, previousStart, previousEnd } = range;
  const width = 900;
  const height = 300;
  const visibleSeries = [];
  let maxCredits = 0;
  for (const item of series) {
    const current = [];
    const previous = [];
    for (const point of item.points) {
      if (point.at >= start && point.at <= end) current.push(point);
      else if (point.at >= previousStart && point.at <= previousEnd) previous.push(point);
      else continue;
      maxCredits = Math.max(maxCredits, point.used);
    }
    if (current.length || previous.length) visibleSeries.push({ ...item, current, previous });
  }

  const creditsAxisMax = Math.max(1, maxCredits);
  function drawLine(points, from, to, color, isPrevious) {
    if (!points.length) return "";
    const coordinates = points.map(({ at, used }) => {
      const x = ((at - from) / Math.max(1, to - from)) * width;
      const y = (1 - used / creditsAxisMax) * height;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    });
    const classes = isPrevious ? "trace trace-previous" : "trace";
    // Round caps make a single reading visible without changing its value.
    const path = coordinates.length === 1 ? `M${coordinates[0]}h0.01` : `M${coordinates.join("L")}`;
    return `<path class="${classes}" d="${path}" stroke="${color}"/>`;
  }

  const traces = visibleSeries.map((item) => {
    const previous = drawLine(item.previous, previousStart, previousEnd, item.color, true);
    const current = drawLine(item.current, start, end, item.color, false);
    return `<g data-bucket-series="${escapeHtml(item.bucketId)}"${current ? " data-current" : ""}${previous ? " data-previous" : ""}>${previous}${current}</g>`;
  }).join("");
  const legend = visibleSeries.map(({ bucketId, color }) => `
    <li data-bucket-series="${escapeHtml(bucketId)}">
      <svg class="swatch" viewBox="0 0 16 8" aria-hidden="true"><path d="M1 4h14" stroke="${color}"/></svg>
      <span>${escapeHtml(bucketNames.get(bucketId))}</span>
    </li>`).join("");

  const ticks = [1, 0.75, 0.5, 0.25, 0];
  const number = new Intl.NumberFormat(undefined, { notation: "compact", maximumSignificantDigits: 3 });
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
  const dateTicks = ticks.map((_, index) => {
    const time = start + ((end - start) * index) / (ticks.length - 1);
    return `<span>${escapeHtml(date.format(time))}</span>`;
  }).join("");
  const grid = ticks.map((tick) => {
    const y = tick * height;
    const x = tick * width;
    return `<path d="M0 ${y}H${width} M${x} 0V${height}"/>`;
  }).join("");
  return `
    <ul class="legend" aria-label="Usage series" data-legend${visibleSeries.length > 1 ? "" : " hidden"}>${legend}</ul>
    <div class="chart" data-plot${visibleSeries.length ? "" : " hidden"}>
      <div class="axis-title">Credits used</div>
      <div class="ticks">${ticks.map((tick) => `<span>${escapeHtml(number.format(tick * creditsAxisMax))}</span>`).join("")}</div>
      <svg class="plot" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(`Credits used · ${range.title}`)}">
        <g class="grid" aria-hidden="true">${grid}</g>
        ${traces}
      </svg>
      <div class="date-ticks">${dateTicks}</div>
    </div>
    <p class="empty" data-no-data${visibleSeries.length ? " hidden" : ""}>No credit usage recorded for this selection.</p>
    <p class="muted notice" data-missing-period hidden></p>`;
}

function rangePeriods(firstCreditAt, now) {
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
  const firstSample = Math.min(firstCreditAt, now.getTime());
  const allDuration = Math.max(DAY_MS, now.getTime() - firstSample);
  ranges.push({
    id: "all-history", label: "All history", title: "All history compared with the previous period",
    start: firstSample, end: now.getTime(), previousStart: firstSample - allDuration,
    previousEnd: firstSample, previousLabel: "Previous period",
  });
  return ranges;
}

function renderHistoryHtml(samples) {
  const orderedSamples = samples.slice().sort((a, b) => a.at - b.at);
  const { buckets, series } = collectSeries(orderedSamples);
  const firstCreditAt = series.reduce((first, item) => Math.min(first, item.points[0].at), Infinity);
  const ranges = rangePeriods(firstCreditAt, new Date());
  const nonce = randomBytes(16).toString("base64");
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const period = (from, to) => escapeHtml(dates.formatRange(from, to));
  const rangeOptions = ranges.map(({ id, label }) => `<option value="${id}">${escapeHtml(label)}</option>`).join("");
  const bucketOptions = [...buckets].map(([id, name]) => {
    const label = id === name ? name : `${name} (${id})`;
    return `<option value="bucket:${escapeHtml(id)}">${escapeHtml(label)}</option>`;
  }).join("");
  const bucketFilter = buckets.size > 1 ? `
    <label for="bucket">Bucket
      <select id="bucket"><option value="all">Overlay all buckets</option>${bucketOptions}</select>
    </label>` : "";
  const charts = ranges.map((range, index) => `
    <section class="card" data-range-chart="${range.id}" aria-labelledby="title-${range.id}"${index ? " hidden" : ""}>
      <h2 id="title-${range.id}">${escapeHtml(range.label)}</h2>
      <dl class="periods">
        <div>
          <dt><span class="period-line" aria-hidden="true"></span>Selected period</dt>
          <dd>${period(range.start, range.end)}</dd>
        </div>
        <div>
          <dt><span class="period-line dashed" aria-hidden="true"></span>${escapeHtml(range.previousLabel)}</dt>
          <dd>${period(range.previousStart, range.previousEnd)}</dd>
        </div>
      </dl>
      ${renderChart(series, buckets, range)}
    </section>`).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
  <title>Codex usage history</title>
  <style nonce="${nonce}">
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: clamp(12px, 4vw, 40px);
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
      font: var(--vscode-font-size, 13px)/1.5 var(--vscode-font-family, sans-serif);
    }
    main { max-width: 1080px; margin-inline: auto; }
    .heading { display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 12px 24px; margin-bottom: 20px; }
    h1 { font-size: 24px; font-weight: 600; margin: 0; }
    h2 { font-size: 17px; font-weight: 600; margin: 0 0 12px; }
    .filters { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 12px 16px; width: min(100%, 460px); }
    .filters.single { width: min(100%, 222px); }
    .filters label { display: grid; gap: 4px; min-width: 0; font-weight: 500; }
    select {
      width: 100%;
      min-width: 0;
      min-height: 32px;
      padding: 4px 8px;
      font: inherit;
      color: var(--vscode-dropdown-foreground);
      background: var(--vscode-dropdown-background);
      border: 1px solid var(--vscode-dropdown-border, var(--vscode-panel-border, currentColor));
      border-radius: 4px;
      text-overflow: ellipsis;
    }
    select:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
    .card {
      padding: clamp(12px, 3vw, 28px);
      border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, #7776));
      border-radius: 8px;
    }
    .periods { display: flex; flex-wrap: wrap; gap: 10px 24px; margin: 0 0 16px; }
    .periods dt { display: flex; align-items: center; gap: 7px; font-weight: 500; }
    .periods dd { margin: 2px 0 0 23px; }
    .periods dd, .muted, .ticks, .axis-title, .date-ticks { color: var(--vscode-descriptionForeground); }
    .period-line { width: 16px; border-top: 2px solid currentColor; }
    .period-line.dashed { border-top-style: dashed; }
    .chart {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      column-gap: 8px;
      row-gap: 8px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .axis-title { grid-column: 1 / -1; grid-row: 1; }
    .ticks { grid-area: 2 / 1; display: flex; flex-direction: column; justify-content: space-between; margin-block: -.75em; text-align: right; }
    .plot {
      display: block;
      grid-area: 2 / 2;
      width: 100%;
      height: clamp(180px, min(32vw, 42vh), 320px);
      overflow: visible;
    }
    .grid path {
      fill: none;
      stroke: var(--vscode-panel-border, var(--vscode-editorRuler-foreground, #7776));
      vector-effect: non-scaling-stroke;
    }
    .trace { fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    .trace-previous { stroke-dasharray: 5 4; opacity: .8; }
    .date-ticks { grid-area: 3 / 2; position: relative; min-height: 1.5em; }
    .date-ticks span { position: absolute; white-space: nowrap; }
    .date-ticks span:first-child { left: 0; }
    .date-ticks span:nth-child(2) { left: 25%; transform: translateX(-50%); }
    .date-ticks span:nth-child(3) { left: 50%; transform: translateX(-50%); }
    .date-ticks span:nth-child(4) { left: 75%; transform: translateX(-50%); }
    .date-ticks span:last-child { right: 0; }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
      list-style: none;
      padding: 0;
      margin: 0 0 16px;
    }
    .legend li { display: flex; gap: 7px; min-width: 0; align-items: baseline; overflow-wrap: anywhere; }
    .swatch { width: 16px; height: 8px; flex: 0 0 16px; stroke-width: 2; stroke-linecap: round; }
    .notice { margin: 12px 0 0; }
    .empty { margin: 0; padding-block: 36px; text-align: center; color: var(--vscode-descriptionForeground); }
    [hidden] { display: none !important; }
    @media (max-width: 480px) {
      .filters, .filters.single { width: 100%; grid-auto-flow: row; }
      .date-ticks span:nth-child(even) { display: none; }
    }
    @media (max-width: 300px) {
      .date-ticks span:nth-child(3) { display: none; }
    }
  </style>
</head>
<body>
  <main>
    <header class="heading">
      <h1>Codex usage history</h1>
      ${series.length ? `<div class="filters${bucketFilter ? "" : " single"}">
        <label for="range">Date range<select id="range">${rangeOptions}</select></label>
        ${bucketFilter}
      </div>` : ""}
    </header>
    ${series.length ? charts : '<div class="card"><p class="empty">No credit usage recorded yet. Credits appear here when Codex reports an amount used.</p></div>'}
  </main>
  <script nonce="${nonce}">
    const range = document.getElementById("range");
    const bucket = document.getElementById("bucket");
    if (range) {
      const vscode = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null;
      const saved = vscode?.getState();
      if (Array.from(range.options).some(option => option.value === saved?.range)) range.value = saved.range;
      if (bucket && Array.from(bucket.options).some(option => option.value === saved?.bucket)) bucket.value = saved.bucket;

      function updateView() {
        const selectedBucket = bucket && bucket.value !== "all" ? bucket.value.slice("bucket:".length) : null;
        for (const chart of document.querySelectorAll("[data-range-chart]")) {
          chart.hidden = chart.dataset.rangeChart !== range.value;
          if (chart.hidden) continue;
          let hasCurrent = false;
          let hasPrevious = false;
          for (const item of chart.querySelectorAll("[data-bucket-series]")) {
            item.toggleAttribute("hidden", selectedBucket !== null && item.dataset.bucketSeries !== selectedBucket);
            if (item.hasAttribute("hidden")) continue;
            hasCurrent ||= item.hasAttribute("data-current");
            hasPrevious ||= item.hasAttribute("data-previous");
          }
          const hasData = hasCurrent || hasPrevious;
          chart.querySelector("[data-plot]").hidden = !hasData;
          const legend = chart.querySelector("[data-legend]");
          legend.hidden = legend.querySelectorAll("li:not([hidden])").length < 2;
          chart.querySelector("[data-no-data]").hidden = hasData;
          const notice = chart.querySelector("[data-missing-period]");
          notice.hidden = !hasData || (hasCurrent && hasPrevious);
          notice.textContent = hasCurrent ? "No snapshots in the previous period." : "No snapshots in the selected period.";
        }
        vscode?.setState({ range: range.value, bucket: bucket?.value });
      }

      range.addEventListener("change", updateView);
      bucket?.addEventListener("change", updateView);
      updateView();
    }
  </script>
</body>
</html>`;
}

module.exports = { createHistoryStore, renderHistoryHtml };
