const express = require("express");
const cors = require("cors");
const yahooFinance = require("yahoo-finance2").default;

const app = express();

// Configure CORS (defaults to open; restrict via CORS_ORIGINS env in prod)
const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
  : null;
app.use(
  cors({
    origin: allowedOrigins && allowedOrigins.length ? allowedOrigins : true,
    maxAge: 600,
  })
);

app.disable("x-powered-by");

// ----------------------
// Utilities
// ----------------------
function normalizeSymbols(input) {
  const symbols = Array.isArray(input) ? input : String(input).split(",");
  const unique = Array.from(
    new Set(
      symbols
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s.length > 0)
    )
  );
  if (unique.length === 0) {
    const err = new Error("No symbols provided");
    err.status = 400;
    throw err;
  }
  if (unique.length > 25) {
    const err = new Error("Too many symbols (max 25)");
    err.status = 400;
    throw err;
  }
  const invalid = unique.find((s) => !/^[A-Z.\-]+$/.test(s));
  if (invalid) {
    const err = new Error(`Invalid symbol format: ${invalid}`);
    err.status = 400;
    throw err;
  }
  return unique;
}

function formatQuote(q) {
  return {
    symbol: q.symbol,
    shortName: q.shortName,
    regularMarketPrice: q.regularMarketPrice,
    regularMarketChangePercent: q.regularMarketChangePercent,
    currency: q.currency,
    marketState: q.marketState,
  };
}

async function getFormattedQuotes(symbols) {
  const list = normalizeSymbols(symbols);
  const data = await yahooFinance.quote(list.length === 1 ? list[0] : list);
  const items = Array.isArray(data) ? data : [data];
  return items.map(formatQuote);
}

// Tiny in-memory cache
const cache = new Map(); // key => { value, expiresAt }
function getCache(key) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}
function setCache(key, value, ttlMs) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

// ----------------------
// Routes
// ----------------------
app.get("/stock/:symbol", async (req, res) => {
  try {
    const [symbol] = normalizeSymbols(req.params.symbol);
    const cacheKey = `q:${symbol}`;
    const cached = getCache(cacheKey);
    if (cached) {
      res.set("Cache-Control", "public, max-age=5");
      return res.json(cached[0]);
    }

    const result = await getFormattedQuotes([symbol]);
    if (!result.length) {
      return res.status(404).json({ error: "Symbol not found" });
    }
    setCache(cacheKey, result, 5_000);
    res.set("Cache-Control", "public, max-age=5");
    return res.json(result[0]);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || "Upstream error" });
  }
});

app.get("/stocks", async (req, res) => {
  try {
    if (!req.query.symbols) {
      return res.status(400).json({ error: "symbols query param required" });
    }
    const symbols = normalizeSymbols(req.query.symbols);
    const cacheKey = `qs:${symbols.join(",")}`;
    const cached = getCache(cacheKey);
    if (cached) {
      res.set("Cache-Control", "public, max-age=5");
      return res.json(cached);
    }

    const result = await getFormattedQuotes(symbols);
    setCache(cacheKey, result, 5_000);
    res.set("Cache-Control", "public, max-age=5");
    return res.json(result);
  } catch (err) {
    const status = err.status || 502;
    return res.status(status).json({ error: err.message || "Upstream error" });
  }
});

// Optional health check
app.get("/health", (req, res) => {
  res.json({ ok: true });
});

// ----------------------
// Start server
// ----------------------
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Server running on port ${PORT}`);
});
