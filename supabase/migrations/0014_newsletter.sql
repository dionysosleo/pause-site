-- 한 잔 레터: 관리자 화면에서 쓰고 보내기
-- news_issues   : 호(제목·본문 HTML·상태)
-- news_sends    : 호별로 누구에게 보냈는지 (같은 사람에게 두 번 안 가게)
-- news_suppress : 수신거부한 이메일 (회원 동의를 꺼도, 구독 칸으로 다시 들어와도 보내지 않음)
create table if not exists public.news_issues (
  id          bigserial primary key,
  subject     text not null,
  preheader   text,
  html        text not null,
  status      text not null default 'draft' check (status in ('draft','sending','sent')),
  total       int,
  sent        int not null default 0,
  failed      int not null default 0,
  created_by  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  sent_at     timestamptz
);
create table if not exists public.news_sends (
  issue_id  bigint not null references public.news_issues(id) on delete cascade,
  email     text not null,
  status    text not null check (status in ('sent','failed')),
  at        timestamptz not null default now(),
  primary key (issue_id, email)
);
create table if not exists public.news_suppress (
  email   text primary key,
  at      timestamptz not null default now(),
  source  text
);
alter table public.news_issues   enable row level security;
alter table public.news_sends    enable row level security;
alter table public.news_suppress enable row level security;
-- 정책 없음: 서버(비밀 키)만 읽고 씀
