'use strict';

const BASE_URL = 'https://www.wandoujia.com';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS || 12000);

class UpstreamError extends Error {
  constructor(message, status = 502, code = 'UPSTREAM_ERROR') {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.code = code;
  }
}

function requestHeaders() {
  return {
    'user-agent': USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
  };
}

async function request(url, { method = 'GET', redirect = 'follow', timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method,
      redirect,
      headers: requestHeaders(),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      throw new UpstreamError('请求豌豆荚超时，请稍后再试', 504, 'UPSTREAM_TIMEOUT');
    }
    throw new UpstreamError('无法连接豌豆荚，请稍后再试', 502, 'UPSTREAM_UNREACHABLE');
  } finally {
    clearTimeout(timer);
  }
}

/** 抓取 HTML，网络错误或 5xx 自动重试一次。 */
async function fetchHtml(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await request(url);
      if (res.status === 404) {
        throw new UpstreamError('豌豆荚页面不存在', 404, 'UPSTREAM_NOT_FOUND');
      }
      if (!res.ok) {
        throw new UpstreamError(`豌豆荚返回异常状态 ${res.status}`, 502, 'UPSTREAM_ERROR');
      }
      return { html: await res.text(), finalUrl: res.url, status: res.status };
    } catch (err) {
      lastError = err;
      if (err && err.status === 404) throw err;
      if (attempt === 0) continue;
    }
  }
  throw lastError;
}

/** 解析下载入口的 302 目标地址，不跟随跳转、不下载文件。 */
async function headLocation(url) {
  const res = await request(url, { method: 'HEAD', redirect: 'manual' });
  const raw = res.headers.get('location');
  let location = null;
  if (raw) {
    try {
      location = new URL(raw, url).toString();
    } catch {
      location = null;
    }
  }
  return { status: res.status, location };
}

/** 只允许跳转到豌豆荚 / 25pp 官方域名，避免被上游页面内容注入为开放重定向。 */
function isAllowedUpstreamUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase();
    const allowedSuffixes = ['wandoujia.com', '25pp.com', 'pp.cn', '25ppcdn.com'];
    return allowedSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

module.exports = {
  BASE_URL,
  UpstreamError,
  fetchHtml,
  headLocation,
  isAllowedUpstreamUrl,
};
