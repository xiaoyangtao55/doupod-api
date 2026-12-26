'use strict';

/**
 * 进程内热点缓存（给 Vercel 热实例复用）。
 * 冷启动时会丢失，所以对外还同时设置 CDN 的 Cache-Control；
 * 上游临时失败时允许回退到过期但未超龄的旧数据。
 */
const MAX_ENTRIES = 300;
const store = new Map();

async function cached(key, ttlMs, loader) {
  const now = Date.now();
  const hit = store.get(key);

  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  try {
    const value = await loader();
    const staleWindow = Math.max(ttlMs * 6, 6 * 60 * 60 * 1000);
    store.set(key, {
      value,
      expiresAt: now + ttlMs,
      staleUntil: now + ttlMs + staleWindow,
    });
    if (store.size > MAX_ENTRIES) {
      const oldestKey = store.keys().next().value;
      store.delete(oldestKey);
    }
    return value;
  } catch (err) {
    if (hit && hit.staleUntil > now) {
      return hit.value;
    }
    throw err;
  }
}

module.exports = { cached };
