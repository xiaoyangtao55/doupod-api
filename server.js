'use strict';

const express = require('express');
const {
  getSearch,
  getApp,
  getVersions,
  getVersionDetail,
  getLatestDownload,
  toPublicVersionDetail,
} = require('./src/wandoujia');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function setCache(res, sMaxAge, staleWhileRevalidate = 86400) {
  res.setHeader(
    'Cache-Control',
    `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`
  );
}

function sendData(res, data, cache) {
  if (cache) setCache(res, cache.sMaxAge, cache.swr);
  res.json({ code: 0, data });
}

function requireId(value, label = 'id') {
  if (typeof value !== 'string' || !/^\d{1,12}$/.test(value)) {
    throw new HttpError(400, 'INVALID_PARAM', `${label} 必须是数字`);
  }
  return value;
}

function parsePaging(query, defaultLimit, maxLimit) {
  const parsedLimit = Number.parseInt(query.limit, 10);
  const parsedOffset = Number.parseInt(query.offset, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), maxLimit)
    : defaultLimit;
  const offset = Number.isFinite(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0;
  return { limit, offset };
}

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/', (req, res) => {
  res.json({
    code: 0,
    data: {
      name: 'doupod-api',
      description: '豆荚商店的个人后端：解析豌豆荚公开页面（非官方接口）',
      endpoints: [
        'GET /api/health',
        'GET /api/search?key=网易云音乐&limit=30&offset=0',
        'GET /api/apps/:id',
        'GET /api/apps/:id/versions?limit=100&offset=0',
        'GET /api/apps/:id/versions/:vcode',
        'GET /api/download/:id',
        'GET /api/download/:id/:vcode',
      ],
    },
  });
});

app.get('/api/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ code: 0, data: { status: 'ok' } });
});

app.get(
  '/api/search',
  asyncHandler(async (req, res) => {
    const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
    if (!key) throw new HttpError(400, 'INVALID_QUERY', '缺少搜索关键词 key');
    if (key.length > 60) throw new HttpError(400, 'INVALID_QUERY', '搜索关键词过长');

    const { limit, offset } = parsePaging(req.query, 30, 60);
    const all = await getSearch(key);
    const results = all.items.slice(offset, offset + limit);

    sendData(
      res,
      {
        query: all.query,
        total: all.total,
        offset,
        limit,
        hasMore: offset + results.length < all.total,
        results,
      },
      { sMaxAge: 1800, swr: 86400 }
    );
  })
);

app.get(
  '/api/apps/:id',
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.id);
    const detail = await getApp(id);
    sendData(res, detail, { sMaxAge: 21600, swr: 86400 });
  })
);

app.get(
  '/api/apps/:id/versions',
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.id);
    const { limit, offset } = parsePaging(req.query, 100, 500);
    const all = await getVersions(id);
    const items = all.items.slice(offset, offset + limit);

    sendData(
      res,
      {
        appId: all.appId,
        name: all.name,
        isGame: all.isGame,
        total: all.total,
        offset,
        limit,
        hasMore: offset + items.length < all.total,
        items,
      },
      { sMaxAge: 21600, swr: 86400 }
    );
  })
);

app.get(
  '/api/apps/:id/versions/:vcode',
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.id);
    const vcode = requireId(req.params.vcode, 'vcode');
    const detail = await getVersionDetail(id, vcode);
    sendData(res, toPublicVersionDetail(detail), { sMaxAge: 43200, swr: 172800 });
  })
);

app.get(
  '/api/download/:id',
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.id);
    const url = await getLatestDownload(id);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, url);
  })
);

app.get(
  '/api/download/:id/:vcode',
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.id);
    const vcode = requireId(req.params.vcode, 'vcode');
    const detail = await getVersionDetail(id, vcode);
    res.setHeader('Cache-Control', 'no-store');

    if (detail.downloadable && detail._directUrl) {
      res.redirect(302, detail._directUrl);
      return;
    }

    res.status(409).json({
      code: 409,
      error: 'OLD_VERSION_UNAVAILABLE',
      message: detail.isGame
        ? '游戏的历史版本不提供直接下载，请在豌豆荚 App 内下载'
        : '该历史版本暂未获取到直接下载地址，请前往豌豆荚页面查看',
      data: {
        appId: id,
        name: detail.name,
        versionName: detail.versionName,
        versionCode: detail.versionCode,
        isGame: detail.isGame,
        officialUrl: detail.officialUrl,
      },
    });
  })
);

app.use((req, res) => {
  res.status(404).json({ code: 404, error: 'NOT_FOUND', message: '接口不存在' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status =
    Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  const known = err instanceof HttpError || (err && err.name === 'UpstreamError');
  if (!known) {
    console.error('[doupod-api] unexpected error:', err);
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json({
    code: status,
    error: (err && err.code) || (status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR'),
    message: known ? err.message : '服务内部错误',
  });
});

const PORT = Number(process.env.PORT || 3000);

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`doupod-api listening on http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
