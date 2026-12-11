const planNames = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Education",
};

function escapeXml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[character],
  );
}

function renderTooltip(usage, themeKind = 2) {
  if (!usage.card) return null;
  const light = themeKind === 1 || themeKind === 4;
  const colors = light
    ? { text: "#424242", muted: "#616161", track: "#dddddd", fill: "#317f91", warning: "#a14b00" }
    : { text: "#cccccc", muted: "#999999", track: "#303030", fill: "#3e7f91", warning: "#ffb454" };
  const { planType, sections, credits, updatedAt } = usage.card;
  const title = planNames[planType] ? `Codex ${planNames[planType]}` : "Codex";
  const nodes = [];
  function text(
    x,
    y,
    content,
    { size = 13, color = colors.text, weight = 400, anchor = "start" } = {},
  ) {
    nodes.push(
      `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${escapeXml(content)}</text>`,
    );
  }
  nodes.push(`<path d="M0 8H320" stroke="${colors.track}"/>`);
  let y = 30;
  for (const { label, used, reset, elapsed, ahead, estimated } of sections) {
    text(0, y, label, { weight: 600 });
    if (reset && Number.isFinite(reset.getTime())) {
      const date = reset.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      const time = reset.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      text(320, y, `Resets ${date} at ${time}`, { size: 12, color: colors.muted, anchor: "end" });
    }
    nodes.push(
      `<text x="0" y="${y + 28}" fill="${ahead ? colors.warning : colors.text}" font-size="22" font-weight="700">${used}%<tspan dx="4" fill="${colors.muted}" font-size="12" font-weight="400">used</tspan></text>`,
    );
    if (elapsed !== null && elapsed !== undefined) {
      text(320, y + 28, `${estimated ? "~" : ""}${Math.round(elapsed)}% of period elapsed${ahead ? " · ahead" : ""}`, { size: 12, color: ahead ? colors.warning : colors.muted, anchor: "end" });
    }
    nodes.push(`<rect x="0" y="${y + 40}" width="320" height="4" rx="2" fill="${colors.track}"/>`);
    nodes.push(
      `<rect x="0" y="${y + 40}" width="${(320 * used) / 100}" height="4" rx="2" fill="${ahead ? colors.warning : colors.fill}"/>`,
    );
    y += 70;
  }
  for (const credit of credits) {
    const separator = credit.indexOf(": ");
    text(0, y + 2, credit.slice(0, separator), { size: 12, color: colors.muted });
    text(320, y + 2, credit.slice(separator + 2), { size: 12, anchor: "end" });
    y += 20;
  }
  text(
    0,
    y + 4,
    `Updated ${updatedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
    { size: 11, color: colors.muted },
  );
  y += 18;
  const padding = 10;
  const topPadding = 0;
  const height = y - 8;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${320 + padding * 2}" height="${height + topPadding + padding}" viewBox="0 0 ${320 + padding * 2} ${height + topPadding + padding}" role="img"><title>${escapeXml(usage.tooltip)}</title><g transform="translate(${padding} ${topPadding})" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif">${nodes.join("")}</g></svg>`;
  const image = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  const gearPoints = [];
  const gearCorners = [
    [-22.5, 6.4],
    [-14, 6.4],
    [-9, 8],
    [9, 8],
    [14, 6.4],
    [22.5, 6.4],
  ];
  for (let tooth = 0; tooth < 8; tooth++) {
    for (const [offset, radius] of gearCorners) {
      const angle = ((tooth * 45 + offset - 90) * Math.PI) / 180;
      gearPoints.push(
        `${(8 + radius * Math.cos(angle)).toFixed(2)},${(8 + radius * Math.sin(angle)).toFixed(2)}`,
      );
    }
  }
  const gearPath = `M${gearPoints.join("L")}Z M8 5.3A2.7 2.7 0 1 0 8 10.7A2.7 2.7 0 1 0 8 5.3Z`;
  const headerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="24" viewBox="0 0 280 24" role="img"><text x="${padding}" y="19" dominant-baseline="middle" fill="${colors.text}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="13" font-weight="600">${escapeXml(title)}</text></svg>`;
  const headerImage = `data:image/svg+xml;base64,${Buffer.from(headerSvg).toString("base64")}`;
  const settingsSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="16" viewBox="0 0 26 16" role="img"><title>${escapeXml(title)} settings</title><path d="${gearPath}" transform="translate(10 0)" fill="${colors.muted}" fill-rule="evenodd"/></svg>`;
  const settingsImage = `data:image/svg+xml;base64,${Buffer.from(settingsSvg).toString("base64")}`;
  const historySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" role="img"><title>View usage history</title><path d="M2 2v12h12M4 11l3-3 2 2 4-5" fill="none" stroke="${colors.muted}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const historyImage = `data:image/svg+xml;base64,${Buffer.from(historySvg).toString("base64")}`;
  return `<img src="${headerImage}" alt="${escapeXml(title)}" width="280" height="24"><a href="command:codexUsage.showHistory" title="View usage history"><sub><img src="${historyImage}" alt="Usage history" width="16" height="16"></sub></a><a href="command:codexUsage.openSettings" title="Open Codex Usage settings"><sub><img src="${settingsImage}" alt="Settings" width="26" height="16"></sub></a><br><img src="${image}" alt="Codex usage summary">`;
}

module.exports = { renderTooltip };
