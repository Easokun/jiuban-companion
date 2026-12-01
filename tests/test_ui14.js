/* v1.14 UI 冒烟测试：来源角标移入会话列表 / 深色模式 / 日期分割线 / 长按消息复制删除 / 角色占位语 / 朗读停止按钮 */
const fs = require('fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML_PATH = require('path').join(__dirname, '..', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => errors.push('jsdomError: ' + e.message));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

const db = {};
const kv = {};
const log = [];

const dom = new JSDOM(html, {
  url: 'file:///android_asset/www/index.html',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { get() { return 100; }, configurable: true });
    window.AndroidBridge = {
      getChat(role) { return JSON.stringify(db[role] || []); },
      appendChat(role, who, text, ts) { (db[role] = db[role] || []).push({ role: who, text, ts: Number(ts) }); return true; },
      appendChat2(role, who, text, ts, src) { (db[role] = db[role] || []).push({ role: who, text, ts: Number(ts), src }); return true; },
      replaceChat(role, json) { db[role] = JSON.parse(json); return true; },
      trimChat(role, keep) { db[role] = (db[role] || []).slice(-keep); },
      clearChat(role) { db[role] = []; },
      clearAllChats() { Object.keys(db).forEach(k => delete db[k]); },
      chatCount() { return Object.keys(db).reduce((n, k) => n + db[k].length, 0); },
      getApiKey() { return kv.key || ''; },
      setApiKey(k) { kv.key = k; return true; },
      hasApiKey() { return !!kv.key; },
      clearApiKey() { delete kv.key; },
      saveBackup(name, content) { log.push('saveBackup'); return '/fake/' + name; },
      scheduleReminder() {}, cancelReminder() {}, scheduleGoodnight() {},
      speak(t) { log.push('speak:' + t); },
      stopSpeak() { log.push('stopSpeak'); }
    };
  }
});

const w = dom.window;
const d = w.document;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let failed = 0;
function ok(name, cond, extra) {
  if (cond) console.log('OK   ' + name + (extra ? '  [' + extra + ']' : ''));
  else { console.log('FAIL ' + name + (extra ? '  [' + extra + ']' : '')); failed++; }
}

(async () => {
  await sleep(300);

  ok('不存在旧的气泡内角标样式', !/\.m-src/.test(html));
  ok('存在来源角标样式 .s-tag', /\.s-tag\.ai/.test(html) && /\.s-tag\.local/.test(html));
  ok('存在深色模式覆盖块 html.dark', /html\.dark body/.test(html));
  ok('存在日期分割样式 .date-div', /\.date-div/.test(html));
  ok('存在朗读停止按钮元素', !!d.getElementById('speakStop'));
  ok('存在消息操作弹窗元素', !!d.getElementById('msgSheet'));
  ok('存在外观三档按钮', !!d.getElementById('thLight') && !!d.getElementById('thDark') && !!d.getElementById('thAuto'));

  /* 引导 → 进聊天 */
  const card = d.querySelector('#roleGrid .role-card');
  card.click();
  ok('占位语已按角色设置', d.getElementById('ipt').placeholder.length > 0, d.getElementById('ipt').placeholder);
  d.getElementById('obStart').click();
  await sleep(700);

  ok('进聊天后占位语是闺蜜专属', /唠|呀|？/.test(d.getElementById('ipt').placeholder), d.getElementById('ipt').placeholder);

  /* 离线回复：气泡内不应再有「AI生成/本地生成」字样 */
  d.getElementById('ipt').value = '今天有点累';
  d.getElementById('sendBtn').click();
  await sleep(1600);
  const bubbleText = d.getElementById('msgs').textContent;
  ok('聊天气泡内没有「本地生成」字样', bubbleText.indexOf('本地生成') < 0);
  ok('聊天气泡内没有「AI生成」字样', bubbleText.indexOf('AI生成') < 0);
  ok('对话里出现日期分割线', !!d.querySelector('#msgs .date-div'), d.querySelector('#msgs .date-div') ? d.querySelector('#msgs .date-div').textContent : '无');

  /* 返回列表：本地回复应带「本地」角标 */
  d.getElementById('chatBack').click();
  await sleep(120);
  const tag = d.querySelector('#sessionList .sess .s-tag');
  ok('会话列表显示来源角标', !!tag, tag ? tag.textContent : '无');
  ok('离线回复的角标是「本地」', tag && tag.textContent === '本地', tag ? tag.textContent : '无');

  /* 模拟一条 AI 回复，角标应变「AI」 */
  w.pushBot('这条走的是模型', null, 'ai');
  d.getElementById('chatBack') && (d.getElementById('page-home').classList.contains('show') || d.getElementById('chatBack').click());
  await sleep(150);
  const tag2 = d.querySelector('#sessionList .sess .s-tag');
  ok('AI 回复后角标切换为「AI」', tag2 && tag2.textContent === 'AI', tag2 ? tag2.textContent : '无');

  /* 深色模式：手动切换 */
  d.getElementById('thDark').click();
  ok('点「深色」后 html 加 .dark', d.documentElement.classList.contains('dark'));
  ok('深色选择已生效（THEME=dark）', w.THEME === 'dark', String(w.THEME));
  let lsOk = true;
  try { w.localStorage.getItem('x'); } catch (e) { lsOk = false; }
  if (lsOk) ok('深色选择持久化到本地存储', w.LS.get('theme', '') === 'dark', w.LS.get('theme', ''));
  else console.log('SKIP 深色选择持久化（jsdom file:// 源 localStorage 不可用，真机不受影响）');
  d.getElementById('thLight').click();
  ok('点「浅色」后移除 .dark', !d.documentElement.classList.contains('dark'));
  d.getElementById('thAuto').click();
  ok('「跟随系统」不加 .dark（jsdom 默认浅色）', !d.documentElement.classList.contains('dark'));

  /* 长按消息 → 弹窗 → 复制/删除 */
  w.openChat('guimi');
  await sleep(150);
  const before = (db['guimi'] || []).length;
  ok('进聊天有气泡', d.querySelectorAll('#msgs .msg').length >= 2, '气泡=' + d.querySelectorAll('#msgs .msg').length);
  const target = d.querySelector('#msgs .msg.user') || d.querySelector('#msgs .msg');
  const ts = Number(target.getAttribute('data-ts') || target.dataset.ts);
  ok('气泡带时间戳（长按删除的定位依据）', ts > 0, String(ts));
  w.openMsgSheet(ts, 'test');
  ok('长按后消息操作弹窗打开', d.getElementById('msgSheet').classList.contains('show'));
  d.getElementById('msgCopy').click();
  await sleep(50);
  ok('复制后弹窗关闭', !d.getElementById('msgSheet').classList.contains('show'));
  w.openMsgSheet(ts, 'test');
  d.getElementById('msgDel').click();
  await sleep(150);
  ok('删除后气泡减少一条', d.querySelectorAll('#msgs .msg').length < before || (db['guimi'] || []).length < before,
     'before=' + before + ' after=' + (db['guimi'] || []).length);
  ok('删除的是刚才选中的那条', (db['guimi'] || []).every(m => Number(m.ts) !== ts));

  /* 朗读停止：voice 开着时 pushBot 触发 speak，按钮出现；点它调 stopSpeak */
  const prof = w.P('guimi');
  prof.voice = true;
  w.pushBot('朗读一下试试', null, 'off');
  ok('朗读按钮出现', d.getElementById('speakStop').style.display === 'block');
  d.getElementById('speakStop').click();
  ok('点击后按钮收起', d.getElementById('speakStop').style.display === 'none');
  ok('桥接收到 stopSpeak 调用', log.indexOf('stopSpeak') > -1, 'log=' + log.filter(x => x === 'stopSpeak').length + ' 次');

  console.log('\n错误汇总:', errors.length ? errors : '无');
  console.log(failed ? ('失败 ' + failed + ' 项') : '全部通过');
  process.exit(failed || errors.length ? 1 : 0);
})();
