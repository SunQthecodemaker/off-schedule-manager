import { state, db, isVisibleIn } from './state.js?v=20261210a';
import { _, _all, show, hide } from './utils.js';
import { getLeaveDetails, isLeaveInPeriod, getPartTimeHolidayLeaveDates } from './leave-utils.js?v=20261210a';
import { deleteLeaveRequestSafe, stageChange, isStagingMode, shouldStage, notifyStaged, approvePendingChange, rejectPendingChange, settleLeaveDocs, checkLeaveDocGate, passLeaveDocGate, markLeaveDocsReviewed } from './staging.js?v=20261210a';
import { DEFAULT_MANAGER_PERMS } from './employee-portal-final.js?v=20261210a';

// =========================================================================================
// 전역 이벤트 핸들러 할당
// =========================================================================================
export function assignManagementEventHandlers() {
    window.handleUpdateEmployee = handleUpdateEmployee;
    window.handleDeleteEmployee = handleDeleteEmployee;
    window.handleAddEmployee = handleAddEmployee;
    window.handleAddNewDepartment = handleAddNewDepartment;
    window.handleUpdateDepartment = handleUpdateDepartment;
    window.handleDeleteDepartment = handleDeleteDepartment;
    window.openDocumentRequestModal = openDocumentRequestModal;
    window.handleRetireEmployee = handleRetireEmployee;
    window.handleRestoreEmployee = handleRestoreEmployee;
    window.toggleEmployeeFilter = toggleEmployeeFilter;
    window.handleResetPassword = handleResetPassword;
    window.handleUpdateLeave = handleUpdateLeave;
    window.openRegularHolidayModal = openRegularHolidayModal;
    window.openManagerPermissionModal = openManagerPermissionModal;
}

// =========================================================================================
// 매니저 권한 설정 모달 (employees.manager_permissions jsonb)
// 10개 메뉴 × view/edit/commit 토글. 관리자만 사용. 매니저로 지정된 직원에 한해 노출.
// =========================================================================================
const MANAGER_MENU_LIST = [
    { key: 'schedule',            label: '스케줄 관리' },
    { key: 'leave_request_list',  label: '연차 신청 목록' },
    { key: 'leave_status',        label: '연차 현황' },
    { key: 'document_review',     label: '서류 검토' },
    { key: 'leave_management',    label: '연차 관리' },
    { key: 'employee_management', label: '직원 관리' },
    { key: 'department',          label: '부서 관리' },
    { key: 'form',                label: '서식 관리' },
    { key: 'welfare',             label: '진료비 복지' },
    { key: 'overtime',            label: '초과근무 관리' }
];

async function openManagerPermissionModal(employeeId) {
    if (state.currentUser?.role !== 'admin') {
        return alert('관리자만 매니저 권한을 편집할 수 있습니다.');
    }
    const emp = state.management.employees.find(e => e.id === employeeId);
    if (!emp) return alert('직원 정보를 찾을 수 없습니다.');
    const perms = emp.manager_permissions || {};

    let modal = document.getElementById('manager-permission-modal');
    if (modal) modal.remove();
    modal = document.createElement('div');
    modal.id = 'manager-permission-modal';
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50';
    modal.innerHTML = `
        <div class="bg-white rounded-lg shadow-xl p-6 w-[480px] max-w-full">
            <div class="flex justify-between items-center mb-4 border-b pb-3">
                <h2 class="text-xl font-bold">${emp.name} 매니저 권한 설정</h2>
                <button id="mgr-perm-close" class="text-2xl">&times;</button>
            </div>
            <p class="text-sm text-gray-600 mb-2">메뉴별로 열람·수정·확정 권한을 설정하세요.</p>
            <ul class="text-xs text-gray-500 mb-4 list-disc list-inside leading-relaxed">
                <li><b>열람</b> 끄면 메뉴가 매니저에게 숨겨집니다.</li>
                <li><b>수정</b> 끄면 보기 전용. 입력·버튼 비활성.</li>
                <li><b>확정</b> 켜면 매니저가 [저장] 하면 즉시 반영. 끄면 임시저장 → 관리자 결재.</li>
            </ul>
            <table class="w-full text-sm">
                <thead>
                    <tr class="border-b bg-gray-50">
                        <th class="p-2 text-left">메뉴</th>
                        <th class="p-2 text-center w-16">열람</th>
                        <th class="p-2 text-center w-16">수정</th>
                        <th class="p-2 text-center w-16">확정</th>
                    </tr>
                </thead>
                <tbody>
                    ${MANAGER_MENU_LIST.map(m => {
                        // 저장된 값이 없는 메뉴(신규 추가된 메뉴 등)는 실제 적용 기본값(DEFAULT_MANAGER_PERMS)을
                        // 그대로 보여준다 — 여기서 false 로 잘못 표시하면 관리자가 무심코 저장할 때
                        // 실제로는 true 였던 기본값이 false 로 굳어버리는 사고가 난다 (초과근무 view 기본 true 사례).
                        const p = perms[m.key] || DEFAULT_MANAGER_PERMS[m.key] || { view: false, edit: false, commit: false };
                        return `
                            <tr class="border-b hover:bg-gray-50">
                                <td class="p-2">${m.label}</td>
                                <td class="p-2 text-center">
                                    <input type="checkbox" data-perm-key="${m.key}" data-perm-type="view" ${p.view ? 'checked' : ''}>
                                </td>
                                <td class="p-2 text-center">
                                    <input type="checkbox" data-perm-key="${m.key}" data-perm-type="edit" ${p.edit ? 'checked' : ''}>
                                </td>
                                <td class="p-2 text-center">
                                    <input type="checkbox" data-perm-key="${m.key}" data-perm-type="commit" ${p.commit ? 'checked' : ''}>
                                </td>
                            </tr>
                        `;
                    }).join('')}
                </tbody>
            </table>
            <div class="flex justify-end gap-2 mt-6">
                <button id="mgr-perm-cancel" class="px-4 py-2 bg-gray-300 rounded">취소</button>
                <button id="mgr-perm-save" class="px-4 py-2 bg-blue-600 text-white rounded">저장</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    document.getElementById('mgr-perm-close').onclick = () => modal.remove();
    document.getElementById('mgr-perm-cancel').onclick = () => modal.remove();
    document.getElementById('mgr-perm-save').onclick = async () => {
        const newPerms = {};
        MANAGER_MENU_LIST.forEach(m => {
            const viewEl = modal.querySelector(`[data-perm-key="${m.key}"][data-perm-type="view"]`);
            const editEl = modal.querySelector(`[data-perm-key="${m.key}"][data-perm-type="edit"]`);
            const commitEl = modal.querySelector(`[data-perm-key="${m.key}"][data-perm-type="commit"]`);
            newPerms[m.key] = {
                view: !!viewEl?.checked,
                edit: !!editEl?.checked,
                commit: !!commitEl?.checked
            };
        });
        if (state.currentUser?.role !== 'admin') {
            return alert('관리자만 매니저 권한을 편집할 수 있습니다.');
        }
        const { error } = await db.from('employees')
            .update({ manager_permissions: newPerms })
            .eq('id', employeeId);
        if (error) {
            alert('권한 저장 실패: ' + error.message);
        } else {
            emp.manager_permissions = newPerms;
            alert('매니저 권한이 저장되었습니다.');
            modal.remove();
        }
    };
}

// =========================================================================================
// 직원 관리 기능
// =========================================================================================

function addManagementEventListeners() {
    const selectAllCheckbox = _('#selectAllCheckbox');
    const employeeCheckboxes = document.querySelectorAll('.employee-checkbox');
    const bulkDeleteBtn = _('#bulkDeleteBtn');

    // 상단 [전체 저장] — 변경된 모든 행을 한 번에 저장
    const saveAllBtn = _('#saveAllEmployeesBtn');
    saveAllBtn?.addEventListener('click', async () => {
        saveAllBtn.disabled = true;
        const prev = saveAllBtn.textContent;
        saveAllBtn.textContent = '저장 중...';
        try {
            await handleSaveAllEmployees();
        } finally {
            saveAllBtn.disabled = false;
            saveAllBtn.textContent = prev;
        }
    });

    selectAllCheckbox?.addEventListener('change', () => {
        employeeCheckboxes.forEach(checkbox => {
            checkbox.checked = selectAllCheckbox.checked;
        });
        updateBulkDeleteButtonState();
    });

    employeeCheckboxes.forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            if (!checkbox.checked) {
                selectAllCheckbox.checked = false;
            } else {
                const allChecked = Array.from(employeeCheckboxes).every(cb => cb.checked);
                selectAllCheckbox.checked = allChecked;
            }
            updateBulkDeleteButtonState();
        });
    });

    bulkDeleteBtn?.addEventListener('click', async () => {
        const checkedCheckboxes = document.querySelectorAll('.employee-checkbox:checked');
        const idsToDelete = Array.from(checkedCheckboxes).map(cb => parseInt(cb.value, 10));

        if (idsToDelete.length === 0) {
            alert('삭제할 직원을 선택해주세요.');
            return;
        }

        if (shouldStage('employee_management')) {
            if (!confirm(`선택된 ${idsToDelete.length}명을 삭제 요청하시겠습니까? (관리자 승인 후 반영)`)) return;
            let staged = 0, failed = 0;
            for (const id of idsToDelete) {
                const original = state.management.employees.find(e => e.id === id) || null;
                const r = await stageChange('employee', id, 'delete', { id }, original);
                if (r.ok) staged++; else failed++;
            }
            if (failed > 0) alert(`${staged}건 임시저장 / ${failed}건 실패`);
            else notifyStaged();
            return;
        }

        if (confirm(`정말로 선택된 ${idsToDelete.length}명의 직원을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.`)) {
            const { error } = await db.from('employees').delete().in('id', idsToDelete);

            if (error) {
                alert('직원 삭제에 실패했습니다: ' + error.message);
            } else {
                alert(`${idsToDelete.length}명의 직원이 성공적으로 삭제되었습니다.`);
                await window.loadAndRenderManagement();
            }
        }
    });

    // ✅ 연차 기준일 변경 시 다음 갱신일 자동 업데이트
    const renewalInputs = document.querySelectorAll('.renewal-date-input');
    renewalInputs.forEach(input => {
        input.addEventListener('change', (e) => {
            const empId = e.target.dataset.empId;
            const entryDate = e.target.dataset.entryDate;
            const renewalValue = e.target.value;

            // 다음 갱신일 계산
            let nextRenewalDate;
            if (renewalValue) {
                const baseDate = dayjs(renewalValue);
                const today = dayjs();
                const renewalThisYear = baseDate.year(today.year());
                nextRenewalDate = renewalThisYear.isSameOrAfter(today, 'day')
                    ? renewalThisYear.format('YYYY-MM-DD')
                    : renewalThisYear.add(1, 'year').format('YYYY-MM-DD');
            } else if (entryDate) {
                const baseDate = dayjs(entryDate).add(1, 'year');
                const today = dayjs();
                const renewalThisYear = baseDate.year(today.year());
                nextRenewalDate = renewalThisYear.isSameOrAfter(today, 'day')
                    ? renewalThisYear.format('YYYY-MM-DD')
                    : renewalThisYear.add(1, 'year').format('YYYY-MM-DD');
            }

            // 다음 갱신일 표시 업데이트
            const nextRenewalCell = _(`#next-renewal-${empId}`);
            if (nextRenewalCell && nextRenewalDate) {
                nextRenewalCell.textContent = nextRenewalDate;
            }
        });
    });
}

function updateBulkDeleteButtonState() {
    const bulkDeleteBtn = _('#bulkDeleteBtn');
    const checkedCount = document.querySelectorAll('.employee-checkbox:checked').length;
    if (bulkDeleteBtn) {
        bulkDeleteBtn.disabled = checkedCount === 0;
        bulkDeleteBtn.textContent = `선택 직원 삭제 (${checkedCount})`;
    }
}

async function handleUpdateEmployee(id) {
    const name = _(`#name-${id}`).value;
    const entryDate = _(`#entry-${id}`).value;
    const email = _(`#email-${id}`).value;
    const department_id = parseInt(_(`#dept-${id}`).value, 10);
    const managerCheckbox = _(`#manager-${id}`);
    const isManager = managerCheckbox ? managerCheckbox.checked : false;
    const resignInput = _(`#resign-${id}`);
    const resignation_date = resignInput ? (resignInput.value || null) : null;
    const visibleCheckbox = _(`#visible-${id}`);
    const schedule_visible = visibleCheckbox ? visibleCheckbox.checked : true;
    const leaveStartInput = _(`#leave-start-${id}`);
    const leave_start_date = leaveStartInput ? (leaveStartInput.value || null) : null;
    const returnInput = _(`#return-${id}`);
    const return_date = returnInput ? (returnInput.value || null) : null;
    // 연차기준일(변환입사일) + 연차갱신일 (날짜 관리는 직원 관리 탭에서)
    const leave_base_date = _(`#leave-base-${id}`)?.value || null;
    const renewalRaw = _(`#emp-renewal-${id}`)?.value || '';
    const leave_renewal_date = /^\d{2}-\d{2}$/.test(renewalRaw) ? `2000-${renewalRaw}` : (renewalRaw || null);

    const payload = {
        name,
        entry_date: entryDate,
        email,
        department_id,
        // 매니저 토글/role 변경은 admin만 가능 — staging payload에서 isManager 제외
        ...(shouldStage('employee_management') ? {} : { isManager }),
        resignation_date,
        schedule_visible,
        leave_start_date,
        return_date,
        leave_base_date,
        leave_renewal_date
    };

    if (shouldStage('employee_management')) {
        const original = state.management.employees.find(e => e.id === id) || null;
        const r = await stageChange('employee', id, 'update', payload, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    const { data, error } = await db.from('employees').update(payload).eq('id', id).select();

    if (error) {
        alert('직원 정보 업데이트 실패: ' + error.message);
    } else {
        alert('직원 정보가 성공적으로 저장되었습니다.');
        await window.loadAndRenderManagement();
    }
}

// 화면의 모든 재직자 행을 한 번에 저장 — 변경된 행만 업데이트 (행별 [저장] 대체)
async function handleSaveAllEmployees() {
    const staging = shouldStage('employee_management');
    // 현재 렌더된 행(= #name-{id} 입력이 존재하는 직원)만 대상
    const targets = (state.management.employees || []).filter(emp => document.getElementById(`name-${emp.id}`));

    let updated = 0, staged = 0, failed = 0;
    const errs = [];

    for (const emp of targets) {
        const id = emp.id;
        const name = _(`#name-${id}`).value;
        const entry_date = _(`#entry-${id}`).value;
        const email = _(`#email-${id}`).value;
        const department_id = parseInt(_(`#dept-${id}`).value, 10);
        const managerCheckbox = _(`#manager-${id}`);
        const isManager = managerCheckbox ? managerCheckbox.checked : false;
        const resignation_date = _(`#resign-${id}`)?.value || null;
        const visibleCheckbox = _(`#visible-${id}`);
        const schedule_visible = visibleCheckbox ? visibleCheckbox.checked : true;
        const leave_start_date = _(`#leave-start-${id}`)?.value || null;
        const return_date = _(`#return-${id}`)?.value || null;
        const leave_base_date = _(`#leave-base-${id}`)?.value || null;
        const renewalRaw = _(`#emp-renewal-${id}`)?.value || '';
        const leave_renewal_date = /^\d{2}-\d{2}$/.test(renewalRaw) ? `2000-${renewalRaw}` : (renewalRaw || null);

        // 변경 감지 (원본 state 와 비교) — 안 바뀐 행은 건너뜀 (불필요한 쓰기·덮어쓰기 방지)
        const changed =
            name !== (emp.name || '') ||
            entry_date !== (emp.entryDate || '') ||
            email !== (emp.email || '') ||
            department_id !== emp.department_id ||
            (!staging && isManager !== !!emp.isManager) ||
            (resignation_date) !== (emp.resignation_date || null) ||
            schedule_visible !== (emp.schedule_visible !== false) ||
            (leave_start_date) !== (emp.leave_start_date || null) ||
            (return_date) !== (emp.return_date || null) ||
            (leave_base_date) !== (emp.leave_base_date || null) ||
            (leave_renewal_date) !== (emp.leave_renewal_date || null);
        if (!changed) continue;

        const payload = {
            name, entry_date, email, department_id,
            // 매니저 토글/role 변경은 admin만 — staging payload에서 제외 (handleUpdateEmployee 와 동일)
            ...(staging ? {} : { isManager }),
            resignation_date, schedule_visible, leave_start_date, return_date,
            leave_base_date, leave_renewal_date
        };

        if (staging) {
            const r = await stageChange('employee', id, 'update', payload, emp);
            if (r.ok) staged++; else { failed++; errs.push(`${emp.name}: ${r.error}`); }
        } else {
            const { error } = await db.from('employees').update(payload).eq('id', id);
            if (error) { failed++; errs.push(`${emp.name}: ${error.message}`); } else updated++;
        }
    }

    if (updated === 0 && staged === 0 && failed === 0) {
        alert('변경된 항목이 없습니다.');
        return;
    }

    const failMsg = failed ? `\n\n실패 ${failed}건:\n${errs.join('\n')}` : '';
    if (staging) {
        notifyStaged();
        alert(`${staged}건 임시저장되었습니다. 관리자 승인 후 반영됩니다.${failMsg}`);
    } else {
        alert(`${updated}명 저장 완료.${failMsg}`);
    }
    await window.loadAndRenderManagement();
}

async function handleDeleteEmployee(id) {
    if (shouldStage('employee_management')) {
        if (!confirm('이 직원을 삭제 요청하시겠습니까? (관리자 승인 후 반영)')) return;
        const original = state.management.employees.find(e => e.id === id) || null;
        const r = await stageChange('employee', id, 'delete', { id }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    if (!confirm('정말로 이 직원을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.')) return;
    const { error } = await db.from('employees').delete().eq('id', id);
    if (error) {
        alert('직원 삭제 실패: ' + error.message);
    } else {
        alert('직원이 성공적으로 삭제되었습니다.');
        await window.loadAndRenderManagement();
    }
}

window.handleRegisterNewEmployee = async function (btnElement) {
    const name = _('#newName').value.trim();
    const entryDate = _('#newEntry').value;
    const email = _('#newEmail').value.trim();

    // ✨ 강력한 찾기: 버튼 형제 요소에서 비밀번호 입력창 찾기 (ID 의존성 제거)
    let password = '';
    let passwordInput = null;

    if (btnElement && btnElement.previousElementSibling) {
        // 버튼 바로 앞의 input 찾기
        const prev = btnElement.previousElementSibling;
        if (prev.tagName === 'INPUT' && prev.type === 'password') {
            passwordInput = prev;
            password = prev.value.trim();
        }
    }

    // 찾지 못했으면 ID로 재시도 (백업)
    if (!passwordInput) {
        const inputById = document.getElementById('newEmployeePassword_v2'); // 캐시 방지용 v2
        if (inputById) {
            password = inputById.value.trim();
            passwordInput = inputById;
        } else {
            // 구버전 캐시 대응
            const oldInput = document.getElementById('newEmployeePassword');
            if (oldInput) password = oldInput.value.trim();
        }
    }

    const department_id_val = _('#newDepartment').value;


    if (!name || !entryDate || !password || !department_id_val) {
        alert(`입력 정보가 부족합니다.\n\n확인된 정보:\n이름: ${name}\n입사일: ${entryDate}\n비밀번호: ${password ? '입력됨 (' + password.length + '자)' : '미입력 (시스템이 값을 읽지 못함)'}\n부서ID: ${department_id_val}`);
        return;
    }

    const department_id = parseInt(department_id_val, 10);
    if (isNaN(department_id)) {
        alert('유효하지 않은 부서입니다.');
        return;
    }

    const newEmpPayload = {
        name,
        entry_date: entryDate,
        email,
        password,
        department_id,
        regular_holiday_rules: []
    };

    if (shouldStage('employee_management')) {
        const r = await stageChange('employee', null, 'create', newEmpPayload, null);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        _('#newName').value = '';
        _('#newEmail').value = '';
        _('#newEmployeePassword_v2').value = '';
        _('#newDepartment').value = '';
        notifyStaged();
        return;
    }

    const { error } = await db.from('employees').insert([newEmpPayload]).select();

    if (error) {
        console.error('직원 추가 오류:', error);
        alert('직원 추가에 실패했습니다: ' + error.message);
    } else {
        alert(`${name} 직원이 성공적으로 추가되었습니다.`);
        _('#newName').value = '';
        _('#newEmail').value = '';
        _('#newEmployeePassword_v2').value = '';
        _('#newDepartment').value = '';
        await window.loadAndRenderManagement();
    }
}

// ✨ 구버전 코드 캐싱 방지용 별칭 (혹시 모를 에러 방지)
window.handleAddEmployee = window.handleRegisterNewEmployee;

// =========================================================================================
// 서류 요청 모달 - 서식 목록 동적 로딩으로 수정
// =========================================================================================

function openDocumentRequestModal(employeeId, employeeName) {
    _('#issue-employee-id').value = employeeId;
    _('#issue-employee-name').textContent = employeeName;

    // 서식 목록을 동적으로 로드
    const select = _('#issue-required-doc');
    const templates = state.management.templates || [];

    // 서식이 있으면 동적으로 로드, 없으면 기본 옵션
    if (templates.length > 0) {
        select.innerHTML = '<option value="">-- 서류를 선택하세요 --</option>' +
            templates.map(t => `<option value="${t.id}">${t.template_name || t.name}</option>`).join('');
    } else {
        // 기본 하드코딩된 옵션 (서식이 없을 때)
        select.innerHTML = `
            <option value="">-- 서류를 선택하세요 --</option>
            <option value="경위서">경위서</option>
            <option value="시말서">시말서</option>
            <option value="병가확인서">병가확인서</option>
            <option value="기타">기타</option>
        `;
    }

    show('#issue-modal');
}

// 이슈 폼 제출 처리 (전역 함수로 등록)
window.handleIssueSubmit = async function (e) {
    e.preventDefault();

    const employeeId = parseInt(_('#issue-employee-id').value);
    const employee = state.management.employees.find(emp => emp.id === employeeId);
    const issueType = _('#issue-type').value;
    const details = _('#issue-details').value.trim();
    const requiredDocId = _('#issue-required-doc').value;

    if (!details) {
        alert('상세 내용을 입력해주세요.');
        return;
    }

    try {
        // 서식 ID가 숫자인지 문자인지 확인하여 처리
        let docType = '기타';
        let requiresAttachment = false;
        if (requiredDocId) {
            if (isNaN(requiredDocId)) {
                // 문자열인 경우 (하드코딩된 옵션)
                docType = requiredDocId;
            } else {
                // 숫자인 경우 (DB 서식 ID)
                const template = state.management.templates.find(t => t.id === parseInt(requiredDocId));
                docType = template ? template.template_name : '기타';
                // 서식의 첨부 필수 설정을 요청에 스냅샷 (이후 서식이 바뀌어도 이 요청 조건은 유지)
                requiresAttachment = !!(template && template.requires_attachment);
            }
        }

        const requestPayload = {
            employee_id: employeeId,
            document_name: employee ? employee.name : '알 수 없음',
            type: docType,
            message: details,
            note: details,
            status: 'pending',
            requires_attachment: requiresAttachment,
            created_at: new Date().toISOString()
        };

        if (shouldStage('employee_management')) {
            const r = await stageChange('document_request', null, 'create', requestPayload, null);
            if (!r.ok) { alert('임시저장 실패: ' + r.error); return; }
            document.querySelector('#issue-modal').classList.add('hidden');
            _('#issue-form').reset();
            notifyStaged();
            return;
        }

        const { error } = await db.from('document_requests').insert({
            employee_id: employeeId,
            document_name: employee ? employee.name : '알 수 없음',
            type: docType,
            message: details,
            note: details,
            status: 'pending',
            created_at: new Date().toISOString()
        });

        if (error) throw error;

        alert('서류 제출 요청이 생성되었습니다.');
        document.querySelector('#issue-modal').classList.add('hidden');
        _('#issue-form').reset();
        await window.loadAndRenderManagement();
    } catch (error) {
        console.error('요청 생성 실패:', error);
        alert('요청 생성에 실패했습니다: ' + error.message);
    }
};

// =========================================================================================
// 직원 관리 HTML
// =========================================================================================

// 직원 관리 필터 상태
let currentEmployeeFilter = 'active'; // active | retired

window.toggleEmployeeFilter = function (filter) {
    currentEmployeeFilter = filter;

    // 버튼 스타일 업데이트
    const activeBtn = document.getElementById('filter-btn-active');
    const retiredBtn = document.getElementById('filter-btn-retired');

    if (filter === 'active') {
        activeBtn.style.backgroundColor = '#2563eb';
        activeBtn.style.color = 'white';
        retiredBtn.style.backgroundColor = '#e5e7eb';
        retiredBtn.style.color = 'black';
    } else {
        retiredBtn.style.backgroundColor = '#2563eb';
        retiredBtn.style.color = 'white';
        activeBtn.style.backgroundColor = '#e5e7eb';
        activeBtn.style.color = 'black';
    }

    window.loadAndRenderManagement();
};

window.handleRetireEmployee = async function (id) {
    const defaultDate = dayjs().format('YYYY-MM-DD');
    const date = prompt("퇴사 일자를 입력해주세요 (YYYY-MM-DD):", defaultDate);

    if (date === null) return; // 취소

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        alert("올바른 날짜 형식이 아닙니다.");
        return;
    }

    if (shouldStage('employee_management')) {
        if (!confirm('해당 직원을 퇴사 처리 요청하시겠습니까? (관리자 승인 후 반영)')) return;
        const original = state.management.employees.find(e => e.id === id) || null;
        const r = await stageChange('employee', id, 'update', { resignation_date: date }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    if (confirm("해당 직원을 퇴사 처리하시겠습니까? 퇴사 처리 된 직원은 [퇴사자] 탭에서 확인할 수 있습니다.")) {
        const { error } = await db.from('employees').update({ resignation_date: date }).eq('id', id);
        if (error) {
            alert('퇴사 처리 실패: ' + error.message);
        } else {
            alert('퇴사 처리가 완료되었습니다.');
            await window.loadAndRenderManagement();
        }
    }
};

window.handleResetPassword = async function (id) {
    const emp = state.management.employees.find(e => e.id === id);
    const empName = emp?.name || '';
    const empEmail = emp?.email || '';
    const hasEmail = empEmail && !empEmail.startsWith('temp-');

    // 임시 비밀번호 생성 (6자리 영숫자)
    const generateTempPassword = () => {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
        let result = '';
        for (let i = 0; i < 6; i++) result += chars.charAt(Math.floor(Math.random() * chars.length));
        return result;
    };

    if (hasEmail) {
        // 이메일이 있는 경우: 임시 비밀번호 생성 + 이메일 발송
        const tempPassword = generateTempPassword();

        if (!confirm(`${empName}님의 비밀번호를 임시 비밀번호로 초기화하고\n이메일(${empEmail})로 발송하시겠습니까?`)) return;

        if (shouldStage('employee_management')) {
            const r = await stageChange('employee', id, 'update', { password: tempPassword }, { id });
            if (!r.ok) return alert('임시저장 실패: ' + r.error);
            alert(`비밀번호 초기화 요청이 임시저장되었습니다. 관리자 승인 후 반영됩니다.\n\n예정 임시 비밀번호: ${tempPassword}\n(승인 후 직원에게 전달)`);
            return;
        }

        const { error } = await db.from('employees').update({ password: tempPassword }).eq('id', id);
        if (error) {
            alert('비밀번호 초기화 실패: ' + error.message);
            return;
        }

        // 이메일 발송 (mailto 링크)
        const subject = encodeURIComponent('[프라임에스] 비밀번호 초기화 안내');
        const body = encodeURIComponent(
            `${empName}님 안녕하세요.\n\n비밀번호가 초기화되었습니다.\n\n임시 비밀번호: ${tempPassword}\n\n로그인 후 반드시 비밀번호를 변경해주세요.\n\n프라임에스 관리자`
        );
        window.open(`mailto:${empEmail}?subject=${subject}&body=${body}`, '_blank');

        alert(`${empName}님의 비밀번호가 초기화되었습니다.\n\n임시 비밀번호: ${tempPassword}\n이메일 발송 창이 열립니다.\n\n발송이 안 될 경우 위 비밀번호를 직접 전달해주세요.`);
    } else {
        // 이메일 없는 경우: 기본값 1234
        const defaultPassword = '1234';

        if (!confirm(`${empName}님은 이메일이 등록되어 있지 않아\n비밀번호를 "${defaultPassword}"로 초기화합니다.\n\n⚠️ 보안을 위해 직원에게 이메일 등록을 권장해주세요.\n\n진행하시겠습니까?`)) return;

        if (shouldStage('employee_management')) {
            const r = await stageChange('employee', id, 'update', { password: defaultPassword }, { id });
            if (!r.ok) return alert('임시저장 실패: ' + r.error);
            alert(`비밀번호 초기화 요청이 임시저장되었습니다. 관리자 승인 후 반영됩니다.`);
            return;
        }

        const { error } = await db.from('employees').update({ password: defaultPassword }).eq('id', id);
        if (error) {
            alert('비밀번호 초기화 실패: ' + error.message);
        } else {
            alert(`${empName}님의 비밀번호가 "${defaultPassword}"로 초기화되었습니다.\n\n직원에게 직접 알려주시고, 로그인 후 변경하도록 안내해주세요.`);
        }
    }
};

window.handleRestoreEmployee = async function (id) {
    if (shouldStage('employee_management')) {
        if (!confirm('해당 직원을 복직 처리 요청하시겠습니까? (관리자 승인 후 반영)')) return;
        const original = state.management.employees.find(e => e.id === id) || null;
        const r = await stageChange('employee', id, 'update', { resignation_date: null }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    if (confirm("해당 직원을 복직 처리하시겠습니까? 다시 [재직자] 탭으로 이동됩니다.")) {
        const { error } = await db.from('employees').update({ resignation_date: null }).eq('id', id);
        if (error) {
            alert('복직 처리 실패: ' + error.message);
        } else {
            alert('복직 처리가 완료되었습니다.');
            await window.loadAndRenderManagement();
        }
    }
};

function departmentOptions(selectedId) {
    const { departments } = state.management;
    return departments.map(d => `<option value="${d.id}" ${d.id === selectedId ? 'selected' : ''}>${d.name}</option>`).join('');
}

export function getManagementHTML() {
    const { employees } = state.management;
    const filter = currentEmployeeFilter; // 'active' or 'retired'

    // Filter employees — 단일 헬퍼 isVisibleIn 위임 (alba 격리 + 즉시 cutoff)
    const filteredEmployees = employees.filter(emp => {
        if (filter === 'active') return isVisibleIn('employee_list_active', emp);
        if (filter === 'retired') return isVisibleIn('employee_list_retired', emp);
        return false;
    });

    const headerHtml = `
        <th class="p-2" style="width:40px"><input type="checkbox" id="selectAllCheckbox"></th>
        <th class="p-2 text-left" style="width:140px">이름</th>
        <th class="p-2 text-left" style="width:140px">부서</th>
        <th class="p-2 text-left" style="width:140px" title="실제 입사일 (원장 전용)">입사일</th>
        <th class="p-2 text-left" style="width:140px" title="연차기준일(변환입사일) — 연차 근속 계산 기준. 비우면 입사일 사용">연차기준일</th>
        <th class="p-2 text-left" style="width:80px" title="연차 갱신일 (MM-DD)">갱신일</th>
        <th class="p-2 text-left">이메일</th>
        <th class="p-2 text-center" style="width:70px">매니저</th>
        <th class="p-2 text-center" style="width:180px">근무 규칙</th>
        <th class="p-2 text-center" style="width:60px" title="스케줄 그리드 표시 여부 (체크 해제 시 숨김)">표시</th>
        <th class="p-2 text-left" style="width:130px" title="휴직 시작일 (비움 = 휴직 아님)">휴직시작</th>
        <th class="p-2 text-left" style="width:130px" title="휴직 복귀 예정일">복귀일</th>
        <th class="p-2 text-left" style="width:140px">퇴사일</th>
        <th class="p-2 text-center" style="width:150px">관리</th>
    `;

    const rows = filteredEmployees.map(emp => {
        const deptOptions = departmentOptions(emp.department_id);
        const isManagerChecked = emp.isManager ? 'checked' : '';

        let actions = '';
        if (filter === 'active') {
            // 권한 설정 버튼은 매니저 체크박스 옆 ⚙️로 통일 (가로 스크롤 회피)
            actions = `
                <button onclick="handleResetPassword(${emp.id})" class="text-xs bg-yellow-500 text-white px-2 py-1 rounded">PW</button>
                <button onclick="handleDeleteEmployee(${emp.id})" class="text-xs bg-red-500 text-white px-2 py-1 rounded ml-1">삭제</button>
             `;
        } else {
            actions = `
                <button onclick="handleRestoreEmployee(${emp.id})" class="text-xs bg-green-500 text-white px-3 py-1 rounded">복직</button>
                <button onclick="handleDeleteEmployee(${emp.id})" class="text-xs bg-red-500 text-white px-3 py-1 rounded ml-1">삭제</button>
             `;
        }

        const scheduleVisibleChecked = (emp.schedule_visible !== false) ? 'checked' : '';
        return `
            <tr class="border-b hover:bg-gray-50">
                <td class="p-2 text-center"><input type="checkbox" class="employee-checkbox" value="${emp.id}"></td>
                <td class="p-2"><input type="text" id="name-${emp.id}" class="table-input" value="${emp.name}"></td>
                <td class="p-2">
                    <select id="dept-${emp.id}" class="table-input">
                        ${deptOptions}
                    </select>
                </td>
                <td class="p-2"><input type="date" id="entry-${emp.id}" class="table-input emp-date-input" value="${emp.entryDate}"></td>
                <td class="p-2"><input type="date" id="leave-base-${emp.id}" class="table-input emp-date-input" value="${emp.leave_base_date || ''}" title="연차기준일(변환입사일) — 비우면 입사일 사용"></td>
                <td class="p-2"><input type="text" id="emp-renewal-${emp.id}" class="table-input text-center" style="width:64px" maxlength="5" placeholder="MM-DD" value="${emp.leave_renewal_date ? dayjs(emp.leave_renewal_date).format('MM-DD') : ''}" title="연차 갱신일 (MM-DD)"></td>
                <td class="p-2" style="overflow:hidden;"><input type="email" id="email-${emp.id}" class="table-input" value="${emp.email}"></td>
                <td class="p-2 text-center" style="white-space:nowrap;">
                    <input type="checkbox" id="manager-${emp.id}" ${isManagerChecked}>
                    ${emp.isManager && state.currentUser?.role === 'admin' ? `<button onclick="window.openManagerPermissionModal(${emp.id})" class="ml-1 text-xs bg-purple-500 text-white px-2 py-0.5 rounded" title="매니저 권한 설정">⚙️</button>` : ''}
                </td>
                <td class="p-2 text-center">
                    <button onclick="window.openRegularHolidayModal(${emp.id}, '${emp.name}')" class="text-xs border border-gray-300 rounded px-2 py-1 hover:bg-gray-100 w-full text-left">
                        <b>주${emp.weekly_work_days || 5}일</b>${(() => {
                            const rules = emp.regular_holiday_rules || [];
                            if (!rules.length) return '';
                            const dayNames = ['일','월','화','수','목','금','토'];
                            const parsed = (typeof rules[0] === 'number') ? rules.map(d => ({day:d, sub:true})) : rules;
                            const dayLabels = parsed.map(r => {
                                const name = dayNames[r.day];
                                const weekLabel = r.weeks ? `(${r.weeks.join(',')}주)` : '';
                                return r.sub !== false ? `<span style="color:#059669">${name}${weekLabel}</span>` : `<span style="color:#dc2626">${name}${weekLabel}</span>`;
                            }).join('');
                            return ` ${dayLabels}휴무`;
                        })()}
                    </button>
                </td>
                <td class="p-2 text-center"><input type="checkbox" id="visible-${emp.id}" ${scheduleVisibleChecked} title="체크 해제 시 스케줄 그리드에서 제외"></td>
                <td class="p-2"><input type="date" id="leave-start-${emp.id}" class="table-input emp-date-input" value="${emp.leave_start_date || ''}"></td>
                <td class="p-2"><input type="date" id="return-${emp.id}" class="table-input emp-date-input" value="${emp.return_date || ''}"></td>
                <td class="p-2"><input type="date" id="resign-${emp.id}" class="table-input emp-date-input" value="${emp.resignation_date || ''}"></td>
                <td class="p-2 text-center" style="white-space:nowrap;">${actions}</td>
            </tr>
        `;
    }).join('');

    const newRow = filter === 'active' ? `
        <tr class="border-t bg-gray-50">
            <td class="p-2"></td>
            <td class="p-2"><input type="text" id="newName" class="table-input" placeholder="이름"></td>
            <td class="p-2">
                <select id="newDepartment" class="table-input">
                    <option value="">부서 선택</option>
                    ${departmentOptions(null)}
                </select>
            </td>
            <td class="p-2"><input type="date" id="newEntry" value="${dayjs().format('YYYY-MM-DD')}" class="table-input"></td>
            <td class="p-2"><input type="email" id="newEmail" class="table-input" placeholder="이메일"></td>
            <td class="p-2" colspan="2">
                <div class="flex gap-2">
                    <input type="password" id="newEmployeePassword_v2" class="table-input" placeholder="초기 비밀번호">
                    <button class="text-sm bg-green-600 text-white px-4 py-1 rounded w-full" onclick="handleRegisterNewEmployee(this)">추가</button>
                </div>
            </td>
        </tr>` : '';

    setTimeout(addManagementEventListeners, 0);

    return `
        <div class="flex justify-between items-center mb-3">
            <h2 class="text-lg font-semibold">직원 관리</h2>
            <div class="flex space-x-2">
                ${filter === 'active' ? `<button id="saveAllEmployeesBtn" class="text-sm bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 font-bold">전체 저장</button>` : ''}
                <button id="bulkDeleteBtn" class="text-sm bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 font-bold disabled:bg-gray-400 hidden" disabled>선택 삭제 (0)</button>
                <div class="flex bg-gray-200 rounded p-1" style="display: flex !important;">
                    <button id="filter-btn-active" onclick="window.toggleEmployeeFilter('active')" class="${filter === 'active' ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-900'} px-3 py-1 text-sm rounded transition-colors" style="display: inline-block !important; ${filter === 'active' ? 'background-color: #2563eb; color: white;' : 'background-color: #e5e7eb; color: black;'}">[재직자]</button>
                    <button id="filter-btn-retired" onclick="window.toggleEmployeeFilter('retired')" class="${filter === 'retired' ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-900'} px-3 py-1 text-sm rounded transition-colors ml-1" style="display: inline-block !important; ${filter === 'retired' ? 'background-color: #2563eb; color: white;' : 'background-color: #e5e7eb; color: black;'}">[퇴사자]</button>
                </div>
            </div>
        </div>
        <div class="overflow-x-auto">
            <table class="text-sm mb-6" style="width:100%;border-collapse:collapse;table-layout:fixed;">
                <thead class="bg-gray-100"><tr>${headerHtml}</tr></thead>
                <tbody>${rows}</tbody>
                <tfoot>${newRow}</tfoot>
            </table>
        </div>
        ${filter === 'active' ? `
        <div class="flex justify-end mt-2">
             <button id="open-bulk-register-btn" class="text-sm bg-green-600 text-white px-4 py-2 rounded-lg hover:bg-green-700 font-bold">엑셀 붙여넣기 대량 등록</button>
        </div>` : ''}
    `;
}

// =========================================================================================
// 부서 관리
// =========================================================================================

async function handleAddNewDepartment() {
    const nameInput = _('#new-dept-name');
    const name = nameInput.value.trim();
    if (!name) {
        alert('부서명을 입력하세요.');
        return;
    }

    if (shouldStage('department')) {
        const r = await stageChange('department', null, 'create', { name }, null);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        nameInput.value = '';
        notifyStaged();
        return;
    }

    const { error } = await db.from('departments').insert({ name });
    if (error) {
        alert('부서 추가 실패: ' + error.message);
    } else {
        nameInput.value = '';
        await window.loadAndRenderManagement();
    }
}

async function handleUpdateDepartment(id) {
    const name = _(`#dept-name-${id}`).value.trim();
    if (!name) {
        alert('부서명을 입력하세요.');
        return;
    }

    if (shouldStage('department')) {
        const original = state.management.departments.find(d => d.id === id) || null;
        const r = await stageChange('department', id, 'update', { name }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    const { error } = await db.from('departments').update({ name }).eq('id', id);
    if (error) {
        alert('부서명 변경 실패: ' + error.message);
    } else {
        alert('부서명이 변경되었습니다.');
        await window.loadAndRenderManagement();
    }
}

async function handleDeleteDepartment(id) {
    if (shouldStage('department')) {
        if (!confirm('이 부서를 삭제 요청하시겠습니까? (관리자 승인 후 반영)')) return;
        const original = state.management.departments.find(d => d.id === id) || null;
        const r = await stageChange('department', id, 'delete', { id }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    if (!confirm(`정말로 이 부서를 삭제하시겠습니까 ? 해당 부서의 직원들은 '부서 미지정' 상태가 됩니다.`)) return;

    const { error: updateError } = await db.from('employees').update({ department_id: null }).eq('department_id', id);
    if (updateError) {
        alert('소속 직원 정보 변경 실패: ' + updateError.message);
        return;
    }
    const { error: deleteError } = await db.from('departments').delete().eq('id', id);
    if (deleteError) {
        alert('부서 삭제 실패: ' + deleteError.message);
    } else {
        await window.loadAndRenderManagement();
    }
}

export function getDepartmentManagementHTML() {
    const { departments } = state.management;
    const rows = departments.map(dept => `
        <tr class="border-b" >
            <td class="p-2">${dept.id}</td>
            <td class="p-2"><input type="text" id="dept-name-${dept.id}" class="table-input" value="${dept.name}"></td>
            <td class="p-2 text-center">
                <button onclick="handleUpdateDepartment(${dept.id})" class="text-xs bg-blue-500 text-white px-3 py-1 rounded">저장</button>
                <button onclick="handleDeleteDepartment(${dept.id})" class="text-xs bg-red-500 text-white px-3 py-1 rounded ml-2">삭제</button>
            </td>
        </tr>
        `).join('');

    return `
        <h2 class="text-lg font-semibold mb-4" > 부서 관리</h2>
            <table class="min-w-full text-sm mb-6">
                <thead class="bg-gray-50">
                    <tr>
                        <th class="p-2 text-left w-16">ID</th>
                        <th class="p-2 text-left">부서명</th>
                        <th class="p-2 text-center w-32">관리</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
                <tfoot class="bg-gray-50">
                    <tr class="border-t">
                        <td class="p-2"></td>
                        <td class="p-2"><input type="text" id="new-dept-name" class="table-input" placeholder="새 부서명 입력"></td>
                        <td class="p-2 text-center">
                            <button onclick="handleAddNewDepartment()" class="text-sm bg-green-600 text-white px-4 py-1 rounded w-full">추가</button>
                        </td>
                    </tr>
                </tfoot>
            </table>
    `;
}

// =========================================================================================
// 연차 신청 목록
// =========================================================================================

// 월별 섹션 영역만 별도 빌드 — 달력 prev/next 시 syncLeaveListMonth 가 재호출.
// 정렬: currentMonth + 직전 2개월 = recent (currentMonth 펼침), 그 외 모두 = 과거 토글.
export function buildLeaveMonthSectionsHTML(currentMonth, readOnly = false) {
    const { leaveRequests, employees } = state.management;
    const isAdmin = state.currentUser?.role === 'admin';
    // readOnly: 모바일 원장 조회 전용 — 승인/반려 버튼·체크박스 전부 제거, 상태 텍스트만

    const employeeNameMap = employees.reduce((map, emp) => {
        if (!isVisibleIn('leave_review', emp)) return map;
        const suffix = emp.resignation_date ? ' (퇴사)' : '';
        map[emp.id] = emp.name + suffix;
        return map;
    }, {});

    // 취소 완료(soft cancel)된 신청은 목록에서 제외
    const filteredRequests = leaveRequests.filter(req => employeeNameMap[req.employee_id] && req.status !== 'cancelled');

    // 직원의 연차 취소 요청(pending) — entity_id(연차id) → pending_changes row
    const cancelMap = {};
    (state.management.pendingCancels || []).forEach(c => { cancelMap[c.entity_id] = c; });

    // 매니저가 승인했지만 원장 최종결재 전(staging) — pending_changes(leave_approval, decision=approved) overlay.
    // 매니저=임시저장 원칙상 leave_requests 는 안 건드리므로, 결재현황 "매니저: 승인" 은 이 큐를 읽어 표기.
    const stagedApprovalSet = new Set((state.management.pendingApprovals || [])
        .filter(p => p.payload?.decision === 'approved')
        .map(p => p.entity_id));

    // 월별 그룹핑 (한 신청이 월을 걸치면 각 월에 분해)
    const monthGroups = {};
    filteredRequests.forEach(req => {
        const dates = req.dates || [];
        if (dates.length === 0) {
            if (!monthGroups['unknown']) monthGroups['unknown'] = [];
            monthGroups['unknown'].push({ req, monthDates: [] });
            return;
        }
        const datesByMonth = {};
        dates.forEach(d => {
            const m = d.substring(0, 7);
            if (!datesByMonth[m]) datesByMonth[m] = [];
            datesByMonth[m].push(d);
        });
        Object.entries(datesByMonth).forEach(([month, monthDates]) => {
            monthDates.sort();
            if (!monthGroups[month]) monthGroups[month] = [];
            monthGroups[month].push({ req, monthDates });
        });
    });

    // 월 내 행 정렬 — 사용자 선택 기준 (휴가 날짜순 오름차순 / 신청 시간순 최신 먼저)
    const sortMode = state.management.leaveListSort || 'date';
    Object.values(monthGroups).forEach(entries => {
        entries.sort((a, b) => {
            if (sortMode === 'created') {
                const aCreated = a.req.created_at || '';
                const bCreated = b.req.created_at || '';
                return bCreated.localeCompare(aCreated); // 최근 신청이 위
            }
            const aFirst = a.monthDates[0] || '';
            const bFirst = b.monthDates[0] || '';
            return aFirst.localeCompare(bFirst); // 휴가 날짜 오름차순 (월초→월말)
        });
    });

    const buildRow = ({ req, monthDates }) => {
        const employeeName = employeeNameMap[req.employee_id] || '알 수 없음';
        const finalStatus = req.final_manager_status || 'pending';
        const finalText = { pending: '대기', approved: '승인', rejected: '반려' }[finalStatus] || '대기';
        const finalColor = { pending: 'text-yellow-600', approved: 'text-green-600', rejected: 'text-red-600' }[finalStatus] || 'text-yellow-600';
        let middleStatus = req.middle_manager_status || 'pending';
        // staging 큐에 매니저 승인이 들어와 있으면(아직 원장 결재 전) "매니저: 승인" 으로 표기
        if (middleStatus === 'pending' && stagedApprovalSet.has(req.id)) middleStatus = 'approved';
        let middleText = '대기', middleColor = 'text-yellow-600';
        if (middleStatus === 'approved') { middleText = '승인'; middleColor = 'text-green-600'; }
        else if (middleStatus === 'rejected') { middleText = '반려'; middleColor = 'text-red-600'; }
        else if (middleStatus === 'skipped') { middleText = '생략'; middleColor = 'text-gray-400 line-through'; }
        if (finalStatus !== 'pending' && middleStatus !== 'approved' && middleStatus !== 'rejected') {
            middleText = '생략'; middleColor = 'text-gray-400 line-through'; middleStatus = 'skipped';
        }
        const currentUser = state.currentUser;
        const cancelReq = cancelMap[req.id];
        let actions = '';
        if (cancelReq && !readOnly && (currentUser.role === 'admin' || currentUser.isManager)) {
            // 직원이 취소 요청한 신청 — 매니저 단독으로도 승인/반려 가능 (즉시 확정)
            actions = `<div class="text-[11px] text-orange-600 font-semibold mb-1">🗑 취소 요청</div>
                <button onclick="window.handleCancelApproval(${cancelReq.id})" class="text-xs bg-orange-600 text-white px-2 py-1 rounded hover:bg-orange-700">취소 승인</button>
                <button onclick="window.handleCancelReject(${cancelReq.id})" class="text-xs bg-gray-500 text-white px-2 py-1 rounded hover:bg-gray-600 ml-1">취소 반려</button>`;
        } else if (cancelReq && readOnly) {
            actions = `<span class="text-xs text-orange-600 font-semibold">취소 요청됨</span>`;
        } else if (readOnly) {
            actions = `<span class="text-xs ${finalColor} font-semibold">${finalText}</span>`;
        } else if (finalStatus === 'rejected') {
            actions = '<span class="text-xs text-red-400">반려됨</span>';
        } else if (finalStatus === 'approved') {
            actions = '<span class="text-xs text-green-600">승인완료</span>';
        } else if (currentUser.role === 'admin') {
            actions = `<button onclick="window.handleFinalApproval(${req.id}, 'approved')" class="text-xs bg-green-600 text-white px-3 py-1 rounded hover:bg-green-700">승인</button>
                <button onclick="window.handleFinalApproval(${req.id}, 'rejected')" class="text-xs bg-red-600 text-white px-3 py-1 rounded hover:bg-red-700 ml-1">반려</button>`;
        } else if (currentUser.isManager) {
            if (middleStatus === 'pending') {
                actions = `<button onclick="window.handleMiddleApproval(${req.id}, 'approved')" class="text-xs bg-blue-600 text-white px-3 py-1 rounded hover:bg-blue-700">승인</button>
                    <button onclick="window.handleMiddleApproval(${req.id}, 'rejected')" class="text-xs bg-red-600 text-white px-3 py-1 rounded hover:bg-red-700 ml-1">반려</button>`;
            } else {
                actions = '<span class="text-xs text-gray-400">최종승인 대기</span>';
            }
        } else {
            actions = '<span class="text-xs text-gray-400">-</span>';
        }
        const monthDatesArr = monthDates && monthDates.length > 0 ? monthDates : (req.dates || []);
        const isHalf = req.leave_type === 'am_half' || req.leave_type === 'pm_half';
        const halfLabel = req.leave_type === 'am_half' ? '오전반차' : req.leave_type === 'pm_half' ? '오후반차' : '';
        const datesText = monthDatesArr.map(d => parseInt(d.substring(8, 10), 10) + '일').join(', ')
            + (halfLabel ? ` <span class="text-yellow-700" style="font-size:10px">(${halfLabel})</span>` : '');
        // 반차는 0.5일로 집계 (오전반차 2번 ≠ 1일 연차)
        const dateCount = (req.dates?.length || 0) * (isHalf ? 0.5 : 1);
        const checkboxCell = (isAdmin && !readOnly)
            ? `<td class="py-1 px-2 text-center w-8">${finalStatus === 'pending' ? `<input type="checkbox" class="leave-select-check" data-request-id="${req.id}">` : ''}</td>`
            : '';
        // 급연차 기간 연장분 — 새 건이 아니라 원 건의 연속임을 목록에서도 드러낸다.
        // (증빙 서류도 원 건 요청 하나를 공유한다 — leave.md 2026-08-25 참조)
        // 매달린 행이 원 신청과 같은 순간에 만들어졌으면 "함께 신청"(종일+반차), 아니면 "연장". 표시용 구분일 뿐
        // 처리(승인·서류)는 둘 다 같은 건으로 동일하다.
        const parentRow = req.parent_request_id ? leaveRequests.find(r => r.id === req.parent_request_id) : null;
        const sameMoment = !!(parentRow && parentRow.created_at && req.created_at
            && Math.abs(new Date(req.created_at).getTime() - new Date(parentRow.created_at).getTime()) <= 15000);
        const extBadge = req.parent_request_id
            ? `<span class="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded ml-1 align-middle" title="원 신청 #${req.parent_request_id} 과 같은 건">${sameMoment ? '↳함께 신청' : '↳연장'}</span>`
            : '';
        return `<tr class="border-b hover:bg-gray-50 leave-row${req.parent_request_id ? ' bg-amber-50/40' : ''}" data-status="${finalStatus}" data-middle="${middleStatus}" data-employee-id="${req.employee_id}" data-parent="${req.parent_request_id || ''}" data-dates='${JSON.stringify(req.dates || [])}'>
            ${checkboxCell}
            <td class="py-1 px-2 text-sm whitespace-nowrap overflow-hidden text-ellipsis">${employeeName}${extBadge}</td>
            <td class="py-1 px-2 text-sm break-words">${datesText}${req.created_at ? ` <span class="text-[10px] text-gray-400">${dayjs(req.created_at).format('HH:mm')}</span>` : ''}${finalStatus === 'pending' ? leaveDocBadgeHTML(req) : ''}</td>
            <td class="py-1 px-2 text-sm text-center">${dateCount}일</td>
            <td class="py-1 px-2 text-sm text-center">
                <div class="text-xs">
                    <span>매니저:</span> <span class="${middleColor} font-semibold">${middleText}</span>
                    <span class="ml-2">최종:</span> <span class="${finalColor} font-semibold">${finalText}</span>
                </div>
            </td>
            <td class="py-1 px-2 text-center whitespace-nowrap">${actions}</td>
        </tr>`;
    };

    const buildMonthSection = (month, entries, isOpen) => {
        const pendingCount = entries.filter(e => ((e.req.final_manager_status) || 'pending') === 'pending').length;
        const label = month === 'unknown' ? '날짜 없음' : `${month.replace('-', '년 ')}월`;
        const pendingBadge = pendingCount > 0 ? `<span class="ml-2 bg-yellow-500 text-white text-xs px-2 py-0.5 rounded-full">${pendingCount}건 대기</span>` : '';
        return `
            <div class="month-section mb-3 border rounded-lg overflow-hidden" data-month="${month}">
                <button onclick="window.toggleMonthSection('${month}')" class="w-full flex items-center justify-between p-3 bg-gray-50 hover:bg-gray-100 text-left font-semibold text-sm">
                    <span>${label} (${entries.length}건) ${pendingBadge}</span>
                    <span class="month-toggle-icon text-gray-400">${isOpen ? '▲' : '▼'}</span>
                </button>
                <div class="month-content" style="display:${isOpen ? 'block' : 'none'}">
                    <table class="min-w-full text-sm table-fixed">
                        <thead class="bg-gray-100">
                            <tr>
                                ${(isAdmin && !readOnly) ? '<th class="py-1 px-2 text-center text-xs font-semibold w-8">☑</th>' : ''}
                                <th class="py-1 px-2 text-left text-xs font-semibold w-20">직원</th>
                                <th class="py-1 px-2 text-left text-xs font-semibold">신청날짜</th>
                                <th class="py-1 px-2 text-center text-xs font-semibold w-12">일수</th>
                                <th class="py-1 px-2 text-center text-xs font-semibold w-40">결재현황</th>
                                <th class="py-1 px-2 text-center text-xs font-semibold w-36">처리</th>
                            </tr>
                        </thead>
                        <tbody>${entries.map(buildRow).join('')}</tbody>
                    </table>
                </div>
            </div>`;
    };

    const allMonths = Object.keys(monthGroups);
    if (allMonths.length === 0) {
        return '<p class="text-center text-gray-500 py-8">표시할 연차 신청 기록이 없습니다.</p>';
    }

    // 'unknown'(날짜 없음) 은 실제 월 정렬에서 빼고 과거기록 토글에 모음 (문자열 비교 시 미래로 오인 방지)
    const realMonths = allMonths.filter(m => m !== 'unknown');
    const todayMonth = dayjs().format('YYYY-MM');

    const prev1 = dayjs(currentMonth + '-01').subtract(1, 'month').format('YYYY-MM');
    const prev2 = dayjs(currentMonth + '-01').subtract(2, 'month').format('YYYY-MM');
    const recentSet = new Set([currentMonth, prev1, prev2]);

    // 미래월: 현재월 이후 신청이 있는 월. 단 현재월이 오늘월 이상일 때만 노출(과거 탐색 중엔 숨김).
    const showFuture = currentMonth >= todayMonth;
    const futureMonths = showFuture
        ? realMonths.filter(m => m > currentMonth).sort((a, b) => b.localeCompare(a))  // 먼 미래가 위
        : [];
    const futureSet = new Set(futureMonths);

    // 현재월 + 직전 2개월 (헤더로 노출, 현재월만 펼침)
    const recentOrdered = [currentMonth, prev1, prev2].filter(m => monthGroups[m]);

    // 과거기록: 직전 2개월보다 이전 ~ 현재월 기준 12개월 이내. 'unknown' 포함.
    const cutoff = dayjs(currentMonth + '-01').subtract(12, 'month').format('YYYY-MM');
    const pastWithin = realMonths
        .filter(m => !recentSet.has(m) && !futureSet.has(m) && m < currentMonth && m >= cutoff)
        .sort((a, b) => b.localeCompare(a));
    if (monthGroups['unknown']) pastWithin.push('unknown');

    // 12개월 밖 과거 = admin(원장) 전용 '전체 기록 보기'
    const archived = realMonths
        .filter(m => m < cutoff && !recentSet.has(m) && !futureSet.has(m))
        .sort((a, b) => b.localeCompare(a));

    // 미래월은 대기(pending) 건이 있을 때만 펼침 — 처리 끝나면 자동으로 접힘
    const hasPending = (m) => monthGroups[m].some(e => ((e.req.final_manager_status) || 'pending') === 'pending');

    let html = futureMonths.map(m => buildMonthSection(m, monthGroups[m], hasPending(m))).join('');
    html += recentOrdered.map(m => buildMonthSection(m, monthGroups[m], hasPending(m))).join('');

    if (pastWithin.length > 0) {
        const oldSections = pastWithin.map(m => buildMonthSection(m, monthGroups[m], false)).join('');
        html += `
            <button onclick="window.toggleOldLeaveHistory()" id="leave-old-history-toggle" class="w-full text-center text-sm text-gray-600 hover:bg-gray-100 py-2 mb-2 border rounded-lg">
                과거기록 보기 (${pastWithin.length}개월) ▼
            </button>
            <div id="leave-old-history-container" style="display:none">
                ${oldSections}
            </div>`;
    }

    // 12개월 이전 기록 — admin(원장) 만 추가로 펼쳐볼 수 있음
    if (isAdmin && archived.length > 0) {
        const archivedSections = archived.map(m => buildMonthSection(m, monthGroups[m], false)).join('');
        html += `
            <button onclick="window.toggleArchivedLeaveHistory()" id="leave-archived-toggle" class="w-full text-center text-sm text-gray-500 hover:bg-gray-100 py-2 mb-2 border rounded-lg">
                전체 기록 보기 (12개월 이전 ${archived.length}개월) ▼
            </button>
            <div id="leave-archived-container" style="display:none">
                ${archivedSections}
            </div>`;
    }
    return html;
}

export function getLeaveListHTML() {
    const { leaveRequests, employees } = state.management;

    const employeeNameMap = employees.reduce((map, emp) => {
        // 알바(스케줄용 임시직원)는 항상 격리. 테스트 직원은 admin 외에 격리.
        // 퇴사자는 다음달 1일부터 격리 (isVisibleIn('leave_review') 가 처리)
        if (!isVisibleIn('leave_review', emp)) return map;

        const suffix = emp.resignation_date ? ' (퇴사)' : '';
        map[emp.id] = emp.name + suffix;
        return map;
    }, {});

    // 신청 내역 — 위 정책에 따라 이름 없는(=노출 대상 아님) 직원 신청은 제외
    const filteredRequests = leaveRequests.filter(req => employeeNameMap[req.employee_id]);

    let rows = '';
    if (filteredRequests.length === 0) {
        rows = `<tr ><td colspan="5" class="text-center text-gray-500 py-8">표시할 연차 신청 기록이 없습니다.</td></tr> `;
    } else {
        rows = filteredRequests.map(req => {
            const employeeName = employeeNameMap[req.employee_id] || '알 수 없음';

            // 최종 승인 상태
            const finalStatus = req.final_manager_status || 'pending';
            const finalText = {
                pending: '대기',
                approved: '승인',
                rejected: '반려'
            }[finalStatus] || '대기';
            const finalColor = {
                pending: 'text-yellow-600',
                approved: 'text-green-600',
                rejected: 'text-red-600'
            }[finalStatus] || 'text-yellow-600';

            // 매니저 승인 상태 (최종 승인이 완료된 경우 매니저 상태가 대기여도 생략/완료 처리된 것으로 표시)
            let middleStatus = req.middle_manager_status || 'pending';

            let middleText = '대기';
            let middleColor = 'text-yellow-600';

            // 1. DB 상태에 따른 기본 텍스트/색상 설정
            if (middleStatus === 'approved') {
                middleText = '승인';
                middleColor = 'text-green-600';
            } else if (middleStatus === 'rejected') {
                middleText = '반려';
                middleColor = 'text-red-600';
            } else if (middleStatus === 'skipped') {
                middleText = '생략';
                middleColor = 'text-gray-400 line-through';
            }

            // 2. UI 표시용 상태 오버라이드: 최종 처리가 끝났는데 매니저가 승인/반려 상태가 아니라면 '생략'으로 표시
            if (finalStatus !== 'pending' && middleStatus !== 'approved' && middleStatus !== 'rejected') {
                middleText = '생략';
                middleColor = 'text-gray-400 line-through';
                middleStatus = 'skipped';
            }

            // 버튼 표시 로직
            const currentUser = state.currentUser;
            let actions = '';

            if (finalStatus === 'rejected') {
                // 반려됨
                actions = `<span class="text-xs text-red-400" >반려됨</span> `;
            } else if (finalStatus === 'approved') {
                // 최종 승인 완료
                actions = `<span class="text-xs text-green-600" >승인완료</span> `;
            } else if (currentUser.role === 'admin') {
                // 관리자: 최종 승인/반려 버튼
                actions = `
        <button onclick = "window.handleFinalApproval(${req.id}, 'approved')" class="text-xs bg-green-600 text-white px-3 py-1 rounded hover:bg-green-700" > 승인</button >
            <button onclick="window.handleFinalApproval(${req.id}, 'rejected')" class="text-xs bg-red-600 text-white px-3 py-1 rounded hover:bg-red-700 ml-1">반려</button>
    `;
            } else if (currentUser.isManager) {
                // 매니저
                if (middleStatus === 'pending') {
                    // 매니저 승인 대기 중
                    actions = `
        <button onclick = "window.handleMiddleApproval(${req.id}, 'approved')" class="text-xs bg-blue-600 text-white px-3 py-1 rounded hover:bg-blue-700" > 승인</button >
            <button onclick="window.handleMiddleApproval(${req.id}, 'rejected')" class="text-xs bg-red-600 text-white px-3 py-1 rounded hover:bg-red-700 ml-1">반려</button>
    `;
                } else {
                    // 이미 매니저가 처리함 (최종 승인 대기)
                    actions = `<span class="text-xs text-gray-400" > 최종승인 대기</span> `;
                }
            } else {
                actions = `<span class="text-xs text-gray-400" > -</span> `;
            }

            const datesText = (req.dates || []).join(', ');
            const dateCount = req.dates?.length || 0;
            // 날짜 데이터 속성 추가 for 필터링
            return `<tr class="border-b hover:bg-gray-50 leave-row" data-status="${finalStatus}" data-employee-id="${req.employee_id}" data-dates='${JSON.stringify(req.dates || [])}' style="height:116px;">
            <td class="p-2 text-sm">${employeeName}</td>
            <td class="p-2 text-sm">${datesText}</td>
            <td class="p-2 text-sm text-center">${dateCount}일</td>
            <td class="p-2 text-sm text-center">
                <div class="text-xs">
                    <span class="inline-block w-12">매니저:</span>
                    <span class="${middleColor} font-semibold">${middleText}</span>
                </div>
                <div class="text-xs mt-1">
                    <span class="inline-block w-12">최종:</span>
                    <span class="${finalColor} font-semibold">${finalText}</span>
                </div>
            </td>
            <td class="p-2 text-center">${actions}</td>
        </tr>`;
        }).join('');
    }

    // 직원 목록 생성 (신청 기록이 있는 직원만)
    const employeeIds = [...new Set(filteredRequests.map(req => req.employee_id))];
    const employeeOptions = employeeIds.map(id => {
        const name = employeeNameMap[id] || '알 수 없음';
        const count = filteredRequests.filter(req => req.employee_id === id).length;
        return `<option value="${id}">${name} (${count}건)</option>`;
    }).join('');

    // 오늘 날짜 기준 해당 월
    const currentMonthVal = state.management.currentListMonth || dayjs().format('YYYY-MM');
    const isAdmin = state.currentUser?.role === 'admin';
    const totalPending = filteredRequests.filter(r => (r.final_manager_status || 'pending') === 'pending').length;
    const monthSections = buildLeaveMonthSectionsHTML(currentMonthVal);

    return `
        <h2 class="text-lg font-semibold mb-4">연차 신청 목록</h2>

        <div class="leave-list-wrapper">
            <!-- 좌측: 달력 영역 (lg grid 3fr 2fr 의 3fr) -->
            <div>
                <div class="flex flex-wrap gap-2 mb-2 items-center">
                    <div class="flex gap-2">
                        <button onclick="window.filterLeaveCalendar('all')" id="cal-filter-all" class="cal-filter-btn active px-3 py-1 text-sm rounded bg-blue-600 text-white">전체</button>
                        <button onclick="window.filterLeaveCalendar('pending')" id="cal-filter-pending" class="cal-filter-btn px-3 py-1 text-sm rounded bg-gray-200">대기중</button>
                        <button onclick="window.filterLeaveCalendar('approved')" id="cal-filter-approved" class="cal-filter-btn px-3 py-1 text-sm rounded bg-gray-200">승인됨</button>
                    </div>
                    <div class="flex gap-2 items-center ml-4">
                        <label class="text-sm font-semibold">직원:</label>
                        <select id="calendar-employee-filter" onchange="window.filterCalendarByEmployee(this.value)" class="text-sm border rounded px-2 py-1">
                            <option value="all">전체 직원</option>
                            ${employeeOptions}
                        </select>
                    </div>
                </div>
                <div id="leave-calendar-container"></div>
            </div>

            <!-- 우측: 신청 목록 영역 (월별 아코디언). min-w-0 으로 grid track 보존 (콘텐츠가 track 폭 강제 X) -->
            <div class="min-w-0">
                <div class="flex flex-wrap gap-2 mb-2 items-center justify-between">
                    <div class="flex gap-2">
                        <button onclick="window.filterLeaveList('all')" id="filter-all" class="filter-btn active px-3 py-1 text-sm rounded bg-blue-600 text-white">전체 보기</button>
                        <button onclick="window.filterLeaveList('pending')" id="filter-pending" class="filter-btn px-3 py-1 text-sm rounded bg-gray-200">대기중</button>
                        <button onclick="window.filterLeaveList('approved')" id="filter-approved" class="filter-btn px-3 py-1 text-sm rounded bg-gray-200">승인됨</button>
                        <button onclick="window.filterLeaveList('rejected')" id="filter-rejected" class="filter-btn px-3 py-1 text-sm rounded bg-gray-200">반려됨</button>
                        ${isAdmin ? `<button onclick="window.filterLeaveList('manager_approved')" id="filter-manager_approved" class="filter-btn px-3 py-1 text-sm rounded bg-gray-200">매니저승인✓ 최종대기</button>` : ''}
                    </div>
                    <div class="flex gap-2 items-center ml-4">
                        <label class="text-sm font-semibold ml-2">직원:</label>
                        <select id="employee-filter" onchange="window.filterByEmployee(this.value)" class="text-sm border rounded px-2 py-1">
                            <option value="all">전체 직원</option>
                            ${employeeOptions}
                        </select>
                    </div>
                </div>
                <div class="flex gap-2 mb-2 items-center">
                    <label class="text-sm font-semibold">정렬 기준:</label>
                    <button onclick="window.setLeaveListSort('date')" id="sort-date" class="sort-btn px-3 py-1 text-sm rounded ${(state.management.leaveListSort || 'date') === 'date' ? 'bg-blue-600 text-white' : 'bg-gray-200'}">휴가 날짜순</button>
                    <button onclick="window.setLeaveListSort('created')" id="sort-created" class="sort-btn px-3 py-1 text-sm rounded ${(state.management.leaveListSort || 'date') === 'created' ? 'bg-blue-600 text-white' : 'bg-gray-200'}">신청 시간순</button>
                </div>

                ${isAdmin ? `
                <div class="flex flex-wrap gap-2 mb-3 items-center bg-yellow-50 border border-yellow-200 p-2 rounded text-sm">
                    <span class="font-semibold mr-1">대기 ${totalPending}건:</span>
                    <button onclick="window.toggleAllLeaveSelection(true)" class="bg-gray-200 hover:bg-gray-300 px-3 py-1 rounded text-xs">전체선택</button>
                    <button onclick="window.toggleAllLeaveSelection(false)" class="bg-gray-200 hover:bg-gray-300 px-3 py-1 rounded text-xs">해제</button>
                    <button onclick="window.bulkApproveLeaves('selected')" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs">선택 승인</button>
                    <button onclick="window.bulkApproveLeaves('all')" class="bg-green-600 hover:bg-green-700 text-white px-3 py-1 rounded text-xs">전체 승인 (대기 ${totalPending}건)</button>
                </div>
                ` : ''}

                <div id="leave-month-sections">
                    ${monthSections}
                </div>
            </div>
        </div>
`;
}

// 목록 필터 상태
let currentListStatus = 'all';
let currentListEmployee = 'all';

// 월별 아코디언 토글
window.toggleMonthSection = function (month) {
    const section = document.querySelector(`.month-section[data-month="${month}"]`);
    if (!section) return;
    const content = section.querySelector('.month-content');
    const icon = section.querySelector('.month-toggle-icon');
    if (content.style.display === 'none') {
        content.style.display = 'block';
        icon.textContent = '▲';
    } else {
        content.style.display = 'none';
        icon.textContent = '▼';
    }
};

// 과거기록 (3개월 이전) 토글 — 펼침 시 모든 과거 월 섹션이 한꺼번에 보임 (각자 접힌 채)
window.toggleOldLeaveHistory = function () {
    const container = document.getElementById('leave-old-history-container');
    const btn = document.getElementById('leave-old-history-toggle');
    if (!container || !btn) return;
    const isHidden = container.style.display === 'none';
    container.style.display = isHidden ? 'block' : 'none';
    btn.innerHTML = btn.innerHTML.replace(isHidden ? '▼' : '▲', isHidden ? '▲' : '▼');
};

// 전체 기록 (12개월 이전) 토글 — admin(원장) 전용
window.toggleArchivedLeaveHistory = function () {
    const container = document.getElementById('leave-archived-container');
    const btn = document.getElementById('leave-archived-toggle');
    if (!container || !btn) return;
    const isHidden = container.style.display === 'none';
    container.style.display = isHidden ? 'block' : 'none';
    btn.innerHTML = btn.innerHTML.replace(isHidden ? '▼' : '▲', isHidden ? '▲' : '▼');
};

// 연차 신청 일괄 선택 토글 (admin)
window.toggleAllLeaveSelection = function (checked) {
    document.querySelectorAll('.leave-select-check').forEach(cb => { cb.checked = checked; });
};

// 일괄 최종 승인 helper (handleFinalApproval 의 confirm 우회 + finalizeApproval 공통 경로)
// finalizeApproval 가 매니저 staging 승인 소비 + 매니저='승인'/'생략' 도장을 일관 처리.
async function bulkApproveLeavesHelper(ids) {
    let success = 0, fail = 0, docFail = 0;
    for (const id of ids) {
        try {
            const r = await finalizeApproval(id);
            if (!r.ok) throw new Error(r.error);
            if (r.docWarn) docFail++;
            success++;
        } catch (e) {
            console.error('일괄 승인 실패:', id, e);
            fail++;
        }
    }
    return { success, fail, docFail };
}

// 연차 신청 일괄 승인 (admin) — scope: 'selected' | 'all'
window.bulkApproveLeaves = async function (scope) {
    if (state.currentUser?.role !== 'admin') {
        alert('관리자 권한이 없습니다.');
        return;
    }
    const checks = document.querySelectorAll('.leave-select-check');
    const ids = scope === 'all'
        ? Array.from(checks).map(cb => parseInt(cb.dataset.requestId, 10))
        : Array.from(checks).filter(cb => cb.checked).map(cb => parseInt(cb.dataset.requestId, 10));
    if (ids.length === 0) {
        alert(scope === 'selected' ? '선택된 신청이 없습니다.' : '대기 중인 신청이 없습니다.');
        return;
    }
    // 사유서가 걸린 건은 내용을 확인해야 하므로 일괄 승인에서 뺀다 — 한 건씩 [승인]으로 확인 후 승인.
    const needDoc = ids.filter(id => leaveDocInfo((state.management.leaveRequests || []).find(r => r.id === id)));
    const plainIds = ids.filter(id => !needDoc.includes(id));
    const docNote = needDoc.length > 0
        ? `\n\n※ 사유서 확인이 필요한 ${needDoc.length}건은 제외됩니다. 목록에서 한 건씩 [승인]을 눌러 확인 후 승인해 주세요.`
        : '';
    if (plainIds.length === 0) {
        alert('일괄 승인할 수 있는 신청이 없습니다.' + docNote);
        return;
    }
    if (!confirm(`${plainIds.length}건을 일괄 최종 승인합니다. 계속할까요?` + docNote)) return;
    const { success, fail, docFail } = await bulkApproveLeavesHelper(plainIds);
    alert(`승인 완료: ${success}건` + (fail > 0 ? ` / 실패: ${fail}건` : '')
        + (docFail > 0 ? `\n(그중 ${docFail}건은 걸려 있던 서류 승인에 실패 — 「서류 검토」에서 직접 승인 필요)` : ''));
    await refreshAfterLeaveDecision();
};

// 목록 필터
window.filterLeaveList = function (status) {
    currentListStatus = status;
    applyListFilters();

    const buttons = document.querySelectorAll('.filter-btn');
    buttons.forEach(btn => {
        btn.classList.remove('active', 'bg-blue-600', 'text-white');
        btn.classList.add('bg-gray-200');
    });

    const activeBtn = _(`#filter-${status}`);
    if (activeBtn) {
        activeBtn.classList.add('active', 'bg-blue-600', 'text-white');
        activeBtn.classList.remove('bg-gray-200');
    }
};

// 직원별 필터 (목록)
window.filterByEmployee = function (employeeId) {
    currentListEmployee = employeeId;
    applyListFilters();
};

// 연차 신청 마감일수 저장 (admin) — upsert + 재조회 검증 패턴
window.saveLeaveNoticeDays = async function () {
    if (state.currentUser?.role !== 'admin') { alert('관리자만 변경할 수 있습니다.'); return; }
    const input = document.getElementById('leave-notice-days-input');
    if (!input) return;
    const days = parseInt(input.value, 10);
    if (isNaN(days) || days < 0) { alert('0 이상의 숫자를 입력해주세요.'); return; }

    const prev = state.leaveNoticeDays;
    try {
        const { error } = await db.from('app_settings')
            .upsert({ key: 'leave_notice_days', value: days, updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (error) throw error;

        const { data: verify } = await db.from('app_settings')
            .select('value').eq('key', 'leave_notice_days').maybeSingle();
        if (!verify || Number(verify.value) !== days) throw new Error('저장 검증 실패');

        state.leaveNoticeDays = days;
        alert(`연차 신청 마감일수가 ${days}일로 저장되었습니다.`);
    } catch (err) {
        console.error('leave_notice_days 저장 실패:', err);
        state.leaveNoticeDays = prev;
        if (input) input.value = prev ?? 7;
        alert('저장에 실패했습니다: ' + err.message);
    }
};

// 마감일수 경과(임박) 신청 시 요구할 증빙 서류 서식 선택 UI.
// 서식은 [서류 관리] 탭의 document_templates 를 그대로 재사용한다 (새 서식이 필요하면 거기서 추가).
function getLeaveLateDocSettingHTML() {
    const templates = state.management.templates || [];
    const current = state.leaveLateDocType || '내원 확인서';
    // 설정된 서식이 삭제·개명된 경우에도 현재 값을 잃지 않도록 목록에 남겨둔다.
    const names = templates.map(t => t.template_name).filter(Boolean);
    if (current && !names.includes(current)) names.push(current);

    const options = names.map(n =>
        `<option value="${n}" ${n === current ? 'selected' : ''}>${n}</option>`
    ).join('');

    return `
        <div class="flex flex-wrap items-center gap-2 border-t border-gray-200 pt-2">
            <label class="font-semibold">외부 서류 기본 이름:</label>
            <select id="leave-late-doc-type" class="border rounded px-2 py-1">
                ${options || '<option value="">-- 등록된 서식 없음 --</option>'}
            </select>
            <button onclick="window.saveLeaveLateDocType()" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs">저장</button>
            <span class="text-gray-600">직원에게 이 서류 제출 요청이 자동 생성됩니다. <strong>증빙 파일 첨부는 항상 필수</strong>이며, 원장 승인 전까지 다음 연차 신청이 잠깁니다.</span>
        </div>
    `;
}

// 임박 신청 요구 서류 저장 (admin) — 마감일수와 동일한 upsert + 재조회 검증 패턴
window.saveLeaveLateDocType = async function () {
    if (state.currentUser?.role !== 'admin') { alert('관리자만 변경할 수 있습니다.'); return; }
    const select = document.getElementById('leave-late-doc-type');
    if (!select) return;
    const docType = (select.value || '').trim();
    if (!docType) { alert('요구할 서류 서식을 선택해주세요.'); return; }

    const prev = state.leaveLateDocType;
    try {
        const { error } = await db.from('app_settings')
            .upsert({ key: 'leave_late_document_type', value: docType, updated_at: new Date().toISOString() }, { onConflict: 'key' });
        if (error) throw error;

        const { data: verify } = await db.from('app_settings')
            .select('value').eq('key', 'leave_late_document_type').maybeSingle();
        if (!verify || verify.value !== docType) throw new Error('저장 검증 실패');

        state.leaveLateDocType = docType;
        alert(`외부 서류 기본 이름이 "${docType}" 로 저장되었습니다.`);
    } catch (err) {
        console.error('leave_late_document_type 저장 실패:', err);
        state.leaveLateDocType = prev;
        if (select) select.value = prev || '내원 확인서';
        alert('저장에 실패했습니다: ' + err.message);
    }
};

// 연차 목록 정렬 기준 토글 (휴가 날짜순 / 신청 시간순)
window.setLeaveListSort = function (mode) {
    state.management.leaveListSort = mode;

    // 월별 섹션 재빌드 (현재 표시 월 기준)
    const month = state.management.currentListMonth || dayjs().format('YYYY-MM');
    const container = document.getElementById('leave-month-sections');
    if (container) {
        container.innerHTML = buildLeaveMonthSectionsHTML(month);
        applyListFilters(); // 기존 상태/직원 필터 유지
    }

    // 토글 버튼 활성 표시 갱신
    document.querySelectorAll('.sort-btn').forEach(btn => {
        btn.classList.remove('bg-blue-600', 'text-white');
        btn.classList.add('bg-gray-200');
    });
    const activeBtn = document.getElementById(`sort-${mode}`);
    if (activeBtn) {
        activeBtn.classList.add('bg-blue-600', 'text-white');
        activeBtn.classList.remove('bg-gray-200');
    }
};

// 목록 필터 적용 (월별 아코디언 내 행 필터링)
function applyListFilters() {
    const rows = document.querySelectorAll('.leave-row');

    rows.forEach(row => {
        let statusMatch;
        if (currentListStatus === 'all') {
            statusMatch = true;
        } else if (currentListStatus === 'manager_approved') {
            // 매니저 승인 완료(실제 도장 또는 staging overlay) & 원장 최종 대기만
            statusMatch = row.dataset.middle === 'approved' && row.dataset.status === 'pending';
        } else {
            statusMatch = row.dataset.status === currentListStatus;
        }
        const employeeMatch = currentListEmployee === 'all' || row.dataset.employeeId === currentListEmployee;
        row.style.display = (statusMatch && employeeMatch) ? '' : 'none';
    });

    // 월 섹션 내 모든 행이 숨겨지면 섹션도 숨김
    document.querySelectorAll('.month-section').forEach(section => {
        const visibleRows = section.querySelectorAll('.leave-row:not([style*="display: none"])');
        section.style.display = visibleRows.length > 0 ? '' : 'none';
    });
}

// 달력 필터 상태
let currentCalendarFilter = 'all';
let currentCalendarEmployee = 'all';

window.filterLeaveCalendar = function (status) {
    currentCalendarFilter = status;

    const buttons = document.querySelectorAll('.cal-filter-btn');
    buttons.forEach(btn => {
        btn.classList.remove('active', 'bg-yellow-500', 'bg-green-500', 'bg-blue-600', 'text-white');
        btn.classList.add('bg-gray-200');
    });

    // ID 선택자 공백 제거 수정
    const activeBtn = _(`#cal-filter-${status}`);
    if (activeBtn) {
        if (status === 'pending') {
            activeBtn.classList.add('active', 'bg-yellow-500', 'text-white');
        } else if (status === 'approved') {
            activeBtn.classList.add('active', 'bg-green-500', 'text-white');
        } else if (status === 'rejected') {
            activeBtn.classList.add('active', 'bg-red-500', 'text-white');
        } else {
            activeBtn.classList.add('active', 'bg-blue-600', 'text-white');
        }
        activeBtn.classList.remove('bg-gray-200');
    }

    window.renderLeaveCalendar();
};

// 직원별 필터 (달력)
window.filterCalendarByEmployee = function (employeeId) {
    currentCalendarEmployee = employeeId;
    window.renderLeaveCalendar();
};

// 연차 신청 달력 렌더링
window.renderLeaveCalendar = function (containerSelector) {
    // 선택자가 전달되지 않으면 기본값 사용, 전달되면 해당 선택자 사용
    const targetSelector = containerSelector || '#leave-calendar-container';

    // 우선 지정된 선택자로 찾기
    let container = document.querySelector(targetSelector);

    // 찾지 못했고 선택자가 기본값인 경우, 현재 활성화된 포털 내에서 찾기 시도
    if (!container && !containerSelector) {
        const visibleContainer = document.querySelector('#employee-portal:not(.hidden) #leave-calendar-container') ||
            document.querySelector('#admin-portal:not(.hidden) #leave-calendar-container');
        if (visibleContainer) container = visibleContainer;
    }

    if (!container) {
        console.warn('Calendar container not found. Selector:', targetSelector);
        return;
    }

    const { leaveRequests, employees } = state.management;

    const employeeNameMap = employees.reduce((map, emp) => {
        // 알바(스케줄용 임시직원)는 항상 격리. 테스트 직원은 admin 외에 격리.
        // 퇴사자는 다음달 1일부터 격리 (isVisibleIn('leave_review') 가 처리)
        if (!isVisibleIn('leave_review', emp)) return map;
        const suffix = emp.resignation_date ? ' (퇴사)' : '';
        map[emp.id] = emp.name + suffix;
        return map;
    }, {});

    // 필터링 — 노출 대상이 아닌 직원의 신청은 events 자체를 만들지 않음
    let filteredRequests = [...leaveRequests].filter(req => employeeNameMap[req.employee_id]);

    if (currentCalendarFilter !== 'all') {
        filteredRequests = filteredRequests.filter(req => (req.final_manager_status || req.status) === currentCalendarFilter);
    }

    if (currentCalendarEmployee !== 'all') {
        filteredRequests = filteredRequests.filter(req => req.employee_id === parseInt(currentCalendarEmployee));
    }

    // FullCalendar 이벤트 생성
    const events = [];
    filteredRequests.forEach(req => {
        const employeeName = employeeNameMap[req.employee_id] || '알 수 없음';
        const st = req.final_manager_status || req.status;
        // 반려 건은 달력에서 제외 (이력은 우측 목록의 '반려됨' 필터에서 확인)
        if (st === 'rejected') return;
        // 색상은 style.css 의 .fc-leave-{pending|approved} 가 처리 (cream 톤)

        req.dates?.forEach(date => {
            events.push({
                title: employeeName,
                start: date,
                allDay: true,
                classNames: [`fc-leave-${st}`],
                extendedProps: {
                    requestId: req.id,
                    employeeId: req.employee_id,
                    employeeName: employeeName,
                    reason: req.reason,
                    createdAt: req.created_at,
                    status: st
                }
            });
        });
    });

    // 달력이 이미 있으면 제거
    container.innerHTML = '';
    const calendarEl = document.createElement('div');
    container.appendChild(calendarEl);

    if (typeof FullCalendar === 'undefined') {
        container.innerHTML = '<p class="text-red-600 text-center py-4">달력 라이브러리를 로드할 수 없습니다.</p>';
        return;
    }

    const calendar = new FullCalendar.Calendar(calendarEl, {
        initialView: 'dayGridMonth',
        headerToolbar: {
            left: 'today',
            center: 'prev title next',
            right: ''
        },
        locale: 'ko',
        events: events,
        eventClick: function (info) {
            const props = info.event.extendedProps;

            if (props.status === 'approved') {
                alert(`이미 승인된 연차입니다.\n\n직원: ${props.employeeName} \n날짜: ${info.event.start.toLocaleDateString('ko-KR')} `);
                return;
            }

            if (props.status === 'rejected') {
                alert(`반려된 연차입니다.\n\n직원: ${props.employeeName} \n날짜: ${info.event.start.toLocaleDateString('ko-KR')} `);
                return;
            }

            const message = `직원: ${props.employeeName}
날짜: ${info.event.start.toLocaleDateString('ko-KR')}
사유: ${props.reason || '없음'}
신청일: ${dayjs(props.createdAt).format('YYYY-MM-DD HH:mm')}

승인하시겠습니까 ? `;

            if (confirm(message)) {
                window.handleLeaveApproval(props.requestId, 'approved');
            }
        },
        height: '100%',     // 부모 (#leave-calendar-container) 높이를 그대로 따라감
        expandRows: true,   // 6주 row 를 부모 높이 안에서 균등 분배
        dayMaxEvents: false, // 셀 안 모든 이벤트 표시 (2열 레이아웃은 CSS .fc-daygrid-event-harness 에서 처리)
        datesSet: function (info) {
            // 달력의 현재 표시 월에 맞춰 목록 아코디언을 동기화
            // info.view.currentStart 는 현재 표시 월의 1일 (Date 객체)
            const cs = info.view.currentStart;
            const month = `${cs.getFullYear()}-${String(cs.getMonth() + 1).padStart(2, '0')}`;
            window.syncLeaveListMonth && window.syncLeaveListMonth(month);
        }
    });

    calendar.render();
};

// 달력의 현재 월에 맞춰 목록을 재빌드 — 정렬 (현재 월 + 직전 2개월 = recent, 그 외 = 과거 토글) 도 다시 적용.
// + 표시 월을 state.schedule.currentDate 에도 동기화하고 그 월의 schedules·holidays 를 재조회 →
//   대시보드 카드(근무일수·평균 직원수·평균 원장수·이달 연차) 가 표시 월 기준이 되도록 함.
window.syncLeaveListMonth = async function (month) {
    if (!month) return;
    state.management.currentListMonth = month;
    const container = document.getElementById('leave-month-sections');
    if (container) {
        container.innerHTML = buildLeaveMonthSectionsHTML(month);
        if (typeof applyListFilters === 'function') applyListFilters();
    }

    // 대시보드 카드를 표시 월 기준으로 갱신
    const monthStart = month + '-01';
    const monthEnd = (window.dayjs ? window.dayjs(monthStart).endOf('month').format('YYYY-MM-DD') : monthStart);
    const targetDate = monthStart;

    if (state.schedule) {
        state.schedule.currentDate = targetDate;
    }

    try {
        const [schedulesRes, holidaysRes] = await Promise.all([
            db.from('schedules').select('*').gte('date', monthStart).lte('date', monthEnd),
            db.from('company_holidays').select('date').gte('date', monthStart).lte('date', monthEnd)
        ]);
        if (!schedulesRes.error && state.schedule) {
            state.schedule.schedules = (schedulesRes.data || []).map(r => ({
                ...r,
                is_annual_leave: r.is_annual_leave ?? false
            }));
        }
        if (!holidaysRes.error && state.schedule) {
            state.schedule.companyHolidays = new Set((holidaysRes.data || []).map(h => h.date));
        }
    } catch (err) {
        console.error('대시보드용 월 데이터 재조회 실패:', err);
    }

    if (typeof window.refreshAdminSummary === 'function') {
        window.refreshAdminSummary();
    }
};


// 중간 승인 처리 (매니저)
window.handleMiddleApproval = async function (requestId, status) {
    const currentUser = state.currentUser;

    if (!currentUser.isManager) {
        alert('매니저 권한이 없습니다.');
        return;
    }

    let reason = null;
    if (status === 'rejected') {
        reason = prompt('반려 사유를 입력해주세요:');
        if (!reason) return;
    }

    const confirmed = confirm(status === 'approved' ? '중간 승인하시겠습니까?' : '반려하시겠습니까?');
    if (!confirmed) return;

    // 반려는 원장 결재 없이 매니저가 즉시 확정 (승인만 staging 큐 거침)
    if (status !== 'rejected' && shouldStage('leave_request_list')) {
        const original = state.management.leaveRequests.find(r => r.id === requestId) || null;
        const r = await stageChange('leave_approval', requestId, 'update',
            { decision: status, reason: reason || null }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        // 매니저 1차 승인은 leave_requests 를 직접 안 건드림(매니저=임시저장 원칙). 결재현황의 "매니저: 승인" 은
        // buildRow 가 pending_changes(leave_approval) overlay 로 읽어 표기 → 과거 승인분도 자동 반영, 원장 반려 시 자동 환원.
        await window.loadAndRenderManagement();
        return;
    }

    try {
        const updateData = {
            middle_manager_id: currentUser.id,
            middle_manager_status: status,
            middle_approved_at: new Date().toISOString()
        };

        // 반려 시 최종 상태도 반려로 변경
        if (status === 'rejected') {
            updateData.final_manager_status = 'rejected';
            updateData.status = 'rejected';
            if (reason) updateData.rejection_reason = reason;
        }

        const { error } = await db.from('leave_requests')
            .update(updateData)
            .eq('id', requestId);

        if (error) throw error;
        // 반려면 이 연차에 걸린 서류 요청도 정리 — 남겨 두면 직원의 다음 연차 신청이 막힌다.
        if (status === 'rejected') await settleLeaveDocs(requestId, 'rejected');

        alert(status === 'approved' ? '중간 승인이 완료되었습니다.' : '반려되었습니다.');
        await window.loadAndRenderManagement();

    } catch (error) {
        console.error('중간 승인 처리 오류:', error);
        alert('처리 중 오류가 발생했습니다: ' + error.message);
    }
};

// 연차 취소 요청 승인 (매니저 단독 또는 원장 — 즉시 확정, 원장 최종결재 불필요)
window.handleCancelApproval = async function (changeId) {
    const currentUser = state.currentUser;
    if (currentUser.role !== 'admin' && !currentUser.isManager) {
        alert('권한이 없습니다.');
        return;
    }
    if (!confirm('이 연차 취소 요청을 승인하시겠습니까?\n승인하면 해당 연차가 취소됩니다.')) return;
    try {
        const r = await approvePendingChange(changeId);
        if (!r.ok) throw new Error(r.error);
        alert(r.alreadyGone ? '이미 삭제된 연차라 알림만 정리했습니다.' : '취소 요청이 승인되었습니다.');
        await window.loadAndRenderManagement();
    } catch (e) {
        console.error('취소 승인 오류:', e);
        alert('처리 중 오류가 발생했습니다: ' + e.message);
    }
};

// 연차 취소 요청 반려 (매니저 단독 또는 원장)
window.handleCancelReject = async function (changeId) {
    const currentUser = state.currentUser;
    if (currentUser.role !== 'admin' && !currentUser.isManager) {
        alert('권한이 없습니다.');
        return;
    }
    const reason = prompt('취소 반려 사유를 입력해주세요 (선택):') ?? '';
    if (!confirm('이 취소 요청을 반려하시겠습니까?\n반려하면 연차는 그대로 유지됩니다.')) return;
    try {
        const r = await rejectPendingChange(changeId, reason || null);
        if (!r.ok) throw new Error(r.error);
        alert('취소 요청이 반려되었습니다.');
        await window.loadAndRenderManagement();
    } catch (e) {
        console.error('취소 반려 오류:', e);
        alert('처리 중 오류가 발생했습니다: ' + e.message);
    }
};

// 그 연차 건(원 신청 + 매달린 행)에 걸린 미해결 증빙 서류 — 목록 표시·승인 관문 공통.
// (판정 기준은 staging.js checkLeaveDocGate 와 같다. 여기 것은 화면 표시·안내용이고, 실제 차단은 그쪽이 한다.)
// 돌려주는 값: null(걸린 서류 없음) 또는 { name, reqs, docs, state }
//   state 'pending'   = 아직 안 낸 요청이 있음 → 연차 승인 불가
//   state 'submitted' = 모두 제출됨(검토 대기) → 내용을 확인해야 연차 승인 가능
function leaveDocInfo(req) {
    if (!req) return null;
    const rootId = req.parent_request_id || req.id;
    const groupIds = new Set([rootId, req.id]);
    (state.management.leaveRequests || []).forEach(r => { if (r.parent_request_id === rootId) groupIds.add(r.id); });
    const reqs = (state.management.documentRequests || []).filter(
        r => groupIds.has(r.leave_request_id) && (r.status === 'pending' || r.status === 'submitted')
    );
    if (reqs.length === 0) return null;
    const allDocs = state.management.submittedDocs || [];
    const docs = [];
    let missing = false;
    reqs.forEach(r => {
        const live = allDocs.filter(d => d.related_issue_id === r.id && d.status === 'submitted');
        const done = allDocs.some(d => d.related_issue_id === r.id && d.status === 'approved');
        if (live.length > 0) docs.push(...live);
        else if (!done) missing = true;
    });
    if (!missing && docs.length === 0) return null;   // 제출본이 이미 모두 승인됨
    return { name: reqs[0].type || '사유서', reqs, docs, state: missing ? 'pending' : 'submitted' };
}

// 연차 목록 한 줄에 붙는 서류 표시.
function leaveDocBadgeHTML(req) {
    const info = leaveDocInfo(req);
    if (!info) return '';
    if (info.state === 'submitted') {
        const viewBtn = info.docs[0]
            ? ` <button onclick="window.viewDocument(${info.docs[0].id})" class="underline text-blue-700 hover:text-blue-900">보기</button>`
            : '';
        return `<div class="text-[11px] text-blue-700 mt-0.5 whitespace-nowrap" title="[승인]을 누르면 ${info.name} 확인 창이 열립니다. 확인해야 연차가 승인됩니다.">📎 ${info.name} 제출됨 · 확인 후 승인${viewBtn}</div>`;
    }
    return `<div class="text-[11px] text-orange-600 mt-0.5 whitespace-nowrap" title="직원이 ${info.name}를 내야 연차를 승인할 수 있습니다">⚠ ${info.name} 미제출 · 승인 불가</div>`;
}

// 특정 신청에 걸린 매니저 1차 승인(staging) 행 — overlay/소비 판정 공통.
function getStagedApproval(requestId) {
    return (state.management.pendingApprovals || [])
        .find(p => p.entity_id === requestId && p.payload?.decision === 'approved') || null;
}

// 원장 최종 승인 1건 처리 공통 진입점.
// - 매니저 staging 승인이 있으면 그 경로(approvePendingChange)로 소비 → 매니저='승인'·최종='승인'
//   ·schedules 동기화 + pending_changes 행 소비(상단 배너 정리)가 한 번에.
// - 없으면 원장 단독 확정 → 매니저 단계 '생략'(skipped) 도장.
async function finalizeApproval(requestId) {
    const currentUser = state.currentUser;
    const stagedRow = getStagedApproval(requestId);
    if (stagedRow) {
        return await approvePendingChange(stagedRow.id);
    }
    // 사유서가 걸린 연차는 사유서를 확인·승인해야만 최종 승인된다(매니저 임시저장 경로는 applyLeaveApproval 이 같은 확인을 한다).
    // 사유서 승인이 먼저, 연차 확정이 나중 — 사유서 승인에 실패하면 연차는 승인되지 않는다.
    const gate = await passLeaveDocGate(requestId);
    if (!gate.ok) return { ok: false, error: gate.error };
    const { data: req } = await db.from('leave_requests')
        .select('middle_manager_status').eq('id', requestId).single();
    const updateData = {
        final_manager_id: currentUser.id,
        final_manager_status: 'approved',
        final_approved_at: new Date().toISOString(),
        status: 'approved'
    };
    if (req && req.middle_manager_status !== 'approved' && req.middle_manager_status !== 'rejected') {
        updateData.middle_manager_status = 'skipped';
    }
    const { error } = await db.from('leave_requests').update(updateData).eq('id', requestId);
    if (error) return { ok: false, error: error.message };
    await syncLeaveToSchedules(requestId);
    // 이 연차에 걸린 증빙 서류(임박 신청 사유서 등)도 같이 승인 — 서류 검토를 따로 또 하지 않게.
    // (매니저 임시저장 경로는 approvePendingChange → applyLeaveApproval 안에서 같은 처리를 한다.)
    const docRes = await settleLeaveDocs(requestId, 'approved');
    return { ok: true, docWarn: docRes.ok ? null : (docRes.error || '서류 처리 실패') };
}

// 연차 승인/반려 후 목록 + 상단 알람 배너 + 대시보드 "승인 대기" 카드 일괄 동기화.
async function refreshAfterLeaveDecision() {
    await window.loadAndRenderManagement?.();
    await window.refreshApprovalBanner?.();   // _pendingCache 재로드 + 배너/탭/콘텐츠 재렌더
    window.refreshAdminSummary?.();           // 대시보드 카드(승인 대기 건수)
}

// 최종 승인/반려 처리 (관리자)
window.handleFinalApproval = async function (requestId, status) {
    const currentUser = state.currentUser;

    if (currentUser.role !== 'admin') {
        alert('관리자 권한이 없습니다.');
        return;
    }

    // 매니저 승인 여부 (실제 도장 또는 staging overlay) — 생략 확인 메시지 분기용
    const reqObj = state.management.leaveRequests.find(r => r.id === requestId);
    const managerApproved = !!getStagedApproval(requestId) || reqObj?.middle_manager_status === 'approved';

    if (status === 'rejected') {
        const reason = prompt('반려 사유를 입력해주세요:');
        if (!reason) return;
        if (!confirm('반려하시겠습니까?')) return;
        try {
            const { error } = await db.from('leave_requests').update({
                final_manager_id: currentUser.id,
                final_manager_status: 'rejected',
                final_approved_at: new Date().toISOString(),
                status: 'rejected',
                rejection_reason: reason
            }).eq('id', requestId);
            if (error) throw error;
            // 매니저 임시저장 승인이 걸려 있으면 함께 소비 (배너 정리)
            const stagedRow = (state.management.pendingApprovals || [])
                .find(p => p.entity_id === requestId);
            if (stagedRow) await rejectPendingChange(stagedRow.id, reason);
            // 이 연차에 걸린 서류 요청도 정리 — 남겨 두면 직원의 다음 연차 신청이 막힌다.
            await settleLeaveDocs(requestId, 'rejected');
            alert('반려되었습니다.');
            await refreshAfterLeaveDecision();
        } catch (error) {
            console.error('최종 반려 처리 오류:', error);
            alert('처리 중 오류가 발생했습니다: ' + error.message);
        }
        return;
    }

    // status === 'approved'
    // 급연차 기간 연장으로 묶인 건들은 한 사건이므로 함께 확정한다(따로 승인하면 반쪽만 반영된다).
    const chain = leaveChainSiblings(requestId).filter(r => (r.final_manager_status || 'pending') === 'pending');
    const chainIds = chain.length > 1 ? chain.map(r => r.id) : [requestId];

    let confirmMsg = managerApproved
        ? '최종 승인하시겠습니까?'
        : '⚠️ 이 신청은 아직 매니저 승인 전입니다.\n매니저 승인을 생략하고 바로 최종 확정하시겠습니까?';
    if (chainIds.length > 1) {
        const allDates = chain.flatMap(r => r.dates || []).sort();
        confirmMsg = `이 건에는 같은 건으로 묶인 신청(기간 연장·함께 신청한 반차 등)이 있습니다.\n\n대상: ${allDates.join(', ')} (${chainIds.length}건)\n\n같은 건이므로 함께 승인합니다. 진행하시겠습니까?`;
    }
    const runApproval = async (withDocs) => {
        try {
            let docWarn = null;
            for (const id of chainIds) {
                const r = await finalizeApproval(id);
                if (!r.ok) throw new Error(r.error);
                if (r.docWarn) docWarn = r.docWarn;
            }
            // 서류 처리 실패는 settleLeaveDocs 가 따로 알린다 — 여기서는 성공했을 때만 덧붙인다.
            const docDone = (!docWarn && withDocs) ? '\n확인한 서류도 함께 승인했습니다.' : '';
            alert((chainIds.length > 1
                ? `묶인 신청 포함 ${chainIds.length}건을 함께 최종 승인했습니다.`
                : (managerApproved ? '최종 승인이 완료되었습니다.' : '매니저 승인을 생략하고 최종 확정했습니다.')) + docDone);
            await refreshAfterLeaveDecision();
        } catch (error) {
            console.error('최종 승인 처리 오류:', error);
            alert('처리 중 오류가 발생했습니다: ' + error.message);
        }
    };

    // 이 건에 걸린 증빙 서류(임박 신청 사유서 등) — 사유서를 확인·승인해야만 연차가 승인된다.
    // 화면에 떠 있던 목록이 아니라 DB 를 새로 읽어 판정한다(그 사이 제출·반려됐을 수 있다).
    const gate = await checkLeaveDocGate(requestId);
    if (gate.state === 'unsubmitted') {
        alert(gate.error);
        await refreshAfterLeaveDecision();
        return;
    }
    if (gate.state === 'submitted') {
        if (!gate.docIds || gate.docIds.length === 0) { alert(gate.error || '사유서 상태를 확인하지 못했습니다.'); return; }
        const docName = gate.name || '사유서';
        // 권한이 없으면(서류 확정 권한 없는 매니저 등) 여기서 끝.
        if (state.userRole !== 'admin' && shouldStage('document_review')) { alert(gate.error); return; }
        const docIds = gate.docIds;
        const { data: freshDocs, error: fdErr } = await db.from('submitted_documents').select('*').in('id', docIds);
        if (fdErr || !freshDocs || freshDocs.length !== docIds.length) {
            alert('사유서를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' + (fdErr ? `\n(${fdErr.message})` : ''));
            return;
        }
        const empName = reqObj?.employee_name || '';
        const allDates = (chainIds.length > 1 ? chain.flatMap(r => r.dates || []) : (reqObj?.dates || [])).slice().sort();
        const notes = [`${empName} · 연차 ${allDates.join(', ')}`];
        if (chainIds.length > 1) notes.push(`같은 건으로 묶인 신청 ${chainIds.length}건이 함께 승인됩니다.`);
        if (!managerApproved) notes.push('⚠️ 아직 매니저 승인 전입니다. 승인하면 매니저 승인을 생략하고 바로 최종 확정됩니다.');
        notes.push(`아래 ${docName} 내용을 확인한 뒤 [${docName} 승인 · 연차 최종 승인]을 누르면 ${docName}와 연차가 함께 승인됩니다.`);
        notes.push(`내용이 미흡하면 [${docName} 반려]를 누르세요. ${docName}만 반려되어 직원이 다시 내야 하고, 연차는 승인되지 않은 채 남습니다.`);
        await window.openLeaveDocsReview(freshDocs, {
            title: `${docName} 확인 — 연차 승인`,
            note: notes.join('\n'),
            rejectLabel: `${docName} 반려`,
            onReject: async () => { await window.rejectDocument(docIds[0]); },
            confirmLabel: `${docName} 승인 · 연차 최종 승인`,
            onConfirm: async () => {
                markLeaveDocsReviewed([...chainIds, requestId], docIds);
                await runApproval(true);
            }
        });
        return;
    }
    if (!confirm(confirmMsg)) return;
    await runApproval(false);
};

// 급연차 기간 연장 체인 — 원 신청 + 그에 매달린 연장분 전체(취소·반려 제외).
// 연장분의 parent_request_id 는 항상 체인의 뿌리를 가리킨다(2단 이상 그래프 없음).
function leaveChainSiblings(requestId) {
    const all = state.management.leaveRequests || [];
    const target = all.find(r => r.id === requestId);
    if (!target) return [];
    const rootId = target.parent_request_id || target.id;
    return all.filter(r =>
        (r.parent_request_id || r.id) === rootId &&
        r.status !== 'cancelled' && r.status !== 'rejected'
    );
}

// 연차 승인 → schedules 테이블 동기화
// 승인된 연차 날짜의 스케줄을 '근무' → '휴무'로 변경하거나 삭제
async function syncLeaveToSchedules(requestId) {
    try {
        const { data: req } = await db.from('leave_requests')
            .select('employee_id, dates')
            .eq('id', requestId)
            .single();

        if (!req || !req.dates || req.dates.length === 0) return;

        for (const date of req.dates) {
            // 해당 날짜에 근무 스케줄이 있으면 '휴무'로 변경
            const { data: existing } = await db.from('schedules')
                .select('id')
                .eq('employee_id', req.employee_id)
                .eq('date', date);

            if (existing && existing.length > 0) {
                await db.from('schedules')
                    .update({ status: '휴무' })
                    .eq('employee_id', req.employee_id)
                    .eq('date', date);
            }
        }
    } catch (e) {
        console.warn('schedules 동기화 실패 (비치명적):', e);
    }
}

// 달력 이벤트 클릭 즉시 승인 (legacy 호환). 매니저는 staging 으로.
window.handleLeaveApproval = async function (requestId, status) {
    if (shouldStage('leave_request_list')) {
        const original = state.management.leaveRequests.find(r => r.id === requestId) || null;
        const r = await stageChange('leave_approval', requestId, 'update',
            { decision: status, reason: null }, original);
        if (!r.ok) return alert('임시저장 실패: ' + r.error);
        notifyStaged();
        return;
    }

    try {
        if (status === 'approved') {
            // 사유서가 걸린 연차는 사유서를 확인·승인해야만 승인된다 — 달력에서는 확인 창이 없으므로 목록으로 안내.
            const gate = await passLeaveDocGate(requestId);
            if (!gate.ok) { alert(gate.error); return; }
        }
        const { error } = await db.from('leave_requests')
            .update({ status })
            .eq('id', requestId);

        if (error) throw error;

        // 승인 시 schedules 테이블 동기화
        if (status === 'approved') {
            await syncLeaveToSchedules(requestId);
        }
        // 걸린 증빙 서류도 같이 정리 (승인 → 서류 승인 / 반려 → 서류 요청 정리)
        if (status === 'approved' || status === 'rejected') {
            await settleLeaveDocs(requestId, status);
        }

        alert(status === 'approved' ? '승인되었습니다.' : '반려되었습니다.');
        await window.loadAndRenderManagement();

    } catch (error) {
        console.error('연차 처리 오류:', error);
        alert('처리 중 오류가 발생했습니다: ' + error.message);
    }
}

// =========================================================================================
// 대량 등록
// =========================================================================================

export async function handleBulkRegister() {
    const data = _('#bulk-employee-data').value.trim();
    const resultDiv = _('#bulk-register-result');
    const registerBtn = _('#submit-bulk-register-btn');
    if (!data) {
        resultDiv.textContent = '등록할 데이터를 입력해주세요.';
        return;
    }

    registerBtn.disabled = true;
    resultDiv.innerHTML = '등록 중...';

    const { departments } = state.management;
    const departmentNameToIdMap = new Map(departments.map(d => [d.name, d.id]));

    const lines = data.split('\n');
    const employeesToInsert = [];
    const errors = [];

    lines.forEach((line, index) => {
        const [name, entryDate, email, password, departmentName] = line.split('\t').map(s => s.trim());
        if (!name || !entryDate || !password || !departmentName) {
            errors.push(`- ${index + 1}번째 줄: 필수 항목(이름, 입사일, 비밀번호, 부서명)이 누락되었습니다.`);
            return;
        }

        const department_id = departmentNameToIdMap.get(departmentName);
        if (!department_id) {
            errors.push(`- ${index + 1}번째 줄(${name}): 존재하지 않는 부서명입니다. ('${departmentName}')`);
            return;
        }

        employeesToInsert.push({ name, entry_date: entryDate, email, password, department_id });
    });

    if (employeesToInsert.length > 0) {
        if (shouldStage('employee_management')) {
            let staged = 0;
            for (const emp of employeesToInsert) {
                const r = await stageChange('employee', null, 'create', emp, null);
                if (r.ok) staged++; else errors.push(`임시저장 실패 (${emp.name}): ${r.error}`);
            }
            const stageMsg = `총 ${lines.length}건 중 ${staged}건 임시저장 / ${errors.length}건 실패\n관리자 승인 후 반영됩니다.`;
            resultDiv.textContent = errors.length > 0 ? stageMsg + '\n\n실패 사유:\n' + errors.join('\n') : stageMsg;
            registerBtn.disabled = false;
            return;
        }

        const { error } = await db.from('employees').insert(employeesToInsert);
        if (error) {
            errors.push(`데이터베이스 저장 실패: ${error.message} `);
        }
    }

    let resultMessage = `총 ${lines.length}건 중 ${employeesToInsert.length}건 성공 / ${errors.length}건 실패\n\n`;
    if (errors.length > 0) {
        resultMessage += "실패 사유:\n" + errors.join('\n');
    }

    resultDiv.textContent = resultMessage;
    registerBtn.disabled = false;

    if (errors.length === 0) {
        alert('모든 직원이 성공적으로 등록되었습니다.');
        await window.loadAndRenderManagement();
    }
}
// =========================================================================================
// 연차 관리 HTML (새로운 탭) — 직원별 주기 네비게이션
// =========================================================================================

// 직원별 주기 오프셋 관리 {empId: offset}
const leaveMgmtOffsets = {};

window.changeLeaveMgmtEmpPeriod = function(empId, delta) {
    leaveMgmtOffsets[empId] = (leaveMgmtOffsets[empId] || 0) + delta;
    const rowEl = document.getElementById(`leave-mgmt-row-${empId}`);
    if (rowEl) {
        const emp = state.management.employees.find(e => e.id === empId);
        if (emp) rowEl.outerHTML = renderLeaveMgmtRow(emp);
    }
};

// 주기별 조정값 읽기 — 그 주기에 직접 입력한 값만. 없으면 0 (다른 주기 값 끌어오기·자동 이관 없음)
function getPeriodAdjustment(emp, periodStartStr, offset) {
    const entry = (emp.adjustments || {})[periodStartStr];
    return {
        adjustment: entry?.adjustment || 0,
        carried: entry?.carried || 0
    };
}

// =========================================================================================
// 매니저 임시저장(leave_management) — 사람이 읽을 수 있는 변경 diff
// payload: { table:'employees', data:{...} }, original_snapshot:{...} 비교
// =========================================================================================
function escLeave(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

export function formatLeaveChange(item) {
    const data = (item && item.payload && (item.payload.data || item.payload)) || {};
    const before = (item && item.original_snapshot) || {};
    const lines = [];
    const fmtRenewal = v => v ? String(v).slice(5) : '없음';      // 2000-MM-DD → MM-DD
    const sign = n => (n > 0 ? '+' : '') + (n ?? 0);

    if ('carried_over_leave' in data && data.carried_over_leave !== before.carried_over_leave)
        lines.push(`이월 연차: ${before.carried_over_leave ?? 0} → ${data.carried_over_leave}일`);
    if ('weekly_work_days' in data && data.weekly_work_days !== before.weekly_work_days)
        lines.push(`주 근무일: ${before.weekly_work_days ?? '-'} → ${data.weekly_work_days}일`);
    if ('leave_renewal_date' in data && data.leave_renewal_date !== before.leave_renewal_date)
        lines.push(`연차 갱신일: ${fmtRenewal(before.leave_renewal_date)} → ${fmtRenewal(data.leave_renewal_date)}`);

    if (data.adjustments && typeof data.adjustments === 'object') {
        const oldAdjs = before.adjustments || {};
        for (const period of Object.keys(data.adjustments)) {
            const nw = data.adjustments[period] || {};
            const od = oldAdjs[period] || {};
            const pLabel = dayjs(period).isValid() ? `${dayjs(period).format('YY.MM.DD')} 주기` : period;
            const parts = [];
            if ((nw.adjustment ?? 0) !== (od.adjustment ?? 0))
                parts.push(`조정 ${sign(od.adjustment ?? 0)} → ${sign(nw.adjustment ?? 0)}일`);
            if (nw.carried !== undefined && nw.carried !== od.carried)
                parts.push(`이월 ${od.carried ?? 0} → ${nw.carried}일`);
            const oldKeys = (od.details || []).map(d => JSON.stringify(d));
            const newKeys = (nw.details || []).map(d => JSON.stringify(d));
            const added = (nw.details || []).filter(d => !oldKeys.includes(JSON.stringify(d)));
            const removed = (od.details || []).filter(d => !newKeys.includes(JSON.stringify(d)));
            const detail = [];
            added.forEach(d => detail.push(`＋ ${d.reason || '-'} (${sign(d.amount)}일)`));
            removed.forEach(d => detail.push(`－ ${d.reason || '-'} (${sign(d.amount)}일)`));
            if (parts.length || detail.length)
                lines.push(`${pLabel} — ${parts.join(', ')}${detail.length ? '\n   ' + detail.join('\n   ') : ''}`);
        }
    }

    if (!lines.length) {
        const keys = Object.keys(data).filter(k => k !== 'adjustments' && k !== 'table');
        lines.push(keys.length ? `${keys.join(', ')} 변경` : '변경 내용 확인');
    }
    return lines;
}

// 직원 행 바로 아래에 끼우는 노란 검토 행 (관리자 전용)
function renderPendingReviewRows(empId, items, colspan) {
    if (!items || !items.length) return '';
    const empMap = {};
    state.management.employees.forEach(e => { empMap[e.id] = e.name; });
    return items.map(it => {
        const who = empMap[it.created_by] || `매니저 #${it.created_by}`;
        const time = dayjs(it.created_at).format('MM-DD HH:mm');
        const body = formatLeaveChange(it)
            .map(l => `<div class="whitespace-pre-wrap leading-relaxed">• ${escLeave(l)}</div>`).join('');
        return `<tr class="bg-yellow-50" data-pending-row="${it.id}">
            <td colspan="${colspan}" class="p-3 border-l-4 border-yellow-400">
                <div class="flex items-start justify-between gap-3">
                    <div class="text-xs text-gray-700">
                        <span class="font-semibold text-yellow-800">⏳ ${escLeave(who)} 제출</span>
                        <span class="text-gray-400 ml-2">${time}</span>
                        <div class="mt-1 text-sm text-gray-800">${body}</div>
                    </div>
                    <div class="whitespace-nowrap shrink-0">
                        <button onclick="window.approveLeaveChange(${it.id})" class="text-xs bg-green-600 text-white px-3 py-1.5 rounded hover:bg-green-700">✅ 승인</button>
                        <button onclick="window.rejectLeaveChange(${it.id})" class="text-xs bg-red-500 text-white px-3 py-1.5 rounded ml-1 hover:bg-red-600">❌ 반려</button>
                    </div>
                </div>
            </td>
        </tr>`;
    }).join('');
}

window.approveLeaveChange = async function (id) {
    if (!confirm('이 변경을 승인하여 실제 데이터에 반영하시겠습니까?')) return;
    const r = await approvePendingChange(id);
    if (!r.ok) { alert('승인 실패: ' + r.error); return; }
    await window.loadAndRenderManagement?.();
    window.refreshApprovalBanner?.();
};

window.rejectLeaveChange = async function (id) {
    const reason = prompt('반려 사유를 입력하세요:');
    if (!reason) return;
    const r = await rejectPendingChange(id, reason);
    if (!r.ok) { alert('반려 실패: ' + r.error); return; }
    await window.loadAndRenderManagement?.();
    window.refreshApprovalBanner?.();
};

export function getLeaveManagementHTML() {
    const { employees } = state.management;
    const validEmployees = employees.filter(emp => !emp.is_temp && !(emp.email && emp.email.startsWith('temp-')) && isVisibleIn('leave_review', emp));

    const headers = [
        { name: '이름', width: '8%' },
        { name: '연차기준일', width: '7%' },
        { name: '근무', width: '5%' },
        { name: '갱신일', width: '6%' },
        { name: '주기', width: '10%' },
        { name: '법정', width: '4%' },
        { name: '이월', width: '6%' },
        { name: '조정', width: '8%' },
        { name: '확정', width: '5%' },
        { name: '사용', width: '5%' },
        { name: '잔여', width: '5%' },
        { name: '', width: '10%' }
    ];
    const headerHtml = headers.map(h => `<th class="p-2 text-center text-xs font-semibold" style="width:${h.width};">${h.name}</th>`).join('');

    // 매니저가 임시저장한 연차 변경 — 관리자에게만 직원 행 아래 검토 행으로 노출
    const pendingByEmp = {};
    if (state.userRole === 'admin') {
        (state.management.pendingLeaveChanges || []).forEach(p => {
            if (p.entity_id != null) (pendingByEmp[p.entity_id] = pendingByEmp[p.entity_id] || []).push(p);
        });
    }
    const pendingCount = Object.values(pendingByEmp).reduce((n, arr) => n + arr.length, 0);

    const rows = validEmployees
        .map(emp => renderLeaveMgmtRow(emp) + renderPendingReviewRows(emp.id, pendingByEmp[emp.id], headers.length))
        .join('');

    return `
        <div class="mb-3">
            <h2 class="text-lg font-semibold">연차 관리</h2>
            <p class="text-sm text-gray-600 mt-1">직원별 ◀▶ 화살표로 주기를 전환하여 조정값을 입력하세요.</p>
            ${pendingCount ? `<p class="text-sm text-yellow-800 bg-yellow-50 border border-yellow-300 rounded px-3 py-2 mt-2">⏳ 매니저가 제출한 변경 <strong>${pendingCount}건</strong> — 해당 직원 행 아래에서 내용을 확인하고 승인·반려하세요.</p>` : ''}
        </div>
        <div class="mb-4 bg-gray-50 border border-gray-200 p-2 rounded text-sm space-y-2">
            <div class="flex flex-wrap items-center gap-2">
                <label class="font-semibold">연차 신청 마감일수:</label>
                <input type="number" id="leave-notice-days-input" min="0" value="${state.leaveNoticeDays ?? 7}" class="border rounded px-2 py-1 w-20 text-center">
                <span class="text-gray-600">일 전까지 신청 (이후 신청 시 아래 증빙 서류 제출 필요)</span>
                <button onclick="window.saveLeaveNoticeDays()" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1 rounded text-xs">저장</button>
            </div>
            ${getLeaveLateDocSettingHTML()}
        </div>
        <div class="overflow-x-auto">
            <table class="fixed-table whitespace-nowrap text-sm mb-6">
                <thead class="bg-gray-100"><tr>${headerHtml}</tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>

        <!-- 연차 정산 모달 -->
        <div id="settlement-modal" class="modal-overlay hidden">
            <div class="modal-content">
                <div class="flex justify-between items-center border-b pb-3 mb-4">
                    <h2 class="text-xl font-bold">연차 정산 및 갱신</h2>
                    <button id="close-settlement-modal-btn" class="text-3xl">&times;</button>
                </div>
                <div id="settlement-modal-body" class="space-y-4"></div>
            </div>
        </div>
    `;
}

// 주기 내 사용 일수 — 연차 현황 그리드와 같은 규칙:
// [TARGET_PERIOD] 강제 귀속 태그 반영(isLeaveInPeriod) + 반차 0.5일 합산
function countUsedLeaveDays(leaveRequests, empId, pStart, pEnd) {
    return (leaveRequests || [])
        .filter(r => r.employee_id === empId && r.status === 'approved')
        .reduce((sum, r) => {
            const w = (r.leave_type === 'am_half' || r.leave_type === 'pm_half') ? 0.5 : 1;
            return sum + (r.dates || []).filter(d => isLeaveInPeriod(r, d, pStart, pEnd)).length * w;
        }, 0);
}

function renderLeaveMgmtRow(emp) {
    const { leaveRequests } = state.management;
    const offset = leaveMgmtOffsets[emp.id] || 0;
    const isCurrentPeriod = offset === 0;

    // 주기 계산: getLeaveDetails에 위임 (주기 종료일 기준)
    const basePeriod = getLeaveDetails(emp);
    const targetRefDate = offset === 0 ? null : dayjs(basePeriod.periodEnd).add(offset, 'year').toDate();
    const leaveData = offset === 0 ? basePeriod : getLeaveDetails(emp, targetRefDate);

    const pStart = dayjs(leaveData.periodStart);
    const pEnd = dayjs(leaveData.periodEnd);
    const periodStartStr = pStart.format('YYYY-MM-DD');
    const periodLabel = `${pStart.format('YY.MM.DD')} ~`;

    // 주기별 조정값
    const periodAdj = getPeriodAdjustment(emp, periodStartStr, offset);
    const finalLeaves = leaveData.legal + periodAdj.adjustment + periodAdj.carried;

    // 사용량
    const used = countUsedLeaveDays(leaveRequests, emp.id, pStart, pEnd);

    // 다음 주기로 이월해 나간 일수는 잔여에서 제외 (그리드 '이월 소진'과 일관, 중복 표기 방지)
    const nextPeriodKey = pEnd.add(1, 'day').format('YYYY-MM-DD');
    let carriedOut = (emp.adjustments || {})[nextPeriodKey]?.carried || 0;
    if (carriedOut < 0) carriedOut = 0;
    carriedOut = Math.min(carriedOut, Math.max(0, finalLeaves - used));
    const remaining = finalLeaves - used - carriedOut;
    // 날짜·근무는 표기용(직원 관리 탭에서 관리). 연차기준일 = leave_base_date 우선
    const baseDateValue = (emp.leave_base_date || emp.entryDate || emp.entry_date) ? dayjs(emp.leave_base_date || emp.entryDate || emp.entry_date).format('YY.MM.DD') : '';
    const renewalDateValue = emp.leave_renewal_date ? dayjs(emp.leave_renewal_date).format('MM-DD') : '';
    const workDaysValue = emp.weekly_work_days || 5;

    return `<tr class="border-t" id="leave-mgmt-row-${emp.id}" data-period-start="${periodStartStr}">
        <td class="p-2 text-sm text-center font-semibold">${emp.name}</td>
        <td class="p-2 text-xs text-center" title="연차기준일(변환입사일)">${baseDateValue}</td>
        <td class="p-2 text-center"><span class="text-xs text-gray-500">주${workDaysValue}일</span></td>
        <td class="p-2 text-center"><span class="text-xs">${renewalDateValue || '-'}</span></td>
        <td class="p-2 text-center">
            <div class="flex items-center justify-center gap-1">
                <button onclick="window.changeLeaveMgmtEmpPeriod(${emp.id},-1)" class="text-gray-400 hover:text-gray-700 text-xs">◀</button>
                <span class="text-[10px] px-1 py-0.5 border rounded ${isCurrentPeriod ? 'bg-gray-100 text-gray-600' : 'bg-blue-50 text-blue-700 font-bold'}">${periodLabel}</span>
                <button onclick="window.changeLeaveMgmtEmpPeriod(${emp.id},1)" class="text-gray-400 hover:text-gray-700 text-xs">▶</button>
            </div>
        </td>
        <td class="p-2 text-sm text-center">${leaveData.legal}</td>
        <td class="p-2 text-center"><input type="number" id="leave-carried-${emp.id}" value="${periodAdj.carried}" step="0.5" class="table-input text-center text-xs w-14"></td>
        <td class="p-2 text-center">
            <div class="flex items-center justify-center gap-1">
                <span class="text-sm font-bold ${periodAdj.adjustment > 0 ? 'text-green-600' : periodAdj.adjustment < 0 ? 'text-red-600' : 'text-gray-500'}">${periodAdj.adjustment > 0 ? '+' : ''}${periodAdj.adjustment || 0}</span>
                <button onclick="window.openAdjustmentModal(${emp.id},'${periodStartStr}')" class="text-xs border rounded px-1 py-0.5 hover:bg-gray-100" title="조정 내역">📋</button>
            </div>
            <input type="hidden" id="leave-adj-${emp.id}" value="${periodAdj.adjustment}">
        </td>
        <td class="p-2 text-sm text-center font-bold">${finalLeaves}</td>
        <td class="p-2 text-sm text-center">${used}</td>
        <td class="p-2 text-sm text-center font-bold ${remaining < 0 ? 'text-red-600' : ''}">${remaining}</td>
        <td class="p-2 text-center">
            <button class="text-xs bg-blue-500 text-white px-2 py-1 rounded" onclick="handleUpdateLeave(${emp.id},'${periodStartStr}')">저장</button>
            ${isCurrentPeriod ? `<button class="text-xs bg-purple-500 text-white px-2 py-1 rounded ml-1" onclick="window.openSettlementModal(${emp.id})">정산</button>` : ''}
        </td>
    </tr>`;
}

// 정산 모달 열기
// 정산 모달 열기
window.openSettlementModal = function (empId) {
    const emp = state.management.employees.find(e => e.id === empId);
    if (!emp) return;

    // 현재 시점의 연차 정보
    const leaveData = getLeaveDetails(emp);
    const pStart = dayjs(leaveData.periodStart);
    const pEnd = dayjs(leaveData.periodEnd);

    // 현재 사용량 계산
    const currentUsed = countUsedLeaveDays(state.management.leaveRequests, emp.id, pStart, pEnd);

    const currentRemaining = leaveData.final - currentUsed;

    // -------------------------------------------------------------------------
    // [신규] 전년도(직전 주기) 정보 자동 계산
    // -------------------------------------------------------------------------
    // 기준일: 현재 주기 시작일의 하루 전 (예: 2025-01-01 시작이면 2024-12-31 기준)
    const prevRefDate = pStart.subtract(1, 'day');

    // 직전 주기 연차 상세 정보 (leave-utils.js가 referenceDate 지원 시)
    const prevLeaveData = getLeaveDetails(emp, prevRefDate.format('YYYY-MM-DD'));
    const prevPStart = dayjs(prevLeaveData.periodStart);
    const prevPEnd = dayjs(prevLeaveData.periodEnd);

    // 직전 주기 사용량 계산
    const prevUsed = countUsedLeaveDays(state.management.leaveRequests, emp.id, prevPStart, prevPEnd);

    // 직전 주기 잔여량 (이월 대상)
    let potentialCarryOver = prevLeaveData.final - prevUsed;
    if (potentialCarryOver < 0) potentialCarryOver = 0; // 음수 이월은 기본적으로 방지 (필요 시 수정)

    // 모달 렌더링
    const modalBody = _('#settlement-modal-body');

    modalBody.innerHTML = `
        <div class="mb-4">
             <div class="flex items-center justify-between mb-2">
                <span class="font-bold text-lg">${emp.name}님의 연차 정산</span>
             </div>
             
             <!-- 탭 선택 (라디오 버튼 스타일) -->
             <div class="flex bg-gray-100 p-1 rounded-lg mb-4">
                <label class="flex-1 text-center py-2 text-sm font-semibold rounded cursor-pointer bg-white shadow text-blue-600 transition-all" id="tab-label-prev">
                    <input type="radio" name="settlementMode" value="prev" class="hidden" checked onchange="toggleSettlementMode('prev')">
                    전년도 마감 (이월)
                </label>
                <label class="flex-1 text-center py-2 text-sm font-semibold rounded cursor-pointer text-gray-500 hover:bg-gray-50 transition-all" id="tab-label-curr">
                    <input type="radio" name="settlementMode" value="curr" class="hidden" onchange="toggleSettlementMode('curr')">
                    퇴사/중도 정산
                </label>
             </div>

             <!-- MODE 1: 전년도 마감 (직전 주기 이월) -->
             <div id="mode-prev-content" class="space-y-4">
                <div class="bg-purple-50 p-4 rounded border border-purple-100">
                    <h4 class="font-bold text-purple-700 mb-2">📅 직전 연차 주기</h4>
                    <p class="text-sm text-gray-700 mb-1">
                        기간: <strong>${prevPStart.format('YYYY.MM.DD')} ~ ${prevPEnd.format('YYYY.MM.DD')}</strong>
                    </p>
                     <div class="grid grid-cols-3 gap-2 text-center mt-3 bg-white p-2 rounded">
                        <div>
                            <span class="text-xs text-gray-500">총 발생</span><br>
                            <span class="font-bold">${prevLeaveData.final}</span>
                        </div>
                        <div>
                            <span class="text-xs text-gray-500">사용</span><br>
                            <span class="font-bold text-blue-600">${prevUsed}</span>
                        </div>
                        <div>
                            <span class="text-xs text-gray-500">잔여(자동계산)</span><br>
                            <span class="font-bold text-purple-600">${potentialCarryOver}</span>
                        </div>
                    </div>
                </div>

                <div>
                    <label class="block font-semibold mb-1 text-sm">이월할 연차 일수 (수정 가능)</label>
                    <p class="text-xs text-gray-500 mb-2">자동 계산된 잔여 연차가 입력되어 있습니다. 필요 시 수정하세요.</p>
                    <input type="number" id="carry-over-amount" value="${potentialCarryOver}" step="0.5" class="w-full border p-3 rounded text-lg font-bold text-center text-purple-700 bg-white">
                </div>
             </div>

             <!-- MODE 2: 현재 잔여 정산 (퇴사 등) -->
             <div id="mode-curr-content" class="space-y-4 hidden">
                 <div class="bg-gray-100 p-4 rounded">
                     <p>현재 잔여 연차: <span class="text-lg font-bold ${currentRemaining < 0 ? 'text-red-600' : 'text-blue-600'}">${currentRemaining}일</span></p>
                     <p class="text-xs text-gray-500 mt-1">이번 주기(${pStart.format('YYYY.MM.DD')}~) 기준</p>
                 </div>
                 
                 <div class="space-y-2">
                     <label class="flex items-center space-x-2 border p-3 rounded cursor-pointer hover:bg-gray-50">
                        <input type="radio" name="currAction" value="cash_out" checked>
                        <div>
                            <span class="font-bold text-green-600">수당 정산 (소멸)</span>
                            <p class="text-xs text-gray-500">남은 연차를 0으로 초기화합니다.</p>
                        </div>
                    </label>
                 </div>
             </div>
        </div>

        <form id="settlement-form">
            <input type="hidden" id="settlement-emp-id" value="${emp.id}">
            <div class="mb-4">
                <label class="block font-semibold mb-1">메모</label>
                <input type="text" id="settlement-memo" class="w-full border p-2 rounded" placeholder="예: 2024년도 이월 처리">
            </div>

            <div class="flex justify-end pt-4 mt-2 border-t space-x-2">
                <button type="button" class="px-4 py-2 bg-gray-300 rounded" onclick="window.closeSettlementModal()">취소</button>
                <button type="submit" class="px-4 py-2 bg-blue-600 text-white rounded font-bold">처리완료</button>
            </div>
        </form>
    `;

    // 탭 전환 함수 전역 등록 (간단하게)
    window.toggleSettlementMode = function (mode) {
        if (mode === 'prev') {
            show('#mode-prev-content');
            hide('#mode-curr-content');
            _('#tab-label-prev').classList.add('bg-white', 'shadow', 'text-blue-600');
            _('#tab-label-prev').classList.remove('text-gray-500');
            _('#tab-label-curr').classList.remove('bg-white', 'shadow', 'text-blue-600');
            _('#tab-label-curr').classList.add('text-gray-500');
        } else {
            hide('#mode-prev-content');
            show('#mode-curr-content');
            _('#tab-label-curr').classList.add('bg-white', 'shadow', 'text-blue-600');
            _('#tab-label-curr').classList.remove('text-gray-500');
            _('#tab-label-prev').classList.remove('bg-white', 'shadow', 'text-blue-600');
            _('#tab-label-prev').classList.add('text-gray-500');
        }
    };

    show('#settlement-modal');
    _('#settlement-form').onsubmit = window.handleSettlementSubmit;
};

// 정산 처리 로직 (수정됨)
window.handleSettlementSubmit = async function (e) {
    e.preventDefault();

    const empId = parseInt(_('#settlement-emp-id').value);
    const mode = document.querySelector('input[name="settlementMode"]:checked').value;
    const memo = _('#settlement-memo').value;
    const emp = state.management.employees.find(e => e.id === empId);

    try {
        if (mode === 'prev') {
            // [전년도 이월 처리]
            const addAmount = parseFloat(_('#carry-over-amount').value) || 0;
            const currentCarriedOver = emp.carried_over_leave || 0;
            const newCarriedOver = currentCarriedOver + addAmount;

            // 주기별(adjustments)이 정본 — 현재 주기 칸의 이월값도 함께 갱신
            // (안 하면 getLeaveDetails가 주기별 칸을 읽어 정산 이월이 화면에 반영 안 됨)
            const curKey = getLeaveDetails(emp).periodStart;
            const adjustments = { ...(emp.adjustments || {}) };
            adjustments[curKey] = { ...(adjustments[curKey] || {}), carried: newCarriedOver };
            const updateData = { carried_over_leave: newCarriedOver, adjustments };
            const original = { carried_over_leave: currentCarriedOver, adjustments: emp.adjustments || {} };

            if (shouldStage('leave_management')) {
                const r = await stageChange('leave_management', empId, 'update',
                    { table: 'employees', data: updateData }, original);
                if (!r.ok) return alert('임시저장 실패: ' + r.error);
                window.closeSettlementModal();
                notifyStaged();
                return;
            }

            const { error } = await db.from('employees')
                .update(updateData)
                .eq('id', empId);

            if (error) throw error;
            alert(`${emp.name}님에게 ${addAmount}일을 이월 처리했습니다.\n(총 이월 연차: ${newCarriedOver}일)`);

        } else {
            // [현재 잔여 정산 (퇴사/소멸)]
            // 지금은 수당 정산(소멸) 기능만 활성화 (이월은 위 'prev' 모드에서 처리하므로)
            // -> 소멸은 사실상 DB 데이터 변경이 없거나(기록만 남김), 
            //    또는 '조정(adjustment)'을 마이너스로 넣어서 잔여를 0으로 맞춤.
            //    여기서는 간단히 알림만 띄우고 종료하거나 로그를 남길 수 있음.
            //    사용자의 요청은 '이월'이 핵심이므로 간단히 처리.

            // *구현상 편의를 위해 여기서는 DB 업데이트 없이 알림만*
            alert('수당 정산 처리가 완료되었습니다. (급여 대장에 별도 기록해주세요)');
        }

        window.closeSettlementModal();
        await window.loadAndRenderManagement();

    } catch (err) {
        console.error(err);
        alert('처리 중 오류가 발생했습니다: ' + err.message);
    }
};

window.closeSettlementModal = function () {
    hide('#settlement-modal');
};

_('#close-settlement-modal-btn')?.addEventListener('click', window.closeSettlementModal);

// =========================================================================================
// 연차 조정 내역 모달
// =========================================================================================
window.openAdjustmentModal = function (empId, periodStartStr) {
    const emp = state.management.employees.find(e => e.id === empId);
    if (!emp) return;

    const adjs = emp.adjustments || {};
    const periodData = adjs[periodStartStr] || {};
    const details = periodData.details || [];
    const ADJ_MODAL_LABEL_LEN = 3; // 표시 입력칸 placeholder용 (사유 앞 N자)

    // 기존 모달 제거
    document.getElementById('adjustment-detail-modal')?.remove();

    const detailRows = details.map((d, i) => `
        <tr class="border-b">
            <td class="p-2 text-center text-sm font-bold ${d.amount > 0 ? 'text-green-600' : 'text-red-600'}">${d.amount > 0 ? '+' : ''}${d.amount}</td>
            <td class="p-2 text-sm">${d.reason || '-'}</td>
            <td class="p-2">${d.amount > 0
                ? `<input type="text" value="${(d.label || '').replace(/"/g, '&quot;')}" placeholder="${(d.reason || '').slice(0, ADJ_MODAL_LABEL_LEN)}" maxlength="12" onchange="window.updateAdjustmentLabel(${empId},'${periodStartStr}',${i},this.value)" class="table-input text-sm w-full text-center" style="min-width:54px;" title="연차 현황 칸에 표시할 글자 (길면 폰트 자동 축소, 여러 일수면 뒤에 번호 자동)">`
                : '<span class="text-xs text-gray-400">-</span>'}</td>
            <td class="p-2 text-xs text-gray-500">${d.date || '-'}</td>
            <td class="p-2 text-center"><button onclick="window.removeAdjustmentDetail(${empId},'${periodStartStr}',${i})" class="text-red-400 hover:text-red-600">×</button></td>
        </tr>
    `).join('');

    const total = details.reduce((sum, d) => sum + (d.amount || 0), 0);

    const html = `
    <div id="adjustment-detail-modal" class="modal-overlay">
        <div class="modal-content" style="max-width:450px;">
            <h3 class="text-lg font-bold mb-3">${emp.name} — 연차 조정 내역</h3>
            <table class="w-full text-sm mb-3">
                <thead class="bg-gray-100"><tr>
                    <th class="p-2 w-12">일수</th>
                    <th class="p-2 text-left">사유</th>
                    <th class="p-2 w-20">표시(칸)</th>
                    <th class="p-2 w-20">등록일</th>
                    <th class="p-2 w-10"></th>
                </tr></thead>
                <tbody id="adj-detail-tbody">${detailRows || '<tr><td colspan="5" class="p-3 text-center text-gray-400">내역 없음</td></tr>'}</tbody>
            </table>
            <div class="text-right text-sm font-bold mb-4">합계: <span class="${total > 0 ? 'text-green-600' : total < 0 ? 'text-red-600' : ''}">${total > 0 ? '+' : ''}${total}일</span></div>

            <div class="border-t pt-3">
                <div class="flex gap-2 items-end">
                    <div class="w-16">
                        <label class="text-xs text-gray-500">일수</label>
                        <input type="number" id="adj-new-amount" step="0.5" value="1" class="table-input text-center text-sm w-full">
                    </div>
                    <div class="flex-1">
                        <label class="text-xs text-gray-500">사유</label>
                        <input type="text" id="adj-new-reason" placeholder="포상, 추가근무 보존 등" class="table-input text-sm w-full">
                    </div>
                    <button onclick="window.addAdjustmentDetail(${empId},'${periodStartStr}')" class="text-xs bg-green-500 text-white px-3 py-2 rounded hover:bg-green-600">추가</button>
                </div>
            </div>

            <div class="flex justify-end mt-4">
                <button onclick="document.getElementById('adjustment-detail-modal').remove()" class="px-4 py-2 border rounded hover:bg-gray-100">닫기</button>
            </div>
        </div>
    </div>`;

    document.body.insertAdjacentHTML('beforeend', html);
    const overlay = document.getElementById('adjustment-detail-modal');
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
};

window.addAdjustmentDetail = async function (empId, periodStartStr) {
    const amount = parseFloat(document.getElementById('adj-new-amount').value);
    const reason = document.getElementById('adj-new-reason').value.trim();
    if (!amount || !reason) { alert('일수와 사유를 입력해주세요.'); return; }

    const emp = state.management.employees.find(e => e.id === empId);
    if (!emp) return;

    const adjustments = { ...(emp.adjustments || {}) };
    const periodData = { ...(adjustments[periodStartStr] || {}) };
    const details = [...(periodData.details || [])];

    details.push({ amount, reason, date: dayjs().format('YYYY-MM-DD') });
    const total = details.reduce((sum, d) => sum + (d.amount || 0), 0);

    periodData.details = details;
    periodData.adjustment = total;
    adjustments[periodStartStr] = periodData;

    const updateData = { adjustments };
    // 현재 주기면 leave_adjustment도 업데이트
    const leaveMgmtOffset = window.leaveMgmtOffsets?.[empId] || 0;
    if (leaveMgmtOffset === 0) updateData.leave_adjustment = total;

    if (shouldStage('leave_management')) {
        const original = { adjustments: emp.adjustments || {}, leave_adjustment: emp.leave_adjustment };
        const r = await stageChange('leave_management', empId, 'update',
            { table: 'employees', data: updateData }, original);
        if (!r.ok) { alert('임시저장 실패: ' + r.error); return; }
        document.getElementById('adjustment-detail-modal')?.remove();
        notifyStaged();
        return;
    }

    const { error } = await db.from('employees').update(updateData).eq('id', empId);
    if (error) { alert('저장 실패: ' + error.message); return; }

    // state 업데이트
    emp.adjustments = adjustments;
    if (leaveMgmtOffset === 0) emp.leave_adjustment = total;

    // hidden input 업데이트
    const hiddenInput = document.getElementById(`leave-adj-${empId}`);
    if (hiddenInput) hiddenInput.value = total;

    // 모달 새로고침
    document.getElementById('adjustment-detail-modal')?.remove();
    window.openAdjustmentModal(empId, periodStartStr);
    // 연차 관리 목록 갱신
    await window.loadAndRenderManagement();
};

// 조정 상세의 '표시(칸)' 라벨만 수정 — 연차 현황 그리드 조정 칸에 보일 글자. 일수/사유는 그대로.
window.updateAdjustmentLabel = async function (empId, periodStartStr, index, value) {
    const emp = state.management.employees.find(e => e.id === empId);
    if (!emp) return;

    const adjustments = { ...(emp.adjustments || {}) };
    const periodData = { ...(adjustments[periodStartStr] || {}) };
    const details = [...(periodData.details || [])];
    if (!details[index]) return;

    details[index] = { ...details[index], label: (value || '').trim() };
    periodData.details = details;
    adjustments[periodStartStr] = periodData;
    const updateData = { adjustments }; // 라벨만 변경 — leave_adjustment(합계)는 불변

    if (shouldStage('leave_management')) {
        const original = { adjustments: emp.adjustments || {}, leave_adjustment: emp.leave_adjustment };
        const r = await stageChange('leave_management', empId, 'update',
            { table: 'employees', data: updateData }, original);
        if (!r.ok) { alert('임시저장 실패: ' + r.error); return; }
        emp.adjustments = adjustments;
        notifyStaged();
        return;
    }

    const { error } = await db.from('employees').update(updateData).eq('id', empId);
    if (error) { alert('표시 저장 실패: ' + error.message); return; }

    emp.adjustments = adjustments;
    // 연차 현황 그리드에 즉시 반영
    if (window.loadAndRenderManagement) await window.loadAndRenderManagement();
};

window.removeAdjustmentDetail = async function (empId, periodStartStr, index) {
    const emp = state.management.employees.find(e => e.id === empId);
    if (!emp) return;

    const adjustments = { ...(emp.adjustments || {}) };
    const periodData = { ...(adjustments[periodStartStr] || {}) };
    const details = [...(periodData.details || [])];

    if (index < 0 || index >= details.length) return;
    const removed = details.splice(index, 1)[0];
    if (!confirm(`"${removed.reason}" (${removed.amount > 0 ? '+' : ''}${removed.amount}일) 항목을 삭제하시겠습니까?`)) return;

    const total = details.reduce((sum, d) => sum + (d.amount || 0), 0);
    periodData.details = details;
    periodData.adjustment = total;
    adjustments[periodStartStr] = periodData;

    const updateData = { adjustments };
    const leaveMgmtOffset = window.leaveMgmtOffsets?.[empId] || 0;
    if (leaveMgmtOffset === 0) updateData.leave_adjustment = total;

    if (shouldStage('leave_management')) {
        const original = { adjustments: emp.adjustments || {}, leave_adjustment: emp.leave_adjustment };
        const r = await stageChange('leave_management', empId, 'update',
            { table: 'employees', data: updateData }, original);
        if (!r.ok) { alert('임시저장 실패: ' + r.error); return; }
        document.getElementById('adjustment-detail-modal')?.remove();
        notifyStaged();
        return;
    }

    const { error } = await db.from('employees').update(updateData).eq('id', empId);
    if (error) { alert('삭제 실패: ' + error.message); return; }

    emp.adjustments = adjustments;
    if (leaveMgmtOffset === 0) emp.leave_adjustment = total;

    document.getElementById('adjustment-detail-modal')?.remove();
    window.openAdjustmentModal(empId, periodStartStr);
    await window.loadAndRenderManagement();
};

// =========================================================================================
// 연차 현황 기능
// =========================================================================================
window.handleUpdateLeave = async function (id, periodStartStr) {
    const carried_over_leave = parseFloat(_(`#leave-carried-${id}`).value) || 0;

    const emp = state.management.employees.find(e => e.id === id);
    if (!emp) { alert('직원을 찾을 수 없습니다.'); return; }

    // 조정(adjustment)·내역(details)은 '조정 내역' 모달이 정본 — 행 저장은 이월(carried)만 갱신, 나머지는 보존.
    // (옛 버그: 행 저장이 화면 표시값을 그대로 그 주기에 도장 찍어 '유령 조정'을 만들고 내역을 지웠음)
    const adjustments = { ...(emp.adjustments || {}) };
    const prevEntry = adjustments[periodStartStr] || {};
    adjustments[periodStartStr] = { ...prevEntry, carried: carried_over_leave };

    let updateData = { adjustments };

    // 갱신일·근무일은 직원 관리 탭에서 관리(여기선 표기용) — 행 저장은 이월(carried)만 미러
    const empOffset = leaveMgmtOffsets[id] || 0;
    if (empOffset === 0) {
        updateData.carried_over_leave = carried_over_leave;
    }

    if (shouldStage('leave_management')) {
        const original = {
            adjustments: emp.adjustments || {},
            leave_adjustment: emp.leave_adjustment,
            carried_over_leave: emp.carried_over_leave,
            leave_renewal_date: emp.leave_renewal_date,
            weekly_work_days: emp.weekly_work_days
        };
        const r = await stageChange('leave_management', id, 'update',
            { table: 'employees', data: updateData }, original);
        if (!r.ok) { alert('임시저장 실패: ' + r.error); return; }
        notifyStaged();
        return;
    }

    let { data, error } = await db.from('employees').update(updateData).eq('id', id).select();


    if (error) {
        alert('연차 정보 업데이트 실패: ' + error.message);
    } else {
        if (!error && data && data[0]) {
            // state 업데이트 (adjustments 반영)
            const empIdx = state.management.employees.findIndex(e => e.id === id);
            if (empIdx >= 0) {
                state.management.employees[empIdx] = { ...state.management.employees[empIdx], ...data[0], entryDate: data[0].entryDate || data[0].entry_date };
            }
            alert('저장되었습니다.');
            // 해당 행만 새로고침
            const rowEl = document.getElementById(`leave-mgmt-row-${id}`);
            const emp = state.management.employees.find(e => e.id === id);
            if (rowEl && emp) rowEl.outerHTML = renderLeaveMgmtRow(emp);
        }
    }
};
// =========================================================================================
// 연차 현황 기능
// =========================================================================================

window.periodOffsets = window.periodOffsets || {};

export function changeLeavePeriod(employeeId, delta) {
    if (!window.periodOffsets[employeeId]) window.periodOffsets[employeeId] = 0;
    window.periodOffsets[employeeId] += delta;
    window.loadAndRenderManagement();
}
// 전역 사용을 위해 window에 할당
window.changeLeavePeriod = changeLeavePeriod;

// 파트타임 '근무일 공휴일 = 유급 연차' 자동등록 식별 태그 (reason 에 포함)
export const AUTO_HOLIDAY_LEAVE_TAG = '[자동] 공휴일 유급 연차';

// 파트타임(주<5) 직원의 '근무일 공휴일'을 신청서 없이 유급 연차로 자동 정합(생성/제거).
// - admin 세션에서만 실행. 멱등 — 차이 있을 때만 write. 변경 있으면 true 반환(호출부가 leave_requests 재조회).
// - 일반 주5(이고은 등)·류효경(weeks/대체)은 getPartTimeHolidayLeaveDates 가 [] 반환 → 건드리지 않음.
// - 본인이 직접 신청한 연차가 그 날짜를 이미 덮으면 자동등록 안 함(이중 차감 방지).
// - 공휴일/근무규칙이 바뀌어 더는 대상 아닌 자동행은 제거(stale 차감 방지).
export async function reconcileHolidayLeaves() {
    if (state.userRole !== 'admin') return false;
    const employees = state.management.employees || [];
    const partTimers = employees.filter(e => (e.weekly_work_days || 5) < 5 && !e.is_temp
        && !(e.email && e.email.startsWith('temp-')));
    if (!partTimers.length) return false;

    const ids = partTimers.map(e => e.id);
    const [holRes, leaveRes] = await Promise.all([
        db.from('company_holidays').select('date'),
        db.from('leave_requests').select('id, employee_id, dates, reason, status').in('employee_id', ids)
    ]);
    if (holRes.error || leaveRes.error) {
        console.warn('[holiday-leave] 정합 로드 실패:', holRes.error || leaveRes.error);
        return false;
    }
    const holidayDates = (holRes.data || []).map(h => h.date);
    const allLeaves = leaveRes.data || [];

    let changed = false;
    for (const emp of partTimers) {
        const shouldHave = new Set(getPartTimeHolidayLeaveDates(emp, holidayDates));
        const empLeaves = allLeaves.filter(l => l.employee_id === emp.id);
        const manualCovered = new Set();   // 비-자동(본인 신청·수동) 연차가 덮은 날짜
        const autoRows = [];               // 자동 등록 행 {id, date}
        empLeaves.forEach(l => {
            const isAuto = (l.reason || '').includes(AUTO_HOLIDAY_LEAVE_TAG);
            const st = l.status || '';
            (l.dates || []).forEach(d => {
                if (isAuto) autoRows.push({ id: l.id, date: d });
                else if (st !== 'rejected' && st !== 'cancelled') manualCovered.add(d);
            });
        });
        const autoDates = new Set(autoRows.map(a => a.date));

        // 생성: 대상인데 (수동 미적용 & 자동 미존재)
        for (const d of shouldHave) {
            if (manualCovered.has(d) || autoDates.has(d)) continue;
            const { error } = await db.from('leave_requests').insert({
                employee_id: emp.id,
                employee_name: emp.name,
                dates: [d],
                leave_type: 'full',
                status: 'approved',
                middle_manager_status: 'approved',
                final_manager_status: 'approved',
                reason: `${AUTO_HOLIDAY_LEAVE_TAG} (신청서 없음)`
            });
            if (!error) changed = true;
            else console.warn('[holiday-leave] 생성 실패', emp.name, d, error.message);
        }
        // 제거: 자동행인데 더는 대상 아님(공휴일/근무규칙 변경) 또는 수동 연차가 덮음(이중 차감)
        for (const a of autoRows) {
            if (!shouldHave.has(a.date) || manualCovered.has(a.date)) {
                const { error } = await db.from('leave_requests').delete().eq('id', a.id);
                if (!error) changed = true;
            }
        }
    }
    return changed;
}

export function getLeaveStatusHTML() {
    window.periodOffsets = window.periodOffsets || {};
    const { employees, leaveRequests } = state.management;

    // 임시 직원 + 퇴사자 필터링 (퇴사자는 다음달 1일부터 격리 — isVisibleIn('leave_review') 가 처리. 연차 목록과 통일)
    const validEmployees = employees.filter(emp =>
        !emp.is_temp && !(emp.email && emp.email.startsWith('temp-')) && isVisibleIn('leave_review', emp));

    // 각 직원의 연차 데이터 수집
    const employeeLeaveData = validEmployees.map(emp => {
        const offset = window.periodOffsets[emp.id] || 0;

        // 현재 주기(offset=0) 기준 계산
        const baseCurrentDetails = getLeaveDetails(emp);

        // offset 만큼 이동한 기준일(simDate) 생성
        const simDate = dayjs(baseCurrentDetails.periodEnd).add(offset, 'year').toDate();

        // 타겟 주기 계산 (offset !== 0 인 과거/미래 주기는 수동 이월분을 미반영하여 순수 발생량만 계측)
        const targetEmp = { ...emp, carried_over_leave: offset === 0 ? emp.carried_over_leave : 0 };
        const leaveDetails = (offset === 0) ? baseCurrentDetails : getLeaveDetails(targetEmp, simDate);

        const pStart = dayjs(leaveDetails.periodStart);
        const pEnd = dayjs(leaveDetails.periodEnd);

        // adjustments JSONB에서 해당 주기의 조정값 반영
        const periodKey = pStart.format('YYYY-MM-DD');
        const periodAdjs = (emp.adjustments || {})[periodKey];
        if (periodAdjs && offset !== 0) {
            leaveDetails.adjustment = periodAdjs.adjustment || 0;
            leaveDetails.carriedOverCnt = periodAdjs.carried || 0;
            leaveDetails.final = leaveDetails.legal + leaveDetails.adjustment + leaveDetails.carriedOverCnt;
        }

        // --- 작년도(타겟 주기의 직전 주기) 연차 당겨쓰기(초과분) 산출 ---
        const lastYearStart = pStart.subtract(1, 'year');
        const lastYearEnd = pEnd.subtract(1, 'year');

        // 직전 주기 기준 할당량 계산
        const lastYearRawDetails = getLeaveDetails({ ...emp, carried_over_leave: 0 }, lastYearEnd.toDate());
        // 직전 주기의 adjustments도 반영
        const lastYearKey = lastYearStart.format('YYYY-MM-DD');
        const lastYearAdjs = (emp.adjustments || {})[lastYearKey];
        if (lastYearAdjs) {
            lastYearRawDetails.adjustment = lastYearAdjs.adjustment || 0;
            lastYearRawDetails.carriedOverCnt = lastYearAdjs.carried || 0;
            lastYearRawDetails.final = lastYearRawDetails.legal + lastYearRawDetails.adjustment + lastYearRawDetails.carriedOverCnt;
        }
        const lastYearDetails = lastYearRawDetails;

        // 작년도 사용량 계산 (날짜 정보 포함)
        const lastYearRequests = leaveRequests
            .filter(req => req.employee_id === emp.id && req.status === 'approved');

        let lastYearDates = [];
        lastYearRequests.forEach(req => {
            (req.dates || []).forEach(dateStr => {
                if (isLeaveInPeriod(req, dateStr, lastYearStart, lastYearEnd)) {
                    lastYearDates.push({
                        date: dateStr,
                        type: (req.reason && req.reason.includes('수동')) ? 'manual' : 'formal',
                        requestId: req.id,
                        leaveType: req.leave_type || 'full', // 반차(0.5일) 식별 — 당겨쓰기 분도 0.5로 집계
                        isBorrowedFromPast: true // 식별 플래그
                    });
                }
            });
        });

        // 시간순 정렬
        lastYearDates.sort((a, b) => new Date(a.date) - new Date(b.date));

        // 작년 할당량(final)을 초과한 날짜들만 추출 = 당겨쓰기한 실제 날짜들
        // 초과분 판정은 '일수 누적'(반차=0.5)으로. 개수(.length)로 비교하면 반차쌍이 있을 때
        // 마지막 1건이 가짜로 다음 주기에 새던 버그 → 일수 가중 누적으로 교체.
        let borrowedPastDates = [];
        {
            let acc = 0;
            for (const d of lastYearDates) {
                const w = (d.leaveType === 'am_half' || d.leaveType === 'pm_half') ? 0.5 : 1;
                if (acc + w > lastYearDetails.final + 1e-9) borrowedPastDates.push(d);
                else acc += w;
            }
        }
        // ----------------------------------------------------------------

        const usedRequests = leaveRequests
            .filter(req => req.employee_id === emp.id && req.status === 'approved');

        // 사용한 날짜들을 모두 수집하여 평탄화 및 정렬 (올해분)
        let currentDates = usedRequests
            .flatMap(req => {
                return (req.dates || [])
                    .filter(dateStr => isLeaveInPeriod(req, dateStr, pStart, pEnd))
                    .map(date => ({
                        date: date,
                        type: (req.reason && req.reason.includes('수동')) ? 'manual' : 'formal',
                        requestId: req.id,
                        leaveType: req.leave_type || 'full'
                    }));
            })
            .sort((a, b) => new Date(a.date) - new Date(b.date));

        // 올해 사용한 날짜 배열의 맨 앞에, 작년 당겨쓰기 날짜들을 그대로 삽입
        let usedDates = [...borrowedPastDates, ...currentDates];
        // 반차는 0.5일로 계산
        const usedDays = usedDates.reduce((sum, d) => sum + (d.leaveType === 'am_half' || d.leaveType === 'pm_half' ? 0.5 : 1), 0);

        // 수동 이월값(마이너스)이 있다면 무시하고 최소 0으로 방어 (자동 추출하므로 충돌 방지)
        let actualCarriedOverCnt = leaveDetails.carriedOverCnt;
        if (actualCarriedOverCnt < 0) {
            actualCarriedOverCnt = 0;
        }

        // 최종 한도는 수동 이월된 걸 제외한 원래 한도 + 양수 이월분
        const finalSansManual = leaveDetails.final - leaveDetails.carriedOverCnt;
        const newFinalLeaves = finalSansManual + actualCarriedOverCnt;

        // 다음 주기로 이월해 나간 일수 = 다음 주기의 이월(IN) 값. 이 주기 그리드에선 '이월 소진'으로 표기, 잔여에서 제외
        const nextKey = pEnd.add(1, 'day').format('YYYY-MM-DD');
        let carriedOutCnt = (emp.adjustments || {})[nextKey]?.carried || 0;
        if (carriedOutCnt < 0) carriedOutCnt = 0;
        carriedOutCnt = Math.min(carriedOutCnt, Math.max(0, newFinalLeaves - usedDays));

        const remainingDays = newFinalLeaves - usedDays - carriedOutCnt;
        const usagePercent = newFinalLeaves > 0 ? Math.round((usedDays / newFinalLeaves) * 100) : 0;

        return {
            ...emp,
            leaveDetails: {
                ...leaveDetails,
                carriedOverCnt: actualCarriedOverCnt,
                final: newFinalLeaves                // 재계산된 최종 연차 한도
            },
            usedDays,
            remainingDays,
            usagePercent,
            carriedOutCnt,
            usedDates,
            periodOffset: offset, // 렌더링을 위한 오프셋 기록
            periodStart: pStart,
            periodEnd: pEnd
        };
    });

    // 부서별 필터링을 위한 부서 목록
    const departments = [...new Set(validEmployees.map(e => e.dept || e.departments?.name).filter(Boolean))];

    // 신청서 없이 공휴일로 자동 등록된 유급 연차 알림 (파트타임 근무일 공휴일 → 자동 차감)
    const nameById = {};
    validEmployees.forEach(e => { nameById[e.id] = e.name; });
    const autoByName = {};
    (leaveRequests || []).forEach(r => {
        if (!nameById[r.employee_id]) return;
        if (!(r.reason || '').includes(AUTO_HOLIDAY_LEAVE_TAG)) return;
        if ((r.status || '') === 'cancelled' || (r.status || '') === 'rejected') return;
        (r.dates || []).forEach(d => {
            const nm = nameById[r.employee_id];
            (autoByName[nm] = autoByName[nm] || []).push(d);
        });
    });
    const autoEntries = Object.entries(autoByName);
    const autoCount = autoEntries.reduce((s, [, ds]) => s + ds.length, 0);
    const autoHolidayBannerHTML = autoCount === 0 ? '' : `
        <div class="mb-4 bg-yellow-50 border border-yellow-300 rounded-lg p-3 text-sm">
            <div class="font-bold text-yellow-800">ℹ️ 신청서 없이 공휴일로 자동 등록된 유급 연차 (${autoCount}건)</div>
            <div class="mt-1 text-yellow-700">파트타임 직원의 <b>근무일에 공휴일이 겹쳐</b> 자동으로 유급 연차 차감되었습니다 (직원 신청서 없음):
                ${autoEntries.map(([nm, ds]) =>
                    `<span class="inline-block mr-2 mt-1"><b>${nm}</b> ${ds.sort().map(d => dayjs(d).format('M/D')).join('·')}</span>`
                ).join('')}
            </div>
        </div>`;

    return `
        <style>
            .leave-grid-container {
                display: flex;
                flex-wrap: wrap;
                gap: 4px;
            }
            .leave-box {
                flex: 0 0 42px; /* 크기 고정 */
                width: 42px;
                height: 32px;
                border: 1px solid #e5e7eb;
                border-radius: 4px;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
                background-color: #ffffff;
                color: #9ca3af; /* 기본 연한 회색 (번호) */
            }
            .leave-box.used {
                background-color: #dbeafe; /* 기본(정식) 연차 배경색 (파랑) */
                border-color: #93c5fd;
                color: #1e40af;
                font-weight: bold;
            }
            .leave-box.used.manual {
                background-color: #f3e8ff; /* 수동 등록 배경색 (보라) */
                border-color: #d8b4fe;
                color: #6b21a8;
            }
            .leave-box:hover {
                transform: translateY(-1px);
                box-shadow: 0 1px 2px rgba(0,0,0,0.1);
            }
            
            /* 이월 연차 스타일 (보라) */
            .leave-box.type-carried {
                border-color: #d8b4fe;
                color: #a855f7; /* text-purple-500 */
                background-color: #faf5ff; /* bg-purple-50 */
            }
            .leave-box.type-carried.used {
                background-color: #d8b4fe;
                color: #6b21a8;
            }

            /* 이월 소진: 다음 주기로 이월되어 이 주기에선 소진된 칸 (회색 + 대각선 빗금) */
            .leave-box.type-carried-out {
                border-color: #d1d5db;
                color: #6b7280;
                font-size: 9px;
                font-weight: bold;
                background: repeating-linear-gradient(45deg, #f3f4f6, #f3f4f6 3px, #e5e7eb 3px, #e5e7eb 6px);
            }

            /* 일반 연차 스타일 (파랑) */
            .leave-box.type-regular {
                border-color: #93c5fd; /* blue-300 */
                color: #3b82f6; /* blue-500 */
                background-color: #eff6ff; /* blue-50 */
            }
            .leave-box.type-regular.used {
                background-color: #93c5fd;
                color: #1e40af;
            }

            /* 조정 연차 스타일 (초록) */
            .leave-box.type-adjustment {
                border-color: #86efac; /* green-300 */
                color: #16a34a; /* green-600 */
                background-color: #f0fdf4; /* green-50 */
            }
            .leave-box.type-adjustment.used {
                background-color: #86efac;
                color: #14532d;
            }

            /* 당겨쓰기/초과 연차 스타일 (빨강) */
            .leave-box.type-borrowed {
                border-color: #fca5a5; /* red-300 */
                color: #ef4444; /* red-500 */
                background-color: #fef2f2; /* red-50 */
                font-weight: bold;
            }
            .leave-box.type-borrowed.used {
                background-color: #fca5a5;
                color: #991b1b;
            }

            /* 수동 등록 표시 (빗금 등) - 여기선 간단히 테두리로 구분 */
            .leave-box.manual-entry {
                position: relative;
            }
            .leave-box.manual-entry::after {
                content: '';
                position: absolute;
                top: 2px; right: 2px;
                width: 4px; height: 4px;
                border-radius: 50%;
                background-color: #eab308;
            }
            .leave-box.half-day {
                font-size: 7px !important;
                background: repeating-linear-gradient(
                    45deg,
                    transparent,
                    transparent 2px,
                    rgba(184, 134, 11, 0.08) 2px,
                    rgba(184, 134, 11, 0.08) 4px
                ) !important;
                border-style: dashed !important;
            }
            /* 반차 대각선 카드: 오전=좌상 삼각형, 오후=우하 삼각형. 날짜는 각 삼각형에 작게 */
            .leave-box.split {
                position: relative;
                padding: 0;
                overflow: hidden;
                background-color: #ffffff;
            }
            .leave-box.split .half-am,
            .leave-box.split .half-pm {
                position: absolute;
                font-size: 8px;
                line-height: 1;
                font-weight: bold;
                color: #1f2937;
                z-index: 1;
                white-space: nowrap;
                cursor: pointer;
            }
            .leave-box.split .half-am { top: 2px; left: 3px; }
            .leave-box.split .half-pm { bottom: 2px; right: 3px; }
            .leave-box.split .empty-half { color: #d1d5db; font-weight: normal; cursor: default; }
            /* 사용 칸 '몇 번째' 번호 (좌상단 작게). 반차 카드는 좌하단(오전 날짜와 겹침 방지) */
            .leave-box.used { position: relative; }
            .leave-box .slot-num {
                position: absolute; top: 0; left: 2px;
                font-size: 7px; line-height: 1.2; font-weight: 700;
                color: rgba(31,41,55,0.5); z-index: 2; pointer-events: none;
            }
            .leave-box.split .slot-num { top: auto; bottom: 1px; left: 2px; }
        </style>
    <div class="leave-status-container">
        <div class="flex justify-between items-center mb-4">
            <h2 class="text-2xl font-bold">연차 현황</h2>
            <div class="flex gap-2">
                <select id="dept-filter" class="border rounded px-3 py-2">
                    <option value="">전체 부서</option>
                    ${departments.map(dept => `<option value="${dept}">${dept}</option>`).join('')}
                </select>
                <select id="sort-filter" class="border rounded px-3 py-2">
                    <option value="name">이름순</option>
                    <option value="remaining-asc">잔여 적은 순</option>
                    <option value="remaining-desc">잔여 많은 순</option>
                    <option value="usage-desc">사용률 높은 순</option>
                </select>
            </div>
        </div>

        ${autoHolidayBannerHTML}

        <div class="leave-status-table-wrapper overflow-x-auto">
            <table class="leave-status-table min-w-full text-sm border">
                <thead class="bg-gray-100">
                    <tr>
                        <th class="p-2 w-20 text-center">이름</th>
                        <th class="p-2 w-28 text-center">부서</th>
                        <th class="p-2 w-24 text-center" title="연차기준일(변환입사일)">연차기준일</th>
                        <th class="p-2 w-16 text-center">확정</th>
                        <th class="p-2 w-16 text-center">사용</th>
                        <th class="p-2 w-16 text-center">잔여</th>
                        <th class="p-2 w-28 text-center" title="연차 갱신일 / 주기 이동">연차갱신일</th>
                        <th class="p-2 text-left pl-4">
                            <div class="flex items-center gap-4">
                                <span>연차 사용 현황</span>
                                <div class="flex gap-2 text-xs font-normal">
                                    <span class="flex items-center gap-1"><span class="w-3 h-3 bg-purple-200 border border-purple-400 rounded"></span>이월</span>
                                    <span class="flex items-center gap-1"><span class="w-3 h-3 bg-blue-200 border border-blue-400 rounded"></span>금년</span>
                                    <span class="flex items-center gap-1"><span class="w-3 h-3 border rounded" style="background-color:#f0fdf4;border-color:#86efac;"></span>조정(포상/보존)</span>
                                    <span class="flex items-center gap-1"><span class="w-3 h-3 bg-red-200 border border-red-400 rounded"></span>올해 초과(당겨쓰기)</span>
                                </div>
                            </div>
                        </th>
                    </tr>
                </thead>
                <tbody id="leave-status-tbody">
                    ${employeeLeaveData.map(emp => getLeaveStatusRow(emp)).join('')}
                </tbody>
            </table>
        </div>
    </div>
`;
}



function getLeaveStatusRow(emp) {
    const deptName = emp.dept || emp.departments?.name || '-';

    // 그리드 생성 로직
    // 확정 연차 개수 (이월/조정 등이 적용된 실제 잔여 한도)
    const finalLeaves = emp.leaveDetails.final;
    const carriedCnt = emp.leaveDetails.carriedOverCnt || 0; // 이월된 개수
    const adjustmentCnt = Math.max(0, emp.leaveDetails.adjustment || 0); // 조정 추가분 (양수만)
    const legalCnt = emp.leaveDetails.legal || 0; // 법정 연차

    // 사용 엔트리 = 반차도 각각 한 칸. 오전반차 2번을 "1일 연차" 한 칸으로 합치지 않는다.
    // (숫자 사용량 usedDays 는 반차 0.5 합산이지만, 그리드는 점유한 날짜 수만큼 칸을 그린다)
    const usedEntries = emp.usedDates || [];

    const isCurrentPeriod = emp.periodOffset === 0;
    const periodLabel = `${emp.periodStart.format('YY.MM.DD')} ~`;
    const labelColor = isCurrentPeriod ? 'bg-gray-100 text-gray-600 border-gray-200' : 'bg-blue-100 text-blue-700 font-bold border-blue-200';

    // 연차갱신일(주기 이동) 네비 — 연차 사용 현황과 별도 칸으로 분리
    const navHTML = `
        <div class="flex items-center justify-center gap-1">
            <button onclick="window.changeLeavePeriod('${emp.id}', -1)" class="p-1 text-gray-400 hover:text-blue-600 focus:outline-none transition-colors" title="이전 주기">◀</button>
            <div class="text-[10px] px-1 text-center border rounded py-1 whitespace-nowrap ${labelColor}" title="연차 갱신일 / 주기">${periodLabel}</div>
            <button onclick="window.changeLeavePeriod('${emp.id}', 1)" class="p-1 text-gray-400 hover:text-blue-600 focus:outline-none transition-colors" title="다음 주기">▶</button>
        </div>`;

    let gridHTML = `<div class="leave-grid-container">`;

    // 연차 소진 순서: 이월 -> 법정 -> 조정 -> 당겨쓰기. 소진 위치 판정은 '일수 누적'(반차=0.5)으로.
    const regularEnd = carriedCnt + legalCnt; // 이월 + 법정 끝나는 지점
    const adjustEnd = regularEnd + adjustmentCnt; // 조정 끝나는 지점
    const bucketFor = (dayPos) => {
        if (dayPos < carriedCnt) return 'carried';
        if (dayPos < regularEnd) return 'regular';
        if (dayPos < adjustEnd) return 'adjustment';
        if (dayPos < finalLeaves) return 'regular'; // 음수 조정 등 잔여 구간
        return 'borrowed'; // 한도 초과 = 당겨쓰기
    };

    // 1) 사용 칸 구성
    //    - 종일 연차 = 꽉 찬 카드 1개 (날짜 중앙)
    //    - 반차 = 한 카드를 대각선으로 나눠 오전(좌상)·오후(우하)를 합쳐 표기. 각 반차 날짜를 작게 따로.
    //    - 오전+오후 짝이 다 차면 1일 완성(양쪽 채움), 한쪽만 있으면 반쪽만 채운 '미완성' 카드.
    const fillColorOf = { carried: '#d8b4fe', regular: '#93c5fd', adjustment: '#86efac', borrowed: '#fca5a5' };
    const byDate = (a, b) => new Date(a.date || a) - new Date(b.date || b);

    const borrowedPast = usedEntries.filter(u => u.isBorrowedFromPast);
    const current = usedEntries.filter(u => !u.isBorrowedFromPast);
    const fullsCur = current.filter(u => (u.leaveType || 'full') === 'full').sort(byDate);
    const amsCur = current.filter(u => u.leaveType === 'am_half').sort(byDate);
    const pmsCur = current.filter(u => u.leaveType === 'pm_half').sort(byDate);

    // 카드 목록: 당겨쓰기 작년분(개별) 먼저, 그 다음 올해분(날짜순)
    const cards = [];
    borrowedPast.forEach(u => {
        const lt = u.leaveType || 'full';
        if (lt === 'am_half') cards.push({ kind: 'pair', am: u, pm: null, dayVal: 0.5, sortDate: u.date });
        else if (lt === 'pm_half') cards.push({ kind: 'pair', am: null, pm: u, dayVal: 0.5, sortDate: u.date });
        else cards.push({ kind: 'full', full: u, dayVal: 1, sortDate: u.date });
    });
    const curCards = [];
    fullsCur.forEach(f => curCards.push({ kind: 'full', full: f, dayVal: 1, sortDate: f.date }));
    const pairN = Math.max(amsCur.length, pmsCur.length);
    for (let k = 0; k < pairN; k++) {
        const am = amsCur[k] || null, pm = pmsCur[k] || null;
        curCards.push({ kind: 'pair', am, pm, dayVal: (am ? 0.5 : 0) + (pm ? 0.5 : 0), sortDate: (am ? am.date : pm.date) });
    }
    curCards.sort((a, b) => new Date(a.sortDate) - new Date(b.sortDate));
    cards.push(...curCards);

    // 조정(추가연차) 매핑: 해당 주기 details(양수)를 일수만큼 펼쳐 칸 순서대로 슬롯 생성
    // 슬롯 = { base(칸 표시 글자), reason(전체 사유=툴팁), num(그룹 내 번호, 그룹이 2일↑일 때만) }
    const ADJ_LABEL_LEN = 3; // label 미설정 시 사유 앞 N자만 자동 표시
    const truncAdj = (s) => (s && s.length > ADJ_LABEL_LEN) ? s.slice(0, ADJ_LABEL_LEN) : (s || '');
    const adjPeriodKey = (emp.periodStart && emp.periodStart.format) ? emp.periodStart.format('YYYY-MM-DD') : '';
    const adjDetails = ((emp.adjustments || {})[adjPeriodKey] || {}).details || [];
    const adjSlots = [];
    adjDetails.forEach(d => {
        const amt = d.amount || 0;
        if (amt > 0) {
            const slots = Math.max(1, Math.ceil(amt - 1e-9));
            const reason = String(d.reason || '').trim();
            const base = (d.label && String(d.label).trim()) ? String(d.label).trim() : truncAdj(reason);
            for (let s = 0; s < slots; s++) adjSlots.push({ base, reason, num: slots > 1 ? (s + 1) : 0 });
        }
    });
    let adjBoxIdx = 0; // 조정 칸(사용+미사용) 렌더 순서 카운터

    let cumDays = 0; // 소진한 '일수' (반차 0.5 합산)
    cards.forEach(card => {
        const boxType = bucketFor(cumDays);
        // 사용 칸에도 '몇 번째 연차'인지 번호 (미사용 칸 번호 체계와 동일: 이N/조N/초N/N)
        const slotPos = Math.floor(cumDays + 1e-9);
        const adjSlot = boxType === 'adjustment' ? (adjSlots[adjBoxIdx++] || null) : null;
        const adjReason = adjSlot ? adjSlot.reason : '';
        // 조정 사용 칸은 '조N' 대신 실제 라벨(포상/대체 등)으로 — 초과(초N)와 혼동 방지
        const slotLabel = boxType === 'carried' ? '이' + (slotPos + 1)
            : boxType === 'adjustment' ? ((adjSlot && adjSlot.base) ? (adjSlot.base + (adjSlot.num ? adjSlot.num : '')) : '조' + (slotPos - regularEnd + 1))
            : boxType === 'borrowed' ? '초' + (slotPos - finalLeaves + 1)
            : String(slotPos + 1);
        if (card.kind === 'full') {
            const u = card.full;
            let boxClass = `leave-box type-${boxType} used`;
            if (u.type === 'manual') boxClass += ' manual-entry';
            const typeTitle = boxType === 'borrowed' ? '당겨쓰기(초과)' : '연차사용';
            const titleText = `${typeTitle}: ${u.date}${adjReason ? ' · ' + adjReason : ''}`;
            const dataAttrs = `data-request-id="${u.requestId || ''}" data-type="${u.type || 'formal'}" title="${titleText}"`;
            gridHTML += `<div class="${boxClass}" ${dataAttrs}><span class="slot-num">${slotLabel}</span>${dayjs(u.date).format('M.D')}</div>`;
        } else {
            const am = card.am, pm = card.pm;
            const amFill = am ? fillColorOf[boxType] : '#ffffff';
            const pmFill = pm ? fillColorOf[boxType] : '#ffffff';
            const bg = `linear-gradient(to bottom right, ${amFill} 0 calc(50% - 0.4px), #9ca3af calc(50% - 0.4px) calc(50% + 0.4px), ${pmFill} calc(50% + 0.4px) 100%)`;
            const manual = (am && am.type === 'manual') || (pm && pm.type === 'manual');
            const amSpan = am
                ? `<span class="half-am" data-request-id="${am.requestId || ''}" data-type="${am.type || 'formal'}" title="오전반차: ${am.date}">${dayjs(am.date).format('M.D')}</span>`
                : `<span class="half-am empty-half" title="오전반차 미사용">·</span>`;
            const pmSpan = pm
                ? `<span class="half-pm" data-request-id="${pm.requestId || ''}" data-type="${pm.type || 'formal'}" title="오후반차: ${pm.date}">${dayjs(pm.date).format('M.D')}</span>`
                : `<span class="half-pm empty-half" title="오후반차 미사용">·</span>`;
            const titleParts = [];
            if (am) titleParts.push(`오전반차 ${am.date}`);
            if (pm) titleParts.push(`오후반차 ${pm.date}`);
            if (adjReason) titleParts.push(adjReason);
            gridHTML += `<div class="leave-box split type-${boxType}${manual ? ' manual-entry' : ''}" style="background:${bg};" title="${titleParts.join(' / ')}"><span class="slot-num">${slotLabel}</span>${amSpan}${pmSpan}</div>`;
        }
        cumDays += card.dayVal;
    });

    // 2) 미사용 권리 칸: 남은 일수만큼 빈 박스 (반차가 점유한 0.5 슬롯은 올림 처리)
    //    마지막 carriedOutCnt 칸은 '다음 주기로 이월되어 소진'된 것 → 회색+대각선
    const carriedOutCnt = emp.carriedOutCnt || 0;
    const carriedOutStart = finalLeaves - carriedOutCnt; // 이 인덱스 이상 = 이월 소진
    const usedWholeSlots = Math.ceil(cumDays - 1e-9);
    for (let i = usedWholeSlots; i < finalLeaves; i++) {
        if (carriedOutCnt > 0 && i >= carriedOutStart - 1e-9) {
            gridHTML += `<div class="leave-box type-carried-out" title="이월 소진 (다음 주기로 이월됨)">이월</div>`;
            continue;
        }
        const boxType = bucketFor(i);
        let displayText, titleText, extraStyle = '';
        if (boxType === 'carried') {
            displayText = `이${i + 1}`;
            titleText = '이월 연차 (미사용)';
        } else if (boxType === 'adjustment') {
            const adjSlot = adjSlots[adjBoxIdx++] || null;
            if (adjSlot && adjSlot.base) {
                const txt = adjSlot.base + (adjSlot.num ? adjSlot.num : '');
                displayText = txt;
                titleText = `추가 연차: ${adjSlot.reason || adjSlot.base} (미사용)`;
                // 입력 글자를 자르지 않고 길이에 맞춰 폰트 자동 축소 (42px 칸에 맞춤, 6~11px)
                const fs = Math.max(6, Math.min(11, Math.floor(38 / Math.max(1, txt.length))));
                extraStyle = ` style="font-size:${fs}px;line-height:1.05;letter-spacing:-0.3px;padding:0 1px;"`;
            } else {
                displayText = `조${i - regularEnd + 1}`;
                titleText = '추가 연차 (미사용)';
            }
        } else {
            displayText = i + 1;
            titleText = '금년 연차 (미사용)';
        }
        gridHTML += `<div class="leave-box type-${boxType}"${extraStyle} title="${titleText}">${displayText}</div>`;
    }

    // 3) 한도를 다 채웠으면 당겨쓰기(추가 연차) 여유칸 1개 — 관리자 클릭 입력용
    if (usedWholeSlots >= finalLeaves) {
        let boxClass = `leave-box type-borrowed border-dashed border-2 cursor-pointer text-gray-400 font-bold`;
        boxClass = boxClass.replace('bg-fef2f2', 'bg-white').replace('border-fca5a5', 'border-gray-300').replace('text-ef4444', 'text-gray-400');
        gridHTML += `<div class="${boxClass}" title="추가 연차(당겨쓰기) 등록">+</div>`;
    }
    gridHTML += `</div>`;

    return `
        <tr class="leave-status-row border-b hover:bg-gray-50 transition-colors" data-employee-id="${emp.id}" data-dept="${deptName}" data-remaining="${emp.remainingDays}" data-usage="${emp.usagePercent}" data-period-start="${emp.periodStart.format ? emp.periodStart.format('YYYY-MM-DD') : emp.periodStart}">
            <td class="p-2 text-center font-semibold">
                ${emp.name}
            </td>
            <td class="p-2 text-center text-gray-600">${deptName}</td>
            <td class="p-2 text-center text-gray-500" title="연차기준일(변환입사일)">${dayjs(emp.leave_base_date || emp.entryDate).format('YY.MM.DD')}</td>
            <td class="p-2 text-center font-bold">${emp.leaveDetails.final}</td>
            <td class="p-2 text-center text-blue-600">${emp.usedDays}</td>
            <td class="p-2 text-center font-bold ${emp.remainingDays <= 3 ? 'text-red-600' : 'text-green-600'}">${emp.remainingDays}</td>
            <td class="p-2 text-center">${navHTML}</td>
            <td class="p-2 text-left pl-4" style="max-width: 800px; overflow-x: auto;">
                ${gridHTML}
            </td>
        </tr>
    `;
}

export function addLeaveStatusEventListeners() {
    const deptFilter = document.getElementById('dept-filter');
    const sortFilter = document.getElementById('sort-filter');

    if (deptFilter) {
        deptFilter.addEventListener('change', filterAndSortLeaveStatus);
    }

    if (sortFilter) {
        sortFilter.addEventListener('change', filterAndSortLeaveStatus);
    }

    // 수동 연차 등록 (더블클릭) 및 신청서 조회 (단일 클릭)
    const leaveStatusContainer = document.querySelector('.leave-status-table-wrapper');
    if (leaveStatusContainer) {
        leaveStatusContainer.addEventListener('dblclick', handleLeaveBoxDblClick);
        leaveStatusContainer.addEventListener('click', handleLeaveBoxClick);
    }
}

async function handleLeaveBoxClick(e) {
    // 반차 대각선 카드는 오전/오후 각 삼각형(span)에 개별 data-request-id 를 가짐 → 그걸 우선
    const idEl = e.target.closest('[data-request-id]');
    if (!idEl) return;
    // 빈칸/미사용 칸(요청 id 없음)은 무시
    const requestId = idEl.dataset.requestId;
    if (!requestId) return;

    const request = state.management.leaveRequests.find(r => r.id == requestId);
    if (!request) return;

    const dateStr = request.dates?.join(', ') || '';
    const employee = state.management.employees.find(e => e.id === request.employee_id);
    const empName = employee?.name || request.employee_name || '';

    // 선택지: 1=신청서보기, 2=삭제, 취소
    const action = prompt(
        `[${empName}] ${dateStr}\n` +
        `사유: ${request.reason || '-'}\n\n` +
        `작업을 선택하세요:\n` +
        `1 = 신청서 보기\n` +
        `2 = 이 연차 삭제\n\n` +
        `번호를 입력하세요:`
    );

    if (action === '2') {
        if (shouldStage('leave_request_list')) {
            if (!confirm(`삭제 요청하시겠습니까? (관리자 승인 후 반영)\n\n${empName} - ${dateStr}`)) return;
            const r = await stageChange('leave_request', parseInt(requestId, 10), 'delete', { id: parseInt(requestId, 10) }, request);
            if (!r.ok) return alert('임시저장 실패: ' + r.error);
            notifyStaged();
            return;
        }
        if (confirm(`정말 삭제하시겠습니까?\n\n${empName} - ${dateStr}`)) {
            try {
                // 공휴일 자동 연차는 지우면 다음 로드 때 reconcileHolidayLeaves 가 다시 만든다
                // → '취소됨'으로 남겨 재생성을 막는다 (cancelled 는 사용량·목록에서 제외됨).
                const isAuto = (request.reason || '').includes(AUTO_HOLIDAY_LEAVE_TAG);
                const { error } = isAuto
                    ? await db.from('leave_requests').update({ status: 'cancelled' }).eq('id', requestId)
                    : await deleteLeaveRequestSafe(requestId);
                if (error) throw error;
                alert('삭제되었습니다.');
                await window.loadAndRenderManagement();
            } catch (err) {
                console.error(err);
                alert('삭제 중 오류가 발생했습니다: ' + err.message);
            }
        }
    } else if (action === '1') {
        window.viewLeaveApplication(requestId);
    }
}

window.viewLeaveApplication = function (requestId) {
    const request = state.management.leaveRequests.find(r => r.id == requestId);
    if (!request) {
        alert('신청 정보를 찾을 수 없습니다.');
        return;
    }

    const employee = state.management.employees.find(e => e.id === request.employee_id);
    const deptName = employee?.departments?.name || employee?.dept || '-';
    // const submissionDate = dayjs(request.created_at).format('YYYY년 MM월 DD일');
    const submissionDate = request.created_at ? dayjs(request.created_at).format('YYYY년 MM월 DD일') : dayjs(request.dates[0]).format('YYYY년 MM월 DD일');

    const isHalfApp = request.leave_type === 'am_half' || request.leave_type === 'pm_half';
    const halfAppLabel = request.leave_type === 'am_half' ? ' (오전반차)' : request.leave_type === 'pm_half' ? ' (오후반차)' : '';
    const leaveDates = (request.dates || []).join(', ') + halfAppLabel;
    const daysCount = (request.dates?.length || 0) * (isHalfApp ? 0.5 : 1);

    // 서명 이미지 처리
    const signatureHtml = request.signature
        ? `<img src="${request.signature}" alt="서명" style="max-width: 150px; max-height: 80px;">`
        : `<span class="text-gray-400 italic text-sm">(서명 없음)</span>`;

    const modalHTML = `
    <div id="view-leave-app-modal" class="modal-overlay">
        <div class="modal-content" style="max-width: 700px;">
            <div class="flex justify-end no-print">
                <button id="close-leave-app-modal" class="text-3xl text-gray-500 hover:text-gray-800">&times;</button>
            </div>

            <div class="p-8 bg-white print-area">
                <div class="text-center mb-10">
                    <h1 class="text-3xl font-extrabold border-2 border-black inline-block px-8 py-2">연 차 신 청 서</h1>
                </div>

                <div class="flex justify-end mb-6">
                    <table class="border border-black text-center text-sm" style="width: 200px;">
                        <tr>
                            <th class="border border-black bg-gray-100 p-1 w-1/2">매니저</th>
                            <th class="border border-black bg-gray-100 p-1 w-1/2">관리자</th>
                        </tr>
                        <tr style="height: 60px;">
                            <td class="border border-black align-middle">
                                ${request.middle_manager_status === 'approved' ? '<span class="text-red-600 font-bold border-2 border-red-600 rounded-full p-1 text-xs">승인</span>' : (request.middle_manager_status === 'skipped' ? '-' : '')}
                            </td>
                            <td class="border border-black align-middle">
                                ${request.final_manager_status === 'approved' ? '<span class="text-red-600 font-bold border-2 border-red-600 rounded-full p-1 text-xs">승인</span>' : ''}
                            </td>
                        </tr>
                    </table>
                </div>

                <table class="w-full border-collapse border-2 border-black mb-6">
                    <tr>
                        <th class="border border-black bg-gray-100 p-3 w-32">성 명</th>
                        <td class="border border-black p-3">${request.employee_name}</td>
                        <th class="border border-black bg-gray-100 p-3 w-32">소 속</th>
                        <td class="border border-black p-3">${deptName}</td>
                    </tr>
                    <tr>
                        <th class="border border-black bg-gray-100 p-3">신청 기간</th>
                        <td class="border border-black p-3" colspan="3">
                            ${leaveDates} <span class="text-sm text-gray-600 ml-2">(총 ${daysCount}일)</span>
                        </td>
                    </tr>
                    <tr>
                        <th class="border border-black bg-gray-100 p-3">사 유</th>
                        <td class="border border-black p-3 h-32 align-top" colspan="3">${request.reason || '-'}</td>
                    </tr>
                </table>

                <div class="text-center mt-12 mb-8">
                    <p class="text-lg mb-4">위와 같이 연차를 신청하오니 허가하여 주시기 바랍니다.</p>
                    <p class="text-lg font-bold">${submissionDate}</p>
                </div>

                <div class="flex justify-end items-center mt-8">
                    <span class="text-lg mr-4">신청인: </span>
                    <span class="text-lg font-bold mr-4">${request.employee_name}</span>
                    <div class="border-b border-black pb-1 min-w-[100px] text-center">
                        ${signatureHtml}
                    </div>
                </div>
            </div>

            <div class="flex justify-center mt-6 gap-2 no-print">
                <button id="print-leave-app-btn" class="bg-gray-800 text-white px-6 py-2 rounded hover:bg-black">인쇄하기</button>
                <button id="ok-leave-app-btn" class="bg-blue-600 text-white px-6 py-2 rounded hover:bg-blue-700">확인</button>
            </div>
        </div>
        </div>

    <style>
        @media print {
            body * {
                visibility: hidden;
            }
                .print-area, .print-area * {
                    visibility: visible;
                }
                    .print-area {
            position: absolute;
        left: 0;
        top: 0;
        width: 100%;
                }
        .no-print {
            display: none !important;
                }
            }
    </style>
`;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    _('#close-leave-app-modal').addEventListener('click', () => _('#view-leave-app-modal').remove());
    _('#ok-leave-app-btn').addEventListener('click', () => _('#view-leave-app-modal').remove());
    _('#print-leave-app-btn').addEventListener('click', () => window.print());
};
// ✨ 연차 취소 로직 (우클릭 메뉴용)
export async function cancelManualLeave(employeeId, date) {
    const empIdInt = parseInt(employeeId, 10);

    // 해당 날짜 유효한 연차 찾기
    const targetLeave = state.management.leaveRequests.find(req =>
        req.employee_id === empIdInt &&
        (req.status === 'approved' || req.status === 'pending') &&
        req.dates.includes(date)
    );

    if (!targetLeave) {
        alert('취소할 연차 정보를 찾을 수 없습니다.');
        return;
    }

    const empName = targetLeave.employee_name || '직원';
    const isManual = targetLeave.reason === '관리자 수동 등록';

    if (isManual) {
        // 1. 관리자 수동 등록 건 -> 삭제
        if (shouldStage('leave_request_list')) {
            if (!confirm(`${empName}님의 ${date} 연차 삭제 요청하시겠습니까? (관리자 승인 후 반영)`)) return;
            const r = await stageChange('leave_request', targetLeave.id, 'delete', { id: targetLeave.id }, targetLeave);
            if (!r.ok) return alert('임시저장 실패: ' + r.error);
            notifyStaged();
            return;
        }
        if (!confirm(`${empName}님의 ${date} 연차(관리자 등록)를 삭제하시겠습니까?\n(기록이 완전히 삭제됩니다)`)) return;

        try {
            const { error } = await deleteLeaveRequestSafe(targetLeave.id);
            if (error) throw error;

            // 스케줄 상태 복구 (휴무 -> 근무) 로직은 필요하다면 추가. 
            // 현재는 그냥 연차만 지우면 스케줄러가 알아서 '휴무' 상태인 스케줄을 렌더링하거나(만약 남아있다면),
            // 다음 리로드 때 '휴무' 스케줄만 남고 '연차' 표시는 사라짐. 
            // 사용자는 '근무'로 돌아오길 원할 수 있음.
            // 하지만 근무 스케줄이 삭제되었다면(이전 로직에서 휴무로 덮어쓰거나 삭제했다면) 복구가 애매함.
            // 일단 연차 기록 삭제 후 리로드.

            alert('연차가 삭제되었습니다.');
        } catch (err) {
            console.error('연차 삭제 실패:', err);
            alert('연차 삭제 중 오류가 발생했습니다.');
            return;
        }

    } else {
        // 2. 직원 신청 건 -> 반려 처리
        if (shouldStage('leave_request_list')) {
            if (!confirm(`${empName}님의 ${date} 연차 반려 요청하시겠습니까? (관리자 승인 후 반영)`)) return;
            const r = await stageChange('leave_approval', targetLeave.id, 'update',
                { decision: 'rejected', reason: '스케줄 관리 화면에서 매니저 반려 요청' }, targetLeave);
            if (!r.ok) return alert('임시저장 실패: ' + r.error);
            notifyStaged();
            return;
        }
        if (!confirm(`${empName}님이 신청한 연차입니다.\n정말로 '반려(취소)' 처리하시겠습니까?\n(기록은 'rejected' 상태로 남습니다)`)) return;

        try {
            const { error } = await db.from('leave_requests').update({
                status: 'rejected',
                final_manager_status: 'rejected',
                final_manager_id: state.currentUser.id,
                rejection_reason: '스케줄 관리 화면에서 관리자 취소'
            }).eq('id', targetLeave.id);

            if (error) throw error;
            await settleLeaveDocs(targetLeave.id, 'rejected');
            alert('연차가 반려 처리되었습니다.');
        } catch (err) {
            console.error('연차 반려 실패:', err);
            alert('연차 반려 중 오류가 발생했습니다.');
            return;
        }
    }

    // 공통: 스케줄 화면 갱신
    await loadAndRenderManagement(); // 연차 현황 갱신
    if (window.loadAndRenderScheduleData) {
        window.loadAndRenderScheduleData(state.schedule.currentDate); // 스케줄 갱신
    }
}
// ✨ 수동 연차 등록 로직 (우클릭 메뉴용)
export async function registerManualLeave(employeeId, employeeName = null, defaultDate = null, targetPeriodStart = null) {
    if (!employeeId) {
        alert('직원 정보를 찾을 수 없습니다.');
        return;
    }

    // 이름이 없는 경우 찾기
    let name = employeeName;
    if (!name) {
        const employee = state.management.employees.find(e => e.id == employeeId);
        if (employee) name = employee.name;
    }

    // 날짜 입력 받기
    const dateValue = defaultDate || dayjs().format('YYYY-MM-DD');
    const inputDate = prompt(`[${name}] 직원의 연차를 수동으로 등록하시겠습니까?\n등록할 날짜를 입력해주세요(YYYY-MM-DD):`, dateValue);

    if (inputDate === null) return;

    // 날짜 유효성 검사
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inputDate)) {
        alert('올바른 날짜 형식이 아닙니다 (YYYY-MM-DD)');
        return;
    }

    // 반차 옵션 (숨김 - 번호 입력으로)
    const typeInput = prompt(`${name}님의 ${inputDate} 연차 유형:\n1 = 연차 (1일) [기본]\n2 = 오전반차 (0.5일)\n3 = 오후반차 (0.5일)\n\n번호 입력 (엔터=연차):`, '1');
    if (typeInput === null) return;
    const leaveTypeMap = { '1': 'full', '2': 'am_half', '3': 'pm_half' };
    const leaveType = leaveTypeMap[typeInput?.trim()] || 'full';
    const typeLabel = leaveType === 'full' ? '연차' : leaveType === 'am_half' ? '오전반차' : '오후반차';

    if (confirm(`${name}님의 ${inputDate} ${typeLabel}를 '관리자 수동 등록'으로 처리하시겠습니까?`)) {
        try {
            // 1. Leave Request 생성
            // dataset에서 온 employeeId는 문자열일 수 있으므로 정수 변환
            const empIdInt = parseInt(employeeId, 10);
            const dateStr = inputDate;

            // ✨ 중복 체크: 이미 해당 날짜에 승인된(또는 대기중인) 연차가 있는지 확인
            const activeRequests = state.management.leaveRequests.filter(req =>
                req.employee_id === empIdInt &&
                (req.status === 'approved' || req.status === 'pending') &&
                req.dates.includes(dateStr)
            );

            if (activeRequests.length > 0) {
                alert('이미 해당 날짜에 등록된 연차가 있습니다.');
                return;
            }

            // 새 연차 요청 생성
            let finalReason = '관리자 수동 등록';
            if (targetPeriodStart) {
                finalReason += ` [TARGET_PERIOD: ${targetPeriodStart}]`;
            }

            const newRequest = {
                employee_id: empIdInt,
                employee_name: name,
                dates: [dateStr],
                reason: finalReason,
                status: 'approved',
                leave_type: leaveType,
                final_manager_id: state.currentUser.id,
                final_manager_status: 'approved',
                created_at: new Date().toISOString()
            };

            if (shouldStage('leave_request_list')) {
                // 매니저는 임시저장 — pending 상태로 보내고 관리자 승인 시 leave_request reducer 가 INSERT + 스케줄 동기화
                const stagingPayload = { ...newRequest, status: 'pending', final_manager_id: null, final_manager_status: null };
                const r = await stageChange('leave_request', null, 'create', stagingPayload, null);
                if (!r.ok) return alert('임시저장 실패: ' + r.error);
                notifyStaged();
                return;
            }

            const { error } = await db.from('leave_requests').insert(newRequest);

            if (error) throw error;

            // 2. Schedule 상태 업데이트 (근무 -> 휴무)
            // dataset에서 온 employeeId는 문자열일 수 있으므로 정수 변환
            const targetEmpId = parseInt(employeeId, 10);


            // 해당 날짜에 이미 스케줄이 있는지 확인
            const { data: existingSchedules, error: scheduleError } = await db.from('schedules')
                .select('*')
                .eq('date', inputDate)
                .eq('employee_id', targetEmpId);

            if (scheduleError) {
                console.error("❌ 스케줄 조회 실패:", scheduleError);
            } else {

                if (existingSchedules && existingSchedules.length > 0) {
                    // 기존 스케줄이 있으면 '휴무'로 업데이트
                    const idsToUpdate = existingSchedules.map(s => s.id);
                    const { error: updateError } = await db.from('schedules')
                        .update({ status: '휴무' })
                        .in('id', idsToUpdate);

                    if (updateError) console.error("❌ 스케줄 업데이트 실패:", updateError);
                    else console.log("✅ 스케줄 상태 '휴무'로 변경 완료");
                } else {
                    // 스케줄이 없으면 새로 '휴무' 스케줄 생성 (연차 기록, 그리드 off)
                    await db.from('schedules').insert({
                        date: inputDate,
                        employee_id: targetEmpId,
                        status: '휴무',
                        is_annual_leave: true,
                        row_pos: null,
                        col_pos: null,
                        created_at: new Date().toISOString()
                    });
                }
            }

            alert('수동 등록이 완료되었습니다.');

            // 데이터 갱신
            await window.loadAndRenderManagement();
            if (window.loadAndRenderScheduleData) {
                window.loadAndRenderScheduleData(state.schedule.currentDate);
            }

        } catch (err) {
            console.error('수동 등록 실패:', err);
            alert('등록 중 오류가 발생했습니다: ' + err.message);
        }
    }
}

async function handleLeaveBoxDblClick(e) {
    const box = e.target.closest('.leave-box');
    if (!box) return;

    // 이미 사용된 칸(종일 used / 반차 대각선 split)은 수동 등록 대상 아님
    if (box.classList.contains('used') || box.classList.contains('split')) return;

    const tr = box.closest('tr');
    if (!tr) return;

    // dataset.employeeId 사용 (getLeaveStatusRow에서 추가한 속성)
    let employeeId = tr.dataset.employeeId;
    let periodStart = tr.dataset.periodStart;

    // 만약 data-employee-id가 없다면 (기존 렌더링 된 요소일 경우) 이름으로 찾기 fallback
    if (!employeeId) {
        const nameCell = tr.querySelector('td:first-child');
        if (nameCell) {
            const name = nameCell.textContent.trim();
            const employee = state.management.employees.find(e => e.name === name);
            if (employee) employeeId = employee.id;
        }
    }

    if (!employeeId) {
        alert('직원 정보를 찾을 수 없습니다.');
        return;
    }

    const employee = state.management.employees.find(e => e.id == employeeId);
    if (!employee) return;

    // Reused function call
    await registerManualLeave(employee.id, employee.name, null, periodStart);
}


function filterAndSortLeaveStatus() {
    const deptFilter = document.getElementById('dept-filter').value;
    const sortFilter = document.getElementById('sort-filter').value;
    const tbody = document.getElementById('leave-status-tbody');
    const rows = Array.from(tbody.querySelectorAll('.leave-status-row'));

    // 필터링
    rows.forEach(row => {
        const dept = row.dataset.dept;
        if (deptFilter === '' || dept === deptFilter) {
            row.style.display = '';
        } else {
            row.style.display = 'none';
        }
    });

    // 정렬
    const visibleRows = rows.filter(row => row.style.display !== 'none');
    visibleRows.sort((a, b) => {
        switch (sortFilter) {
            case 'name':
                return a.querySelector('td').textContent.localeCompare(b.querySelector('td').textContent);
            case 'remaining-asc':
                return parseInt(a.dataset.remaining) - parseInt(b.dataset.remaining);
            case 'remaining-desc':
                return parseInt(b.dataset.remaining) - parseInt(a.dataset.remaining);
            case 'usage-desc':
                return parseInt(b.dataset.usage) - parseInt(a.dataset.usage);
            default:
                return 0;
        }
    });

    // 재배치
    visibleRows.forEach(row => tbody.appendChild(row));
}

// =========================================================================================
// 정기 휴무 관리 (Regular Holiday Rules)
// =========================================================================================

function openRegularHolidayModal(employeeId, employeeName) {
    const employee = state.management.employees.find(e => e.id === employeeId);
    if (!employee) return;

    const rawRules = employee.regular_holiday_rules || [];
    // 기존 숫자 배열 호환: [2,4] → [{day:2,sub:true},{day:4,sub:true}]
    const parsedRules = (!rawRules.length || typeof rawRules[0] === 'number')
        ? rawRules.map(d => ({ day: d, sub: true }))
        : rawRules;
    const days = [null, '월', '화', '수', '목', '금', '토']; // 일요일(0) 제외

    const existing = document.getElementById('regular-holiday-modal');
    if (existing) existing.remove();

    // 주차별 규칙: 같은 요일에 여러 규칙 가능 (매주 vs 특정 주차)
    const rulesForDay = (dayIdx) => parsedRules.filter(r => r.day === dayIdx);

    const checkBoxesHtml = days.map((day, index) => {
        if (!day) return '';
        const dayRules = rulesForDay(index);
        const isChecked = dayRules.length > 0 ? 'checked' : '';
        // 신규 요일 기본값 = 대체안됨(sub:false). 정상은 "대체안됨"이고 류효경 목요일만 예외. (회귀 방지)
        const subChecked = dayRules.length > 0 ? (dayRules.some(r => r.sub !== false) ? 'checked' : '') : '';
        // 주차 설정: weeks 배열이 있으면 해당 주차만, 없으면 매주
        const hasWeeks = dayRules.some(r => r.weeks && r.weeks.length > 0);
        const selectedWeeks = hasWeeks ? dayRules.flatMap(r => r.weeks || []) : [];
        const weekChecks = [1,2,3,4,5].map(w =>
            `<label class="flex items-center space-x-1 cursor-pointer">
                <input type="checkbox" class="week-checkbox week-cb-${index} w-3 h-3" value="${w}" data-day="${index}" ${selectedWeeks.includes(w) ? 'checked' : ''}>
                <span class="text-xs text-gray-500">${w}주</span>
            </label>`
        ).join('');

        return `
            <div class="p-2 hover:bg-gray-50 rounded border-b border-gray-100">
                <div class="flex items-center justify-between">
                    <label class="flex items-center space-x-2 cursor-pointer">
                        <input type="checkbox" class="regular-rule-checkbox w-4 h-4 text-blue-600 rounded" value="${index}" ${isChecked}
                            onchange="document.getElementById('detail-${index}').style.display = this.checked ? 'block' : 'none'">
                        <span class="text-gray-700">${day}요일</span>
                    </label>
                    <div class="flex items-center gap-2">
                        <label class="flex items-center space-x-1 cursor-pointer text-xs">
                            <input type="checkbox" class="sub-checkbox w-3 h-3 text-green-600 rounded" value="${index}" ${subChecked}>
                            <span class="text-gray-500">대체○</span>
                        </label>
                    </div>
                </div>
                <div id="detail-${index}" style="display:${dayRules.length > 0 ? 'block' : 'none'}" class="mt-1 ml-6">
                    <div class="flex items-center gap-1 flex-wrap">
                        <label class="flex items-center space-x-1 cursor-pointer">
                            <input type="radio" name="week-mode-${index}" class="week-mode-radio" value="every" data-day="${index}" ${!hasWeeks ? 'checked' : ''}
                                onchange="document.getElementById('week-picks-${index}').style.display='none'">
                            <span class="text-xs text-gray-600">매주</span>
                        </label>
                        <label class="flex items-center space-x-1 cursor-pointer">
                            <input type="radio" name="week-mode-${index}" class="week-mode-radio" value="specific" data-day="${index}" ${hasWeeks ? 'checked' : ''}
                                onchange="document.getElementById('week-picks-${index}').style.display='flex'">
                            <span class="text-xs text-gray-600">특정 주차</span>
                        </label>
                    </div>
                    <div id="week-picks-${index}" class="flex gap-1 mt-1" style="display:${hasWeeks ? 'flex' : 'none'}">
                        ${weekChecks}
                    </div>
                </div>
            </div>
        `;
    }).join('');

    const workDays = Number(employee.weekly_work_days) || 5;
    // 0.5일 단위 (예: 토요일 반일 근무 = 주 4.5일)
    const workDaysOptions = [3,3.5,4,4.5,5,5.5,6].map(n =>
        `<option value="${n}" ${n === workDays ? 'selected' : ''}>${n}일</option>`
    ).join('');

    const modalHTML = `
        <div id="regular-holiday-modal" class="modal-overlay">
            <div class="modal-content" style="max-width: 400px;">
                <h3 class="text-xl font-bold mb-4">${employeeName}님 근무 규칙</h3>

                <div class="mb-4">
                    <label class="block text-sm font-semibold text-gray-700 mb-1">주 근무일수</label>
                    <select id="modal-work-days" class="w-full border rounded px-3 py-2">
                        ${workDaysOptions}
                    </select>
                </div>

                <div class="mb-4">
                    <label class="block text-sm font-semibold text-gray-700 mb-1">고정 휴무 요일</label>
                    <p class="text-xs text-gray-400 mb-2">매주 고정으로 쉬는 요일 선택, 체크 시 대체근무 가능 여부 설정</p>
                    <div class="border p-3 rounded bg-white space-y-1">
                        ${checkBoxesHtml}
                    </div>
                </div>

                <div class="mb-4">
                    <label class="block text-sm font-semibold text-gray-700 mb-1">적용 시작일</label>
                    <p class="text-xs text-gray-400 mb-2">이 날짜부터 위 규칙 적용. <b>이전 날짜의 스케줄·검수는 옛 규칙 그대로</b> 유지됩니다.</p>
                    <input type="date" id="modal-effective-from" class="w-full border rounded px-3 py-2" value="${dayjs().format('YYYY-MM-DD')}">
                </div>

                <div class="flex justify-end gap-2">
                    <button id="close-regular-modal" class="px-4 py-2 border rounded hover:bg-gray-100">취소</button>
                    <button onclick="handleSaveRegularHoliday(${employeeId})" class="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700">저장</button>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    const overlay = document.getElementById('regular-holiday-modal');    // 신규 직원 등록 버튼 (이벤트 리스너 분리)
    const addBtn = document.querySelector('#btnAddEmployee');
    if (addBtn) {
        addBtn.onclick = function () {
            handleRegisterNewEmployee(this);
        };
    }
    const closeBtn = document.getElementById('close-regular-modal');

    closeBtn.onclick = () => overlay.remove();
    overlay.onclick = (e) => {
        if (e.target === overlay) overlay.remove();
    };
}

window.handleSaveRegularHoliday = async function (employeeId) {
    const checkboxes = document.querySelectorAll('.regular-rule-checkbox:checked');
    const subCheckboxes = document.querySelectorAll('.sub-checkbox');

    // 요일별 대체가능 여부를 맵으로 수집
    const subMap = {};
    subCheckboxes.forEach(cb => { subMap[cb.value] = cb.checked; });

    // 새 형식: [{day, sub, weeks?}] — weeks는 특정 주차 모드일 때만
    const selectedRules = Array.from(checkboxes).map(cb => {
        const dayVal = parseInt(cb.value);
        const rule = { day: dayVal, sub: subMap[String(dayVal)] !== false };
        // 주차 모드 확인
        const modeRadio = document.querySelector(`input[name="week-mode-${dayVal}"]:checked`);
        if (modeRadio && modeRadio.value === 'specific') {
            const weekCbs = document.querySelectorAll(`.week-cb-${dayVal}:checked`);
            const weeks = Array.from(weekCbs).map(w => parseInt(w.value));
            if (weeks.length > 0) rule.weeks = weeks;
        }
        return rule;
    });
    selectedRules.sort((a, b) => a.day - b.day);

    const workDaysInput = document.getElementById('modal-work-days');
    const weeklyWorkDays = workDaysInput ? parseFloat(workDaysInput.value) : 5;

    // ── 효력일 타임라인 갱신 ──────────────────────────────────────────────
    // 적용 시작일(effectiveFrom)부터 새 규칙 적용, 그 이전 날짜는 옛 규칙 보존.
    const effInput = document.getElementById('modal-effective-from');
    const effectiveFrom = (effInput && effInput.value) || dayjs().format('YYYY-MM-DD');
    const todayStr = dayjs().format('YYYY-MM-DD');

    const emp = state.management.employees.find(e => e.id === employeeId);
    let timeline = Array.isArray(emp?.regular_holiday_timeline) ? [...emp.regular_holiday_timeline] : [];

    // 최초 변경이면 과거 전체를 덮는 seed(현재 규칙)를 먼저 깔아 옛 규칙을 보존.
    if (timeline.length === 0) {
        timeline.push({ from: '0000-01-01', rules: emp?.regular_holiday_rules || [] });
    }
    // 같은/이후 효력일 항목은 재편집으로 간주하고 제거 후 새로 추가.
    timeline = timeline.filter(e => e && e.from && e.from < effectiveFrom);
    timeline.push({ from: effectiveFrom, rules: selectedRules });
    timeline.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));

    // 현재값 포인터(regular_holiday_rules) = 오늘 기준 유효 규칙.
    let currentRules = selectedRules;
    for (const e of timeline) {
        if (e.from <= todayStr) currentRules = e.rules || [];
    }

    try {
        const { error } = await db.from('employees')
            .update({
                regular_holiday_rules: currentRules,
                regular_holiday_timeline: timeline,
                weekly_work_days: weeklyWorkDays
            })
            .eq('id', employeeId);

        if (error) {
            console.error('Update error:', error);
            if (error.message.includes('column') && error.message.includes('reuglar_holiday_rules')) {
                alert('DB에 regular_holiday_rules 컬럼이 없습니다. Supabase에서 컬럼을 추가해주세요.');
            } else {
                throw error;
            }
        } else {
            const applyMsg = effectiveFrom > todayStr
                ? `\n(${effectiveFrom}부터 적용 — 그 전날까지는 기존 규칙 유지)`
                : effectiveFrom < todayStr
                    ? `\n(${effectiveFrom}부터 소급 적용 — 그 전 날짜는 기존 규칙 유지)`
                    : '';
            alert('근무 규칙이 저장되었습니다.' + applyMsg);
            document.getElementById('regular-holiday-modal').remove();
            await window.loadAndRenderManagement();
        }
    } catch (error) {
        console.error('정기 휴무 저장 실패:', error);
        alert(`저장 실패: ${error.message}\n(Tip: employees 테이블에 regular_holiday_rules jsonb 컬럼이 있는지 확인하세요)`);
    }
};

// -----------------------------------------------------------------------------------------
// 직원별 연차 사용 내역 상세 모달 (추가)
// -----------------------------------------------------------------------------------------
window.openLeaveHistoryModal = function (employeeId) {
    const emp = state.management.employees.find(e => e.id === employeeId);
    if (!emp) return;

    // 모달 타이틀 세팅
    document.getElementById('history-modal-title').textContent = `${emp.name} 님의 최근 3년 연차 내역`;
    document.getElementById('history-modal-period').textContent = `(기준일: ${emp.leave_renewal_date || emp.entryDate})`;

    const container = document.getElementById('leave-history-box-container');
    container.innerHTML = ''; // 초기화

    // 기준 주기 계산 (getLeaveDetails 활용)
    const currentDetails = getLeaveDetails(emp);
    const pStart = dayjs(currentDetails.periodStart);
    const pEnd = dayjs(currentDetails.periodEnd);

    // 3개년 주기 배열 생성
    const periods = [
        { label: '당해년도', start: pStart, end: pEnd },
        { label: '작년도', start: pStart.subtract(1, 'year'), end: pEnd.subtract(1, 'year') },
        { label: '재작년도', start: pStart.subtract(2, 'year'), end: pEnd.subtract(2, 'year') }
    ];

    const requests = state.management.leaveRequests.filter(req => req.employee_id === emp.id && req.status === 'approved');

    periods.forEach((period, index) => {
        // 주기 종료일 기준으로 법정 연차 계산 (첫 주기 월차가 최종값으로 나오도록)
        const periodDetails = getLeaveDetails({ ...emp, carried_over_leave: 0 }, period.end.toDate());
        let periodLimit = periodDetails.final;

        // 해당 주기에 사용된 연차 추출 (모든 날짜 평탄화 후 필터링)
        let usedDates = [];
        requests.forEach(req => {
            (req.dates || []).forEach(dateStr => {
                const d = dayjs(dateStr);
                // 주기에 포함되는지 확인 (start >= && <= end)
                if (d.isSameOrAfter(period.start, 'day') && d.isSameOrBefore(period.end, 'day')) {
                    usedDates.push({
                        date: dateStr,
                        type: (req.reason && req.reason.includes('수동')) ? 'manual' : 'formal',
                        reason: req.reason || ''
                    });
                }
            });
        });

        // 시간순 정렬
        usedDates.sort((a, b) => new Date(a.date) - new Date(b.date));

        // UI 생성
        const section = document.createElement('div');
        section.className = 'bg-white p-4 rounded shadow-sm border border-gray-200';

        const headerDiv = document.createElement('div');
        headerDiv.className = 'flex justify-between items-center mb-3 mb-2 border-b pb-2';
        headerDiv.innerHTML = `
            <h3 class="font-bold text-gray-800">${period.label} <span class="text-xs text-gray-500 font-normal ml-2">(${period.start.format('YY.MM.DD')} ~ ${period.end.format('YY.MM.DD')})</span></h3>
            <span class="text-sm font-semibold ${index === 0 ? 'text-blue-600' : 'text-gray-600'}">총 ${periodLimit}일 중 ${usedDates.length}일 사용</span>
        `;
        section.appendChild(headerDiv);

        const gridDiv = document.createElement('div');
        gridDiv.className = 'grid grid-cols-5 gap-2 sm:grid-cols-8 md:grid-cols-10';

        // 해당 주기 발생 연차 한도만큼 박스 생성 (초과 사용했다면 그만큼 더 생성)
        const totalBoxCount = Math.max(periodLimit, usedDates.length);

        for (let i = 0; i < totalBoxCount; i++) {
            const box = document.createElement('div');
            box.className = 'flex flex-col items-center justify-center p-2 rounded border text-center h-16 relative group';

            const usage = usedDates[i];

            if (usage) {
                // 사용한 연차
                const d = dayjs(usage.date);
                let bgColor = 'bg-blue-50 border-blue-200';
                let textColor = 'text-blue-700';
                let label = '';

                if (usage.type === 'manual') {
                    bgColor = 'bg-purple-50 border-purple-200';
                    textColor = 'text-purple-700';
                    label = '<span class="text-[8px] bg-purple-100 px-1 rounded absolute top-1 right-1">수동</span>';
                }

                if (i >= periodLimit) {
                    // 한도를 초과한 당겨쓰기 박스
                    bgColor = 'bg-red-50 border-red-200';
                    textColor = 'text-red-700';
                    label = '<span class="text-[8px] bg-red-100 px-1 rounded absolute top-1 right-1">초과</span>';
                }

                box.className += ` ${bgColor}`;
                box.innerHTML = `
                    ${label}
                    <span class="text-xs font-bold ${textColor}">${d.format('MM.DD')}</span>
                    ${usage.reason ? `<div class="hidden group-hover:block absolute bottom-full left-1/2 transform -translate-x-1/2 mb-1 z-10 w-32 p-1 text-[10px] bg-gray-800 text-white rounded shadow-lg whitespace-normal leading-tight">${usage.reason}</div>` : ''}
                `;
            } else {
                // 미사용 연차 (숫자만 흐리게 표시)
                box.className += ' bg-gray-50 border-gray-200 border-dashed';
                box.innerHTML = `<span class="text-lg font-bold text-gray-300">${i + 1}</span>`;
            }

            gridDiv.appendChild(box);
        }

        section.appendChild(gridDiv);
        container.appendChild(section);
    });

    document.getElementById('leave-history-modal').classList.remove('hidden');
};
