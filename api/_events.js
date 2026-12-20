/* 방문 통계(events 표) 저장 도우미. 정해진 이름표(item)와 경로(path)만 저장해요.
   워크샵·글·강의·화면 주소를 더하면 여기 목록에도 더해요. 안 더하면 그 칸이 비워진 채 1건으로만 세어져요.
   목록에 없는 값은 저장도 로그도 하지 않고, 어느 이벤트의 어느 칸을 비웠는지만 로그에 남겨요. */
const S = require('./_sb.js');
const CATALOG = require('../shop/catalog.json').items;

const WORKSHOPS = ['evening', 'office', 'outdoor', 'party', 'private'];
/* 이름표: 워크샵·견적 문의 종류·상품 키·후기 강의 키·강의 연결 키 */
const ITEMS = new Set([].concat(
  WORKSHOPS, ['salon', 'annual', 'package', 'etc'],
  Object.keys(CATALOG),
  ['c-claude-1010', 'c-vibe-1010', 'c-agent-team', 'c-tea-brand'],
  ['jun-1', 'jun-2']
));
/* 경로: 화면 주소 (한국어 /이름, 영어 /en/이름) */
const PAGES = ['intro', 'home', 'workshop', 'program', 'online', 'class', 'team', 'contact', 'proposal', 'brief', 'learn', 'privacy', 'terms', 'ai-policy', 'refund', 'copyright', 'day', 'login', 'my', 'enroll', 'review', 'notes', 'find', 'season'];
const DETAIL = {
  w: WORKSHOPS,
  c: ['ai-onboard', 'claude-1010', 'vibe-web', 'vibe-1010', 'agent-team', 'tea-brand'],
  p: ['ai-onboard', 'vibe-web', 'agent-team', 'tea-brand'],
  t: ['lee', 'han', 'jun'],
  n: ['after-training', 'checklist'],
  x: ['claude', 'tea', 'copilot']
};
const PATHS = new Set(['/', '/en', '/checkout', '/pay/success']);
PAGES.forEach(p => { PATHS.add('/' + p); PATHS.add('/en/' + p); });
Object.keys(DETAIL).forEach(k => DETAIL[k].forEach(v => { PATHS.add('/' + k + '-' + v); PATHS.add('/en/' + k + '-' + v); }));

/* 목록에 있으면 그 값, 아니면 null. 빈 값(없음·빈 글자)은 dropped 없이 null */
function pick(v, set, norm) {
  if (v == null || v === '') return { v: null, dropped: false };
  if (typeof v !== 'string') return { v: null, dropped: true };
  const s = norm(v.length > 300 ? '' : v.trim());
  if (!s) return { v: null, dropped: v.trim() !== '' };
  return set.has(s) ? { v: s, dropped: false } : { v: null, dropped: true };
}
const normPath = s => { if (!s) return ''; const t = s.replace(/[?#].*$/, '').replace(/\/+$/, ''); return t || '/'; };
function clean(path, item) {
  const p = pick(path, PATHS, normPath), i = pick(item, ITEMS, s => s);
  return { path: p.v, item: i.v, droppedPath: p.dropped, droppedItem: i.dropped };
}
/* 저장: 실패해도 던지지 않아요 (문의·후기 접수를 막지 않음) */
async function save(name, path, item) {
  const c = clean(path, item);
  if (c.droppedPath) console.error('events: path emptied', name);
  if (c.droppedItem) console.error('events: item emptied', name);
  try {
    const r = await S.rest('POST', 'events', { name, path: c.path, item: c.item }, 'return=minimal');
    if (!r.ok) console.error('events: save failed', r.status);
  } catch (e) { console.error('events: save failed'); }
}
module.exports = { save, clean };
