// =========================================================================================
// 매니저 임시저장(staging) 모듈
//
// 매니저가 5개 메뉴(서류 검토 / 연차 관리 / 직원 관리 / 부서 관리 / 서식 관리)에서
// 수정·생성·삭제하면 즉시 DB 반영 대신 pending_changes 테이블에 임시저장된다.
// 관리자가 [전체 승인] 또는 [개별 승인] 누르면 applyChange 가 실제 테이블에 반영.
// =========================================================================================
import { state, db } from './state.js?v=20261208a';
import { dataUrlToBlob } from './welfare.js?v=20261208a';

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
    return { ok: true, alreadyGone: applyResult.alreadyGone || false, docWarn: applyResult.docWarn || null };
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

// =========================================================================================
// 연차 결재 ↔ 증빙 서류(임박 신청 사유서 등) 한 번에 정리
// =========================================================================================

// 이미 처리된 서류에 남아 있는 매니저 임시저장(서류 승인/반려) 행을 닫는다.
// 닫지 않으면 서류는 끝났는데 「승인할 항목」에 계속 남는다 (2026-12-07 실측: 같은 서류에 2건).
export async function consumeStagedDocRows(docIds, outcome = 'approved', reason = null, { throwOnError = false } = {}) {
    const ids = (docIds || []).filter(v => v !== null && v !== undefined);
    if (ids.length === 0) return;
    const me = state.currentUser;
    const upd = {
        status: outcome === 'rejected' ? 'rejected' : 'approved',
        reviewed_by: me?.id || null,
        reviewed_at: new Date().toISOString()
    };
    if (outcome === 'rejected' && reason) upd.rejection_reason = reason;
    const { error } = await db.from('pending_changes').update(upd)
        .eq('entity_type', 'document').eq('status', 'pending').in('entity_id', ids);
    if (error) {
        console.warn('서류 임시저장 행 정리 실패:', error);
        // 남은 행은 「승인할 항목」에서 한 번 더 승인하면 닫힌다(applyDocument 가 이미 끝난 서류는 알림만 정리).
        if (throwOnError) throw new Error('「승인할 항목」의 서류 임시저장을 닫지 못했습니다 — 그 항목을 한 번 더 승인하면 정리됩니다. (' + error.message + ')');
    }
}

// 제출된 서류 1건의 결과를 그 서류 요청(document_requests)에도 맞춘다.
// approved → 요청도 approved / rejected → 요청을 pending 으로 되돌려 다시 내게 한다.
export async function syncDocRequestStatus(doc, outcome, reason = null) {
    if (!doc || !doc.related_issue_id) return;
    // 요청이 아직 '제출·미승인'일 때만 바꾼다 — 이미 다른 경로로 닫힌 요청을 뒤늦게 뒤집지 않는다.
    if (outcome === 'approved') {
        // 직원 제출 때 요청 갱신이 빠져 '미제출'로 남아 있던 경우도 같이 닫는다(서류는 실제로 승인됐으므로).
        await db.from('document_requests').update({ status: 'approved' })
            .eq('id', doc.related_issue_id).in('status', ['pending', 'submitted']);
    } else if (outcome === 'rejected') {
        const { data: reqRow } = await db.from('document_requests')
            .select('message').eq('id', doc.related_issue_id).maybeSingle();
        await db.from('document_requests').update({
            status: 'pending',
            message: `${reqRow?.message || ''}\n\n[반려 사유: ${reason || '-'}]`
        }).eq('id', doc.related_issue_id).eq('status', 'submitted');
    }
}

// 같은 건으로 묶인 leave_requests 행들 = 원 신청 + 그에 매달린 행(parent_request_id).
// 기간 연장분, 그리고 종일·반차를 한 번에 신청해 나뉜 행(신청 때 첫 행에 매단다)이 여기에 들어온다.
// 시간이 가깝다는 식의 추정은 쓰지 않는다 — DB 에 적힌 연결만 본다.
// 조회가 하나라도 실패하면 throw — 불완전한 묶음으로 서류를 승인/삭제하지 않기 위함.
async function leaveGroupRows(leaveRequestId) {
    const cols = 'id, parent_request_id, employee_id, status, created_at';
    const { data: lr, error: e1 } = await db.from('leave_requests').select(cols).eq('id', leaveRequestId).maybeSingle();
    if (e1) throw e1;
    if (!lr) return [];
    const rootId = lr.parent_request_id || lr.id;
    const { data: rootRows, error: e2 } = await db.from('leave_requests').select(cols).eq('id', rootId);
    if (e2) throw e2;
    const { data: kids, error: e3 } = await db.from('leave_requests').select(cols).eq('parent_request_id', rootId);
    if (e3) throw e3;
    const byId = new Map();
    [...(rootRows || []), ...(kids || []), lr].forEach(r => byId.set(r.id, r));
    return [...byId.values()];
}

// 예전에 저장된 "종일+반차 함께 신청"은 행끼리 연결이 없다(지금은 신청 때 매단다). 그런 건에서
// 서류가 걸린 행만 반려·취소됐다고 서류 요청을 지우면, 아직 살아 있는 나머지 행의 증빙이 사라진다.
// 그래서 서류를 "치우는" 쪽에서만 보수적으로 확인한다: 같은 직원이 원 신청과 거의 같은 순간(±60초)에
// 만든, 연결 안 된 살아 있는 신청이 있으면 묶음이 불확실하다고 보고 자동 정리를 하지 않는다(전과 같은 동작).
// 이 추정은 지우기를 "막는" 데만 쓴다 — 승인·삭제를 일으키는 데는 쓰지 않는다.
async function hasUnlinkedAliveSibling(group) {
    const root = group.find(r => !r.parent_request_id) || group[0];
    if (!root || !root.created_at || root.employee_id === null || root.employee_id === undefined) return false;
    const t = new Date(root.created_at).getTime();
    if (Number.isNaN(t)) return false;
    const { data, error } = await db.from('leave_requests')
        .select('id').eq('employee_id', root.employee_id).is('parent_request_id', null)
        .in('status', ['pending', 'approved'])
        .gte('created_at', new Date(t - 60000).toISOString())
        .lte('created_at', new Date(t + 60000).toISOString());
    if (error) throw error;
    const inGroup = new Set(group.map(r => r.id));
    return (data || []).some(r => !inGroup.has(r.id));
}

// 서류 요청을 자동으로 "치우는" 동작은 이 시각 이후에 만들어진 요청에만 적용한다.
// 그 전에 만들어진 증빙은 신청 행끼리의 연결(같은 건 표시)이 없을 수 있어, 어느 신청의 증빙인지
// 확실하지 않다 → 손대지 않고 예전처럼 둔다(원장이 서류 검토에서 직접 처리).
const DOC_AUTOCLOSE_SINCE = '2026-12-08T00:00:00+09:00';
function isAutoClosableDocRequest(r) {
    if (!r || !r.created_at) return false;
    const t = new Date(r.created_at).getTime();
    return !Number.isNaN(t) && t >= new Date(DOC_AUTOCLOSE_SINCE).getTime();
}

// 더 받을 이유가 없어진 서류 요청을 치운다(연차 반려·취소·삭제). 이미 낸 서류는 반려로 남긴다.
// 실패하면 throw.
async function closeDocRequests(reqIds, note) {
    let closed = 0;
    for (const reqId of reqIds) {
        const { data: docs, error: qErr } = await db.from('submitted_documents')
            .select('id').eq('related_issue_id', reqId).eq('status', 'submitted');
        if (qErr) throw qErr;
        const docIds = (docs || []).map(d => d.id);
        if (docIds.length > 0) {
            const { error: uErr } = await db.from('submitted_documents')
                .update({ status: 'rejected' }).in('id', docIds).eq('status', 'submitted');
            if (uErr) throw uErr;
            await consumeStagedDocRows(docIds, 'rejected', note);
        }
        // 요청 행을 지우면 제출 서류의 연결(related_issue_id)은 DB 가 비워 준다(ON DELETE SET NULL).
        const { error: delErr } = await db.from('document_requests').delete()
            .eq('id', reqId).in('status', ['pending', 'submitted']);
        if (delErr) throw delErr;
        closed++;
    }
    return closed;
}

// 서류 정리 실패를 화면에 알린다(연달아 여러 건이면 5초에 한 번만).
let _lastDocWarnAt = 0;
function notifyDocSettleFailed(decision, message) {
    const now = Date.now();
    if (now - _lastDocWarnAt < 5000) return;
    _lastDocWarnAt = now;
    const text = decision === 'approved'
        ? `⚠️ 연차는 처리됐지만 걸려 있던 서류 승인에 실패했습니다.\n「서류 검토」에서 직접 승인해 주세요.\n(${message})`
        : `⚠️ 연차는 처리됐지만 걸려 있던 서류 요청 정리에 실패했습니다.\n「서류 검토」에서 해당 요청을 취소해 주세요.\n(${message})`;
    try { alert(text); } catch (_) { /* 화면 없는 환경 */ }
}

/**
 * 연차 결재가 끝날 때 그 연차 건(원 신청 + 매달린 행)에 걸린 증빙 서류도 같이 정리한다.
 * - approved: 제출된 서류는 승인, 서류 요청도 승인으로 닫는다. 아직 안 낸 요청은 그대로 둔다
 *             (직원이 내면 서류 검토에 올라온다). 서류 확정 권한이 없는 매니저가 부르면 건드리지 않는다.
 * - rejected: (반려·취소) 같은 건에 살아 있는 신청(대기/승인)이 더 없으면 서류 요청을 치워
 *             직원이 다음 연차 신청에서 막히지 않게 한다. 이미 낸 서류는 반려로 남긴다.
 * 여러 번 불러도 같은 결과가 된다(다시 누르면 남은 부분만 마저 처리).
 * 실패해도 연차 결재 자체는 되돌리지 않는다 — 화면에 알리고 ok:false 를 돌려준다.
 * @param {number} leaveRequestId
 * @param {'approved'|'rejected'} decision
 * @returns {Promise<{ok:boolean, approvedDocs:number, unsubmitted:number, closed:number, skipped?:string, error?:string}>}
 */
export async function settleLeaveDocs(leaveRequestId, decision) {
    const out = { ok: true, approvedDocs: 0, unsubmitted: 0, closed: 0 };
    try {
        const group = await leaveGroupRows(leaveRequestId);
        if (group.length === 0) return out;
        const wanted = decision === 'approved' ? ['pending', 'submitted', 'approved'] : ['pending', 'submitted'];
        const { data: reqs, error: reqErr } = await db.from('document_requests')
            .select('id, status, created_at').in('leave_request_id', group.map(r => r.id)).in('status', wanted);
        if (reqErr) throw reqErr;
        if (!reqs || reqs.length === 0) return out;

        if (decision === 'approved') {
            // 서류 승인은 원장, 또는 서류 검토 [확정] 권한이 있는 매니저만.
            if (state.userRole !== 'admin' && shouldStage('document_review')) {
                return { ...out, skipped: 'no_document_permission' };
            }
            for (const r of reqs) {
                // 상태와 무관하게 이 요청의 제출 서류를 모두 읽는다 — 앞선 시도가 중간에 끊겼어도
                // (서류만 승인되고 요청·임시저장이 남은 경우) 남은 부분을 마저 맞추기 위함.
                const { data: docs, error: qErr } = await db.from('submitted_documents')
                    .select('id, status').eq('related_issue_id', r.id);
                if (qErr) throw qErr;
                // 요청은 '미제출'인데 제출본이 있는 경우(직원 제출 때 요청 갱신이 빠짐)도 제출된 것으로 본다.
                const hasLiveDoc = (docs || []).some(d => d.status === 'submitted' || d.status === 'approved');
                if (r.status === 'pending' && !hasLiveDoc) { out.unsubmitted++; continue; }
                if (r.status === 'submitted' || r.status === 'pending') {
                    const toApprove = (docs || []).filter(d => d.status === 'submitted').map(d => d.id);
                    if (toApprove.length > 0) {
                        const { error: dErr } = await db.from('submitted_documents')
                            .update({ status: 'approved' }).in('id', toApprove).eq('status', 'submitted');
                        if (dErr) throw dErr;
                    }
                    // 요청을 승인으로 닫기 전에 실제 상태를 다시 읽는다. 그 사이 다른 사람이 서류를
                    // 반려했으면(제출본=반려) 요청을 승인으로 바꾸지 않는다 — 직원 잠금이 잘못 풀리지 않게.
                    const { data: after, error: aErr } = await db.from('submitted_documents')
                        .select('id, status').eq('related_issue_id', r.id);
                    if (aErr) throw aErr;
                    const approvedIds = (after || []).filter(d => d.status === 'approved').map(d => d.id);
                    if (approvedIds.length === 0) { out.unsubmitted++; continue; }
                    const { error: rErr } = await db.from('document_requests')
                        .update({ status: 'approved' }).eq('id', r.id).in('status', ['pending', 'submitted']);
                    if (rErr) throw rErr;
                    await consumeStagedDocRows(approvedIds, 'approved', null, { throwOnError: true });
                    out.approvedDocs += approvedIds.length;
                } else {
                    // 이미 승인으로 닫힌 요청 — 앞선 시도에서 임시저장 닫기만 실패했을 수 있으니 다시 닫는다(멱등).
                    const approvedIds = (docs || []).filter(d => d.status === 'approved').map(d => d.id);
                    await consumeStagedDocRows(approvedIds, 'approved', null, { throwOnError: true });
                }
            }
            return out;
        }

        if (decision === 'rejected') {
            // 묶음 상태를 방금 읽었으므로(결재 반영 뒤) 그걸로 판정한다. 살아 있는 신청이 있으면 서류는 그대로.
            const alive = group.filter(r => r.status === 'pending' || r.status === 'approved');
            if (alive.length > 0) return out;
            if (await hasUnlinkedAliveSibling(group)) return { ...out, skipped: 'uncertain_group' };
            const closable = reqs.filter(isAutoClosableDocRequest);
            if (closable.length === 0) return { ...out, skipped: 'legacy_request' };
            out.closed = await closeDocRequests(closable.map(r => r.id), '연차 반려·취소로 함께 종료');
            return out;
        }
        return out;
    } catch (e) {
        console.warn('연차-서류 동시 정리 실패:', e);
        const message = e?.message || String(e);
        notifyDocSettleFailed(decision, message);
        return { ...out, ok: false, error: message };
    }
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
        // 이 연차에 걸린 증빙 서류(임박 신청 사유서 등)도 같이 승인 — 따로 서류 검토를 또 하지 않게.
        const docRes = await settleLeaveDocs(id, 'approved');
        return { ok: true, docWarn: docRes.ok ? null : (docRes.error || '서류 처리 실패') };
    }

    if (decision === 'rejected') {
        const updateData = {
            middle_manager_status: 'rejected',
            final_manager_status: 'rejected',
            status: 'rejected'
        };
        if (reason) updateData.rejection_reason = reason;
        const { error } = await db.from('leave_requests').update(updateData).eq('id', id);
        if (error) return { ok: false, error: error.message };
        await settleLeaveDocs(id, 'rejected');
        return { ok: true };
    }

    return { ok: false, error: `unknown decision: ${decision}` };
}

// 연차 삭제 공통: 이 연차를 가리키는 결재 서류(document_requests.leave_request_id)가 있으면
// 외래키 제약(document_requests_leave_request_id_fkey)에 걸리므로 먼저 연결을 끊고(실패하면 서류를 삭제) 지운다.
export async function deleteLeaveRequestSafe(id) {
    // ── 지우기 전에 읽어 둔다 (읽기에 실패하면 아무것도 건드리지 않고 중단) ──
    let linkedReqIds = [];   // 이 연차를 가리키는 서류 요청 전부(상태 무관) — 삭제 실패 시 연결 복구용
    let openReqIds = [];     // 그중 미해결(미제출·제출) — 삭제 성공 뒤 정리 대상
    let othersAlive = true;
    try {
        // 이미 지워진 연차면 할 일이 없다 — 성공으로 돌려준다(오래된 삭제 요청이 계속 실패로 남지 않게).
        const { data: self, error: sErr } = await db.from('leave_requests').select('id').eq('id', id).maybeSingle();
        if (sErr) throw sErr;
        if (!self) return { error: null, data: [], alreadyGone: true };
        // 같은 건으로 매달린 신청(연장·함께 신청)이 있으면 원 신청은 지울 수 없다(DB 연결 제약).
        // 서류 연결을 끊기 전에 미리 막는다.
        const { data: kids, error: kErr } = await db.from('leave_requests')
            .select('id').eq('parent_request_id', id).limit(1);
        if (kErr) throw kErr;
        if (kids && kids.length > 0) {
            return { error: new Error('이 신청에 같은 건으로 묶인 신청(기간 연장·함께 신청)이 있습니다. 묶인 신청을 먼저 삭제해 주세요.') };
        }
        const { data: linked, error: lErr } = await db.from('document_requests')
            .select('id, status, created_at').eq('leave_request_id', id);
        if (lErr) throw lErr;
        linkedReqIds = (linked || []).map(r => r.id);
        openReqIds = (linked || [])
            .filter(r => (r.status === 'pending' || r.status === 'submitted') && isAutoClosableDocRequest(r))
            .map(r => r.id);
        if (openReqIds.length > 0) {
            const group = await leaveGroupRows(id);
            othersAlive = group.some(r => r.id !== id && (r.status === 'pending' || r.status === 'approved'))
                || await hasUnlinkedAliveSibling(group);
        }
    } catch (e) {
        return { error: e };
    }

    // ── 서류 연결을 끊고 연차를 지운다 (연결이 남아 있으면 DB 가 삭제를 거부한다) ──
    if (linkedReqIds.length > 0) {
        const { error: unlinkErr } = await db.from('document_requests')
            .update({ leave_request_id: null }).in('id', linkedReqIds);
        if (unlinkErr) return { error: unlinkErr };
    }
    const res = await db.from('leave_requests').delete().eq('id', id).select('id');
    const deleted = !res.error && Array.isArray(res.data) && res.data.length > 0;
    if (!deleted) {
        // 삭제가 거부됐거나 0행이면(권한·다른 연결 등) 끊었던 서류 연결을 되돌린다.
        if (linkedReqIds.length > 0) {
            const { error: relinkErr } = await db.from('document_requests')
                .update({ leave_request_id: id }).in('id', linkedReqIds);
            if (relinkErr) console.warn('서류 연결 복구 실패:', relinkErr);
        }
        return { error: res.error || new Error('연차가 삭제되지 않았습니다(권한 또는 이미 삭제됨).') };
    }

    // ── 연차가 실제로 지워진 뒤에만: 같은 건에 남은 신청이 없으면 주인 없는 서류 요청을 치운다 ──
    // (남겨 두면 직원의 다음 연차 신청이 계속 막힌다.)
    if (openReqIds.length > 0 && !othersAlive) {
        try {
            await closeDocRequests(openReqIds, '연차 삭제로 함께 종료');
        } catch (e) {
            console.warn('연차 삭제 뒤 서류 요청 정리 실패:', e);
            notifyDocSettleFailed('rejected', e?.message || String(e));
        }
    }
    return { error: null, data: res.data };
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
    if (error) return { ok: false, error: error.message };
    // 전체 취소면 그 연차에 걸린 서류 요청도 치운다(남겨 두면 직원이 다음 신청에서 막힌다).
    if (remaining.length === 0) await settleLeaveDocs(id, 'rejected');
    return { ok: true };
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
        // rejection_reason 은 서류 요청 쪽 메시지에 남긴다(직접 반려 경로와 동일). 제출 서류에는 상태만.
        const { rejection_reason: rejReason, ...docPayload } = payload || {};
        // 이미 승인/반려가 끝난 서류에 남아 있던 오래된 임시저장이면 상태를 덮어쓰지 않고 알림만 정리한다.
        const { data: cur, error: curErr } = await db.from('submitted_documents')
            .select('id, status').eq('id', id).maybeSingle();
        if (curErr) return { ok: false, error: curErr.message };
        if (!cur || cur.status !== 'submitted') {
            await consumeStagedDocRows([id], 'approved');
            return { ok: true, alreadyGone: true };
        }
        const { data: changed, error } = await db.from('submitted_documents')
            .update(docPayload).eq('id', id).eq('status', 'submitted').select('id');
        if (error) return { ok: false, error: error.message };
        if (!changed || changed.length === 0) {   // 그 사이 다른 경로로 처리됨 → 알림만 정리
            await consumeStagedDocRows([id], 'approved');
            return { ok: true, alreadyGone: true };
        }
        // 같은 서류에 겹쳐 올라온 다른 임시저장도 함께 닫는다(뒤늦게 눌러 상태가 뒤집히지 않게).
        await consumeStagedDocRows([id], docPayload.status === 'rejected' ? 'rejected' : 'approved', rejReason || null);
        // 서류 요청(document_requests)도 같이 맞춘다 — 빠지면 서류는 승인됐는데 요청이 '제출·미승인'으로
        // 남아 직원의 다음 연차 신청이 계속 막힌다.
        if (docPayload.status === 'approved' || docPayload.status === 'rejected') {
            try {
                const { data: doc } = await db.from('submitted_documents')
                    .select('id, related_issue_id').eq('id', id).maybeSingle();
                await syncDocRequestStatus(doc, docPayload.status, rejReason || null);
            } catch (e) {
                console.warn('서류 요청 상태 맞춤 실패 (비치명적):', e);
            }
        }
        return { ok: true };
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
