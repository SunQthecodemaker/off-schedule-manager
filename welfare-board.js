// 복지 미션 게시판 — 직원 작성 화면 + 관리자 열람 화면
//   · 직원  : 진료비 복지 탭 > [📸 복지 미션] 하위 탭. 본인 월별 미션 현황 + 본인 글만 작성/수정/삭제
//   · 관리자: 복지 탭 > [📸 미션 게시판] 하위 탭. 전체 글 열람 + 삭제(휴지통) + 복원/영구삭제
// 사진은 docs 버킷(비공개) → 표시는 signed URL. 이행체크 첨부와 동일 패턴.
// 삭제는 소프트 삭제(deleted_at) — 직원이 올린 원본 데이터라 실수 삭제도 복원 가능해야 한다.
// 관리자가 휴지통에서 확인 후 "영구 삭제"해야만 완전히 사라진다 (purgeWelfarePost).
import { state, db, isTestEmployee } from './state.js?v=20261207g';
import {
    loadWelfarePosts, loadDeletedWelfarePosts, createWelfarePost, updateWelfarePost,
    deleteWelfarePost, restoreWelfarePost, purgeWelfarePost,
    uploadPostPhoto, removeDocsFile, compressImage, currentYearMonth,
    loadFulfillmentForRecords, loadAllPendingFulfillment, upsertFulfillment,
    loadAllRecords, loadConfig, computeRemaining,
} from './welfare.js?v=20261207g';

// 작성 가능한 월 목록 — 지난 11개월 ~ 다음 달 (8월에 7월분·9월분 모두 입력 가능).
// 기본 선택은 항상 이번 달.
function monthOptions() {
    const out = [];
    const base = dayjs().startOf('month');
    for (let i = 11; i >= -1; i--) out.push(base.subtract(i, 'month').format('YYYY-MM'));
    return out;
}

function monthLabel(ym) {
    if (!ym) return '-';
    const [y, m] = ym.split('-');
    return `${y}년 ${Number(m)}월`;
}

function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 여러 경로 → { path: signedUrl } 맵 (한 번의 요청으로 일괄 발급).
async function signedUrlMap(paths) {
    const list = [...new Set((paths || []).filter(Boolean))];
    if (!list.length) return {};
    const { data, error } = await db.storage.from('docs').createSignedUrls(list, 60 * 60);
    if (error) { console.warn('[board] signed URL 발급 실패:', error.message); return {}; }
    const map = {};
    (data || []).forEach(d => { if (d.signedUrl && !d.error) map[d.path] = d.signedUrl; });
    return map;
}

function photoGridHTML(photos, urlMap) {
    const paths = Array.isArray(photos) ? photos : [];
    if (!paths.length) return '';
    return `<div class="flex gap-2 flex-wrap mt-2">
        ${paths.map(p => urlMap[p]
            ? `<img src="${urlMap[p]}" data-url="${urlMap[p]}" class="wb-photo w-20 h-20 object-cover rounded border cursor-pointer" title="클릭하면 원본 보기">`
            : '').join('')}
    </div>`;
}

function bindPhotoOpen(host) {
    host.querySelectorAll('.wb-photo').forEach(im => {
        im.onclick = () => window.open(im.dataset.url, '_blank');
    });
}

// 직원 본인의 월별 미션 현황 — 관리자 이행 인정 여부 + 내가 올린 글 수.
// 표시 구간: 진료 시작월 ~ 이번 달 (최대 최근 12개월).
async function loadMissionStatus(empId) {
    const cur = dayjs().startOf('month');
    let earliest = cur;
    let hasRecords = false;
    let ids = [];
    try {
        const { data: recs } = await db.from('welfare_records')
            .select('id, start_date, status').eq('employee_id', empId);
        const active = (recs || []).filter(r => r.status === 'Active');
        hasRecords = active.length > 0;
        active.forEach(r => {
            const s = dayjs(r.start_date).startOf('month');
            if (s.isValid() && s.isBefore(earliest)) earliest = s;
        });
        ids = active.map(r => r.id);
    } catch (e) { console.warn('[board] 진료기록 로드 실패:', e.message); }

    // 최근 12개월로 제한 (모바일 가독성)
    const floor = cur.subtract(11, 'month');
    let from = earliest.isBefore(floor) ? floor : earliest;
    if (!hasRecords) from = cur.subtract(5, 'month');

    const months = [];
    let m = from;
    while (m.isSameOrBefore(cur, 'month')) { months.push(m.format('YYYY-MM')); m = m.add(1, 'month'); }

    const fulfilled = new Set();
    if (ids.length) {
        const { data } = await db.from('welfare_monthly_fulfillment')
            .select('year_month, fulfilled').in('record_id', ids);
        (data || []).forEach(f => { if (f.fulfilled) fulfilled.add(f.year_month); });
    }
    return { months, fulfilled, hasRecords };
}

// ============================================================
// 직원 화면 — 월별 미션 현황 + 작성 폼 + 내 글 목록
// ============================================================
export async function renderMyBoardSection(container) {
    if (!container) return;
    const empId = state.currentUser?.id;
    if (!empId) {
        container.innerHTML = `<p class="text-red-600 p-4">로그인 정보를 확인할 수 없습니다.</p>`;
        return;
    }

    const months = monthOptions();
    const thisMonth = currentYearMonth();
    let photos = [];        // 현재 폼에 첨부된 사진 경로
    let editingId = null;   // null = 새 글, 값 있으면 수정 중

    container.innerHTML = `
        <div class="bg-blue-50 border border-blue-200 rounded p-3 mb-4 text-sm text-blue-800">
            작성한 <b>블로그 글</b>이나 <b>미션 인증</b>을 올려주세요. 사진도 함께 첨부할 수 있습니다.
            <span class="block text-xs text-blue-600 mt-1">※ 등록한 글은 원장님(관리자)이 확인합니다. 다른 직원에게는 보이지 않습니다.</span>
        </div>

        <div class="bg-white shadow rounded p-4 mb-5">
            <h3 class="font-bold text-lg mb-1">📅 내 월별 미션 현황</h3>
            <p class="text-xs text-gray-500 mb-3">달을 누르면 그 달로 <b>올리기</b> 준비가 됩니다.</p>
            <div id="wb-status"><div class="text-gray-400 text-sm">불러오는 중...</div></div>
            <div class="flex items-center gap-3 mt-3 text-xs text-gray-500 flex-wrap">
                <span class="flex items-center gap-1"><span class="inline-block w-3 h-3 bg-green-500 rounded-sm"></span>이행 인정</span>
                <span class="flex items-center gap-1"><span class="inline-block w-3 h-3 bg-yellow-200 rounded-sm"></span>글 올림 (확인 대기)</span>
                <span class="flex items-center gap-1"><span class="inline-block w-3 h-3 bg-white border rounded-sm"></span>미등록</span>
            </div>
        </div>

        <div id="wb-form-card" class="bg-white shadow rounded p-4 mb-5">
            <div class="flex items-center justify-between mb-3">
                <h3 id="wb-form-title" class="font-bold text-lg">✏️ 새 글 등록</h3>
                <button id="wb-cancel-edit" class="hidden text-xs px-2 py-1 bg-gray-200 rounded">수정 취소</button>
            </div>
            <div class="mb-3">
                <label class="block text-xs font-semibold mb-1">해당 월</label>
                <select id="wb-ym" class="w-full border p-2 rounded text-sm">
                    ${months.map(m => `<option value="${m}" ${m === thisMonth ? 'selected' : ''}>${monthLabel(m)}${m === thisMonth ? ' (이번 달)' : ''}</option>`).join('')}
                </select>
            </div>
            <div class="mb-3">
                <label class="block text-xs font-semibold mb-1">제목</label>
                <input id="wb-title" type="text" maxlength="100" class="w-full border p-2 rounded text-sm" placeholder="예) 8월 미션 — 원내 이벤트 블로그 포스팅">
            </div>
            <div class="mb-3">
                <label class="block text-xs font-semibold mb-1">내용</label>
                <textarea id="wb-body" rows="5" class="w-full border p-2 rounded text-sm" placeholder="어떤 미션을 어떻게 이행했는지 자유롭게 적어주세요."></textarea>
            </div>
            <div class="mb-3">
                <label class="block text-xs font-semibold mb-1">링크 (선택)</label>
                <input id="wb-link" type="url" class="w-full border p-2 rounded text-sm" placeholder="https://blog.naver.com/...">
            </div>
            <div class="mb-4">
                <label class="block text-xs font-semibold mb-1">사진 첨부 (여러 장 가능)</label>
                <div class="flex items-center gap-2 flex-wrap">
                    <label class="cursor-pointer text-xs px-3 py-2 bg-gray-200 rounded hover:bg-gray-300">📷 사진 추가
                        <input type="file" accept="image/*" multiple id="wb-file" class="hidden">
                    </label>
                    <span id="wb-upl" class="text-xs text-blue-600"></span>
                </div>
                <div id="wb-thumbs" class="flex gap-2 flex-wrap mt-2"></div>
            </div>
            <button id="wb-submit" class="w-full sm:w-auto px-5 py-2 bg-blue-600 text-white rounded font-semibold text-sm">등록하기</button>
        </div>

        <div class="bg-white shadow rounded p-4">
            <h3 class="font-bold text-lg mb-3">📚 내가 올린 글 <span id="wb-count" class="text-sm text-gray-500"></span></h3>
            <div id="wb-list"><div class="text-gray-500 text-sm py-4 text-center">불러오는 중...</div></div>
        </div>`;

    const $ = sel => container.querySelector(sel);
    const thumbHost = $('#wb-thumbs');

    const paintThumbs = async () => {
        if (!photos.length) { thumbHost.innerHTML = '<span class="text-xs text-gray-400">첨부된 사진 없음</span>'; return; }
        const map = await signedUrlMap(photos);
        thumbHost.innerHTML = photos.map(p => `
            <span class="relative inline-block">
                <img src="${map[p] || ''}" class="w-16 h-16 object-cover rounded border">
                <button class="wb-del-photo absolute -top-1 -right-1 bg-red-500 text-white rounded-full w-5 h-5 text-xs leading-none flex items-center justify-center" data-path="${p}" title="삭제">×</button>
            </span>`).join('');
        thumbHost.querySelectorAll('.wb-del-photo').forEach(b => {
            b.onclick = async () => {
                const path = b.dataset.path;
                // 수정 중인 글의 기존 사진은 [저장] 전까지 스토리지에서 지우지 않는다 (취소 시 복구 위해).
                if (!editingId) await removeDocsFile(path);
                photos = photos.filter(x => x !== path);
                await paintThumbs();
            };
        });
    };
    await paintThumbs();

    // 해당 월을 폼에 세팅하고 작성 폼으로 이동 ("올리기" 진입점)
    const pickMonth = (ym) => {
        $('#wb-ym').value = ym;
        $('#wb-form-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
        $('#wb-title').focus({ preventScroll: true });
    };

    $('#wb-file').addEventListener('change', async (e) => {
        const files = [...e.target.files]; e.target.value = '';
        const upl = $('#wb-upl');
        let seq = photos.length, done = 0;
        for (const f of files) {
            if (!f.type.startsWith('image/')) continue;
            upl.textContent = `업로드 중… (${done + 1}/${files.length})`;
            try {
                const blob = await compressImage(f);
                photos.push(await uploadPostPhoto(empId, blob, seq++));
                done++;
            } catch (err) {
                console.error('[board] 사진 업로드 실패:', err);
                alert('사진 업로드 실패: ' + err.message);
            }
        }
        upl.textContent = '';
        await paintThumbs();
    });

    const resetForm = async () => {
        editingId = null;
        photos = [];
        $('#wb-form-title').textContent = '✏️ 새 글 등록';
        $('#wb-submit').textContent = '등록하기';
        $('#wb-cancel-edit').classList.add('hidden');
        $('#wb-ym').value = thisMonth;
        $('#wb-title').value = '';
        $('#wb-body').value = '';
        $('#wb-link').value = '';
        await paintThumbs();
    };

    $('#wb-cancel-edit').addEventListener('click', resetForm);

    $('#wb-submit').addEventListener('click', async () => {
        const btn = $('#wb-submit');
        const payload = {
            employeeId: empId,
            yearMonth: $('#wb-ym').value,
            title:     $('#wb-title').value,
            body:      $('#wb-body').value,
            linkUrl:   $('#wb-link').value,
            photos,
        };
        if (!payload.title.trim()) { alert('제목을 입력해주세요.'); return; }
        btn.disabled = true; btn.textContent = '저장 중…';
        try {
            if (editingId) await updateWelfarePost(editingId, payload);
            else           await createWelfarePost(payload);
            await resetForm();
            await refreshList();
            if (typeof window.showToast === 'function') window.showToast('등록되었습니다');
        } catch (e) {
            alert('저장 실패: ' + e.message);
        } finally {
            btn.disabled = false;
            btn.textContent = editingId ? '수정 저장' : '등록하기';
        }
    });

    // 월별 현황 스트립 — 관리자 이행 인정 / 내 글 등록 여부를 한눈에.
    async function refreshStatus(posts) {
        const host = $('#wb-status');
        let st;
        try { st = await loadMissionStatus(empId); }
        catch (e) { host.innerHTML = `<span class="text-xs text-red-600">현황 불러오기 실패: ${esc(e.message)}</span>`; return; }

        const postCount = {};
        (posts || []).forEach(p => { postCount[p.year_month] = (postCount[p.year_month] || 0) + 1; });

        host.innerHTML = `<div class="flex gap-2 flex-wrap">${st.months.map(ym => {
            const done = st.fulfilled.has(ym);
            const mine = postCount[ym] || 0;
            const cls = done ? 'bg-green-500 text-white border-green-600'
                     : (mine ? 'bg-yellow-200 text-yellow-800 border-yellow-300'
                             : 'bg-white text-gray-500 border-gray-300 hover:bg-gray-100');
            const mark = done ? '✓' : (mine ? `📸${mine > 1 ? mine : ''}` : '+');
            const [, mm] = ym.split('-');
            return `<button class="wb-month px-2 py-1 rounded border text-xs flex-shrink-0 ${cls}" data-ym="${ym}"
                        title="${monthLabel(ym)} — ${done ? '이행 인정됨' : (mine ? `내 글 ${mine}건 (확인 대기)` : '아직 등록 안 함')} · 누르면 이 달로 올리기">
                        ${Number(mm)}월 ${mark}</button>`;
        }).join('')}</div>
        ${st.hasRecords ? '' : '<p class="text-xs text-gray-400 mt-2">등록된 진료비 복지 기록이 없어도 미션 글은 올릴 수 있습니다.</p>'}`;

        host.querySelectorAll('.wb-month').forEach(b => { b.onclick = () => pickMonth(b.dataset.ym); });
    }

    async function refreshList() {
        const listHost = $('#wb-list');
        let posts = [];
        try {
            posts = await loadWelfarePosts({ employeeId: empId });
        } catch (e) {
            listHost.innerHTML = `<p class="text-red-600 text-sm">불러오기 실패: ${esc(e.message)}</p>`;
            return;
        }
        await refreshStatus(posts);

        $('#wb-count').textContent = posts.length ? `(총 ${posts.length}건)` : '';
        if (!posts.length) {
            listHost.innerHTML = `<p class="text-gray-500 text-sm py-4 text-center">아직 올린 글이 없습니다. 위에서 첫 글을 등록해보세요.</p>`;
            return;
        }
        const urlMap = await signedUrlMap(posts.flatMap(p => p.photos || []));
        listHost.innerHTML = `<div class="space-y-3">${posts.map(p => `
            <div class="border rounded p-3">
                <div class="flex items-start justify-between gap-2 mb-1">
                    <span class="px-2 py-0.5 rounded bg-gray-800 text-white text-xs">${monthLabel(p.year_month)}</span>
                    <div class="flex gap-1 flex-shrink-0">
                        <button class="wb-edit text-xs px-2 py-1 bg-gray-200 rounded" data-id="${p.id}">수정</button>
                        <button class="wb-del text-xs px-2 py-1 bg-red-100 text-red-700 rounded" data-id="${p.id}">삭제</button>
                    </div>
                </div>
                <div class="font-semibold">${esc(p.title)}</div>
                <div class="text-xs text-gray-400 mb-1">작성 ${dayjs(p.created_at).format('YYYY-MM-DD HH:mm')}</div>
                ${p.body ? `<div class="text-sm text-gray-700" style="white-space:pre-wrap">${esc(p.body)}</div>` : ''}
                ${p.link_url ? `<a href="${esc(p.link_url)}" target="_blank" rel="noopener" class="text-xs text-blue-600 underline break-all">${esc(p.link_url)}</a>` : ''}
                ${photoGridHTML(p.photos, urlMap)}
            </div>`).join('')}</div>`;

        bindPhotoOpen(listHost);

        listHost.querySelectorAll('.wb-edit').forEach(b => {
            b.onclick = async () => {
                const post = posts.find(x => String(x.id) === b.dataset.id);
                if (!post) return;
                editingId = post.id;
                photos = Array.isArray(post.photos) ? [...post.photos] : [];
                $('#wb-form-title').textContent = '✏️ 글 수정';
                $('#wb-submit').textContent = '수정 저장';
                $('#wb-cancel-edit').classList.remove('hidden');
                $('#wb-ym').value = post.year_month;
                $('#wb-title').value = post.title;
                $('#wb-body').value = post.body || '';
                $('#wb-link').value = post.link_url || '';
                await paintThumbs();
                $('#wb-form-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
            };
        });

        listHost.querySelectorAll('.wb-del').forEach(b => {
            b.onclick = async () => {
                if (!confirm('이 글을 삭제할까요? (실수로 지웠다면 관리자에게 요청해 복원할 수 있습니다)')) return;
                try {
                    await deleteWelfarePost(Number(b.dataset.id));
                    if (editingId === Number(b.dataset.id)) await resetForm();
                    await refreshList();
                } catch (e) { alert('삭제 실패: ' + e.message); }
            };
        });
    }

    await refreshList();
}

// ============================================================
// 관리자 화면 — 전체 글 열람 (월/직원 필터)
// ============================================================
function adminShowsTest() {
    return state.userRole === 'admin' ? state.showTestEmployeesAdmin : state.showTestEmployees;
}

// 이행월 배정 — 그 직원의 활성 진료 건 중 대상 월까지 이미 시작된 것만 (이행체크 탭과 동일 규칙).
function eligibleActiveRecords(employeeId, ym) {
    return (state.welfare?.records || [])
        .filter(r => r.status === 'Active' && r.employee_id === employeeId)
        .filter(r => dayjs(r.start_date).startOf('month').format('YYYY-MM') <= ym);
}

// 이행월 배정 배지 — committed/pending 맵(모든 달 포함)에서 특정 월만 골라 상태 판정.
function fulfillStatusFor(employeeId, ym, committed, pending) {
    const elig = eligibleActiveRecords(employeeId, ym);
    if (!elig.length) return { cls: 'bg-gray-100 text-gray-400', label: '대상 진료 없음 (시작 전)' };
    let doneCnt = 0, pendCnt = 0;
    elig.forEach(r => {
        const p = pending[`${r.id}_${ym}`], c = committed[`${r.id}_${ym}`];
        if (p) pendCnt++;
        const src = p ? p.payload : c;
        if (src && (src.fulfilled === true || src.fulfilled === 'true')) doneCnt++;
    });
    if (pendCnt > 0) return { cls: 'bg-yellow-200 text-yellow-800', label: '승인 대기' };
    if (doneCnt === elig.length) return { cls: 'bg-green-500 text-white', label: '이행 인정됨' };
    if (doneCnt > 0) return { cls: 'bg-green-100 text-green-700', label: `일부 인정 (${doneCnt}/${elig.length})` };
    return { cls: 'bg-white text-gray-400 border', label: '미인정' };
}

// ── 미션 대상·시행 판정 (전체 글 상단 현황 / 월별 보기 / 직원별 보기 공용) ──
// 그 달에 미션이 필요한 진료 건인가 — 그 달까지 시작됐고, 아직 완납 전이거나 그 달 이행이 인정된 건.
// (완납된 건은 더 이상 미션이 필요 없지만, 이행이 인정된 지난 달은 "한 달"로 남긴다)
function isTargetRecord(r, ym, ctx) {
    if (r.status !== 'Active') return false;
    if (dayjs(r.start_date).startOf('month').format('YYYY-MM') > ym) return false;
    const cfg = state.welfare?.config;
    if (!cfg) return true;
    if (computeRemaining(r, ctx.byRec[r.id] || [], cfg).remaining > 0) return true;
    const c = ctx.committed[`${r.id}_${ym}`];
    return !!(c && c.fulfilled === true);
}

// 직원의 그 달 상태. 대상이 아니면 null.
// done(한 사람) = 그 달 미션 글을 올렸거나 그 달 이행이 인정됨.
function missionState(empId, ym, ctx) {
    const recs = (state.welfare?.records || []).filter(r => r.employee_id === empId && isTargetRecord(r, ym, ctx));
    if (!recs.length) return null;
    const st = fulfillStatusFor(empId, ym, ctx.committed, ctx.pending);
    const approved = st.label === '이행 인정됨';
    const cnt = ctx.postCnt[`${empId}_${ym}`] || 0;
    return { cnt, approved, waiting: st.label === '승인 대기', done: cnt > 0 || approved };
}

function missionStateText(ms) {
    if (!ms) return '대상 아님';
    if (!ms.done) return '미등록';
    return [ms.cnt ? `글 ${ms.cnt}건` : '', ms.approved ? '✓ 인정' : (ms.waiting ? '승인 대기' : '')].filter(Boolean).join(' · ');
}

// 복지 진료 기록이 있는 직원 전원 (테스트 직원은 토글 따름). [{id, name}] 이름순.
function welfareEmployees() {
    const map = new Map();
    (state.welfare?.records || []).forEach(r => {
        if (r.status !== 'Active' || !r.employee) return;
        if (!adminShowsTest() && isTestEmployee(r.employee)) return;
        map.set(r.employee_id, r.employee.name || '?');
    });
    return [...map].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
}

const DONE_BOX = 'bg-green-100 border-green-400 text-green-900';
const TODO_BOX = 'bg-red-100 border-red-400 text-red-900';
const NA_BOX   = 'bg-gray-100 border-gray-300 text-gray-500';
const boxOf = ms => !ms ? NA_BOX : (ms.done ? DONE_BOX : TODO_BOX);

export async function renderBoardAdminSection(pane) {
    if (!pane) return;
    state.welfareBoard ??= { ym: '', empId: '', view: 'active' };
    const f = state.welfareBoard;
    const months = monthOptions().slice().reverse();
    const thisMonth = currentYearMonth();
    if (f.view === 'month' && !f.ym) f.ym = thisMonth;   // 월별 보기는 항상 한 달을 본다
    const tabCls = v => (f.view === v || (v === 'active' && !['month', 'emp', 'trash'].includes(f.view)))
        ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600';

    pane.innerHTML = `
        <div class="bg-blue-50 border border-blue-200 rounded p-3 mb-4 text-sm">
            <span class="font-bold text-blue-800">📸 미션 게시판</span> —
            직원들이 올린 <b>블로그 글 / 미션 인증</b>입니다. 사진을 클릭하면 원본이 열립니다.
            <span class="block text-xs text-blue-600 mt-1">※ 삭제해도 바로 없어지지 않고 휴지통으로 이동합니다. 실수로 지웠으면 휴지통에서 복원하세요.</span>
        </div>
        <div class="flex gap-2 mb-3 flex-wrap">
            <button data-view="active" data-keep-enabled class="wba-tab px-3 py-1.5 rounded text-sm font-semibold ${tabCls('active')}">📋 전체 글</button>
            <button data-view="month" data-keep-enabled class="wba-tab px-3 py-1.5 rounded text-sm font-semibold ${tabCls('month')}">📅 월별 보기</button>
            <button data-view="emp" data-keep-enabled class="wba-tab px-3 py-1.5 rounded text-sm font-semibold ${tabCls('emp')}">👤 직원별 보기</button>
            <button data-view="trash" data-keep-enabled class="wba-tab px-3 py-1.5 rounded text-sm font-semibold ${tabCls('trash')}">🗑 휴지통</button>
        </div>
        <div class="flex flex-wrap gap-2 items-end mb-3">
            <div class="${f.view === 'emp' ? 'hidden' : ''}">
                <label class="block text-xs font-semibold mb-1">해당 월</label>
                <select id="wba-ym" data-keep-enabled class="border p-2 rounded text-sm">
                    ${f.view === 'month' ? '' : '<option value="">전체 월</option>'}
                    ${months.map(m => `<option value="${m}" ${f.ym === m ? 'selected' : ''}>${monthLabel(m)}${m === thisMonth ? ' (이번 달)' : ''}</option>`).join('')}
                </select>
            </div>
            <div class="${f.view === 'month' ? 'hidden' : ''}">
                <label class="block text-xs font-semibold mb-1">직원</label>
                <select id="wba-emp" data-keep-enabled class="border p-2 rounded text-sm"><option value="">전체</option></select>
            </div>
            <button id="wba-reload" data-keep-enabled class="px-3 py-2 bg-gray-200 rounded text-sm">새로고침</button>
            <div class="flex items-center gap-3 text-xs text-gray-600 ${['month', 'emp'].includes(f.view) ? '' : 'hidden'}">
                <span class="flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm bg-green-200 border border-green-400"></span>미션 함</span>
                <span class="flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm bg-red-200 border border-red-400"></span>아직 안 함</span>
            </div>
            <div id="wba-summary" class="text-sm text-gray-600 ml-auto"></div>
        </div>
        <div id="wba-targets"></div>
        <div id="wba-list"><div class="text-center text-gray-500 py-8">불러오는 중...</div></div>`;

    const $ = sel => pane.querySelector(sel);
    const listHost = $('#wba-list');

    async function load() {
        const view = ['month', 'emp', 'trash'].includes(f.view) ? f.view : 'active';
        const isTrash = view === 'trash';
        // 직원별 보기는 모든 달이 필요하므로 월 조건 없이 불러온다.
        const ymFilter = view === 'emp' ? null : (f.ym || null);
        let posts = [];
        try {
            posts = isTrash
                ? await loadDeletedWelfarePosts({ yearMonth: ymFilter })
                : await loadWelfarePosts({ yearMonth: ymFilter });
        } catch (e) {
            listHost.innerHTML = `<p class="text-red-600 p-4">불러오기 실패: ${esc(e.message)}</p>`;
            return;
        }

        // 테스트 직원은 토글에 따라 제외 (복지 탭 다른 화면과 동일 규칙)
        if (!adminShowsTest()) posts = posts.filter(p => !isTestEmployee(p.employee));

        // 이행 데이터 — 대상 진료 건들의 전체 달 committed/pending 을 한 번에 불러와 카드·현황에서 조회.
        // (year_month 필터 없이 전부 불러오므로, 관리자가 배정 월을 바꿔도 재조회 없이 즉시 배지 갱신 가능)
        const ctx = { committed: {}, pending: {}, byRec: {}, postCnt: {} };
        if (!isTrash) {
            try {
                if (!(state.welfare?.records || []).length) state.welfare.records = await loadAllRecords();
                if (!state.welfare.config) state.welfare.config = await loadConfig();
            } catch (e) { console.warn('[board] 복지 기록 로드 실패:', e.message); }
            const recordIds = (state.welfare?.records || []).filter(r => r.status === 'Active').map(r => r.id);
            if (recordIds.length) {
                [ctx.committed, ctx.pending] = await Promise.all([
                    loadFulfillmentForRecords(recordIds),
                    loadAllPendingFulfillment(),
                ]);
            }
            Object.values(ctx.committed).forEach(row => { (ctx.byRec[row.record_id] ??= []).push(row); });
            posts.forEach(p => { const k = `${p.employee_id}_${p.year_month}`; ctx.postCnt[k] = (ctx.postCnt[k] || 0) + 1; });
        }

        // 직원 필터 옵션 — 전체 글·휴지통은 실제 글이 있는 직원만, 직원별 보기는 복지 대상 직원 전원(+글 쓴 직원)
        const empSel = $('#wba-emp');
        const emps = view === 'emp' ? welfareEmployees() : [];
        posts.forEach(p => {
            if (p.employee && !emps.some(e => e.id === p.employee.id)) emps.push({ id: p.employee.id, name: p.employee.name });
        });
        emps.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
        empSel.innerHTML = `<option value="">전체 직원</option>` + emps.map(e =>
            `<option value="${e.id}" ${String(f.empId) === String(e.id) ? 'selected' : ''}>${esc(e.name)}</option>`).join('');

        const canDelete = state.userRole === 'admin';
        let urlMap = {};
        let shown = [];   // 이번에 화면에 카드로 그려지는 글 (버튼 동작에서 글을 찾을 때 사용)

        const cardHTML = (p) => {
            const st = isTrash ? null : fulfillStatusFor(p.employee_id, p.year_month, ctx.committed, ctx.pending);
            return `
            <div class="border rounded p-3 bg-white ${isTrash ? 'opacity-75' : ''}">
                <div class="flex items-start justify-between gap-2 mb-1">
                    <div class="flex items-center gap-1 flex-wrap">
                        <span class="px-2 py-0.5 rounded bg-gray-800 text-white text-xs">${esc(p.employee?.name || '?')}</span>
                        <span class="px-2 py-0.5 rounded bg-gray-100 border text-xs">${monthLabel(p.year_month)}</span>
                        ${isTrash ? `<span class="px-2 py-0.5 rounded bg-red-100 text-red-700 border border-red-200 text-xs">삭제됨 ${dayjs(p.deleted_at).format('MM-DD HH:mm')}</span>` : ''}
                    </div>
                    ${canDelete ? (isTrash
                        ? `<div class="flex gap-1 flex-shrink-0">
                               <button class="wba-restore text-xs px-2 py-1 bg-green-100 text-green-700 rounded" data-id="${p.id}">♻ 복원</button>
                               <button class="wba-purge text-xs px-2 py-1 bg-red-600 text-white rounded" data-id="${p.id}">영구삭제</button>
                           </div>`
                        : `<button class="wba-del text-xs px-2 py-1 bg-red-100 text-red-700 rounded flex-shrink-0" data-id="${p.id}">삭제</button>`
                    ) : ''}
                </div>
                <div class="font-semibold">${esc(p.title)}</div>
                <div class="text-xs text-gray-500 mb-1">올린 날 ${dayjs(p.created_at).format('YYYY-MM-DD HH:mm')}${dayjs(p.created_at).format('YYYY-MM') > p.year_month ? ' <span class="px-1 rounded bg-red-100 text-red-700 font-semibold">해당 월 지나서 올림</span>' : ''}</div>
                ${p.body ? `<div class="text-sm text-gray-700" style="white-space:pre-wrap">${esc(p.body)}</div>` : ''}
                ${p.link_url ? `<a href="${esc(p.link_url)}" target="_blank" rel="noopener" class="text-xs text-blue-600 underline break-all">${esc(p.link_url)}</a>` : ''}
                ${photoGridHTML(p.photos, urlMap)}
                ${!isTrash ? `
                <div class="mt-2 pt-2 border-t flex items-center gap-2 flex-wrap wba-assign" data-post="${p.id}" data-emp="${p.employee_id}">
                    <span class="text-xs text-gray-500">이행월 배정</span>
                    <input type="month" class="wba-assign-ym border p-1 rounded text-xs" value="${p.year_month}">
                    <button class="wba-assign-btn px-2 py-1 bg-blue-600 text-white rounded text-xs">이 달 이행 인정</button>
                    <span class="wba-assign-status px-2 py-0.5 rounded text-xs ${st.cls}">${st.label}</span>
                </div>` : ''}
            </div>`;
        };
        const cardsGrid = list => `<div class="grid grid-cols-1 lg:grid-cols-2 gap-3">${list.map(cardHTML).join('')}</div>`;
        // 색 구분 묶음 — 제목 줄 + 글 카드들(없으면 안내 문구)
        const sectionHTML = (title, ms, list) => `
            <div class="border rounded mb-3 overflow-hidden ${boxOf(ms)}">
                <div class="px-3 py-2 text-sm"><b>${title}</b> <span class="text-xs ml-1">${missionStateText(ms)}</span></div>
                <div class="p-3 bg-white bg-opacity-60">
                    ${list.length ? cardsGrid(list) : `<div class="text-sm text-gray-500">올린 글이 없습니다.</div>`}
                </div>
            </div>`;

        if (view === 'month') {
            // ── 월별 보기: 그 달 대상자 전원을 한 사람씩, 안 한 사람이 앞 ──
            const ym = f.ym || thisMonth;
            const rows = welfareEmployees()
                .map(e => ({ ...e, ms: missionState(e.id, ym, ctx) }))
                .filter(r => r.ms)
                .sort((a, b) => (a.ms.done - b.ms.done) || a.name.localeCompare(b.name, 'ko'));
            const targetIds = new Set(rows.map(r => r.id));
            const others = posts.filter(p => !targetIds.has(p.employee_id));   // 대상이 아닌데 글을 올린 경우
            shown = posts;
            urlMap = await signedUrlMap(shown.flatMap(p => p.photos || []));
            const doneCnt = rows.filter(r => r.ms.done).length;
            $('#wba-summary').textContent = `${monthLabel(ym)} · 대상 ${rows.length}명 · 함 ${doneCnt}명 · 안 함 ${rows.length - doneCnt}명`;
            renderTargets(null, ctx);
            listHost.innerHTML = (rows.length
                ? rows.map(r => sectionHTML(esc(r.name), r.ms, posts.filter(p => p.employee_id === r.id))).join('')
                : `<div class="text-center text-gray-500 py-10">${monthLabel(ym)} 미션 대상자가 없습니다.</div>`)
                + (others.length ? sectionHTML('이 달 대상이 아닌 직원의 글', null, others) : '');
        } else if (view === 'emp') {
            // ── 직원별 보기: 직원마다 최근 12개월을 달 칸으로. 직원을 고르면 달별 글까지 ──
            const ymList = monthOptions().filter(m => m <= thisMonth || ctx.postCnt[`${f.empId}_${m}`]);
            const list = f.empId ? emps.filter(e => String(e.id) === String(f.empId)) : emps;
            const blocks = list.map(e => {
                const cells = ymList.map(m => ({ ym: m, ms: missionState(e.id, m, ctx), cnt: ctx.postCnt[`${e.id}_${m}`] || 0 }))
                    .filter(c => c.ms || c.cnt);
                const need = cells.filter(c => c.ms).length, done = cells.filter(c => c.ms && c.ms.done).length;
                return { e, cells, need, done };
            });
            const picked = f.empId ? blocks[0] : null;
            shown = picked ? posts.filter(p => String(p.employee_id) === String(f.empId)) : [];
            urlMap = await signedUrlMap(shown.flatMap(p => p.photos || []));
            $('#wba-summary').textContent = picked
                ? `${picked.e.name} · 대상 ${picked.need}개월 중 ${picked.done}개월 함`
                : `직원 ${blocks.length}명 · 최근 12개월`;
            renderTargets(null, ctx);
            if (!blocks.length) {
                listHost.innerHTML = `<div class="text-center text-gray-500 py-10">복지 대상 직원이 없습니다.</div>`;
            } else {
                listHost.innerHTML = blocks.map(b => `
                    <div class="border rounded p-3 mb-3 bg-white">
                        <div class="flex items-center gap-2 flex-wrap mb-2">
                            <span class="font-bold">${esc(b.e.name)}</span>
                            <span class="text-xs text-gray-500">대상 ${b.need}개월 중 ${b.done}개월 함${b.need - b.done ? ` · <b class="text-red-600">${b.need - b.done}개월 안 함</b>` : ''}</span>
                            ${picked ? '' : `<button data-keep-enabled data-emp="${b.e.id}" class="wba-pick-emp text-xs px-2 py-1 bg-gray-200 rounded ml-auto">글 보기</button>`}
                        </div>
                        <div class="flex gap-2 flex-wrap">
                            ${b.cells.length ? b.cells.map(c => `
                                <button data-keep-enabled data-ym="${c.ym}" title="누르면 ${monthLabel(c.ym)} 월별 보기로 이동"
                                    class="wba-pick-ym px-2 py-1 rounded border text-xs ${boxOf(c.ms)}">
                                    <b>${c.ym.slice(2).replace('-', '.')}</b><span class="block">${missionStateText(c.ms)}${!c.ms && c.cnt ? ` · 글 ${c.cnt}건` : ''}</span>
                                </button>`).join('') : '<span class="text-sm text-gray-400">최근 12개월 안에 대상 달이 없습니다.</span>'}
                        </div>
                    </div>`).join('')
                    + (picked ? picked.cells.slice().reverse().map(c =>
                        sectionHTML(monthLabel(c.ym), c.ms, shown.filter(p => p.year_month === c.ym))).join('') : '');
            }
        } else {
            // ── 전체 글 / 휴지통 ──
            const filtered = f.empId ? posts.filter(p => String(p.employee_id) === String(f.empId)) : posts;
            shown = filtered;
            $('#wba-summary').textContent = isTrash
                ? `휴지통 ${filtered.length}건`
                : `${filtered.length}건 · 참여 직원 ${new Set(filtered.map(p => p.employee_id)).size}명`;
            renderTargets(isTrash ? null : posts, ctx);
            if (!filtered.length) {
                listHost.innerHTML = `<div class="text-center text-gray-500 py-10">${isTrash ? '휴지통이 비어 있습니다.' : '해당 조건의 글이 없습니다.'}</div>`;
                return;
            }
            urlMap = await signedUrlMap(filtered.flatMap(p => p.photos || []));
            listHost.innerHTML = cardsGrid(filtered);
        }

        bindPhotoOpen(listHost);
        listHost.querySelectorAll('.wba-pick-emp').forEach(b => {
            b.onclick = () => { f.empId = b.dataset.emp; load(); };
        });
        listHost.querySelectorAll('.wba-pick-ym').forEach(b => {
            b.onclick = () => { f.view = 'month'; f.ym = b.dataset.ym; f.empId = ''; renderBoardAdminSection(pane); };
        });
        listHost.querySelectorAll('.wba-del').forEach(b => {
            b.onclick = async () => {
                if (!confirm('이 글을 휴지통으로 이동할까요? (직원이 올린 글입니다 — 필요하면 휴지통에서 복원할 수 있습니다)')) return;
                try { await deleteWelfarePost(Number(b.dataset.id)); await load(); }
                catch (e) { alert('삭제 실패: ' + e.message); }
            };
        });
        listHost.querySelectorAll('.wba-restore').forEach(b => {
            b.onclick = async () => {
                try { await restoreWelfarePost(Number(b.dataset.id)); await load(); }
                catch (e) { alert('복원 실패: ' + e.message); }
            };
        });
        listHost.querySelectorAll('.wba-purge').forEach(b => {
            b.onclick = async () => {
                if (!confirm('정말 영구 삭제할까요?\n직원이 올린 원본 데이터(글+사진)가 완전히 사라지며 되돌릴 수 없습니다.\n(스팸·오등록 등 실제로 무효한 글일 때만 사용하세요)')) return;
                try { await purgeWelfarePost(Number(b.dataset.id)); await load(); }
                catch (e) { alert('영구 삭제 실패: ' + e.message); }
            };
        });

        // 이행월 배정 — 기본값은 글의 작성월(year_month). 관리자/매니저가 다른 달로 바꿔 배정 가능.
        if (!isTrash) {
            listHost.querySelectorAll('.wba-assign-ym').forEach(inp => {
                inp.addEventListener('change', () => {
                    const wrap = inp.closest('.wba-assign');
                    const empId = Number(wrap.dataset.emp);
                    const badge = wrap.querySelector('.wba-assign-status');
                    const st = fulfillStatusFor(empId, inp.value, ctx.committed, ctx.pending);
                    badge.className = `wba-assign-status px-2 py-0.5 rounded text-xs ${st.cls}`;
                    badge.textContent = st.label;
                });
            });
            listHost.querySelectorAll('.wba-assign-btn').forEach(btn => {
                btn.onclick = async () => {
                    const wrap = btn.closest('.wba-assign');
                    const empId = Number(wrap.dataset.emp);
                    const postId = Number(wrap.dataset.post);
                    const ym = wrap.querySelector('.wba-assign-ym').value;
                    if (!ym) { alert('배정할 월을 선택하세요.'); return; }
                    const elig = eligibleActiveRecords(empId, ym);
                    if (!elig.length) { alert(`${monthLabel(ym)} 에는 아직 시작되지 않은 진료라 대상 진료 기록이 없습니다.`); return; }
                    const post = shown.find(x => x.id === postId);
                    btn.disabled = true; btn.textContent = '저장 중…';
                    try {
                        let staged = false;
                        for (const r of elig) {
                            const res = await upsertFulfillment(r.id, ym, true, `미션 게시판: ${post?.title || ''}`, []);
                            staged = staged || res.staged;
                        }
                        if (typeof window.showToast === 'function') {
                            window.showToast(staged ? '임시저장됨 — 관리자 승인 후 반영' : `${monthLabel(ym)} 이행 인정 저장됨`);
                        }
                        await load();
                    } catch (e) {
                        alert('이행 인정 저장 실패: ' + e.message);
                        btn.disabled = false; btn.textContent = '이 달 이행 인정';
                    }
                };
            });
        }
    }

    // 전체 글 상단의 미션 대상자 현황 — 그 달 대상자 전원을 이름 칸으로, 한 사람(초록)·안 한 사람(빨강).
    // 월 필터가 "전체 월" 이면 이번 달 기준. posts 가 null 이면(월별·직원별·휴지통) 숨긴다.
    function renderTargets(posts, ctx) {
        const host = $('#wba-targets');
        if (!posts) { host.innerHTML = ''; return; }
        const ym = f.ym || thisMonth;
        const rows = welfareEmployees()
            .map(e => ({ ...e, ms: missionState(e.id, ym, ctx) }))
            .filter(r => r.ms)
            .sort((a, b) => (a.ms.done - b.ms.done) || a.name.localeCompare(b.name, 'ko'));
        if (!rows.length) {
            host.innerHTML = `<div class="border rounded p-3 mb-3 bg-white text-sm text-gray-500">${monthLabel(ym)} 미션 대상자가 없습니다.</div>`;
            return;
        }
        const doneCnt = rows.filter(r => r.ms.done).length;
        host.innerHTML = `
            <div class="border rounded p-3 mb-3 bg-white">
                <div class="flex items-center gap-3 flex-wrap mb-2">
                    <span class="font-bold text-sm">👥 ${monthLabel(ym)} 미션 대상자 ${rows.length}명</span>
                    <span class="text-xs flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm bg-green-200 border border-green-400"></span>미션 함 ${doneCnt}명</span>
                    <span class="text-xs flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm bg-red-200 border border-red-400"></span>아직 안 함 ${rows.length - doneCnt}명</span>
                    ${f.ym ? '' : '<span class="text-xs text-gray-400">※ 월을 고르면 그 달 기준으로 바뀝니다</span>'}
                </div>
                <div class="flex gap-2 flex-wrap">
                    ${rows.map(r => `
                        <button data-keep-enabled data-emp="${r.id}" ${r.ms.cnt ? '' : 'disabled'} title="${r.ms.cnt ? '누르면 이 직원 글만 보기 (다시 누르면 해제)' : '이 달에 올린 글이 없습니다'}"
                            class="wba-target px-3 py-1.5 rounded border text-sm ${boxOf(r.ms)} ${String(f.empId) === String(r.id) ? 'ring-2 ring-blue-500' : ''}">
                            <b>${esc(r.name)}</b>
                            <span class="text-xs ml-1">${missionStateText(r.ms)}</span>
                        </button>`).join('')}
                </div>
            </div>`;
        host.querySelectorAll('.wba-target:not([disabled])').forEach(b => {
            b.onclick = () => { f.empId = String(f.empId) === b.dataset.emp ? '' : b.dataset.emp; load(); };
        });
    }

    pane.querySelectorAll('.wba-tab').forEach(b => {
        b.addEventListener('click', () => {
            f.view = b.dataset.view; f.empId = '';
            if (f.view === 'month' && !f.ym) f.ym = thisMonth;
            renderBoardAdminSection(pane);
        });
    });
    $('#wba-ym').addEventListener('change', e => { f.ym = e.target.value; load(); });
    $('#wba-emp').addEventListener('change', e => { f.empId = e.target.value; load(); });
    $('#wba-reload').addEventListener('click', () => load());

    await load();
}
