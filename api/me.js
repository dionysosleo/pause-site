/* 회원용 작은 기능 모음 (Vercel 함수 수를 아끼려고 한 파일에)
   GET  ?r=health            → 상태 점검 (공개, 장애 감시용): DB·PG·메일·예약 작업
   GET  ?r=kits              → 내가 받을 수 있는 파일 키트 목록
   GET  ?r=kit&id=           → 키트 내려받기 (2분짜리 서명된 주소) + 내려받기 기록(환불 계산 기준)
   POST {action:'ping'}      → 접속 기록 (IP·일시, 1년 보관 — 개인정보처리방침)
   POST {action:'ship', …}   → 차 키트 배송지 입력·수정 (본인 주문, 발송 전까지)
   POST {action:'enroll_free', item} → 무료 강의 수강 등록
   GET  ?r=voices            → 내가 남긴 후기와 공개 상태
   POST {action:'voice_photo', fileName} → 후기 사진 올릴 주소 (비공개 저장소, 2분)
   POST {action:'voice_submit', …}       → 회원 후기 남기기 (공개 전, 관리자가 확인) */
const S = require('./_sb.js');
const PG = require('./_pg');
const MAIL = require('./_mail.js');
const CATALOG = require('../shop/catalog.json').items;
const OPS = require('./_ops.js');

async function health() {
  const out = { ok: true, at: new Date().toISOString() };
  try { const r = await S.rest('GET', 'courses?select=id&limit=1'); out.db = r.ok; } catch (e) { out.db = false; }
  out.pg = await PG.health();
  out.mail = MAIL.ready();
  try { const r = await S.rest('GET', 'ops_alerts?select=at&kind=eq.cron_run&order=at.desc&limit=1'); const t = r.ok && r.data[0] ? Date.parse(r.data[0].at) : 0; out.cron = t > Date.now() - 30 * 3600e3; } catch (e) { out.cron = false; }
  out.ok = out.db && out.pg;   // 사이트가 돈을 받을 수 있는지 (메일·예약 작업은 참고용)
  return out;
}

/* 이 회원이 받을 수 있는 키트의 강의 목록: 수강 중인 강의 + 키트만 산 주문 */
async function kitCourses(u) {
  const [en, os] = await Promise.all([
    S.rest('GET', 'enrollments?select=course_id,ends_at&revoked_at=is.null&user_id=eq.' + u.id),
    S.rest('GET', 'orders?select=item_id,paid_at&status=in.(paid,partial_refunded)&user_id=eq.' + u.id)
  ]);
  const set = {};
  (en.ok ? en.data : []).forEach(e => { if (!e.ends_at || Date.parse(e.ends_at) > Date.now()) set[e.course_id] = { via: 'course' }; });
  (os.ok ? os.data : []).forEach(o => { const it = CATALOG[o.item_id]; if (it && it.kit && !set[it.kit]) set[it.kit] = { via: 'kit', paidAt: o.paid_at, item: o.item_id }; });
  return set;
}

module.exports = async (req, res) => {
  const q = req.query || {};
  try {
    if (req.method === 'GET' && q.r === 'health') { const h = await health(); return S.send(res, h.ok ? 200 : 503, h); }
    if (req.method === 'POST' && !S.sameOrigin(req)) return S.send(res, 403, { ok: false, code: 'ORIGIN' });
    const u = await S.user(S.bearer(req));
    if (!u) return S.send(res, 401, { ok: false, code: 'AUTH' });

    if (req.method === 'GET' && q.r === 'kits') {
      const cs = await kitCourses(u), ids = Object.keys(cs);
      if (!ids.length) return S.send(res, 200, { ok: true, kits: [] });
      const [kf, open] = await Promise.all([
        S.rest('GET', 'kit_files?select=id,course_id,title,file_name,size_b,sort&course_id=in.(' + ids.map(encodeURIComponent).join(',') + ')&order=course_id,sort,id'),
        S.rest('GET', 'courses?select=id,is_open&id=in.(' + ids.map(encodeURIComponent).join(',') + ')')
      ]);
      const isOpen = {}; (open.ok ? open.data : []).forEach(c => { isOpen[c.id] = c.is_open; });
      const list = (kf.ok ? kf.data : []).filter(k => cs[k.course_id].via === 'kit' || isOpen[k.course_id]);
      const dl = list.length ? await S.rest('GET', 'kit_downloads?select=kit_id,first_at&user_id=eq.' + u.id + '&kit_id=in.(' + list.map(k => k.id).join(',') + ')') : { ok: true, data: [] };
      const got = {}; (dl.ok ? dl.data : []).forEach(d => { got[d.kit_id] = d.first_at; });
      return S.send(res, 200, { ok: true, kits: list.map(k => Object.assign(k, { via: cs[k.course_id].via, downloaded: got[k.id] || null })) });
    }
    if (req.method === 'GET' && q.r === 'kit') {
      const id = parseInt(q.id, 10); if (!(id > 0)) return S.send(res, 400, { ok: false, code: 'BAD_REQUEST' });
      const r = await S.rest('GET', 'kit_files?select=id,course_id,title,file_name,storage_path&id=eq.' + id);
      const k = r.ok && r.data[0]; if (!k) return S.send(res, 404, { ok: false, code: 'NO_KIT' });
      const cs = await kitCourses(u);
      if (!cs[k.course_id]) return S.send(res, 403, { ok: false, code: 'NO_ACCESS' });
      if (cs[k.course_id].via === 'course') { const c = await S.rest('GET', 'courses?select=is_open&id=eq.' + encodeURIComponent(k.course_id)); if (!(c.ok && c.data[0] && c.data[0].is_open)) return S.send(res, 409, { ok: false, code: 'NOT_OPEN' }); }
      const url = await S.signedGet('kits', k.storage_path, 120, k.file_name || k.title);
      if (!url) return S.send(res, 500, { ok: false, code: 'STORAGE' });
      await S.rest('POST', 'kit_downloads?on_conflict=user_id,kit_id', { user_id: u.id, kit_id: k.id }, 'resolution=ignore-duplicates,return=minimal');
      await S.rest('POST', 'access_logs', { user_id: u.id, ip: S.ip(req), ua: String(req.headers['user-agent'] || '').slice(0, 200), kind: 'kit' }, 'return=minimal');
      return S.send(res, 200, { ok: true, url });
    }
    if (req.method === 'GET' && q.r === 'voices') {
      const r = await S.rest('GET', 'testimonials?select=id,quote,program,item,published,consent,photo_url,photo_pending,created_at&source=eq.member&user_id=eq.' + u.id + '&order=created_at.desc&limit=30');
      return S.send(res, 200, { ok: true, voices: (r.ok ? r.data : []).map(v => ({ id: v.id, quote: v.quote, program: v.program, item: v.item, published: v.published, consent: v.consent, photo: !!(v.photo_url || v.photo_pending), at: v.created_at })) });
    }
    const b = req.method === 'POST' ? (await S.readJson(req) || {}) : {};
    /* 회원 후기 사진: 비공개 저장소에 회원 폴더로만 올려요. 공개는 관리자가 확인한 뒤 */
    if (b.action === 'voice_photo') {
      const ext = ((String(b.fileName || '').match(/\.(jpe?g|png|webp)$/i) || [])[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
      const path = u.id + '/' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
      const url = await S.signedPut('voice_uploads', path);
      return url ? S.send(res, 200, { ok: true, url, path }) : S.send(res, 500, { ok: false, code: 'STORAGE' });
    }
    if (b.action === 'voice_submit') {
      const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
      const quote = clip(b.quote, 400); if (quote.length < 5) return S.send(res, 400, { ok: false, code: 'BAD_REQUEST' });
      const item = /^[a-z0-9-]{2,40}$/.test(String(b.item || '')) ? b.item : null;
      const photo = typeof b.photo === 'string' && b.photo.indexOf(u.id + '/') === 0 && /^[0-9a-f-]{36}\/[a-z0-9-]+\.(jpg|png|webp)$/.test(b.photo) ? b.photo : null;
      const pend = await S.rest('GET', 'testimonials?select=id&source=eq.member&published=eq.false&user_id=eq.' + u.id);
      if (pend.ok && pend.data.length >= 5) return S.send(res, 429, { ok: false, code: 'TOO_MANY' });
      const t = v => clip(v, 80) || null;
      const w = await S.rest('POST', 'testimonials', { quote, name: t(b.name), role: t(b.role), company: t(b.company), program: t(b.program), item, consent: b.consent === true, published: false, source: 'member', user_id: u.id, photo_pending: photo }, 'return=minimal');
      if (!w.ok) { console.error('voice submit', w.status, w.text); return S.send(res, 500, { ok: false, code: 'DB' }); }
      try { await S.rest('POST', 'events', { name: 'review_submit', path: '/review', item }, 'return=minimal'); } catch (e) {}
      try { await OPS.alert('review_new', String(Date.now()), '회원이 후기를 남겼어요 (공개 전)', [['프로그램', b.program || '-'], ['이름', b.name || '-'], ['사진', photo ? '있음' : '없음'], ['공개 동의', b.consent === true ? '예' : '아니요']], '/admin#voices'); } catch (e) {}
      return S.send(res, 200, { ok: true });
    }
    if (b.action === 'ping') {
      /* 같은 회원은 30분에 한 번만 남김 */
      const last = await S.rest('GET', 'access_logs?select=at&user_id=eq.' + u.id + '&order=at.desc&limit=1');
      if (!(last.ok && last.data[0] && Date.parse(last.data[0].at) > Date.now() - 30 * 60e3))
        await S.rest('POST', 'access_logs', { user_id: u.id, ip: S.ip(req), ua: String(req.headers['user-agent'] || '').slice(0, 200), kind: String(b.kind || 'visit').slice(0, 20) }, 'return=minimal');
      return S.send(res, 200, { ok: true });
    }
    /* 무료 강의 수강 등록: catalog 에 free:true 인 상품만. 결제 없이 수강권(source=free) */
    if (b.action === 'enroll_free') {
      const id = String(b.item || '').replace(/[^a-z0-9-]/g, ''), it = CATALOG[id];
      if (!it || !it.free || !it.grants) return S.send(res, 400, { ok: false, code: 'NOT_FREE' });
      const ex = await S.rest('GET', 'enrollments?select=id,revoked_at&user_id=eq.' + u.id + '&course_id=eq.' + encodeURIComponent(it.grants) + '&source=eq.free');
      const row = ex.ok && ex.data[0];
      if (row && row.revoked_at) await S.rest('PATCH', 'enrollments?id=eq.' + row.id, { revoked_at: null, started_at: new Date().toISOString() }, 'return=minimal');
      else if (!row) { const w = await S.rest('POST', 'enrollments', { user_id: u.id, course_id: it.grants, source: 'free' }, 'return=minimal'); if (!w.ok) { console.error('enroll free', w.status, w.text); return S.send(res, 500, { ok: false, code: 'DB' }); } }
      return S.send(res, 200, { ok: true, course: it.grants });
    }
    if (b.action === 'ship') {
      const id = /^[A-Za-z0-9_-]{6,64}$/.test(String(b.orderId || '')) ? b.orderId : '';
      const name = String(b.name || '').trim().slice(0, 40), phone = String(b.phone || '').replace(/[^0-9]/g, '').slice(0, 11), addr = String(b.addr || '').trim().slice(0, 200), memo = String(b.memo || '').trim().slice(0, 100);
      if (!id || !name || !/^01[0-9]{8,9}$/.test(phone) || addr.length < 5) return S.send(res, 400, { ok: false, code: 'BAD_REQUEST' });
      const r = await S.rest('GET', 'orders?select=id,user_id,item_id,status,shipped_at&id=eq.' + encodeURIComponent(id));
      const o = r.ok && r.data && r.data[0];
      if (!o || o.user_id !== u.id || !/차 키트/.test(String((CATALOG[o.item_id] || {}).note || ''))) return S.send(res, 404, { ok: false, code: 'NO_ORDER' });
      if (o.shipped_at) return S.send(res, 409, { ok: false, code: 'SHIPPED' });
      if (!['paid', 'partial_refunded'].includes(o.status)) return S.send(res, 409, { ok: false, code: 'NOT_PAID' });
      const w = await S.rest('PATCH', 'orders?id=eq.' + encodeURIComponent(id), { ship_name: name, ship_phone: phone, ship_addr: addr, ship_memo: memo || null }, 'return=minimal');
      return w.ok ? S.send(res, 200, { ok: true }) : S.send(res, 500, { ok: false, code: 'DB' });
    }
    return S.send(res, 400, { ok: false, code: 'BAD_REQUEST' });
  } catch (e) { console.error('me', e && e.message); return S.send(res, 500, { ok: false, code: 'SERVER' }); }
};
