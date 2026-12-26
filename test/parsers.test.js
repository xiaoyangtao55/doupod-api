'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseSearchPage,
  parseAppDetail,
  parseVersionsPage,
  parseVersionDetail,
} = require('../src/wandoujia');

test('parseSearchPage: extracts id, icon, installs and version info', () => {
  const html = `
    <div class="search">
      <ul>
        <li class="search-item search-searchitems">
          <div class="icon-wrap"><img class="icon" src="//img.example/a.png"></div>
          <div class="app-desc">
            <h2 class="app-title-h2"><a class="name" href="https://www.wandoujia.com/apps/123">演示应用</a></h2>
            <div class="meta"><span>12.5万人安装</span></div>
            <div class="comment">一段简介</div>
          </div>
          <a class="detail-check-btn" data-app-vcode="100" data-app-vname="1.0.0"
             data-app-pname="com.demo" data-app-rtype="0"
             href="https://www.wandoujia.com/apps/123">查看</a>
        </li>
      </ul>
    </div>`;

  const result = parseSearchPage(html, '演示');
  assert.equal(result.total, 1);
  assert.deepEqual(result.items[0], {
    id: '123',
    name: '演示应用',
    icon: 'https://img.example/a.png',
    packageName: 'com.demo',
    versionName: '1.0.0',
    versionCode: '100',
    isGame: false,
    installsText: '12.5万',
    installs: 125000,
    summary: '一段简介',
  });
});

test('parseAppDetail: extracts core metadata, tags, description and permissions', () => {
  const html = `
    <html><body data-pn="com.demo.app" data-app-rtype="0">
      <div class="app-icon"><img src="https://img.example/icon.png" alt="演示应用"></div>
      <div class="app-info"><p class="app-name"><span class="title">演示应用</span></p></div>
      <div class="app-info-data">
        <span class="item install"><i>10.5万</i><b>次下载</b></span>
        <span class="item love"><i>88.50%</i><b>好评率</b></span>
        <a class="item last comment-open"><i>321</i><b>人评论</b></a>
      </div>
      <a data-app-vcode="200" data-app-vname="2.0.0" href="#">下载</a>
      <div class="infos"><dl class="infos-list">
        <dt>大小</dt><dd>12.34MB</dd>
        <dt>时间</dt><dd>2026/12/01 10:00</dd>
        <dt>分类</dt><dd><a href="https://www.wandoujia.com/category/5029">影音播放</a><a href="#">音乐</a></dd>
        <dt>TAG</dt><dd><a>休闲</a><a>音乐</a></dd>
        <dt>版本</dt><dd>2.0.0</dd>
        <dt>要求</dt><dd>Android 7.0 以上 <div>敏感权限获取说明</div></dd>
        <dt>开发者</dt><dd>演示工作室</dd>
        <dt>应用属性</dt><dd>单机应用</dd>
      </dl></div>
      <div class="screenshot"><img class="screenshot-img" src="https://img.example/shot1.jpg"></div>
      <div class="desc-info"><div class="con">
        <div>第一段简介</div>
        <h2 class="block-title">演示应用更新内容</h2>
        <div>修复了一些问题</div>
      </div></div>
      <div class="permission-wrap">
        <p class="permission-tips">程序需要调用以下重要权限：</p>
        <p>访问网络</p><p class="permission-desc">- 允许访问网络</p>
        <p>读取存储</p><p class="permission-desc">- 允许读取存储</p>
      </div>
    </body></html>`;

  const app = parseAppDetail(html, '456');
  assert.equal(app.id, '456');
  assert.equal(app.name, '演示应用');
  assert.equal(app.packageName, 'com.demo.app');
  assert.equal(app.isGame, false);
  assert.equal(app.categoryId, '5029');
  assert.equal(app.categoryName, '影音播放');
  assert.deepEqual(app.categories, ['影音播放', '音乐']);
  assert.deepEqual(app.tags, ['休闲', '音乐']);
  assert.equal(app.versionName, '2.0.0');
  assert.equal(app.versionCode, '200');
  assert.equal(app.size, '12.34MB');
  assert.equal(app.sizeBytes, Math.round(12.34 * 1024 * 1024));
  assert.equal(app.updatedAt, '2026/12/01 10:00');
  assert.equal(app.minAndroid, 'Android 7.0 以上');
  assert.equal(app.developer, '演示工作室');
  assert.equal(app.appAttribute, '单机应用');
  assert.equal(app.installsText, '10.5万');
  assert.equal(app.installs, 105000);
  assert.equal(app.goodRate, 88.5);
  assert.equal(app.goodRateText, '88.50%');
  assert.equal(app.commentCount, 321);
  assert.equal(app.summary, '第一段简介');
  assert.match(app.updateNote, /演示应用更新内容/);
  assert.match(app.updateNote, /修复了一些问题/);
  assert.deepEqual(app.screenshots, ['https://img.example/shot1.jpg']);
  assert.deepEqual(app.permissions, ['访问网络', '读取存储']);
  assert.equal(app.downloadUrl, '/api/download/456');
});

test('parseAppDetail: returns null when page has no app info', () => {
  assert.equal(parseAppDetail('<html><body><h1>404</h1></body></html>', '1'), null);
});

test('parseVersionsPage: skips latest entry, marks app history downloadable and game history not', () => {
  const list = (rtype) => `
    <html><body data-page="history" data-title="演示应用" data-app-rtype="${rtype}">
      <ul class="old-version-list">
        <li><a href="https://www.wandoujia.com/apps/123"><p>演示应用</p><span>10MB</span><span class="latest-version-tag">最新版</span></a></li>
        <li>
          <a href="https://www.wandoujia.com/apps/123/history_v900"><p>演示应用 9.0.0</p><span>9.5MB</span></a>
          <a class="detail-check-btn" data-app-vcode="900" data-app-vname="9.0.0" data-app-rtype="${rtype}"
             href="https://www.wandoujia.com/apps/123/history_v900">查看详情</a>
        </li>
      </ul>
    </body></html>`;

  const appVersions = parseVersionsPage(list('0'), '123');
  assert.equal(appVersions.isGame, false);
  assert.equal(appVersions.total, 1);
  const first = appVersions.items[0];
  assert.equal(first.versionName, '9.0.0');
  assert.equal(first.versionCode, '900');
  assert.equal(first.size, '9.5MB');
  assert.equal(first.downloadable, true);
  assert.equal(first.downloadUrl, '/api/download/123/900');

  const gameVersions = parseVersionsPage(list('1'), '123');
  assert.equal(gameVersions.isGame, true);
  assert.equal(gameVersions.items[0].downloadable, false);
  assert.equal(gameVersions.items[0].downloadUrl, null);
});

test('parseVersionDetail: extracts old direct APK link, md5 and size', () => {
  const html = `
    <html><body data-page="history_detail" data-title="演示应用" data-app-rtype="0" data-pn="com.demo.app">
      <p class="version-name">版本号：<span>v1.2.3</span></p>
      <p class="update-time">更新时间：2026年12月02日 18:35</p>
      <div class="infos"><dl class="infos-list">
        <dt>大小</dt><dd>99.5MB</dd>
        <dt>分类</dt><dd><a href="https://www.wandoujia.com/category/5029">影音播放</a></dd>
        <dt>要求</dt><dd>Android 6.0 以上</dd>
        <dt>开发者</dt><dd>演示工作室</dd>
      </dl></div>
      <div class="desc-info"><div class="con"><div>这个版本的更新说明</div></div></div>
      <a class="normal-dl-btn" data-href="https://android-apps.pp.cn/fs08/2026/12/02/demo.apk?packageid=1&amp;md5=abc123&amp;minSDK=23&amp;size=104333312&amp;nrd=0">普通下载</a>
    </body></html>`;

  const detail = parseVersionDetail(html, '123', '456');
  assert.equal(detail.versionName, '1.2.3');
  assert.equal(detail.updatedAt, '2026年12月02日 18:35');
  assert.equal(detail.size, '99.5MB');
  assert.equal(detail.sizeBytes, 104333312);
  assert.equal(detail.md5, 'abc123');
  assert.equal(detail.minSDK, '23');
  assert.equal(detail.downloadable, true);
  assert.equal(detail.downloadUrl, '/api/download/123/456');
  assert.ok(detail._directUrl.startsWith('https://android-apps.pp.cn/'));
  assert.equal(detail.description, '这个版本的更新说明');
});

test('parseVersionDetail: game old version has no direct download', () => {
  const html = `
    <html><body data-page="history_detail" data-title="演示游戏" data-app-rtype="1">
      <p class="version-name"><span>v7.0.0</span></p>
      <p class="update-time">更新时间：2026年08月12日 15:10</p>
      <a class="normal-dl-btn">普通下载</a>
      <a href="https://www.wandoujia.com/apps/1/binding">安全下载</a>
    </body></html>`;

  const detail = parseVersionDetail(html, '1', '1223');
  assert.equal(detail.isGame, true);
  assert.equal(detail.downloadable, false);
  assert.equal(detail.downloadUrl, null);
  assert.equal(detail._directUrl, null);
});
