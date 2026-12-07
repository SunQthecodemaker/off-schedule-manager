// =========================================================================================
// 매니저 임시저장(staging) 모듈
//
// 매니저가 5개 메뉴(서류 검토 / 연차 관리 / 직원 관리 / 부서 관리 / 서식 관리)에서
// 수정·생성·삭제하면 즉시 DB 반영 대신 pending_changes 테이블에 임시저장된다.
// 관리자가 [전체 승인] 또는 [개별 승인] 누르면 applyChange 가 실제 테이블에 반영.
// =========================================================================================
import { state, db } from './state.js?v=20261207e';
import { dataUrlToBlob } from './welfare.js?v=20261207e';

// ---------- 매니저 측: 임시저장 ----------

/**
 * 매니저의 변경 의도를 pending_changes 에 저장한다.
 * @param {string} entityType  'employee' | 'department' | 'leave_management' | 'document' | 'document_request' | 'form_template'
 * @param {number|null} entityId  대상 row id (create 시 null)
 * @param {string} action  'create' | 'update' | 'delete'
 * @param {object} payload  변경 후 값(또는 update 시 변경된 필드만)
 * @param {object|null} originalSnapshot  변경 전 스냅샷(검토용, 가능하면 전달)
 * @returns {Promise<{ok:boolean, error?:string}>}
 */
export async function stageChange(entityType, entityId, action, payload, originalSnapshot = null) {
    const me = state.currentUser;
    if (!me?.id) return { ok: false, error: '로그인 정보 없음' };

    const { error } = await db.from('pending_changes').insert({
        entity_type: entityType,
        entity_id: entityId,
        action,
        payload,
        original_snapshot: originalSnapshot,
        created_by: me.id,
        status: 'pending'
    });

    if (error) {
        console.error('staging 실패:', error);
        return { ok: false, error: error.message };
    }
    return { ok: true };
}

/** 매니저가 본인이 임시저장한 항목 표시용 (entityType + entityId 매칭, status='pending') */
export async function getStagingForEntity(entityType, entityId) {
    const { data, error } = await db.from('pending_changes')
        .select('*')
        .eq('entity_type', entityType)
        .eq('status', 'pending')
        .eq(entityId === null ? 'entity_type' : 'entity_id', entityId === null ? entityType : entityId);
    if (error) return [];
    return data || [];
}

/**
 * 매니저 모드인지 판단. 관리자(state.userRole==='admin')는 false 반환.
 * @deprecated shouldStage(menuKey) 권장 — 메뉴별 [확정] 권한 분기 가능.
 */
export function isStagingMode() {
    return state.userRole !== 'admin';
}

/**
 * 핸들러가 임시저장(staging) 으로 가야 하는지 판단.
 * - admin: 항상 false (즉시 반영)
 * - 매니저: 해당 메뉴의 [확정] 권한 켜져 있으면 false (즉시), 꺼져 있으면 true (임시저장)
 * - 일반 직원: true (안전하게 임시저장 — 사실 호출 자체가 잘못된 경로)
 * @param {string} menuKey  manager_permissions 의 메뉴 키
 *   (schedule | leave_request_list | leave_status | document_review |
 *    leave_management | employee_management | department | form)
 */
export function shouldStage(menuKey) {
    if (state.userRole === 'admin') return false;
    const u = state.currentUser;
    if (!u) return true;
    const perm = u.manager_permissions && u.manager_permissions[menuKey];
    if (!perm) return true;  // 권한 정보 없으면 안전쪽으로 staging
    return !perm.commit;
}

/** 공통 토스트(없으면 alert) */
export function notifyStaged() {
    if (typeof window.showToast === 'function') {
        window.showToast('임시저장됨 — 관리자 승인 후 반영됩니다.');
    } else {
        alert('변경사항이 임시저장되었습니다. 관리자 승인 후 실제 데이터에 반영됩니다.');
    }
}

// ---------- 관리자 측: 조회·승인·반려 ----------

export async function loadPendingChanges() {
    const { data, error } = await db.from('pending_changes')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: true });
    if (error) {
        console.error('pending_changes 조회 실패:', error);
        return [];
    }
    return data || [];
}

export async function approvePendingChange(id) {
    const { data: rows, error: loadErr } = await db.from('pending_changes')
        .select('*').eq('id', id).maybeSingle();
    if (loadErr || !rows) return { ok: false, error: loadErr?.message || '항목 없음' };
    if (rows.status !== 'pending') return { ok: false, error: '이미 처리된 항목' };

    const applyResult = await applyChange(rows);
    if (!applyResult.ok) return applyResult;

    const me = state.currentUser;
    const { error: updErr } = await db.from('pending_changes').update({
        status: 'approved',
        reviewed_by: me?.id || null,
        reviewed_at: new Date().toISOString()
    }).eq('id', id);
    if (updErr) return { ok: false, error: updErr.message };
    return { ok: true, alreadyGone: applyResult.alreadyGone || false };
}

export async function rejectPendingChange(id, reason) {
    const me = state.currentUser;
    const { error } = await db.from('pending_changes').update({
        status: 'rejected',
        rejection_reason: reason || null,
        reviewed_by: me?.id || null,
        reviewed_at: new Date().toISOString()
    }).eq('id', id);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
}

export async function approveAllPending() {
    const items = await loadPendingChanges();
    const results = { success: 0, failed: 0, errors: [] };
    for (const it of items) {
        const r = await approvePendingChange(it.id);
        if (r.ok) results.success++;
        else { results.failed++; results.errors.push(`#${it.id}: ${r.error}`); }
    }
    return results;
}

export async function rejectAllPending(reason) {
    const items = await loadPendingChanges();
    const results = { success: 0, failed: 0 };
    for (const it of items) {
        const r = await rejectPendingChange(it.id, reason);
        if (r.ok) results.success++; else results.failed++;
    }
    return results;
}

// ---------- 실제 DB 반영 reducer (entity_type 별) ----------

async function applyChange(change) {
    const { entity_type, entity_id, action, payload } = change;

    try {
        switch (entity_type) {
            case 'employee':
                return await applyEmployee(action, entity_id, payload);
            case 'department':
                return await applyDepartment(action, entity_id, payload);
            case 'leave_management':
                return await applyLeaveManagement(action, entity_id, payload);
            case 'leave_approval':
                return await applyLeaveApproval(action, entity_id, payload, change.reviewed_by);
            case 'leave_request':
                return await applyLeaveRequest(action, entity_id, payload);
            case 'leave_cancel':
                return await applyLeaveCancel(entity_id, payload);
            case 'document_request':
                return await applyDocumentRequest(action, entity_id, payload);
            case 'document':
                return await applyDocument(action, entity_id, payload);
            case 'form_template':
                return await applyFormTemplate(action, entity_id, payload);
            case 'welfare_record':
                return await applyWelfareRecord(action, entity_id, payload);
            case 'welfare_fulfillment':
                return await applyWelfareFulfillment(action, payload);
            case 'overtime_approval':
                return await applyOvertimeApproval(entity_id, payload, change);
            default:
                return { ok: false, error: `알 수 없는 entity_type: ${entity_type}` };
        }
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

/**
 * 초과근무 결재 — 매니저 1차 판정이 여기 담겨 오고, 원장 승인 시점에 최종 상태까지 함께 찍는다.
 * 연차(applyLeaveApproval) 와 같은 "매니저 도장 + 최종 도장 동시" 패턴.
 * 이미 처리된 기록(대기중이 아님)에는 덮어쓰지 않는다 — 원장이 목록에서 먼저 확정했을 수 있다.
 */
async function applyOvertimeApproval(id, payload, change) {
    const decision = payload?.decision === 'rejected' ? 'rejected' : 'approved';
    const now = new Date().toISOString();

    const upd = {
        status: decision,
        middle_manager_status: decision,
        middle_manager_id: change?.created_by || null,
        middle_manager_at: change?.created_at || now,
        reviewed_by: change?.reviewed_by || state.currentUser?.id || null,
        reviewed_at: now,
        reject_reason: decision === 'rejected' ? (payload?.reason || null) : null
    };
    if (Number.isFinite(payload?.minutes)) upd.minutes = payload.minutes;

    const { data, error } = await db.from('overtime_records')
        .update(upd).eq('id', id).eq('status', 'pending').select('id');
    if (error) return { ok: false, error: error.message };
    // 대상이 이미 확정·반려됐거나 삭제된 경우 — 결재 큐만 정리하고 넘어간다
    return { ok: true, alreadyGone: !data?.length };
}

async function applyEmployee(action, id, payload) {
    if (action === 'create') {
        const { error } = await db.from('employees').insert([payload]);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'update') {
        const { error } = await db.from('employees').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        const { error } = await db.from('employees').delete().eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

async function applyDepartment(action, id, payload) {
    if (action === 'create') {
        const { error } = await db.from('departments').insert([payload]);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'update') {
        const { error } = await db.from('departments').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        await db.from('employees').update({ department_id: null }).eq('department_id', id);
        const { error } = await db.from('departments').delete().eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

async function applyLeaveManagement(action, id, payload) {
    // payload: { table: 'employees'|'leave_settlements'|'leave_adjustments', data: {...} }
    const tbl = payload?.table || 'employees';
    const data = payload?.data || payload;
    if (action === 'update') {
        const { error } = await db.from(tbl).update(data).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'create') {
        const { error } = await db.from(tbl).insert([data]);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        const { error } = await db.from(tbl).delete().eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

// 매니저의 [중간 승인]/[중간 반려] 의사를 관리자가 staging 승인 시 처리.
// approved 면 middle + final 동시 도장 (관리자가 본 것 자체가 최종 승인) + schedules 휴무 동기화.
// rejected 면 middle/final 모두 rejected + rejection_reason 저장.
async function applyLeaveApproval(action, id, payload, reviewerId) {
    const decision = payload?.decision;
    const reason = payload?.reason || null;
    const me = state.currentUser;
    const adminId = me?.id || reviewerId || null;

    if (decision === 'approved') {
        const nowIso = new Date().toISOString();
        const updateData = {
            middle_manager_status: 'approved',
            middle_approved_at: nowIso,
            final_manager_id: adminId,
            final_manager_status: 'approved',
            final_approved_at: nowIso,
            status: 'approved'
        };
        const { error } = await db.from('leave_requests').update(updateData).eq('id', id);
        if (error) return { ok: false, error: error.message };

        // schedules 휴무 동기화 (handleFinalApproval 의 syncLeaveToSchedules 와 동일 로직)
        try {
            const { data: req } = await db.from('leave_requests')
                .select('employee_id, dates').eq('id', id).single();
            if (req?.dates?.length) {
                for (const date of req.dates) {
                    const { data: existing } = await db.from('schedules')
                        .select('id').eq('employee_id', req.employee_id).eq('date', date);
                    if (existing && existing.length > 0) {
                        await db.from('schedules').update({ status: '휴무' })
                            .eq('employee_id', req.employee_id).eq('date', date);
                    }
                }
            }
        } catch (e) {
            console.warn('schedules 동기화 실패 (비치명적):', e);
        }
        return { ok: true };
    }

    if (decision === 'rejected') {
        const updateData = {
            middle_manager_status: 'rejected',
            final_manager_status: 'rejected',
            status: 'rejected'
        };
        if (reason) updateData.rejection_reason = reason;
        const { error } = await db.from('leave_requests').update(updateData).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }

    return { ok: false, error: `unknown decision: ${decision}` };
}

// 연차 삭제 공통: 이 연차를 가리키는 결재 서류(document_requests.leave_request_id)가 있으면
// 외래키 제약(document_requests_leave_request_id_fkey)에 걸리므로 먼저 연결을 끊고(실패하면 서류를 삭제) 지운다.
export async function deleteLeaveRequestSafe(id) {
    await db.from('document_requests').update({ leave_request_id: null }).eq('leave_request_id', id);
    // 정책(RLS)으로 update 가 0행이어도 오류가 안 나므로, 아직 남은 연결이 있으면 그 서류를 삭제한다.
    const { data: left } = await db.from('document_requests').select('id').eq('leave_request_id', id);
    if (left && left.length > 0) {
        const { error: delDocErr } = await db.from('document_requests').delete().eq('leave_request_id', id);
        if (delDocErr) return { error: delDocErr };
    }
    return await db.from('leave_requests').delete().eq('id', id);
}

// 매니저의 단일 연차 신청 CRUD (우클릭 삭제·취소·수동등록 등 leave_approval 외 경로).
// payload 구조에 따라 적절히 처리.
async function applyLeaveRequest(action, id, payload) {
    if (action === 'create') {
        const { error } = await db.from('leave_requests').insert([payload]);
        if (error) return { ok: false, error: error.message };
        // 휴무 동기화 (수동 등록 시 schedules 도 휴무로)
        if (payload?.employee_id && Array.isArray(payload?.dates)) {
            try {
                for (const date of payload.dates) {
                    const { data: existing } = await db.from('schedules')
                        .select('id').eq('employee_id', payload.employee_id).eq('date', date);
                    if (existing && existing.length > 0) {
                        await db.from('schedules').update({ status: '휴무' })
                            .eq('employee_id', payload.employee_id).eq('date', date);
                    }
                }
            } catch (e) { console.warn('schedules 동기화 실패:', e); }
        }
        return { ok: true };
    }
    if (action === 'update') {
        const { error } = await db.from('leave_requests').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        // 공휴일 자동 연차는 지우면 원장 화면 로드 때 다시 생긴다 → '취소됨'으로 남겨 재생성 차단.
        const { data: row } = await db.from('leave_requests').select('reason').eq('id', id).maybeSingle();
        const isAuto = (row?.reason || '').includes('[자동] 공휴일 유급 연차');
        const { error } = isAuto
            ? await db.from('leave_requests').update({ status: 'cancelled' }).eq('id', id)
            : await deleteLeaveRequestSafe(id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

// 직원의 연차 취소 요청 승인 (매니저 단독 또는 원장).
// payload: { dates: [취소할 날짜들 — 보통 '오늘 이후'], reason? }
// - 취소 대상 날짜를 leave_requests.dates 에서 제거.
// - 남는 날짜가 없으면 status='cancelled' (DELETE 안 함 — anon DELETE RLS 회피 + 감사 추적 보존).
// - 일부만 취소(과거+미래 혼합)면 dates 만 갱신하고 status 유지.
async function applyLeaveCancel(id, payload) {
    const cancelDates = Array.isArray(payload?.dates) ? payload.dates : [];
    const { data: req, error: loadErr } = await db.from('leave_requests')
        .select('dates, status').eq('id', id).maybeSingle();
    if (loadErr) return { ok: false, error: loadErr.message };
    // 대상 연차가 이미 삭제/취소됨 → 취소(=삭제) 목적이 이미 달성된 상태(멱등 성공).
    // 에러로 막으면 고아 알림이 영구히 박혀 [승인]으로 정리가 안 됨 → ok 처리해 알림만 정리.
    if (!req) return { ok: true, alreadyGone: true };

    const curDates = Array.isArray(req.dates) ? req.dates : [];
    const remaining = cancelDates.length > 0
        ? curDates.filter(d => !cancelDates.includes(d))
        : [];  // 취소 날짜 미지정 → 전체 취소로 간주

    const updateData = (remaining.length > 0)
        ? { dates: remaining }                       // 일부 취소 — status 유지
        : { dates: [], status: 'cancelled' };        // 전체 취소 — soft cancel

    const { error } = await db.from('leave_requests').update(updateData).eq('id', id);
    return error ? { ok: false, error: error.message } : { ok: true };
}

async function applyDocumentRequest(action, id, payload) {
    if (action === 'create') {
        const { error } = await db.from('document_requests').insert([payload]);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'update') {
        const { error } = await db.from('document_requests').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        const { error } = await db.from('document_requests').delete().eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

async function applyDocument(action, id, payload) {
    // payload: { status: 'approved'|'rejected', rejection_reason?, ... }
    if (action === 'update') {
        const { error } = await db.from('submitted_documents').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'document only supports update' };
}

async function applyFormTemplate(action, id, payload) {
    if (action === 'create') {
        const { error } = await db.from('document_templates').insert([payload]);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'update') {
        const { error } = await db.from('document_templates').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        const { error } = await db.from('document_templates').delete().eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

// 진료비 복지 - 동의서/진료기록 (welfare_records)
// create payload 에 _signature(dataURL) 가 있으면 INSERT 후 Storage 업로드 + consent_sig_path UPDATE.
// update with payload._settlement=true 는 퇴사 정산 (employee_id 의 Active row 일괄 Settled).
async function applyWelfareRecord(action, id, payload) {
    if (action === 'create') {
        const { _signature, ...insertPayload } = payload || {};
        const { data: ins, error } = await db.from('welfare_records').insert(insertPayload).select().single();
        if (error) return { ok: false, error: error.message };
        if (!ins?.id) return { ok: false, error: 'INSERT 후 row 미반환 (RLS SELECT 차단 의심)' };
        if (_signature) {
            try {
                const path = `welfare/signatures/${ins.id}.png`;
                const blob = dataUrlToBlob(_signature);
                const { error: upErr } = await db.storage.from('docs').upload(path, blob, { contentType: 'image/png', upsert: true });
                if (!upErr) {
                    await db.from('welfare_records').update({ consent_sig_path: path }).eq('id', ins.id);
                } else {
                    console.warn('[staging:welfare_record] 서명 업로드 실패:', upErr.message);
                }
            } catch (e) {
                console.warn('[staging:welfare_record] 서명 처리 예외:', e);
            }
        }
        return { ok: true };
    }
    if (action === 'update') {
        // 퇴사 정산 분기 (welfare.js processSettlement 의 staging payload)
        if (payload && payload._settlement === true) {
            const { employee_id, resign_date } = payload;
            if (!employee_id) return { ok: false, error: 'settlement: employee_id 누락' };
            const { error } = await db.from('welfare_records')
                .update({ status: 'Settled', resign_date: resign_date || null })
                .eq('employee_id', employee_id).eq('status', 'Active');
            return error ? { ok: false, error: error.message } : { ok: true };
        }
        // 일반 update
        const { error } = await db.from('welfare_records').update(payload).eq('id', id);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        // 서명 파일도 삭제
        const targetId = id || payload?.id;
        if (!targetId) return { ok: false, error: 'delete: id 누락' };
        const { data: row } = await db.from('welfare_records').select('consent_sig_path').eq('id', targetId).single();
        if (row?.consent_sig_path) {
            await db.storage.from('docs').remove([row.consent_sig_path]).catch(() => {});
        }
        const { error } = await db.from('welfare_records').delete().eq('id', targetId);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: 'unknown action' };
}

// 진료비 복지 - 월별 이행 체크 (welfare_monthly_fulfillment)
// action='update' payload: { record_id, year_month, fulfilled, verified_by, verified_at, note } → upsert.
//   단, payload 에 to_year_month 가 있으면 "월 이동" 요청(welfare.js moveFulfillment) 이다 —
//   pending_changes.action 은 create/update/delete 만 허용(DB 체크 제약)이라 별도 action 값을 쓸 수 없다.
// action='delete' payload: { record_id, year_month } → 그 달 이행 기록 삭제.
async function applyWelfareFulfillment(action, payload) {
    if (action === 'update' && payload?.to_year_month) {
        const { record_id, from_year_month, to_year_month } = payload;
        if (!record_id || !from_year_month) {
            return { ok: false, error: 'welfare_fulfillment move: 필드 누락' };
        }
        const { data: existing } = await db.from('welfare_monthly_fulfillment')
            .select('id').eq('record_id', record_id).eq('year_month', to_year_month).maybeSingle();
        if (existing) return { ok: false, error: `${to_year_month} 에 이미 이행 기록이 있어 이동할 수 없습니다.` };
        const { error } = await db.from('welfare_monthly_fulfillment')
            .update({ year_month: to_year_month }).eq('record_id', record_id).eq('year_month', from_year_month);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'update') {
        if (!payload?.record_id || !payload?.year_month) {
            return { ok: false, error: 'welfare_fulfillment: record_id 또는 year_month 누락' };
        }
        const { error } = await db.from('welfare_monthly_fulfillment')
            .upsert(payload, { onConflict: 'record_id,year_month' });
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    if (action === 'delete') {
        const { record_id, year_month } = payload || {};
        if (!record_id || !year_month) return { ok: false, error: 'welfare_fulfillment delete: record_id/year_month 누락' };
        const { error } = await db.from('welfare_monthly_fulfillment')
            .delete().eq('record_id', record_id).eq('year_month', year_month);
        return error ? { ok: false, error: error.message } : { ok: true };
    }
    return { ok: false, error: `welfare_fulfillment: unknown action ${action}` };
}
