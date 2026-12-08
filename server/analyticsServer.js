const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.ANALYTICS_PORT || 4000);
const DATA_DIR = path.join(__dirname, 'data');
const EVENTS_FILE = path.join(DATA_DIR, 'analytics-events.jsonl');
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, statusCode, data) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readRequestBody(req) {
  return new Promise(function (resolve, reject) {
    let body = '';
    let size = 0;
    let aborted = false;

    req.on('data', function (chunk) {
      if (aborted) {
        return;
      }
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        return;
      }
      body += chunk.toString('utf8');
    });

    req.on('end', function () {
      if (!aborted) {
        resolve(body);
      }
    });

    req.on('error', reject);
  });
}

function readStoredEvents() {
  if (!fs.existsSync(EVENTS_FILE)) {
    return [];
  }
  const content = fs.readFileSync(EVENTS_FILE, 'utf8');
  const lines = content.split('\n').filter(Boolean);
  const events = [];
  for (let i = 0; i < lines.length; i += 1) {
    try {
      events.push(JSON.parse(lines[i]));
    } catch (err) {
      // Skip malformed line
    }
  }
  return events;
}

function buildSummary(events) {
  const visitors = {};
  const pages = {};
  let guestEvents = 0;
  let authenticatedEvents = 0;

  for (let i = 0; i < events.length; i += 1) {
    const evt = events[i];
    const visitorId = evt.visitorId || 'unknown';
    const user = evt.user || {};
    const userType = user.userType === 'authenticated' ? 'authenticated' : 'guest';
    const pagePath = (evt.page && evt.page.path) || '/';

    if (userType === 'authenticated') {
      authenticatedEvents += 1;
    } else {
      guestEvents += 1;
    }

    if (!visitors[visitorId]) {
      visitors[visitorId] = {
        visitorId: visitorId,
        sessions: {},
        linkedUserIds: {},
        userTypesSeen: {},
        eventCount: 0,
        eventTypes: {},
        totalActiveDwellMs: 0,
        lastSeenAt: evt.timestamp,
      };
    }

    const v = visitors[visitorId];
    v.eventCount += 1;
    v.userTypesSeen[userType] = true;
    if (evt.sessionId) {
      v.sessions[evt.sessionId] = true;
    }
    if (user.userId) {
      v.linkedUserIds[user.userId] = {
        userId: user.userId,
        email: user.email || null,
        name: user.name || null,
      };
    }
    v.eventTypes[evt.eventType] = (v.eventTypes[evt.eventType] || 0) + 1;
    if (evt.timestamp && (!v.lastSeenAt || evt.timestamp > v.lastSeenAt)) {
      v.lastSeenAt = evt.timestamp;
    }

    if (!pages[pagePath]) {
      pages[pagePath] = {
        path: pagePath,
        views: 0,
        dwellSamples: 0,
        totalActiveDwellMs: 0,
        avgActiveDwellMs: 0,
      };
    }

    if (evt.eventType === 'page_view') {
      pages[pagePath].views += 1;
    }

    if (evt.eventType === 'page_dwell' && evt.payload && typeof evt.payload.activeDwellMs === 'number') {
      const dwellMs = evt.payload.activeDwellMs;
      v.totalActiveDwellMs += dwellMs;
      pages[pagePath].dwellSamples += 1;
      pages[pagePath].totalActiveDwellMs += dwellMs;
      pages[pagePath].avgActiveDwellMs = Math.round(
        pages[pagePath].totalActiveDwellMs / pages[pagePath].dwellSamples
      );
    }
  }

  const formattedVisitors = Object.keys(visitors).map(function (id) {
    const v = visitors[id];
    return {
      visitorId: v.visitorId,
      sessionCount: Object.keys(v.sessions).length,
      linkedUsers: Object.keys(v.linkedUserIds).map(function (uid) {
        return v.linkedUserIds[uid];
      }),
      userTypesSeen: Object.keys(v.userTypesSeen),
      eventCount: v.eventCount,
      eventTypes: v.eventTypes,
      totalActiveDwellMs: v.totalActiveDwellMs,
      lastSeenAt: v.lastSeenAt,
    };
  });

  return {
    totalEvents: events.length,
    uniqueVisitors: formattedVisitors.length,
    guestEvents: guestEvents,
    authenticatedEvents: authenticatedEvents,
    pages: Object.keys(pages).map(function (p) {
      return pages[p];
    }),
    visitors: formattedVisitors,
  };
}

function createAnalyticsServer() {
  ensureDataDir();

  return http.createServer(function (req, res) {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, 'http://localhost');
    } catch (err) {
      sendJson(res, 400, { ok: false, error: 'Malformed URL' });
      return;
    }
    const pathname = parsedUrl.pathname;

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/analytics/events') {
      readRequestBody(req)
        .then(function (rawBody) {
          let parsed;
          try {
            parsed = JSON.parse(rawBody || '{}');
          } catch (err) {
            sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
            return;
          }

          if (!parsed || !Array.isArray(parsed.events)) {
            sendJson(res, 400, { ok: false, error: 'Expected { events: [...] }' });
            return;
          }

          const receivedAt = new Date().toISOString();
          const normalizedLines = [];

          for (let i = 0; i < parsed.events.length; i += 1) {
            const evt = parsed.events[i] || {};
            const user = evt.user || {};
            const record = {
              eventId: evt.eventId || null,
              eventType: evt.eventType || 'unknown',
              timestamp: evt.timestamp || receivedAt,
              receivedAt: receivedAt,
              batchId: parsed.batchId || null,
              visitorId: evt.visitorId || parsed.visitorId || 'unknown',
              sessionId: evt.sessionId || parsed.sessionId || null,
              user: {
                userType: user.userType === 'authenticated' ? 'authenticated' : 'guest',
                userId: user.userId || null,
                email: user.email || null,
                name: user.name || null,
              },
              page: evt.page || { path: '/' },
              payload: evt.payload || {},
            };
            normalizedLines.push(JSON.stringify(record));
          }

          if (normalizedLines.length > 0) {
            ensureDataDir();
            fs.appendFileSync(EVENTS_FILE, normalizedLines.join('\n') + '\n', 'utf8');
          }

          sendJson(res, 202, {
            ok: true,
            accepted: normalizedLines.length,
            batchId: parsed.batchId || null,
          });
        })
        .catch(function (err) {
          sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/analytics/events') {
      const params = parsedUrl.searchParams;
      let events = readStoredEvents();

      if (params.get('visitorId')) {
        events = events.filter(function (e) {
          return e.visitorId === params.get('visitorId');
        });
      }
      if (params.get('userId')) {
        events = events.filter(function (e) {
          return e.user && e.user.userId === params.get('userId');
        });
      }
      if (params.get('userType')) {
        events = events.filter(function (e) {
          return e.user && e.user.userType === params.get('userType');
        });
      }
      if (params.get('eventType')) {
        events = events.filter(function (e) {
          return e.eventType === params.get('eventType');
        });
      }

      const rawLimit = Number(params.get('limit'));
      const limit =
        Number.isFinite(rawLimit) && rawLimit > 0
          ? Math.min(Math.floor(rawLimit), 1000)
          : 200;
      sendJson(res, 200, {
        count: events.length,
        events: events.slice(-limit),
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/analytics/summary') {
      const events = readStoredEvents();
      sendJson(res, 200, buildSummary(events));
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });
}

if (require.main === module) {
  const server = createAnalyticsServer();
  server.listen(PORT, function () {
    console.log('Analytics server listening on http://localhost:' + PORT);
  });
}

module.exports = {
  createAnalyticsServer: createAnalyticsServer,
  buildSummary: buildSummary,
};
