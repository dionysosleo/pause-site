/* 강사·의뢰자 강의 자료 제출 (/partner 페이지)
   - 링크를 받은 사람만 쓰는 페이지 + 접수 코드. 코드는 sha256 값만 여기에 둠 (Vercel 환경 변수 PARTNER_CODE_HASH 가 있으면 그 값을 씀)
   - 파일은 비공개 저장소(partner_uploads)에 바로 올림: 서버가 서명된 올리기 주소만 만들어 줌 (Vercel 요청 크기 제한을 피함)
   - 올리기가 끝나면 문의 접수함(leads)에 '강의 자료 제출'로 남기고 운영자에게 알림 메일
   - 1년 지나면 접수 기록과 파일을 함께 지움 (api/cron/cleanup.js) */
const crypto = require('crypto');
const S = require('./_sb.js');
const OPS = require('./_ops.js');

const BUCKET = 'partner_uploads';
const MAX = 50 * 1024 * 1024;            // 파일 하나 50MB (Supabase 저장소 한도). 더 크면 링크 칸으로
const CODE_HASH = process.env.PARTNER_CODE_HASH || 'c3fd6cbacb81d7658dc155d0fa1e9101b242922b895948a8fc74fdedae340a88';
const KINDS = {
  voice: { label: '목소리 샘플', ext: /\.(wav|mp3|m4a|aac|flac|ogg)$/i },
  script: { label: '강의 대본', ext: /\.(md|txt|docx?|hwpx?|pdf|zip)$/i },
  practice: { label: '실습자료', ext: /\.(md|txt|docx?|hwpx?|pdf|xlsx?|csv|pptx?|json|zip|png|jpe?g|webp|mp4|mov)$/i },
  etc: { label: '사진·영상·기타', ext: /\.(png|jpe?g|webp|gif|mp4|mov|pdf|zip|md|txt|docx?|xlsx?|pptx?)$/i }
};
const clip = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const okCode = c => crypto.createHash('sha256').update(clip(c, 40).toUpperCase()).digest('hex') === CODE_HASH;
const SID = /^\d{8}-[a-z0-9]{8}$/;

let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const r = await S.storage('POST', 'bucket', { id: BUCKET, name: BUCKET, public: false, file_size_limit: MAX });
  if (r.ok || r.status === 409 || /already exists|Duplicate/i.test(r.text)) bucketReady = true;
  else console.error('partner bucket', r.status, r.text);
}
async function listFiles(sid) {
  const r = await S.storage('POST', 'object/list/' + BUCKET, { prefix: sid + '/', limit: 200, offset: 0, sortBy: { column: 'name', order: 'asc' } });
  return r.ok && Array.isArray(r.data) ? r.data.filter(x => x && x.id).map(x => ({ name: x.name, size: (x.metadata && x.metadata.size) || 0 })) : [];
}

module.exports = async function partner(d, req, out) {
  if (!okCode(d.code)) return out(403, 'code');
  /* 1) 시작: 파일 목록을 받아 서명된 올리기 주소를 돌려줌 */
  if (d.step === 'start') {
    const files = Array.isArray(d.files) ? d.files.slice(0, 60) : [];
    if (!files.length) return out(400, 'nofile');
    for (const f of files) {
      const k = KINDS[f && f.kind];
      if (!k || !k.ext.test(String(f.name || '')) || !(f.size > 0) || f.size > MAX) return out(400, 'file:' + clip(f && f.name, 80));
    }
    await ensureBucket();
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
    const sid = day + '-' + crypto.randomBytes(6).toString('base64').replace(/[^a-z0-9]/gi, '').toLowerCase().padEnd(8, 'x').slice(0, 8);
    const ups = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i], ext = (String(f.name).match(/\.([a-z0-9]{1,5})$/i) || [, 'bin'])[1].toLowerCase();
      const path = sid + '/' + f.kind + '-' + String(i + 1).padStart(2, '0') + '.' + ext;   // 저장소 이름은 영문·숫자만 (한글 파일 이름은 접수 기록에 남김)
      const url = await S.signedPut(BUCKET, path);
      if (!url) return out(502, 'storage');
      ups.push({ i, url, path });
    }
    res_json(out, { sid, ups });
    return;
  }
  /* 2) 끝: 실제로 올라간 파일을 확인하고 접수 기록 + 알림 */
  if (d.step === 'done') {
    const sid = String(d.sid || ''); if (!SID.test(sid)) return out(400, 'bad');
    const email = clip(d.email, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return out(400, 'email');
    const got = await listFiles(sid);
    if (got.some(g => g.name.indexOf('voice-') === 0) && d.voice_ok !== true) return out(400, 'consent');
    if (!got.length && !clip(d.link, 10)) return out(400, 'nofile');
    const names = Array.isArray(d.names) ? d.names.slice(0, 60) : [];
    const lines = got.map(g => {
      const n = names.find(x => x && x.path === sid + '/' + g.name);
      const kind = (KINDS[g.name.split('-')[0]] || {}).label || '';
      return g.name + ' | ' + kind + ' | ' + clip(n && n.name, 120) + ' | ' + Math.round(g.size / 1024) + 'KB';
    });
    const role = d.role === 'chai' ? 'CHA&I 강사' : '외부 의뢰자';
    const course = clip(d.course, 120);
    const detail = { role, course, pron: clip(d.pron, 1500), speed: clip(d.speed, 40), link: clip(d.link, 500), msg: clip(d.msg, 1500), sid, files: lines.join('\n'), voice_ok: got.some(g => g.name.indexOf('voice-') === 0) ? '본인 목소리 · 이 강의 음성 제작에만 사용 동의 (' + new Date().toISOString().slice(0, 10) + ')' : '' };
    Object.keys(detail).forEach(k => { if (!detail[k]) delete detail[k]; });
    const dup = await S.rest('GET', 'leads?select=id&kind=eq.' + encodeURIComponent('강의 자료 제출') + '&detail->>sid=eq.' + sid);
    if (dup.ok && dup.data.length) return out(200, 'ok');
    const r = await S.rest('POST', 'leads', { kind: '강의 자료 제출', company: course || null, name: clip(d.name, 80) || null, email, phone: clip(d.phone, 40).replace(/[^0-9+]/g, '') || null, page: '/partner', detail }, 'return=minimal');
    if (!r.ok) { console.error('partner lead', r.status, r.text); return out(502, 'fail'); }
    await OPS.alert('partner_submit', sid, '강의 자료가 들어왔어요 — ' + (course || clip(d.name, 40)), [['구분', role], ['강의', course || '-'], ['이름', clip(d.name, 80) || '-'], ['이메일', email], ['파일', got.length + '개'], ['링크', detail.link || '-']], '/admin#leads');
    return out(200, 'ok');
  }
  return out(400, 'bad');
};
function res_json(out, body) { out(200, JSON.stringify(body)); }
