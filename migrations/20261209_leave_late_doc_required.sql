-- 2026-12-09 연차 신청에 "사유서(증빙) 필요" 표시를 적어 둔다.
-- 신청기간이 지난 임박 신청은 사유서를 확인·승인해야만 최종 승인된다(SunQ 2026-12-09).
-- 필요 여부를 서류 요청(document_requests) 행의 존재로만 판단하면, 요청이 만들어지지 못했거나
-- 지워졌을 때 사유서 없이 승인되는 길이 생긴다 → 연차 행에 직접 적는다.
-- null = 표시 없음(이 칸이 생기기 전 신청, 일반 신청, 기간 연장분 — 연장분은 원 신청의 표시를 따른다).
-- 되돌리기: alter table public.leave_requests drop column late_doc_required;
alter table public.leave_requests add column if not exists late_doc_required boolean;
comment on column public.leave_requests.late_doc_required is '임박 신청 = 사유서 확인 필요 (true). staging.js checkLeaveDocGate 참조';

-- 신청 때 정한 증빙 종류(사유서 / 외부 서류)와 첨부 필수 여부. 서류 요청을 다시 만들어야 할 때 원래 요건을 되살린다.
-- 예: {"type": "사유서", "requires_attachment": false}
-- 되돌리기: alter table public.leave_requests drop column late_doc_spec;
alter table public.leave_requests add column if not exists late_doc_spec jsonb;
