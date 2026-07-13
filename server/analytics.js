const db = require('./db');

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDayUTC(ts) {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function pctChange(current, previous) {
  if (previous === 0) return current === 0 ? 0 : null; // null = "no baseline"
  return ((current - previous) / previous) * 100;
}

// Unique visitors with at least one pageview in [start, end)
function uniqueVisitorsInRange(start, end) {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT visitor_id) AS n FROM events
       WHERE type = 'pageview' AND created_at >= ? AND created_at < ?`
    )
    .get(start, end);
  return row.n;
}

function pageviewsInRange(start, end) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM events
       WHERE type = 'pageview' AND created_at >= ? AND created_at < ?`
    )
    .get(start, end);
  return row.n;
}

function getDailySeries(days = 30) {
  const now = Date.now();
  const todayStart = startOfDayUTC(now);
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = todayStart - i * DAY_MS;
    const end = start + DAY_MS;
    series.push({
      date: new Date(start).toISOString().slice(0, 10),
      visitors: uniqueVisitorsInRange(start, end),
      pageviews: pageviewsInRange(start, end),
    });
  }
  return series;
}

function getMonthlySeries(months = 12) {
  const now = new Date();
  const series = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const start = d.getTime();
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).getTime();
    series.push({
      month: start,
      label: d.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
      visitors: uniqueVisitorsInRange(start, end),
      pageviews: pageviewsInRange(start, end),
    });
  }
  return series;
}

function getYearlySeries(years = 5) {
  const now = new Date();
  const series = [];
  for (let i = years - 1; i >= 0; i--) {
    const year = now.getUTCFullYear() - i;
    const start = Date.UTC(year, 0, 1);
    const end = Date.UTC(year + 1, 0, 1);
    series.push({
      year,
      visitors: uniqueVisitorsInRange(start, end),
      pageviews: pageviewsInRange(start, end),
    });
  }
  return series;
}

function getTopClicks(limit = 10, sinceDays = 30) {
  const since = Date.now() - sinceDays * DAY_MS;
  return db
    .prepare(
      `SELECT label, COUNT(*) AS clicks FROM events
       WHERE type = 'click' AND created_at >= ? AND label IS NOT NULL AND label != ''
       GROUP BY label ORDER BY clicks DESC LIMIT ?`
    )
    .all(since, limit);
}

function getTabEngagement(sinceDays = 30) {
  const since = Date.now() - sinceDays * DAY_MS;
  const totalSessions = db
    .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE started_at >= ?`)
    .get(since).n;

  const rows = db
    .prepare(
      `SELECT label, COUNT(DISTINCT session_id) AS sessions FROM events
       WHERE type = 'click' AND label LIKE 'tab:%' AND created_at >= ?
       GROUP BY label ORDER BY sessions DESC`
    )
    .all(since);

  return rows.map((r) => ({
    tab: r.label.replace(/^tab:/, ''),
    sessions: r.sessions,
    pctOfSessions: totalSessions > 0 ? (r.sessions / totalSessions) * 100 : 0,
  }));
}

function getScrollFunnel(sinceDays = 30) {
  const since = Date.now() - sinceDays * DAY_MS;
  const totalSessions = db
    .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE started_at >= ?`)
    .get(since).n;

  const milestones = [25, 50, 75, 100];
  return milestones.map((m) => {
    const n = db
      .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE started_at >= ? AND max_scroll_pct >= ?`)
      .get(since, m).n;
    return {
      milestone: m,
      sessions: n,
      pctOfSessions: totalSessions > 0 ? (n / totalSessions) * 100 : 0,
    };
  });
}

function getBounceRate(sinceDays = 30) {
  const since = Date.now() - sinceDays * DAY_MS;
  const totalSessions = db
    .prepare(`SELECT COUNT(*) AS n FROM sessions WHERE started_at >= ?`)
    .get(since).n;
  if (totalSessions === 0) return { totalSessions: 0, bounced: 0, pct: 0 };

  // A "bounce" = session with a pageview but no click and max_scroll_pct < 25
  const bounced = db
    .prepare(
      `SELECT COUNT(*) AS n FROM sessions s
       WHERE s.started_at >= ?
         AND s.max_scroll_pct < 25
         AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id = s.id AND e.type = 'click')`
    )
    .get(since).n;

  return { totalSessions, bounced, pct: (bounced / totalSessions) * 100 };
}

function buildInsights({ scrollFunnel, tabEngagement, bounce, daily, topClicks }) {
  const insights = [];

  // Biggest scroll drop-off between consecutive milestones (including entry -> 25%)
  if (scrollFunnel.length) {
    const entryPct = 100; // 100% of sessions "enter" the page
    const points = [{ milestone: 0, pctOfSessions: entryPct }, ...scrollFunnel];
    let biggestDrop = null;
    for (let i = 1; i < points.length; i++) {
      const drop = points[i - 1].pctOfSessions - points[i].pctOfSessions;
      if (!biggestDrop || drop > biggestDrop.drop) {
        biggestDrop = { from: points[i - 1].milestone, to: points[i].milestone, drop };
      }
    }
    if (biggestDrop && biggestDrop.drop > 1) {
      insights.push(
        biggestDrop.from === 0
          ? `The steepest drop-off is right at the start: ${biggestDrop.drop.toFixed(1)}% of visitors never scroll past ${biggestDrop.to}% of the page.`
          : `The biggest scroll drop-off happens between ${biggestDrop.from}% and ${biggestDrop.to}% of the page — ${biggestDrop.drop.toFixed(1)}% of sessions that reach ${biggestDrop.from}% don't make it to ${biggestDrop.to}%.`
      );
    }
    const reach100 = scrollFunnel.find((s) => s.milestone === 100);
    if (reach100) {
      insights.push(`${reach100.pctOfSessions.toFixed(1)}% of sessions scroll all the way to the bottom of the page.`);
    }
  }

  // Tab engagement — lowest-engagement tab
  if (tabEngagement.length) {
    const sorted = [...tabEngagement].sort((a, b) => a.pctOfSessions - b.pctOfSessions);
    const lowest = sorted[0];
    const highest = sorted[sorted.length - 1];
    if (lowest && highest && lowest.tab !== highest.tab) {
      insights.push(
        `"${lowest.tab}" is the least-visited tab (${lowest.pctOfSessions.toFixed(1)}% of sessions) compared to "${highest.tab}" (${highest.pctOfSessions.toFixed(1)}%) — visitors may be dropping off before discovering it.`
      );
    }
  }

  // Bounce rate
  if (bounce.totalSessions > 0) {
    insights.push(
      `${bounce.pct.toFixed(1)}% of sessions bounce — no clicks and less than a quarter of the page scrolled.`
    );
  }

  // Week-over-week trend from daily series
  if (daily.length >= 14) {
    const last7 = daily.slice(-7).reduce((s, d) => s + d.visitors, 0);
    const prev7 = daily.slice(-14, -7).reduce((s, d) => s + d.visitors, 0);
    const change = pctChange(last7, prev7);
    if (change !== null && Math.abs(change) >= 1) {
      insights.push(
        `Weekly traffic is ${change >= 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)}% versus the previous 7 days (${last7} vs ${prev7} visitors).`
      );
    }
  }

  // Most-clicked element
  if (topClicks.length) {
    insights.push(`The most-engaged element is "${topClicks[0].label}" with ${topClicks[0].clicks} clicks.`);
  }

  if (insights.length === 0) {
    insights.push('Not enough data yet to generate insights — check back after more visits are recorded.');
  }

  return insights;
}

function getOverview() {
  const now = Date.now();
  const todayStart = startOfDayUTC(now);
  const yesterdayStart = todayStart - DAY_MS;

  const monthStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const prevMonthDate = new Date(monthStart);
  prevMonthDate.setUTCMonth(prevMonthDate.getUTCMonth() - 1);
  const prevMonthStart = prevMonthDate.getTime();

  const yearStart = Date.UTC(new Date(now).getUTCFullYear(), 0, 1);
  const prevYearStart = Date.UTC(new Date(now).getUTCFullYear() - 1, 0, 1);

  const today = uniqueVisitorsInRange(todayStart, todayStart + DAY_MS);
  const yesterday = uniqueVisitorsInRange(yesterdayStart, todayStart);

  const thisMonth = uniqueVisitorsInRange(monthStart, now);
  const prevMonthSameSpan = uniqueVisitorsInRange(prevMonthStart, prevMonthStart + (now - monthStart));

  const thisYear = uniqueVisitorsInRange(yearStart, now);
  const prevYearSameSpan = uniqueVisitorsInRange(prevYearStart, prevYearStart + (now - yearStart));

  const daily = getDailySeries(30);
  const monthly = getMonthlySeries(12);
  const yearly = getYearlySeries(5);
  const topClicks = getTopClicks(10, 30);
  const tabEngagement = getTabEngagement(30);
  const scrollFunnel = getScrollFunnel(30);
  const bounce = getBounceRate(30);

  const insights = buildInsights({ scrollFunnel, tabEngagement, bounce, daily, topClicks });

  return {
    generatedAt: now,
    totals: {
      visitors: db.prepare('SELECT COUNT(*) AS n FROM visitors').get().n,
      sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
      pageviews: db.prepare(`SELECT COUNT(*) AS n FROM events WHERE type = 'pageview'`).get().n,
    },
    periods: {
      daily: { current: today, previous: yesterday, pctChange: pctChange(today, yesterday) },
      monthly: { current: thisMonth, previous: prevMonthSameSpan, pctChange: pctChange(thisMonth, prevMonthSameSpan) },
      yearly: { current: thisYear, previous: prevYearSameSpan, pctChange: pctChange(thisYear, prevYearSameSpan) },
    },
    series: { daily, monthly, yearly },
    topClicks,
    tabEngagement,
    scrollFunnel,
    bounce,
    insights,
  };
}

module.exports = { getOverview };
