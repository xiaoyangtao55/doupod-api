'use strict';

const cheerio = require('cheerio');
const {
  BASE_URL,
  UpstreamError,
  fetchHtml,
  headLocation,
  isAllowedUpstreamUrl,
} = require('./http');
const { cached } = require('./cache');

const HOUR = 60 * 60 * 1000;
const TTL = {
  search: 30 * 60 * 1000,
  app: 6 * HOUR,
  versions: 6 * HOUR,
  versionDetail: 12 * HOUR,
};

const clean = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

const absoluteUrl = (value) => {
  if (!value) return null;
  if (value.startsWith('//')) return `https:${value}`;
  return value;
};

const truncate = (text, max) => {
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/** 只读取元素自身的直接文本节点（跳过嵌套的隐私说明等子元素）。 */
function directText($el) {
  let out = '';
  $el.contents().each((_, node) => {
    if (node.type === 'text') out += node.data;
  });
  return clean(out);
}

function parseSizeBytes(text) {
  if (!text) return null;
  const match = /([\d.]+)\s*(TB|GB|MB|KB|B)/i.exec(String(text));
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  const unit = match[2].toUpperCase();
  const multiplier = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 }[unit];
  return Math.round(value * multiplier);
}

function parseInstallCount(text) {
  if (!text) return null;
  const match = /([\d.]+)\s*(亿|万)?/.exec(String(text));
  if (!match) return null;
  let value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  if (match[2] === '亿') value *= 100000000;
  else if (match[2] === '万') value *= 10000;
  return Math.round(value);
}

function normalizeInstallText(text) {
  if (!text) return null;
  const match = /([\d.]+)\s*(亿|万)?/.exec(String(text));
  if (!match) return null;
  return `${match[1]}${match[2] || ''}`;
}

function parseRate(text) {
  if (!text) return null;
  const match = /([\d.]+)\s*%/.exec(String(text));
  if (!match) return null;
  return Math.round(Number.parseFloat(match[1]) * 100) / 100;
}

function parseCount(text) {
  if (!text) return 0;
  const digits = String(text).replace(/[^\d]/g, '');
  return digits ? Number.parseInt(digits, 10) : 0;
}

/** 读取“相关信息”定义列表：大小 / 时间 / 分类 / TAG / 版本 / 要求 / 开发者 / 应用属性。 */
function readInfoEntries($) {
  const entries = Object.create(null);
  $('.infos-list dt').each((_, dt) => {
    const key = clean($(dt).text());
    if (!key || entries[key]) return;
    const $dd = $(dt).next('dd');
    if (!$dd.length) return;
    entries[key] = {
      $dd,
      text: clean($dd.text()),
      direct: directText($dd),
    };
  });
  return entries;
}

function readCategory($, $dd) {
  const names = [];
  let id = null;
  if ($dd) {
    $dd.find('a').each((_, a) => {
      const $a = $(a);
      const label = clean($a.text());
      if (label) names.push(label);
      const match = /\/category\/(\d+)/.exec($a.attr('href') || '');
      if (match && !id) id = match[1];
    });
    if (!names.length) {
      const label = clean($dd.text());
      if (label) names.push(label);
    }
  }
  return { id, name: names[0] || null, names };
}

function readPermissions($) {
  const names = [];
  $('.permission-wrap > p').each((_, el) => {
    const $p = $(el);
    if ($p.hasClass('permission-tips') || $p.hasClass('permission-desc')) return;
    const label = clean($p.text());
    if (!label || label.endsWith('：') || label.endsWith(':') || label.length > 40) return;
    names.push(label);
  });
  return Array.from(new Set(names));
}

function readDescription($) {
  const $con = $('.desc-info .con').first();
  if (!$con.length) return { summary: null, description: null, updateNote: null };

  const description = clean($con.text()) || null;
  const summary = clean($con.children('div').first().text()) || null;

  let updateNote = null;
  const $heading = $con.children('h2').first();
  if ($heading.length) {
    const parts = [];
    let node = $heading[0];
    while (node) {
      if (node.type === 'tag') {
        const part = clean($(node).text());
        if (part) parts.push(part);
      }
      node = node.next;
    }
    updateNote = parts.length ? truncate(parts.join('\n'), 4000) : null;
  }

  return { summary: truncate(summary, 400), description: truncate(description, 12000), updateNote };
}

function stripRequirement(text) {
  if (!text) return null;
  const value = clean(String(text).split('敏感权限')[0]);
  return value || null;
}

function parseSearchPage(html, query) {
  const $ = cheerio.load(html);
  const items = [];
  const seen = new Set();

  $('.search-item').each((_, el) => {
    const $el = $(el);
    const $name = $el.find('a.name').first();
    const match = /\/apps\/(\d+)/.exec($name.attr('href') || '');
    if (!match || seen.has(match[1])) return;
    seen.add(match[1]);

    const $check = $el.find('a.detail-check-btn').first();
    const installsRaw = clean($el.find('.meta').first().text());

    items.push({
      id: match[1],
      name: clean($name.text()),
      icon: absoluteUrl($el.find('img').first().attr('src')),
      packageName: $check.attr('data-app-pname') || null,
      versionName: $check.attr('data-app-vname') || null,
      versionCode: $check.attr('data-app-vcode') || null,
      isGame: $check.attr('data-app-rtype') === '1',
      installsText: normalizeInstallText(installsRaw),
      installs: parseInstallCount(installsRaw),
      summary: truncate(clean($el.find('.comment').first().text()), 140),
    });
  });

  if (!items.length && !$('.search').length) {
    throw new UpstreamError('搜索页面结构无法识别，豌豆荚可能已改版', 502, 'UPSTREAM_FORMAT_CHANGED');
  }

  return { query, total: items.length, items };
}

function parseAppDetail(html, id) {
  const $ = cheerio.load(html);
  const body = ($('body')[0] && $('body')[0].attribs) || {};

  const name = clean($('.app-info .title').first().text()) || clean($('.app-name').first().text());
  if (!name) return null;

  const info = readInfoEntries($);
  const category = readCategory($, info['分类'] && info['分类'].$dd);
  const desc = readDescription($);

  const $versionAnchor = $('[data-app-vcode]').first();
  let versionName = $versionAnchor.attr('data-app-vname') || null;
  const versionCode = $versionAnchor.attr('data-app-vcode') || null;
  if (!versionName && info['版本']) versionName = info['版本'].direct || info['版本'].text || null;

  const sizeText = (info['大小'] && (info['大小'].direct || info['大小'].text)) || null;
  const updatedAt = (info['时间'] && info['时间'].text) || null;
  const developer = (info['开发者'] && info['开发者'].text) || null;
  const appAttribute = (info['应用属性'] && info['应用属性'].text) || null;
  const minAndroid = stripRequirement(info['要求'] && (info['要求'].direct || info['要求'].text));

  const tags = [];
  if (info['TAG'] && info['TAG'].$dd) {
    info['TAG'].$dd.find('a').each((_, a) => {
      const tag = clean($(a).text());
      if (tag && !tags.includes(tag)) tags.push(tag);
    });
  }
  if (!tags.length) {
    $('.tag-info a').each((_, a) => {
      const tag = clean($(a).text()).replace(/^#\s*/, '');
      if (tag && !tag.endsWith('最新版') && !tags.includes(tag)) tags.push(tag);
    });
  }

  const screenshots = [];
  $('.screenshot .screenshot-img, img[itemprop="screenshot"]').each((_, el) => {
    const src = absoluteUrl($(el).attr('src'));
    if (src && !screenshots.includes(src)) screenshots.push(src);
  });

  const iconEl = $('.app-icon img').first();
  const icon = absoluteUrl(iconEl.attr('src') || iconEl.attr('data-src'));

  const installsRaw = clean($('.app-info-data .install i').first().text());
  const goodRateRaw = clean($('.app-info-data .love i').first().text());
  const commentRaw = clean($('.app-info-data .comment-open i').first().text());

  const isGame = body['data-app-rtype'] === '1' || (category.id != null && Number(category.id) >= 6000);
  const permissions = readPermissions($);

  return {
    id,
    name,
    packageName: body['data-pn'] || null,
    isGame,
    icon,
    screenshots,
    categoryId: category.id,
    categoryName: category.name,
    categories: category.names,
    tags,
    versionName,
    versionCode,
    size: sizeText,
    sizeBytes: parseSizeBytes(sizeText),
    updatedAt,
    minAndroid,
    developer,
    appAttribute,
    installsText: normalizeInstallText(installsRaw),
    installs: parseInstallCount(installsRaw),
    goodRate: parseRate(goodRateRaw),
    goodRateText: goodRateRaw || null,
    commentCount: parseCount(commentRaw),
    summary: desc.summary,
    description: desc.description,
    updateNote: desc.updateNote,
    permissions,
    officialUrl: `${BASE_URL}/apps/${id}`,
    downloadUrl: `/api/download/${id}`,
    versionsUrl: `/api/apps/${id}/versions`,
  };
}

function parseVersionsPage(html, id) {
  const $ = cheerio.load(html);
  const body = ($('body')[0] && $('body')[0].attribs) || {};

  if (body['data-page'] !== 'history' && !$('.old-version-list').length) {
    throw new UpstreamError('未找到该应用的历史版本', 404, 'APP_NOT_FOUND');
  }

  const name = body['data-title'] || clean($('.history-banner-app-name').first().text()) || null;
  const isGame = body['data-app-rtype'] === '1';

  const items = [];
  const seen = new Set();

  $('.old-version-list > li').each((_, li) => {
    const $li = $(li);
    const $check = $li.find('a.detail-check-btn').first();
    let versionCode = $check.attr('data-app-vcode') || null;
    if (!versionCode) {
      const href = $li.find('a').first().attr('href') || '';
      const match = /history_v(\d+)/.exec(href);
      if (match) versionCode = match[1];
    }
    // 第一项是没有 vcode 的“最新版”，不属于历史版本列表
    if (!versionCode || seen.has(versionCode)) return;
    seen.add(versionCode);

    const pText = clean($li.find('p').first().text());
    let versionName = $check.attr('data-app-vname') || null;
    if (!versionName) {
      const rest = name ? pText.replace(name, '').trim() : pText;
      versionName = rest || null;
    }

    let size = null;
    $li.find('span').each((_, span) => {
      if ($(span).hasClass('latest-version-tag')) return;
      const text = clean($(span).text());
      if (!size && /[\d.]+\s*(?:TB|GB|MB|KB|B)/i.test(text)) size = text;
    });

    const itemIsGame = $check.attr('data-app-rtype') === '1' || isGame;
    const downloadable = !itemIsGame;

    items.push({
      versionName,
      versionCode: String(versionCode),
      size,
      sizeBytes: parseSizeBytes(size),
      icon: absoluteUrl($li.find('img').first().attr('src')),
      downloadable,
      downloadUrl: downloadable ? `/api/download/${id}/${versionCode}` : null,
      detailUrl: `/api/apps/${id}/versions/${versionCode}`,
      officialUrl: `${BASE_URL}/apps/${id}/history_v${versionCode}`,
    });
  });

  return { appId: id, name, isGame, total: items.length, items };
}

function parseVersionDetail(html, id, vcode) {
  const $ = cheerio.load(html);
  const body = ($('body')[0] && $('body')[0].attribs) || {};

  if (body['data-page'] !== 'history_detail' && !$('.version-name').length) {
    throw new UpstreamError('未找到该历史版本', 404, 'VERSION_NOT_FOUND');
  }

  const name = body['data-title'] || null;
  const isGame = body['data-app-rtype'] === '1';

  let versionName = clean($('.version-name span').first().text()) || clean($('.version-name').first().text());
  versionName = versionName.replace(/^版本号[:：]\s*/, '').replace(/^v/i, '') || null;

  let updatedAt = clean($('.update-time').first().text()).replace(/^更新时间[:：]\s*/, '') || null;

  const info = readInfoEntries($);
  const category = readCategory($, info['分类'] && info['分类'].$dd);
  const sizeText = (info['大小'] && (info['大小'].direct || info['大小'].text)) || null;
  const developer = (info['开发者'] && info['开发者'].text) || null;
  const minAndroid = stripRequirement(info['要求'] && (info['要求'].direct || info['要求'].text));
  const desc = readDescription($);

  let directUrl = null;
  const $dl = $('a.normal-dl-btn[data-href]').first();
  const rawHref = $dl.attr('data-href') || $('a[data-href*=".apk"]').first().attr('data-href') || null;
  if (rawHref && /\.apk(?:\?|$)/i.test(rawHref) && isAllowedUpstreamUrl(rawHref)) {
    directUrl = rawHref;
  }

  let md5 = null;
  let fileSize = null;
  let minSDK = null;
  if (directUrl) {
    try {
      const url = new URL(directUrl);
      md5 = url.searchParams.get('md5') || null;
      const sizeParam = url.searchParams.get('size');
      fileSize = sizeParam ? Number.parseInt(sizeParam, 10) || null : null;
      minSDK = url.searchParams.get('minSDK') || null;
    } catch {
      md5 = null;
      fileSize = null;
      minSDK = null;
    }
  }

  const downloadable = Boolean(directUrl) && !isGame;

  return {
    appId: id,
    name,
    packageName: body['data-pn'] || null,
    isGame,
    versionName,
    versionCode: String(vcode),
    updatedAt,
    size: sizeText,
    sizeBytes: fileSize || parseSizeBytes(sizeText),
    md5,
    minSDK,
    categoryName: category.name,
    categories: category.names,
    developer,
    minAndroid,
    description: desc.description,
    downloadable,
    downloadUrl: downloadable ? `/api/download/${id}/${vcode}` : null,
    officialUrl: `${BASE_URL}/apps/${id}/history_v${vcode}`,
    _directUrl: directUrl,
  };
}

async function getSearch(keyword) {
  return cached(`search:${keyword}`, TTL.search, async () => {
    const url = `${BASE_URL}/search?key=${encodeURIComponent(keyword)}`;
    const { html } = await fetchHtml(url);
    return parseSearchPage(html, keyword);
  });
}

async function getApp(id) {
  return cached(`app:${id}`, TTL.app, async () => {
    try {
      const { html } = await fetchHtml(`${BASE_URL}/apps/${id}`);
      const app = parseAppDetail(html, id);
      if (!app) {
        throw new UpstreamError('未找到该应用', 404, 'APP_NOT_FOUND');
      }
      return app;
    } catch (err) {
      if (err && err.status === 404) {
        throw new UpstreamError('未找到该应用', 404, 'APP_NOT_FOUND');
      }
      throw err;
    }
  });
}

async function getVersions(id) {
  return cached(`versions:${id}`, TTL.versions, async () => {
    try {
      const { html } = await fetchHtml(`${BASE_URL}/apps/${id}/history`);
      return parseVersionsPage(html, id);
    } catch (err) {
      if (err && err.status === 404) {
        throw new UpstreamError('未找到该应用的历史版本', 404, 'APP_NOT_FOUND');
      }
      throw err;
    }
  });
}

async function getVersionDetail(id, vcode) {
  return cached(`version:${id}:${vcode}`, TTL.versionDetail, async () => {
    try {
      const { html } = await fetchHtml(`${BASE_URL}/apps/${id}/history_v${vcode}`);
      return parseVersionDetail(html, id, vcode);
    } catch (err) {
      if (err && err.status === 404) {
        throw new UpstreamError('未找到该历史版本', 404, 'VERSION_NOT_FOUND');
      }
      throw err;
    }
  });
}

function toPublicVersionDetail(detail) {
  const { _directUrl, ...rest } = detail;
  return rest;
}

/** 解析最新版下载入口，返回最终 APK 的 CDN 地址；失败时回退到官方下载入口。 */
async function getLatestDownload(id) {
  const officialDownload = `${BASE_URL}/apps/${id}/download`;
  try {
    const { status, location } = await headLocation(officialDownload);
    if (status === 404) {
      throw new UpstreamError('未找到该应用', 404, 'APP_NOT_FOUND');
    }
    if (location && isAllowedUpstreamUrl(location)) {
      return location;
    }
  } catch (err) {
    if (err && err.status === 404) throw err;
    // 其他异常交给官方入口兜底
  }
  return officialDownload;
}

module.exports = {
  getSearch,
  getApp,
  getVersions,
  getVersionDetail,
  getLatestDownload,
  toPublicVersionDetail,
  // 导出纯解析函数，便于测试
  parseSearchPage,
  parseAppDetail,
  parseVersionsPage,
  parseVersionDetail,
};
