/* 한 잔 레터 공통: 받는 사람 고르기, 수신거부 링크(서명), 본문 채우기
   받는 사람 = 회원 중 소식 메일 동의(profiles.marketing_ok) + 구독 칸 신청(leads kind '뉴스레터 구독') − 수신거부(news_suppress) */
const crypto = require('crypto');
const S = require('./_sb.js');
const SITE = 'https://www.chaand.ai';
const KIND = '뉴스레터 구독';
const norm = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
function key() { return crypto.createHash('sha256').update('chaand-news:' + (process.env.NEWS_SECRET || process.env.SUPABASE_SECRET_KEY || '')).digest(); }
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function token(email) { return b64u(crypto.createHmac('sha256', key()).update(norm(email)).digest()).slice(0, 32); }
function verify(email, t) { const a = Buffer.from(token(email)), b = Buffer.from(String(t || '')); return a.length === b.length && crypto.timingSafeEqual(a, b); }
function unsubUrl(email) { return SITE + '/api/lead?unsub=' + encodeURIComponent(b64u(norm(email))) + '&t=' + token(email); }
function decodeEmail(v) { try { return norm(Buffer.from(String(v || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return ''; } }
async function all(path) {
  const out = []; for (let from = 0; ; from += 1000) {
    const r = await S.rest('GET', path + '&limit=1000&offset=' + from); if (!r.ok) throw new Error('DB ' + r.status);
    out.push(...(r.data || [])); if (!r.data || r.data.length < 1000) return out;
  }
}
async function recipients() {
  const [members, subs, sup] = await Promise.all([
    all('profiles?select=email,marketing_at&marketing_ok=eq.true&order=email'),
    all('leads?select=email,created_at&kind=eq.' + encodeURIComponent(KIND) + '&order=id'),
    all('news_suppress?select=email,at&order=email')]);
  /* 수신거부 뒤에 다시 동의·구독했으면(그 시각이 더 늦으면) 다시 받음 */
  const block = new Map(sup.map(x => [norm(x.email), Date.parse(x.at) || 0])), seen = new Set(), list = [];
  let fromMembers = 0, fromSubs = 0;
  for (const [src, arr] of [['m', members], ['s', subs]]) for (const x of arr) {
    const e = norm(x.email), again = Date.parse(x.marketing_at || x.created_at || '') || 0;
    if (!okEmail(e) || seen.has(e) || (block.has(e) && again <= block.get(e))) continue;
    seen.add(e); list.push(e); if (src === 'm') fromMembers++; else fromSubs++;
  }
  return { list, fromMembers, fromSubs, suppressed: block.size };
}
/* 본문 채우기: {{UNSUBSCRIBE}} {{BIZNAME}} {{ADDRESS}} {{EMAIL}} — 수신거부 링크가 없으면 맨 아래에 붙임 */
function fill(html, email) {
  const u = unsubUrl(email), biz = process.env.BIZ_NAME || 'CHA&I', addr = process.env.BIZ_ADDRESS || '';
  let h = String(html).split('{{UNSUBSCRIBE}}').join(u).split('{{BIZNAME}}').join(biz).split('{{ADDRESS}}').join(addr).split('{{EMAIL}}').join(email);
  if (h.indexOf(u) < 0) { const foot = '<p style="font-size:12px;color:#7A828A;text-align:center;margin:16px 0">더 받고 싶지 않으면 <a href="' + u + '" style="color:#7A828A">수신거부</a></p>'; h = /<\/body>/i.test(h) ? h.replace(/<\/body>/i, foot + '</body>') : h + foot; }
  return h;
}
function textOf(html) { return String(html).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|tr|h\d|div)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim(); }
/* 광고성 정보: 제목 앞 (광고) 필수 */
function subjectOf(s) { s = String(s || '').trim(); return /^\(광고\)/.test(s) ? s : '(광고) ' + s; }
/* 야간(21시~다음 날 8시, 한국 시간)엔 따로 동의 없이 보내면 안 됨 */
function quietHour(now) { const h = new Date((now || Date.now()) + 9 * 3600e3).getUTCHours(); return h >= 21 || h < 8; }
module.exports = { KIND, norm, okEmail, token, verify, unsubUrl, decodeEmail, recipients, fill, textOf, subjectOf, quietHour, SITE };
