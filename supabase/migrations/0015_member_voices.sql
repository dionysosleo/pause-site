-- 0015: 회원이 남기는 후기 + 참가자 현장 사진
-- · 로그인한 회원이 워크샵·강의 후기를 남겨요 (공개 전, 관리자가 확인하고 공개)
-- · 회원이 올린 사진은 비공개 저장소(voice_uploads)에 두고, 관리자가 '참가자 사진 쓰기'를 누르면 공개 저장소(media)로 복사해요
alter table public.testimonials add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.testimonials add column if not exists item text;            -- 프로그램 주소 키 (예: evening, c-claude-1010)
alter table public.testimonials add column if not exists photo_pending text;   -- 회원이 올린 사진 (voice_uploads 안 경로, 공개 전)
alter table public.testimonials drop constraint if exists testimonials_source_check;
alter table public.testimonials add constraint testimonials_source_check check (source in ('admin','form','member'));
create index if not exists testimonials_item on public.testimonials (item) where published;
create index if not exists testimonials_user on public.testimonials (user_id);

-- 공개 조회에서 회원 ID·비공개 사진 경로가 보이지 않게 열 단위로만 열어 둠 (행은 기존 정책: 공개 + 동의한 것만)
revoke select on public.testimonials from anon, authenticated;
grant select (id, quote, name, role, company, program, item, photo_url, sort, published, consent, created_at) on public.testimonials to anon, authenticated;

-- 회원 사진 임시 저장소 (비공개, 10MB). 올리기·읽기는 서버(서비스 키)만 해요
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice_uploads', 'voice_uploads', false, 10485760, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
