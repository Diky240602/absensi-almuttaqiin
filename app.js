// =================================================================
// STATE GLOBAL APLIKASI SIRAH - MTsS AL-MUTTAQIIN
// =================================================================
let currentUser = null;
let activePeriod = null;
let allPeriods = [];
let allClasses = [];
let allUsersList = [];

// State Absensi Harian
let dailyDate = getTodayISO();
let dailyClassId = null;
let dailyStudents = [];
let dailyAttendanceMap = {}; // student_id -> { status, note, recorded_by, updated_at }
let dailyHoliday = null;

// State Import Excel
let parsedExcelStudents = [];

// State Naik Kelas / Tamat
let promoteCandidates = { 7: [], 8: [], 9: [] };

// State Modul SIRAH (Kegiatan Rutinitas Per Siswa)
let routineActivities = [];
let routineDate = getTodayISO();
let routineClassId = null;
let routineState = {}; // student_id -> 'H' | 'T' | 'I'
let routineStudentsCache = [];
let routineAttendanceMap = {}; // student_id -> 'H' | 'S' | 'I' | 'A' (sinkron dari Absensi)
let routineHoliday = null;

// State Keterlambatan Siswa (Guru Piket)
let lateAllStudentsCache = [];

// State Rekapitulasi (Absensi / Kegiatan / Terlambat)
let currentRecapType = 'absensi'; // 'absensi' | 'kegiatan' | 'terlambat'
let currentRecapMatrixData = null;

// State Laporan WhatsApp (Untuk Komunitas WA, Grup Guru & Kepala Madrasah)
let latestMonitoringReportText = '';

// =================================================================
// UTILITAS DASAR
// =================================================================
function getTodayISO() {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now - offset).toISOString().split('T')[0];
}

// Helper aman untuk menyisipkan JSON ke dalam atribut HTML onclick='...'
function escapeJsonAttr(obj) {
    return JSON.stringify(obj)
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ATURAN KUNCI EDIT: Admin bebas kapan pun; selain Admin HANYA hari ini saja
function canEditDate(targetDateISO) {
    if (!currentUser) return false;
    if (currentUser.role === 'ADMIN') return true;
    if (currentUser.role === 'KEPALA_MADRASAH') return false;
    return targetDateISO === getTodayISO();
}

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `fixed top-4 right-4 z-50 px-4 py-3 rounded-xl shadow-lg text-white text-sm font-medium transition-all duration-300 ${
        type === 'error' ? 'bg-rose-600' : type === 'warning' ? 'bg-amber-600' : 'bg-emerald-600'
    }`;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3200);
}

function setLoading(isLoading) {
    const el = document.getElementById('loadingOverlay');
    if (el) el.classList.toggle('hidden', !isLoading);
}

function formatTimeID(isoString) {
    if (!isoString) return '-';
    const d = new Date(isoString);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';
}

function getMonthDays(year, month) {
    return new Date(year, month, 0).getDate();
}

function isSunday(year, month, day) {
    return new Date(year, month - 1, day).getDay() === 0;
}

// =================================================================
// INISIALISASI AWAL & LOGIN
// =================================================================
document.addEventListener('DOMContentLoaded', async () => {
    await loadInitialMeta();
    const saved = sessionStorage.getItem('absensi_user');
    if (saved) {
        try {
            currentUser = JSON.parse(saved);
            enterApp();
        } catch (e) {
            sessionStorage.removeItem('absensi_user');
        }
    }
});

async function loadInitialMeta() {
    try {
        setLoading(true);
        const [periodsRes, classesRes, usersRes] = await Promise.all([
            db.from('academic_periods').select('*').order('created_at', { ascending: false }),
            db.from('classes').select('*').order('level', { ascending: true }),
            // Hapus pin_plain agar PIN tidak bocor di halaman login publik
            db.from('users')
                .select('id, full_name, role, class_id, is_active, classes(name)')
                .eq('is_active', true)
                .order('role', { ascending: true })
        ]);

        if (periodsRes.error) throw periodsRes.error;
        if (classesRes.error) throw classesRes.error;
        if (usersRes.error) throw usersRes.error;

        allPeriods = periodsRes.data || [];
        activePeriod = allPeriods.find(p => p.is_active) || allPeriods[0] || null;
        allClasses = classesRes.data || [];
        allUsersList = usersRes.data || [];

        const selUser = document.getElementById('loginUserSelect');
        if (selUser) {
            selUser.innerHTML = '<option value="">-- Pilih Nama / Jabatan --</option>' +
                allUsersList.map(u => {
                    const cls = u.classes?.name ? ` (${u.classes.name})` : '';
                    return `<option value="${u.id}">${u.full_name}${cls}</option>`;
                }).join('');
        }
    } catch (err) {
        showToast('Gagal terhubung ke Supabase. Cek config.js!', 'error');
        console.error(err);
    } finally {
        setLoading(false);
    }
}

async function handleLogin(e) {
    e.preventDefault();
    const userId = document.getElementById('loginUserSelect').value;
    const pin = document.getElementById('loginPinInput').value.trim();

    if (!userId || !pin) {
        showToast('Pilih akun dan masukkan PIN!', 'warning');
        return;
    }

    try {
        setLoading(true);
        const { data, error } = await db.rpc('verify_user_login', {
            p_user_id: userId,
            p_pin: pin
        });

        if (error) throw error;
        if (!data || data.length === 0) {
            showToast('PIN salah atau akun tidak aktif!', 'error');
            return;
        }

        currentUser = data[0];
        sessionStorage.setItem('absensi_user', JSON.stringify(currentUser));
        document.getElementById('loginPinInput').value = '';
        showToast(`Selamat datang, ${currentUser.full_name}!`);
        enterApp();
    } catch (err) {
        showToast('Gagal login: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function handleLogout() {
    sessionStorage.removeItem('absensi_user');
    currentUser = null;
    lateAllStudentsCache = [];
    document.getElementById('appSection').classList.add('hidden');
    document.getElementById('loginSection').classList.remove('hidden');
}

function enterApp() {
    document.getElementById('loginSection').classList.add('hidden');
    document.getElementById('appSection').classList.remove('hidden');

    document.getElementById('headerUserName').textContent = currentUser.full_name;
    document.getElementById('headerUserRole').textContent = `${currentUser.role.replace(/_/g, ' ')}${currentUser.class_name ? ' • ' + currentUser.class_name : ''}`;
    document.getElementById('headerActivePeriod').textContent = activePeriod
        ? `${activePeriod.name} (${activePeriod.semester})`
        : 'Belum ada periode';

    const role = currentUser.role;
    const isAdmin = role === 'ADMIN';
    const isKepsek = role === 'KEPALA_MADRASAH';
    const isPiket = role === 'GURU_PIKET';

    document.querySelectorAll('.admin-only').forEach(el => {
        el.classList.toggle('hidden', !isAdmin);
    });

    const showNav = (id, show) => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('hidden', !show);
    };

    dailyClassId = currentUser.class_id || (allClasses[0]?.id ?? null);
    populateClassSelects();

    document.getElementById('dailyDateInput').value = dailyDate;
    const now = new Date();
    document.getElementById('recapMonthInput').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (isAdmin) {
        showNav('nav-monitoring', true);
        showNav('nav-absensi', true);
        showNav('nav-kegiatan', true);
        showNav('nav-terlambat', true);
        showNav('nav-rekap', true);
        showNav('nav-siswa', true);
        showNav('nav-pengaturan', true);
        switchTab('absensi');
    } else if (isKepsek) {
        showNav('nav-monitoring', true);
        showNav('nav-absensi', false);
        showNav('nav-kegiatan', false);
        showNav('nav-terlambat', true);
        showNav('nav-rekap', true);
        showNav('nav-siswa', false);
        showNav('nav-pengaturan', false);
        const rc = document.getElementById('recapClassSelect');
        if (rc) rc.disabled = false;
        switchTab('monitoring');
    } else if (isPiket) {
        showNav('nav-monitoring', false);
        showNav('nav-absensi', false);
        showNav('nav-kegiatan', false);
        showNav('nav-terlambat', true);
        showNav('nav-rekap', false);
        showNav('nav-siswa', false);
        showNav('nav-pengaturan', false);
        switchTab('terlambat');
    } else {
        // WALI_KELAS / SEKRETARIS
        showNav('nav-monitoring', false);
        showNav('nav-absensi', true);
        showNav('nav-kegiatan', true);
        showNav('nav-terlambat', false);
        showNav('nav-rekap', true);
        showNav('nav-siswa', false);
        showNav('nav-pengaturan', false);
        switchTab('absensi');
    }
}

function populateClassSelects() {
    const canPickAllClasses = currentUser.role === 'ADMIN' || currentUser.role === 'KEPALA_MADRASAH' || currentUser.role === 'GURU_PIKET';
    const classOptions = allClasses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');

    ['dailyClassSelect', 'routineClassSelect', 'recapClassSelect', 'studentFilterClass', 'studentFormClass', 'userFormClass'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (id === 'studentFilterClass') {
            el.innerHTML = `<option value="ALL">Semua Kelas</option>${classOptions}`;
        } else if (id === 'userFormClass') {
            el.innerHTML = `<option value="">-- Tidak terikat kelas --</option>${classOptions}`;
        } else {
            el.innerHTML = classOptions;
        }

        if ((id === 'dailyClassSelect' || id === 'routineClassSelect' || id === 'recapClassSelect') && !canPickAllClasses && currentUser.class_id) {
            el.value = currentUser.class_id;
            el.disabled = true;
        } else if ((id === 'dailyClassSelect' || id === 'routineClassSelect') && dailyClassId) {
            el.value = dailyClassId;
            el.disabled = !canPickAllClasses;
        } else {
            el.disabled = false;
        }
    });
}

// =================================================================
// NAVIGASI TAB
// =================================================================
function switchTab(tabName) {
    ['monitoring', 'absensi', 'kegiatan', 'terlambat', 'rekap', 'siswa', 'pengaturan'].forEach(t => {
        const view = document.getElementById(`view-${t}`);
        const navBtn = document.getElementById(`nav-${t}`);
        if (view) view.classList.toggle('hidden', t !== tabName);
        if (navBtn) {
            navBtn.classList.toggle('text-emerald-700', t === tabName);
            navBtn.classList.toggle('font-bold', t === tabName);
            navBtn.classList.toggle('text-slate-500', t !== tabName);
        }
    });

    if (tabName === 'monitoring') loadMonitoringDashboard();
    if (tabName === 'absensi') loadDailyAttendance();
    if (tabName === 'kegiatan') loadRoutineView();
    if (tabName === 'terlambat') loadLatenessView();
    if (tabName === 'rekap') loadRecap();
    if (tabName === 'siswa') loadStudentsTable();
    if (tabName === 'pengaturan') {
        loadAdminSettings();
        loadAdminRoutines();
    }
}

// =================================================================
// TAB 0: DASHBOARD MONITORING KEPALA MADRASAH & ADMIN (READ-ONLY)
// =================================================================
async function loadMonitoringDashboard() {
    const dateEl = document.getElementById('monDateInput');
    if (!dateEl) return;
    if (!dateEl.value) dateEl.value = getTodayISO();
    const targetDate = dateEl.value;
    if (!activePeriod) return;

    try {
        setLoading(true);
        const [attRes, rouRes, lateRes] = await Promise.all([
            db.from('attendance_records')
                .select('class_id, status, recorded_by, updated_at')
                .eq('period_id', activePeriod.id)
                .eq('date', targetDate),
            db.from('student_routine_logs')
                .select('class_id, status, recorded_by')
                .eq('period_id', activePeriod.id)
                .eq('date', targetDate),
            db.from('student_lateness')
                .select('*, students(full_name, nisn), classes(name)')
                .eq('period_id', activePeriod.id)
                .eq('date', targetDate)
                .order('created_at', { ascending: false })
        ]);

        if (attRes.error) throw attRes.error;
        if (rouRes.error) throw rouRes.error;
        if (lateRes.error) throw lateRes.error;

        const atts = attRes.data || [];
        const rous = rouRes.data || [];
        const lates = lateRes.data || [];

        let tH = 0, tSI = 0, tA = 0;
        atts.forEach(a => {
            if (a.status === 'H') tH++;
            else if (a.status === 'S' || a.status === 'I') tSI++;
            else if (a.status === 'A') tA++;
        });
        document.getElementById('monTotalH').textContent = tH;
        document.getElementById('monTotalSI').textContent = tSI;
        document.getElementById('monTotalA').textContent = tA;
        document.getElementById('monTotalLate').textContent = lates.length;

        const classCardsEl = document.getElementById('monClassCards');
        classCardsEl.innerHTML = allClasses.map(c => {
            const cAtt = atts.filter(a => a.class_id === c.id);
            const cRou = rous.filter(r => r.class_id === c.id);
            const cH = cAtt.filter(a => a.status === 'H').length;
            const cS = cAtt.filter(a => a.status === 'S').length;
            const cI = cAtt.filter(a => a.status === 'I').length;
            const cA = cAtt.filter(a => a.status === 'A').length;
            const absDone = cAtt.length > 0;
            const rouDone = cRou.length > 0;

            return `
            <div class="p-3 rounded-xl border ${absDone ? 'bg-emerald-50/50 border-emerald-200' : 'bg-slate-50 border-slate-200'} flex flex-wrap items-center justify-between gap-2">
                <div>
                    <div class="font-bold text-sm text-slate-800">${c.name}</div>
                    <div class="text-[11px] mt-0.5 flex flex-wrap gap-2">
                        <span class="${absDone ? 'text-emerald-700 font-semibold' : 'text-rose-600 font-semibold'}">
                            Absensi: ${absDone ? `✅ Sudah (${cH}H/${cS}S/${cI}I/${cA}A)` : '⏳ Belum Diabsen'}
                        </span>
                        <span class="${rouDone ? 'text-teal-700 font-semibold' : 'text-slate-400'}">
                            • Kegiatan: ${rouDone ? '✅ Sudah Lapor' : 'Belum'}
                        </span>
                    </div>
                </div>
            </div>`;
        }).join('');

        const monLateEl = document.getElementById('monLateList');
        if (lates.length === 0) {
            monLateEl.innerHTML = '<div class="text-xs text-slate-400 text-center py-4">Tidak ada siswa terlambat pada tanggal ini.</div>';
        } else {
            monLateEl.innerHTML = lates.map((l, i) => `
                <div class="p-2.5 rounded-xl border border-amber-200 bg-amber-50/40 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-slate-800 truncate">${i + 1}. ${l.students?.full_name || '-'} (${l.classes?.name || '-'})</div>
                        <div class="text-[11px] text-slate-600">${l.reason}${l.follow_up ? ' • ' + l.follow_up : ''}</div>
                    </div>
                    <span class="shrink-0 text-[11px] font-bold px-2 py-1 rounded-lg bg-amber-100 text-amber-800">${l.arrival_time || '-'}</span>
                </div>
            `).join('');
        }

        // Susun teks laporan WhatsApp otomatis (untuk Komunitas WA, Grup Guru & Kepsek)
        const tglIndo = new Date(targetDate + 'T00:00:00').toLocaleDateString('id-ID', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });

        const classLines = allClasses.map(c => {
            const cAtt = atts.filter(a => a.class_id === c.id);
            const cRou = rous.filter(r => r.class_id === c.id);
            const cH = cAtt.filter(a => a.status === 'H').length;
            const cS = cAtt.filter(a => a.status === 'S').length;
            const cI = cAtt.filter(a => a.status === 'I').length;
            const cA = cAtt.filter(a => a.status === 'A').length;
            const statusAbs = cAtt.length > 0 ? `✅ (${cH}H/${cS}S/${cI}I/${cA}A)` : '⏳ Belum diabsen';
            const statusKeg = cRou.length > 0 ? '✅ Sudah' : '⏳ Belum';
            return `• *${c.name}*: Absen ${statusAbs} | Kegiatan: ${statusKeg}`;
        }).join('\n');

        const lateLines = lates.length === 0
            ? 'Tidak ada siswa terlambat.'
            : lates.map((l, i) => `${i + 1}. ${l.students?.full_name || '-'} (${l.classes?.name || '-'}) - ${l.arrival_time || '-'} | ${l.reason}`).join('\n');

        latestMonitoringReportText =
`Assalamu'alaikum Wr. Wb.
*LAPORAN HARIAN SIRAH — MTSS AL-MUTTAQIIN*
📅 Hari/Tanggal: ${tglIndo}

*📊 Ringkasan Kehadiran:*
- Hadir (H): ${tH}
- Sakit/Izin (S/I): ${tSI}
- Alpa (A): ${tA}
- Terlambat: ${lates.length}

*📋 Status Per Kelas:*
${classLines}

*⏰ Siswa Terlambat:*
${lateLines}

Demikian laporan harian disampaikan. Terima kasih.
Wassalamu'alaikum Wr. Wb.`;

    } catch (err) {
        showToast('Gagal memuat dashboard monitoring: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// TAB TERLAMBAT (GURU PIKET, ADMIN & READ-ONLY KEPALA MADRASAH)
// =================================================================
async function loadLatenessView() {
    const dateEl = document.getElementById('lateDateInput');
    const timeEl = document.getElementById('lateTimeInput');
    const inputCard = document.getElementById('lateInputCard');
    const classFilter = document.getElementById('lateClassFilter');
    if (!dateEl) return;

    if (!dateEl.value) dateEl.value = getTodayISO();
    if (timeEl && !timeEl.value) {
        const now = new Date();
        timeEl.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }

    const targetDate = dateEl.value;
    const isReadOnly = !canEditDate(targetDate);
    if (inputCard) inputCard.classList.toggle('hidden', isReadOnly);

    if (classFilter && classFilter.options.length === 0) {
        classFilter.innerHTML = '<option value="ALL">Semua Kelas</option>' +
            allClasses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    }

    try {
        setLoading(true);
        if (lateAllStudentsCache.length === 0) {
            const { data } = await db.from('students')
                .select('id, nisn, full_name, gender, class_id, classes(name)')
                .eq('status', 'AKTIF')
                .order('full_name', { ascending: true });
            lateAllStudentsCache = data || [];
        }
        renderLateStudentOptions();

        const { data: lates, error } = await db.from('student_lateness')
            .select('*, students(full_name, nisn), classes(name)')
            .eq('period_id', activePeriod.id)
            .eq('date', targetDate)
            .order('created_at', { ascending: false });
        if (error) throw error;

        const listEl = document.getElementById('lateTodayList');
        const countEl = document.getElementById('lateTodayCount');
        const arr = lates || [];
        if (countEl) countEl.textContent = `${arr.length} siswa`;

        const lockNotice = (isReadOnly && currentUser?.role !== 'KEPALA_MADRASAH')
            ? `<div class="p-2.5 mb-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">🔒 Terkunci: Pengisian & penghapusan keterlambatan hanya dapat dilakukan di hari yang sama. Hubungi Admin untuk perubahan.</div>`
            : '';

        if (arr.length === 0) {
            listEl.innerHTML = lockNotice + '<div class="text-xs text-slate-400 text-center py-6">Belum ada catatan keterlambatan pada tanggal ini.</div>';
            return;
        }

        listEl.innerHTML = lockNotice + arr.map((l, idx) => `
            <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="text-xs font-bold text-slate-800 truncate">${idx + 1}. ${l.students?.full_name || '-'} <span class="font-normal text-slate-500">(${l.classes?.name || '-'})</span></div>
                    <div class="text-[11px] text-slate-600 mt-0.5">⏰ <strong>${l.arrival_time || '-'}</strong> • ${l.reason}</div>
                    <div class="text-[10px] text-slate-500">${l.follow_up || ''}${l.note ? ' • ' + l.note : ''} • Dicatat: ${l.recorded_by}</div>
                </div>
                ${!isReadOnly ? `
                    <button type="button" onclick="deleteLatenessRecord('${l.id}')"
                        class="shrink-0 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 text-[10px] font-bold hover:bg-rose-200">
                        Hapus
                    </button>
                ` : ''}
            </div>
        `).join('');
    } catch (err) {
        showToast('Gagal memuat keterlambatan: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function renderLateStudentOptions() {
    const classId = document.getElementById('lateClassFilter')?.value || 'ALL';
    const kw = (document.getElementById('lateSearchInput')?.value || '').trim().toLowerCase();
    const sel = document.getElementById('lateStudentSelect');
    if (!sel) return;

    const filtered = lateAllStudentsCache.filter(s => {
        const matchClass = classId === 'ALL' || s.class_id === classId;
        const matchKw = !kw || s.full_name.toLowerCase().includes(kw) || (s.nisn || '').includes(kw);
        return matchClass && matchKw;
    });

    sel.innerHTML = `<option value="">-- Pilih Siswa (${filtered.length} ditemukan) --</option>` +
        filtered.map(s => `<option value="${s.id}" data-class="${s.class_id}">${s.full_name} — ${s.classes?.name || '-'}</option>`).join('');
}

async function saveLatenessRecord(e) {
    e.preventDefault();
    const date = document.getElementById('lateDateInput').value || getTodayISO();
    if (!canEditDate(date)) {
        showToast('Input/edit keterlambatan hanya diperbolehkan di hari yang sama! Hubungi Admin.', 'error');
        return;
    }

    const sel = document.getElementById('lateStudentSelect');
    const studentId = sel.value;
    const classId = sel.selectedOptions[0]?.dataset?.class;
    const arrival_time = document.getElementById('lateTimeInput').value;
    const reason = document.getElementById('lateReasonSelect').value;
    const follow_up = document.getElementById('lateFollowUpSelect').value;
    const note = document.getElementById('lateNoteInput').value.trim() || null;

    if (!studentId || !classId || !activePeriod) {
        showToast('Pilih siswa terlebih dahulu!', 'warning');
        return;
    }

    try {
        setLoading(true);
        const { error } = await db.from('student_lateness').insert({
            period_id: activePeriod.id,
            class_id: classId,
            student_id: studentId,
            date,
            arrival_time,
            reason,
            follow_up,
            note,
            recorded_by: currentUser.full_name
        });
        if (error) throw error;

        document.getElementById('lateNoteInput').value = '';
        document.getElementById('lateSearchInput').value = '';
        showToast('Catatan keterlambatan berhasil disimpan!');
        await loadLatenessView();
    } catch (err) {
        showToast('Gagal menyimpan keterlambatan: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function deleteLatenessRecord(id) {
    const date = document.getElementById('lateDateInput').value || getTodayISO();
    if (!canEditDate(date)) {
        showToast('Hapus keterlambatan hanya diperbolehkan di hari yang sama! Hubungi Admin.', 'error');
        return;
    }
    if (!confirm('Hapus catatan keterlambatan ini?')) return;
    try {
        setLoading(true);
        const { error } = await db.from('student_lateness').delete().eq('id', id);
        if (error) throw error;
        showToast('Catatan keterlambatan dihapus.');
        await loadLatenessView();
    } catch (err) {
        showToast('Gagal menghapus: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// FITUR 1: ABSENSI HARIAN (DEFAULT HADIR + KUNCI HARI INI)
// =================================================================
async function loadDailyAttendance() {
    if (!activePeriod) {
        showToast('Belum ada Tahun Ajaran aktif!', 'warning');
        return;
    }

    dailyDate = document.getElementById('dailyDateInput').value || getTodayISO();
    dailyClassId = document.getElementById('dailyClassSelect').value;
    if (!dailyClassId) return;

    try {
        setLoading(true);
        const [studentsRes, attRes, holRes] = await Promise.all([
            db.from('students')
                .select('*')
                .eq('class_id', dailyClassId)
                .eq('status', 'AKTIF')
                .order('full_name', { ascending: true }),
            db.from('attendance_records')
                .select('*')
                .eq('period_id', activePeriod.id)
                .eq('class_id', dailyClassId)
                .eq('date', dailyDate),
            db.from('holidays')
                .select('*')
                .eq('period_id', activePeriod.id)
                .eq('date', dailyDate)
                .maybeSingle()
        ]);

        if (studentsRes.error) throw studentsRes.error;
        if (attRes.error) throw attRes.error;
        if (holRes.error) throw holRes.error;

        dailyStudents = studentsRes.data || [];
        dailyHoliday = holRes.data || null;
        dailyAttendanceMap = {};

        const savedRecords = attRes.data || [];
        let alreadySavedInfo = null;

        savedRecords.forEach(r => {
            dailyAttendanceMap[r.student_id] = {
                status: r.status,
                note: r.note || '',
                recorded_by: r.recorded_by,
                updated_at: r.updated_at
            };
            alreadySavedInfo = { by: r.recorded_by, at: r.updated_at };
        });

        dailyStudents.forEach(s => {
            if (!dailyAttendanceMap[s.id]) {
                dailyAttendanceMap[s.id] = { status: 'H', note: '' };
            }
        });

        const editable = canEditDate(dailyDate);
        const isAdmin = currentUser?.role === 'ADMIN';
        const holidayBanner = document.getElementById('holidayBanner');
        const btnHoliday = document.getElementById('btnToggleHoliday');
        const savedBadge = document.getElementById('alreadySavedBadge');
        const studentListContainer = document.getElementById('dailyStudentList');
        const btnSaveDaily = document.getElementById('btnSaveDaily');

        if (dailyHoliday) {
            holidayBanner.classList.remove('hidden');
            document.getElementById('holidayDescText').textContent = dailyHoliday.description;
            btnHoliday.textContent = 'Batalkan Hari Libur';
            btnHoliday.className = 'text-xs px-3 py-2 rounded-lg bg-slate-700 text-white font-semibold';
            btnHoliday.classList.toggle('hidden', !isAdmin);
            studentListContainer.classList.add('opacity-40', 'pointer-events-none');
            btnSaveDaily.classList.add('hidden');
        } else {
            holidayBanner.classList.add('hidden');
            btnHoliday.textContent = 'Tandai Hari Libur / Tidak Ada KBM';
            btnHoliday.className = 'text-xs px-3 py-2 rounded-lg bg-amber-100 text-amber-800 border border-amber-300 font-semibold';
            btnHoliday.classList.toggle('hidden', !isAdmin);
            studentListContainer.classList.toggle('opacity-60', !editable);
            studentListContainer.classList.toggle('pointer-events-none', !editable);
            studentListContainer.classList.remove('opacity-40');
            btnSaveDaily.classList.toggle('hidden', !editable);
        }

        if (alreadySavedInfo) {
            savedBadge.classList.remove('hidden');
            savedBadge.innerHTML = `✅ <strong>Sudah Diabsen</strong> oleh ${alreadySavedInfo.by} (${formatTimeID(alreadySavedInfo.at)})` +
                (!editable ? ` <span class="text-rose-600 font-bold">• 🔒 Terkunci (bukan hari ini)</span>` : '');
        } else if (!editable) {
            savedBadge.classList.remove('hidden');
            savedBadge.innerHTML = `🔒 <strong>Terkunci:</strong> Edit/input absensi hanya dapat dilakukan di hari yang sama. Hubungi Admin.`;
        } else {
            savedBadge.classList.add('hidden');
        }

        renderDailyStudentList();
    } catch (err) {
        showToast('Gagal memuat absensi: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function renderDailyStudentList() {
    const container = document.getElementById('dailyStudentList');
    if (dailyStudents.length === 0) {
        container.innerHTML = `<div class="text-center py-8 text-slate-400 text-sm bg-white rounded-xl border">Belum ada siswa aktif di kelas ini.</div>`;
        updateDailyCounters();
        return;
    }

    container.innerHTML = dailyStudents.map((s, idx) => {
        const rec = dailyAttendanceMap[s.id] || { status: 'H', note: '' };
        const st = rec.status;
        const btnClass = (val, activeColor) => st === val
            ? `${activeColor} text-white font-bold shadow-sm scale-105`
            : 'bg-slate-100 text-slate-600 hover:bg-slate-200';

        return `
        <div class="bg-white rounded-xl border border-slate-200 p-3 shadow-sm">
            <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                    <div class="text-xs text-slate-400">${idx + 1}. ${s.nisn} • ${s.gender}</div>
                    <div class="font-semibold text-slate-800 text-sm truncate">${s.full_name}</div>
                </div>
                <div class="flex gap-1 shrink-0">
                    <button type="button" onclick="setStudentStatus('${s.id}', 'H')" class="w-9 h-9 rounded-lg text-xs transition ${btnClass('H', 'bg-emerald-600')}">H</button>
                    <button type="button" onclick="setStudentStatus('${s.id}', 'S')" class="w-9 h-9 rounded-lg text-xs transition ${btnClass('S', 'bg-amber-500')}">S</button>
                    <button type="button" onclick="setStudentStatus('${s.id}', 'I')" class="w-9 h-9 rounded-lg text-xs transition ${btnClass('I', 'bg-sky-600')}">I</button>
                    <button type="button" onclick="setStudentStatus('${s.id}', 'A')" class="w-9 h-9 rounded-lg text-xs transition ${btnClass('A', 'bg-rose-600')}">A</button>
                </div>
            </div>
            ${st !== 'H' ? `
                <input type="text" value="${rec.note.replace(/"/g, '&quot;')}"
                    oninput="setStudentNote('${s.id}', this.value)"
                    placeholder="Catatan opsional (misal: Surat dokter / Acara keluarga)..."
                    class="mt-2 w-full text-xs px-3 py-1.5 rounded-lg border border-slate-300 focus:outline-none focus:border-emerald-500 bg-slate-50">
            ` : ''}
        </div>`;
    }).join('');

    updateDailyCounters();
}

function setStudentStatus(studentId, status) {
    if (!canEditDate(dailyDate)) return;
    if (!dailyAttendanceMap[studentId]) dailyAttendanceMap[studentId] = { status: 'H', note: '' };
    dailyAttendanceMap[studentId].status = status;
    if (status === 'H') dailyAttendanceMap[studentId].note = '';
    renderDailyStudentList();
}

function setStudentNote(studentId, note) {
    if (!canEditDate(dailyDate)) return;
    if (!dailyAttendanceMap[studentId]) dailyAttendanceMap[studentId] = { status: 'H', note: '' };
    dailyAttendanceMap[studentId].note = note;
}

function updateDailyCounters() {
    let H = 0, S = 0, I = 0, A = 0;
    dailyStudents.forEach(s => {
        const st = dailyAttendanceMap[s.id]?.status || 'H';
        if (st === 'H') H++;
        if (st === 'S') S++;
        if (st === 'I') I++;
        if (st === 'A') A++;
    });
    document.getElementById('cntH').textContent = H;
    document.getElementById('cntS').textContent = S;
    document.getElementById('cntI').textContent = I;
    document.getElementById('cntA').textContent = A;
}

async function saveDailyAttendance() {
    if (!canEditDate(dailyDate)) {
        showToast('Edit/simpan absensi hanya diperbolehkan di hari yang sama! Hubungi Admin.', 'error');
        return;
    }
    if (!activePeriod || !dailyClassId || dailyStudents.length === 0) return;

    const payload = dailyStudents.map(s => ({
        period_id: activePeriod.id,
        class_id: dailyClassId,
        student_id: s.id,
        date: dailyDate,
        status: dailyAttendanceMap[s.id]?.status || 'H',
        note: (dailyAttendanceMap[s.id]?.note || '').trim() || null,
        recorded_by: currentUser.full_name,
        updated_at: new Date().toISOString()
    }));

    try {
        setLoading(true);
        const { error } = await db
            .from('attendance_records')
            .upsert(payload, { onConflict: 'period_id,student_id,date' });

        if (error) throw error;
        showToast('Absensi hari ini berhasil disimpan!');
        await loadDailyAttendance();
    } catch (err) {
        showToast('Gagal menyimpan absensi: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function toggleHoliday() {
    if (!currentUser || currentUser.role !== 'ADMIN') {
        showToast('Hanya Admin yang dapat menandai atau membatalkan hari libur!', 'error');
        return;
    }
    if (!activePeriod) return;
    try {
        setLoading(true);
        if (dailyHoliday) {
            const { error } = await db.from('holidays').delete().eq('id', dailyHoliday.id);
            if (error) throw error;
            showToast('Status hari libur dibatalkan.');
        } else {
            const desc = prompt('Masukkan keterangan hari libur / tidak ada KBM:', 'Hari Libur / Tidak Ada KBM');
            if (desc === null) return;
            const { error } = await db.from('holidays').upsert({
                period_id: activePeriod.id,
                date: dailyDate,
                description: desc.trim() || 'Hari Libur / Tidak Ada KBM',
                created_by: currentUser.full_name
            }, { onConflict: 'period_id,date' });
            if (error) throw error;
            showToast('Tanggal ditandai sebagai Hari Libur.');
        }
        await loadDailyAttendance();
    } catch (err) {
        showToast('Gagal mengubah status libur: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// FITUR 2: REKAPITULASI (ABSENSI, KEGIATAN & TERLAMBAT) + EXCEL
// =================================================================
async function switchRecapType(type) {
    currentRecapType = type;
    const btnAbs = document.getElementById('btnRecapTypeAbsensi');
    const btnKeg = document.getElementById('btnRecapTypeKegiatan');
    const btnTer = document.getElementById('btnRecapTypeTerlambat');
    const actWrap = document.getElementById('recapActivityWrap');

    const activeCls = 'py-2 rounded-lg text-[11px] font-bold bg-white text-emerald-700 shadow-sm transition';
    const idleCls = 'py-2 rounded-lg text-[11px] font-semibold text-slate-500 transition';

    if (btnAbs) btnAbs.className = type === 'absensi' ? activeCls : idleCls;
    if (btnKeg) btnKeg.className = type === 'kegiatan' ? activeCls : idleCls;
    if (btnTer) btnTer.className = type === 'terlambat' ? activeCls : idleCls;

    if (actWrap) actWrap.classList.toggle('hidden', type !== 'kegiatan');
    if (type === 'kegiatan') await populateRecapActivities();

    loadRecap();
}

async function populateRecapActivities() {
    const sel = document.getElementById('recapActivitySelect');
    if (!sel) return;
    const { data } = await db
        .from('routine_activities')
        .select('*')
        .eq('is_active', true)
        .order('urutan', { ascending: true });

    const prev = sel.value;
    sel.innerHTML = (data || []).map(a =>
        `<option value="${a.id}">${a.nama_kegiatan}</option>`
    ).join('') || `<option value="">Belum ada kegiatan</option>`;
    if (prev && data?.some(a => a.id === prev)) sel.value = prev;
}

async function loadRecap() {
    const mode = document.getElementById('recapModeSelect').value;
    const classId = document.getElementById('recapClassSelect').value;
    const monthWrap = document.getElementById('recapMonthWrap');
    if (monthWrap) monthWrap.classList.toggle('hidden', mode === 'semester');
    if (!activePeriod || !classId) return;

    if (currentRecapType === 'absensi') {
        await loadRecapAbsensi(mode, classId);
    } else if (currentRecapType === 'kegiatan') {
        await loadRecapKegiatan(mode, classId);
    } else {
        await loadRecapTerlambat(mode, classId);
    }
}

async function loadRecapAbsensi(mode, classId) {
    try {
        setLoading(true);
        const studentsRes = await db.from('students')
            .select('*')
            .eq('class_id', classId)
            .eq('status', 'AKTIF')
            .order('full_name', { ascending: true });
        if (studentsRes.error) throw studentsRes.error;
        const students = studentsRes.data || [];

        const container = document.getElementById('recapTableContainer');
        if (students.length === 0) {
            container.innerHTML = `<div class="p-6 text-center text-slate-400 text-sm">Belum ada siswa di kelas ini.</div>`;
            return;
        }

        if (mode === 'monthly') {
            const monthVal = document.getElementById('recapMonthInput').value;
            const [year, month] = monthVal.split('-').map(Number);
            const daysInMonth = getMonthDays(year, month);
            const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
            const endDate = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

            const [attRes, holRes] = await Promise.all([
                db.from('attendance_records').select('*')
                    .eq('period_id', activePeriod.id)
                    .eq('class_id', classId)
                    .gte('date', startDate)
                    .lte('date', endDate),
                db.from('holidays').select('*')
                    .eq('period_id', activePeriod.id)
                    .gte('date', startDate)
                    .lte('date', endDate)
            ]);

            if (attRes.error) throw attRes.error;
            if (holRes.error) throw holRes.error;

            const holidaySet = new Set((holRes.data || []).map(h => h.date));
            const attMap = {};
            (attRes.data || []).forEach(r => {
                attMap[`${r.student_id}_${r.date}`] = r.status;
            });

            currentRecapMatrixData = { type: 'absensi', mode: 'monthly', year, month, daysInMonth, students, attMap, holidaySet };

            let html = `<table class="min-w-full text-xs border-collapse">
                <thead class="bg-emerald-700 text-white sticky top-0">
                    <tr>
                        <th class="border border-emerald-600 p-1.5 sticky left-0 bg-emerald-700 z-10">No</th>
                        <th class="border border-emerald-600 p-1.5 text-left min-w-[90px]">NISN</th>
                        <th class="border border-emerald-600 p-1.5 text-left min-w-[160px] sticky left-7 bg-emerald-700 z-10">Nama Siswa</th>
                        <th class="border border-emerald-600 p-1.5">L/P</th>`;
            for (let d = 1; d <= daysInMonth; d++) {
                html += `<th class="border border-emerald-600 p-1 w-6 text-center">${d}</th>`;
            }
            html += `<th class="border border-emerald-600 p-1 bg-emerald-800">H</th>
                     <th class="border border-emerald-600 p-1 bg-amber-600">S</th>
                     <th class="border border-emerald-600 p-1 bg-sky-700">I</th>
                     <th class="border border-emerald-600 p-1 bg-rose-700">A</th>
                     <th class="border border-emerald-600 p-1 bg-slate-800">%</th></tr></thead><tbody>`;

            students.forEach((s, idx) => {
                let H = 0, S = 0, I = 0, A = 0;
                html += `<tr class="hover:bg-slate-50">
                    <td class="border p-1 text-center sticky left-0 bg-white">${idx + 1}</td>
                    <td class="border p-1 font-mono text-[11px]">${s.nisn}</td>
                    <td class="border p-1 font-medium whitespace-nowrap sticky left-7 bg-white">${s.full_name}</td>
                    <td class="border p-1 text-center">${s.gender}</td>`;

                for (let d = 1; d <= daysInMonth; d++) {
                    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    const isHol = holidaySet.has(iso) || isSunday(year, month, d);
                    const st = attMap[`${s.id}_${iso}`];

                    if (isHol) html += `<td class="border p-1 text-center bg-slate-200 text-slate-400">L</td>`;
                    else if (st === 'H') { H++; html += `<td class="border p-1 text-center bg-emerald-100 text-emerald-800 font-bold">H</td>`; }
                    else if (st === 'S') { S++; html += `<td class="border p-1 text-center bg-amber-100 text-amber-800 font-bold">S</td>`; }
                    else if (st === 'I') { I++; html += `<td class="border p-1 text-center bg-sky-100 text-sky-800 font-bold">I</td>`; }
                    else if (st === 'A') { A++; html += `<td class="border p-1 text-center bg-rose-100 text-rose-800 font-bold">A</td>`; }
                    else html += `<td class="border p-1 text-center text-slate-300">-</td>`;
                }
                const total = H + S + I + A;
                const pct = total > 0 ? Math.round((H / total) * 100) + '%' : '-';
                html += `<td class="border p-1 text-center font-bold text-emerald-700">${H}</td>
                         <td class="border p-1 text-center font-bold text-amber-700">${S}</td>
                         <td class="border p-1 text-center font-bold text-sky-700">${I}</td>
                         <td class="border p-1 text-center font-bold text-rose-700">${A}</td>
                         <td class="border p-1 text-center font-bold">${pct}</td></tr>`;
            });
            html += `</tbody></table>`;
            container.innerHTML = html;
        } else {
            const attRes = await db.from('attendance_records')
                .select('student_id, status')
                .eq('period_id', activePeriod.id)
                .eq('class_id', classId);
            if (attRes.error) throw attRes.error;

            const counts = {};
            students.forEach(s => counts[s.id] = { H: 0, S: 0, I: 0, A: 0 });
            (attRes.data || []).forEach(r => {
                if (counts[r.student_id]) counts[r.student_id][r.status]++;
            });

            currentRecapMatrixData = { type: 'absensi', mode: 'semester', students, counts };

            let html = `<table class="min-w-full text-xs border-collapse">
                <thead class="bg-emerald-700 text-white">
                    <tr>
                        <th class="border p-2">No</th>
                        <th class="border p-2 text-left">NISN</th>
                        <th class="border p-2 text-left">Nama Siswa</th>
                        <th class="border p-2">L/P</th>
                        <th class="border p-2 bg-emerald-800">Hadir (H)</th>
                        <th class="border p-2 bg-amber-600">Sakit (S)</th>
                        <th class="border p-2 bg-sky-700">Izin (I)</th>
                        <th class="border p-2 bg-rose-700">Alpa (A)</th>
                        <th class="border p-2 bg-slate-800">Persentase</th>
                    </tr>
                </thead><tbody>`;
            students.forEach((s, idx) => {
                const c = counts[s.id];
                const tot = c.H + c.S + c.I + c.A;
                const pct = tot > 0 ? Math.round((c.H / tot) * 100) + '%' : '-';
                html += `<tr class="hover:bg-slate-50">
                    <td class="border p-2 text-center">${idx + 1}</td>
                    <td class="border p-2 font-mono">${s.nisn}</td>
                    <td class="border p-2 font-medium">${s.full_name}</td>
                    <td class="border p-2 text-center">${s.gender}</td>
                    <td class="border p-2 text-center font-bold text-emerald-700">${c.H}</td>
                    <td class="border p-2 text-center font-bold text-amber-700">${c.S}</td>
                    <td class="border p-2 text-center font-bold text-sky-700">${c.I}</td>
                    <td class="border p-2 text-center font-bold text-rose-700">${c.A}</td>
                    <td class="border p-2 text-center font-bold">${pct}</td>
                </tr>`;
            });
            html += `</tbody></table>`;
            container.innerHTML = html;
        }
    } catch (err) {
        showToast('Gagal memuat rekap absensi: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function loadRecapKegiatan(mode, classId) {
    const actSel = document.getElementById('recapActivitySelect');
    const activityId = actSel?.value;
    const activityName = actSel?.selectedOptions[0]?.text || 'Kegiatan';
    const container = document.getElementById('recapTableContainer');

    if (!activityId) {
        container.innerHTML = `<div class="p-6 text-center text-slate-400 text-sm">Pilih kegiatan terlebih dahulu.</div>`;
        return;
    }

    try {
        setLoading(true);
        const studentsRes = await db.from('students')
            .select('*')
            .eq('class_id', classId)
            .eq('status', 'AKTIF')
            .order('full_name', { ascending: true });
        if (studentsRes.error) throw studentsRes.error;
        const students = studentsRes.data || [];

        if (students.length === 0) {
            container.innerHTML = `<div class="p-6 text-center text-slate-400 text-sm">Belum ada siswa di kelas ini.</div>`;
            return;
        }

        if (mode === 'monthly') {
            const monthVal = document.getElementById('recapMonthInput').value;
            const [year, month] = monthVal.split('-').map(Number);
            const daysInMonth = getMonthDays(year, month);
            const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
            const endDate = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

            const [logRes, holRes] = await Promise.all([
                db.from('student_routine_logs').select('*')
                    .eq('period_id', activePeriod.id)
                    .eq('class_id', classId)
                    .eq('activity_id', activityId)
                    .gte('date', startDate)
                    .lte('date', endDate),
                db.from('holidays').select('*')
                    .eq('period_id', activePeriod.id)
                    .gte('date', startDate)
                    .lte('date', endDate)
            ]);

            if (logRes.error) throw logRes.error;
            if (holRes.error) throw holRes.error;

            const holidaySet = new Set((holRes.data || []).map(h => h.date));
            const logMap = {};
            (logRes.data || []).forEach(r => {
                logMap[`${r.student_id}_${r.date}`] = r.status;
            });

            currentRecapMatrixData = { type: 'kegiatan', activityName, mode: 'monthly', year, month, daysInMonth, students, attMap: logMap, holidaySet };

            let html = `<table class="min-w-full text-xs border-collapse">
                <thead class="bg-emerald-700 text-white sticky top-0">
                    <tr>
                        <th class="border border-emerald-600 p-1.5 sticky left-0 bg-emerald-700 z-10">No</th>
                        <th class="border border-emerald-600 p-1.5 text-left min-w-[90px]">NISN</th>
                        <th class="border border-emerald-600 p-1.5 text-left min-w-[160px] sticky left-7 bg-emerald-700 z-10">Nama Siswa</th>
                        <th class="border border-emerald-600 p-1.5">L/P</th>`;
            for (let d = 1; d <= daysInMonth; d++) {
                html += `<th class="border border-emerald-600 p-1 w-6 text-center">${d}</th>`;
            }
            html += `<th class="border border-emerald-600 p-1 bg-emerald-800">H</th>
                     <th class="border border-emerald-600 p-1 bg-rose-700">T</th>
                     <th class="border border-emerald-600 p-1 bg-amber-600">I</th>
                     <th class="border border-emerald-600 p-1 bg-slate-800">%</th></tr></thead><tbody>`;

            students.forEach((s, idx) => {
                let H = 0, T = 0, I = 0;
                html += `<tr class="hover:bg-slate-50">
                    <td class="border p-1 text-center sticky left-0 bg-white">${idx + 1}</td>
                    <td class="border p-1 font-mono text-[11px]">${s.nisn}</td>
                    <td class="border p-1 font-medium whitespace-nowrap sticky left-7 bg-white">${s.full_name}</td>
                    <td class="border p-1 text-center">${s.gender}</td>`;

                for (let d = 1; d <= daysInMonth; d++) {
                    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    const isHol = holidaySet.has(iso) || isSunday(year, month, d);
                    const st = logMap[`${s.id}_${iso}`];

                    if (isHol) html += `<td class="border p-1 text-center bg-slate-200 text-slate-400">L</td>`;
                    else if (st === 'H') { H++; html += `<td class="border p-1 text-center bg-emerald-100 text-emerald-800 font-bold">H</td>`; }
                    else if (st === 'T') { T++; html += `<td class="border p-1 text-center bg-rose-100 text-rose-800 font-bold">T</td>`; }
                    else if (st === 'I') { I++; html += `<td class="border p-1 text-center bg-amber-100 text-amber-800 font-bold">I</td>`; }
                    else html += `<td class="border p-1 text-center text-slate-300">-</td>`;
                }
                const total = H + T + I;
                const pct = total > 0 ? Math.round((H / total) * 100) + '%' : '-';
                html += `<td class="border p-1 text-center font-bold text-emerald-700">${H}</td>
                         <td class="border p-1 text-center font-bold text-rose-700">${T}</td>
                         <td class="border p-1 text-center font-bold text-amber-700">${I}</td>
                         <td class="border p-1 text-center font-bold">${pct}</td></tr>`;
            });
            html += `</tbody></table>`;
            container.innerHTML = html;
        } else {
            const logRes = await db.from('student_routine_logs')
                .select('student_id, status')
                .eq('period_id', activePeriod.id)
                .eq('class_id', classId)
                .eq('activity_id', activityId);
            if (logRes.error) throw logRes.error;

            const counts = {};
            students.forEach(s => counts[s.id] = { H: 0, T: 0, I: 0 });
            (logRes.data || []).forEach(r => {
                if (counts[r.student_id]) counts[r.student_id][r.status]++;
            });

            currentRecapMatrixData = { type: 'kegiatan', activityName, mode: 'semester', students, counts };

            let html = `<table class="min-w-full text-xs border-collapse">
                <thead class="bg-emerald-700 text-white">
                    <tr>
                        <th class="border p-2">No</th>
                        <th class="border p-2 text-left">NISN</th>
                        <th class="border p-2 text-left">Nama Siswa</th>
                        <th class="border p-2">L/P</th>
                        <th class="border p-2 bg-emerald-800">Ikut (H)</th>
                        <th class="border p-2 bg-rose-700">Tidak (T)</th>
                        <th class="border p-2 bg-amber-600">Izin/Sakit (I)</th>
                        <th class="border p-2 bg-slate-800">Persentase</th>
                    </tr>
                </thead><tbody>`;
            students.forEach((s, idx) => {
                const c = counts[s.id];
                const tot = c.H + c.T + c.I;
                const pct = tot > 0 ? Math.round((c.H / tot) * 100) + '%' : '-';
                html += `<tr class="hover:bg-slate-50">
                    <td class="border p-2 text-center">${idx + 1}</td>
                    <td class="border p-2 font-mono">${s.nisn}</td>
                    <td class="border p-2 font-medium">${s.full_name}</td>
                    <td class="border p-2 text-center">${s.gender}</td>
                    <td class="border p-2 text-center font-bold text-emerald-700">${c.H}</td>
                    <td class="border p-2 text-center font-bold text-rose-700">${c.T}</td>
                    <td class="border p-2 text-center font-bold text-amber-700">${c.I}</td>
                    <td class="border p-2 text-center font-bold">${pct}</td>
                </tr>`;
            });
            html += `</tbody></table>`;
            container.innerHTML = html;
        }
    } catch (err) {
        showToast('Gagal memuat rekap kegiatan: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function loadRecapTerlambat(mode, classId) {
    try {
        setLoading(true);
        let q = db.from('student_lateness')
            .select('*, students(full_name, nisn, gender)')
            .eq('period_id', activePeriod.id)
            .eq('class_id', classId);

        let periodLabel = `Semester ${activePeriod.semester} ${activePeriod.name}`;
        if (mode === 'monthly') {
            const monthVal = document.getElementById('recapMonthInput').value;
            const [year, month] = monthVal.split('-').map(Number);
            const daysInMonth = getMonthDays(year, month);
            const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
            const endDate = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;
            q = q.gte('date', startDate).lte('date', endDate);
            periodLabel = `Bulan ${month}/${year}`;
        }

        const { data, error } = await q.order('date', { ascending: false });
        if (error) throw error;

        const grouped = {};
        (data || []).forEach(r => {
            if (!grouped[r.student_id]) {
                grouped[r.student_id] = {
                    nisn: r.students?.nisn || '-',
                    full_name: r.students?.full_name || '-',
                    gender: r.students?.gender || '-',
                    count: 0,
                    dates: []
                };
            }
            grouped[r.student_id].count++;
            grouped[r.student_id].dates.push(`${r.date} (${r.arrival_time || '-'})`);
        });

        const list = Object.values(grouped).sort((a, b) => b.count - a.count);
        currentRecapMatrixData = { type: 'terlambat', mode, periodLabel, list };

        const container = document.getElementById('recapTableContainer');
        if (list.length === 0) {
            container.innerHTML = `<div class="p-6 text-center text-slate-400 text-sm">Tidak ada data keterlambatan pada periode ini.</div>`;
            return;
        }

        container.innerHTML = `
        <table class="min-w-full text-xs border-collapse">
            <thead class="bg-amber-600 text-white">
                <tr>
                    <th class="border p-2">No</th>
                    <th class="border p-2 text-left">NISN</th>
                    <th class="border p-2 text-left">Nama Siswa</th>
                    <th class="border p-2">L/P</th>
                    <th class="border p-2">Jml Telat</th>
                    <th class="border p-2 text-left">Status Pembinaan</th>
                    <th class="border p-2 text-left">Riwayat Tanggal</th>
                </tr>
            </thead>
            <tbody>
                ${list.map((s, idx) => {
                    const badge = s.count >= 5
                        ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold">Kritis (Panggil Ortu)</span>'
                        : s.count >= 3
                            ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">Perhatian (Pembinaan)</span>'
                            : '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">Normal</span>';
                    return `<tr class="hover:bg-slate-50">
                        <td class="border p-2 text-center">${idx + 1}</td>
                        <td class="border p-2 font-mono">${s.nisn}</td>
                        <td class="border p-2 font-medium">${s.full_name}</td>
                        <td class="border p-2 text-center">${s.gender}</td>
                        <td class="border p-2 text-center font-bold">${s.count}x</td>
                        <td class="border p-2">${badge}</td>
                        <td class="border p-2 text-[11px] text-slate-600">${s.dates.join(', ')}</td>
                    </tr>`;
                }).join('')}
            </tbody>
        </table>`;
    } catch (err) {
        showToast('Gagal memuat rekap terlambat: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function exportRecapToExcel() {
    if (!currentRecapMatrixData) {
        showToast('Muat rekap terlebih dahulu!', 'warning');
        return;
    }
    const schoolName = typeof SCHOOL_NAME !== 'undefined' && SCHOOL_NAME
        ? SCHOOL_NAME
        : 'MTsS Al-Muttaqiin';
    const clsName = document.getElementById('recapClassSelect').selectedOptions[0]?.text || 'Kelas';
    const d = currentRecapMatrixData;
    const rows = [];
    let fileName = `Rekap_${clsName.replace(/\s/g, '_')}_${d.mode}.xlsx`;
    let sheetName = 'Rekap';

    if (d.type === 'absensi') {
        sheetName = 'Rekap Absensi';
        fileName = `Rekap_Absensi_${clsName.replace(/\s/g, '_')}_${d.mode}.xlsx`;
        if (d.mode === 'monthly') {
            const header = ['No', 'NISN', 'Nama Siswa', 'L/P'];
            for (let i = 1; i <= d.daysInMonth; i++) header.push(String(i));
            header.push('H', 'S', 'I', 'A', 'Persentase (%)');
            rows.push([`REKAP ABSENSI ${schoolName} - ${clsName} (${d.month}/${d.year})`]);
            rows.push(header);
            d.students.forEach((s, idx) => {
                let H = 0, S = 0, I = 0, A = 0;
                const row = [idx + 1, s.nisn, s.full_name, s.gender];
                for (let i = 1; i <= d.daysInMonth; i++) {
                    const iso = `${d.year}-${String(d.month).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
                    if (d.holidaySet.has(iso) || isSunday(d.year, d.month, i)) row.push('L');
                    else {
                        const st = d.attMap[`${s.id}_${iso}`] || '';
                        if (st === 'H') H++;
                        if (st === 'S') S++;
                        if (st === 'I') I++;
                        if (st === 'A') A++;
                        row.push(st);
                    }
                }
                const tot = H + S + I + A;
                row.push(H, S, I, A, tot > 0 ? Math.round((H / tot) * 100) : '-');
                rows.push(row);
            });
        } else {
            rows.push([`REKAP ABSENSI SEMESTER ${activePeriod?.semester || ''} ${activePeriod?.name || ''} - ${schoolName} - ${clsName}`]);
            rows.push(['No', 'NISN', 'Nama Siswa', 'L/P', 'H', 'S', 'I', 'A', 'Persentase (%)']);
            d.students.forEach((s, idx) => {
                const c = d.counts[s.id];
                const tot = c.H + c.S + c.I + c.A;
                rows.push([idx + 1, s.nisn, s.full_name, s.gender, c.H, c.S, c.I, c.A, tot > 0 ? Math.round((c.H / tot) * 100) : '-']);
            });
        }
    } else if (d.type === 'kegiatan') {
        const safeAct = d.activityName.replace(/[^a-zA-Z0-9]/g, '_');
        sheetName = 'Rekap Kegiatan';
        fileName = `Rekap_${safeAct}_${clsName.replace(/\s/g, '_')}_${d.mode}.xlsx`;
        if (d.mode === 'monthly') {
            const header = ['No', 'NISN', 'Nama Siswa', 'L/P'];
            for (let i = 1; i <= d.daysInMonth; i++) header.push(String(i));
            header.push('H (Ikut)', 'T (Tidak)', 'I (Izin)', 'Persentase (%)');
            rows.push([`REKAP KEGIATAN "${d.activityName.toUpperCase()}" - ${schoolName} - ${clsName} (${d.month}/${d.year})`]);
            rows.push(header);
            d.students.forEach((s, idx) => {
                let H = 0, T = 0, I = 0;
                const row = [idx + 1, s.nisn, s.full_name, s.gender];
                for (let i = 1; i <= d.daysInMonth; i++) {
                    const iso = `${d.year}-${String(d.month).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
                    if (d.holidaySet.has(iso) || isSunday(d.year, d.month, i)) row.push('L');
                    else {
                        const st = d.attMap[`${s.id}_${iso}`] || '';
                        if (st === 'H') H++;
                        if (st === 'T') T++;
                        if (st === 'I') I++;
                        row.push(st);
                    }
                }
                const tot = H + T + I;
                row.push(H, T, I, tot > 0 ? Math.round((H / tot) * 100) : '-');
                rows.push(row);
            });
        } else {
            rows.push([`REKAP KEGIATAN "${d.activityName.toUpperCase()}" SEMESTER ${activePeriod?.semester || ''} ${activePeriod?.name || ''} - ${schoolName} - ${clsName}`]);
            rows.push(['No', 'NISN', 'Nama Siswa', 'L/P', 'H (Ikut)', 'T (Tidak)', 'I (Izin)', 'Persentase (%)']);
            d.students.forEach((s, idx) => {
                const c = d.counts[s.id];
                const tot = c.H + c.T + c.I;
                rows.push([idx + 1, s.nisn, s.full_name, s.gender, c.H, c.T, c.I, tot > 0 ? Math.round((c.H / tot) * 100) : '-']);
            });
        }
    } else {
        sheetName = 'Rekap Keterlambatan';
        fileName = `Rekap_Keterlambatan_${clsName.replace(/\s/g, '_')}_${d.mode}.xlsx`;
        rows.push([`REKAP KETERLAMBATAN SISWA - ${schoolName} - ${clsName} (${d.periodLabel})`]);
        rows.push(['No', 'NISN', 'Nama Siswa', 'L/P', 'Jumlah Terlambat', 'Riwayat Tanggal & Jam']);
        d.list.forEach((s, idx) => {
            rows.push([idx + 1, s.nisn, s.full_name, s.gender, s.count, s.dates.join(', ')]);
        });
    }

    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, fileName);
    showToast(`File ${sheetName} berhasil diunduh!`);
}

// =================================================================
// FITUR 3: MANAJEMEN SISWA & IMPORT EXCEL MASAL (3 LANGKAH)
// =================================================================
async function loadStudentsTable() {
    const classFilter = document.getElementById('studentFilterClass').value;
    const statusFilter = document.getElementById('studentFilterStatus').value;

    try {
        setLoading(true);
        let q = db.from('students').select('*, classes(name)').order('full_name', { ascending: true });
        if (classFilter !== 'ALL') q = q.eq('class_id', classFilter);
        if (statusFilter !== 'ALL') q = q.eq('status', statusFilter);

        const { data, error } = await q;
        if (error) throw error;

        const tbody = document.getElementById('studentsTableBody');
        if (!data || data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" class="text-center py-6 text-slate-400">Tidak ada data siswa.</td></tr>`;
            return;
        }

        tbody.innerHTML = data.map((s, idx) => `
            <tr class="border-b hover:bg-slate-50">
                <td class="p-2 text-center">${idx + 1}</td>
                <td class="p-2 font-mono text-xs">${s.nisn}</td>
                <td class="p-2 font-medium">${s.full_name}</td>
                <td class="p-2 text-center">${s.gender}</td>
                <td class="p-2 text-center">${s.classes?.name || '-'}</td>
                <td class="p-2 text-center">
                    <span class="px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        s.status === 'AKTIF' ? 'bg-emerald-100 text-emerald-700' :
                        s.status === 'TAMAT' ? 'bg-indigo-100 text-indigo-700' : 'bg-rose-100 text-rose-700'
                    }">${s.status}${s.graduated_year ? ` (${s.graduated_year})` : ''}</span>
                </td>
                <td class="p-2 text-center whitespace-nowrap">
                    <button onclick='openStudentModal(${escapeJsonAttr(s)})' class="text-sky-600 hover:underline text-xs font-semibold mr-2">Edit</button>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        showToast('Gagal memuat siswa: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function openStudentModal(student = null) {
    document.getElementById('studentModal').classList.remove('hidden');
    document.getElementById('studentFormId').value = student?.id || '';
    document.getElementById('studentFormNisn').value = student?.nisn || '';
    document.getElementById('studentFormName').value = student?.full_name || '';
    document.getElementById('studentFormGender').value = student?.gender || 'L';
    document.getElementById('studentFormClass').value = student?.class_id || (allClasses[0]?.id ?? '');
    document.getElementById('studentFormStatus').value = student?.status || 'AKTIF';
}

function closeStudentModal() {
    document.getElementById('studentModal').classList.add('hidden');
}

async function saveStudentForm(e) {
    e.preventDefault();
    const id = document.getElementById('studentFormId').value;
    const payload = {
        nisn: document.getElementById('studentFormNisn').value.trim(),
        full_name: document.getElementById('studentFormName').value.trim(),
        gender: document.getElementById('studentFormGender').value,
        class_id: document.getElementById('studentFormClass').value || null,
        status: document.getElementById('studentFormStatus').value
    };

    try {
        setLoading(true);
        const { error } = id
            ? await db.from('students').update(payload).eq('id', id)
            : await db.from('students').insert(payload);
        if (error) throw error;
        showToast('Data siswa berhasil disimpan!');
        lateAllStudentsCache = [];
        closeStudentModal();
        loadStudentsTable();
    } catch (err) {
        showToast('Gagal menyimpan siswa: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function downloadExcelTemplate() {
    const wsData = [
        ['NISN', 'NAMA_LENGKAP', 'L_P', 'KELAS', 'STATUS'],
        ['0131234501', 'Contoh Budi Santoso', 'L', 'Kelas 7', 'AKTIF'],
        ['0131234502', 'Contoh Siti Aminah', 'P', 'Kelas 7', 'AKTIF']
    ];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    ws['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 6 }, { wch: 12 }, { wch: 10 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template_Siswa');
    XLSX.writeFile(wb, 'Template_Import_Siswa_MTSS_AL_MUTTAQIIN.xlsx');
    showToast('Template Excel berhasil diunduh!');
}

function handleExcelUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });

        const classNameMap = {};
        allClasses.forEach(c => classNameMap[c.name.toLowerCase().trim()] = c.id);
        const seenNisn = new Set();

        parsedExcelStudents = rows.map((r, i) => {
            const nisn = String(r.NISN || '').trim();
            const full_name = String(r.NAMA_LENGKAP || '').trim();
            const gender = String(r.L_P || '').trim().toUpperCase();
            const className = String(r.KELAS || '').trim();
            const status = String(r.STATUS || 'AKTIF').trim().toUpperCase();
            const class_id = classNameMap[className.toLowerCase()];

            const errors = [];
            if (!nisn) errors.push('NISN kosong');
            if (seenNisn.has(nisn)) errors.push('NISN duplikat di file');
            if (nisn) seenNisn.add(nisn);
            if (!full_name) errors.push('Nama kosong');
            if (!['L', 'P'].includes(gender)) errors.push('L/P harus L atau P');
            if (!class_id) errors.push(`Kelas "${className}" tidak valid`);

            return { rowNum: i + 2, nisn, full_name, gender, className, class_id, status: status || 'AKTIF', errors };
        });

        renderExcelPreview();
    };
    reader.readAsArrayBuffer(file);
}

function renderExcelPreview() {
    const box = document.getElementById('excelPreviewBox');
    const tbody = document.getElementById('excelPreviewBody');
    const btnSave = document.getElementById('btnSaveExcelBulk');

    box.classList.remove('hidden');
    const invalidCount = parsedExcelStudents.filter(x => x.errors.length > 0).length;

    tbody.innerHTML = parsedExcelStudents.map(r => `
        <tr class="border-b ${r.errors.length ? 'bg-rose-50' : 'bg-white'}">
            <td class="p-1.5 text-center">${r.rowNum}</td>
            <td class="p-1.5 font-mono">${r.nisn}</td>
            <td class="p-1.5">${r.full_name}</td>
            <td class="p-1.5 text-center">${r.gender}</td>
            <td class="p-1.5 text-center">${r.className}</td>
            <td class="p-1.5 text-xs ${r.errors.length ? 'text-rose-600 font-bold' : 'text-emerald-600'}">
                ${r.errors.length ? r.errors.join(', ') : 'OK'}
            </td>
        </tr>
    `).join('');

    btnSave.disabled = parsedExcelStudents.length === 0 || invalidCount > 0;
    document.getElementById('excelPreviewSummary').textContent =
        `Terbaca: ${parsedExcelStudents.length} baris | Valid: ${parsedExcelStudents.length - invalidCount} | Bermasalah: ${invalidCount}`;
}

async function saveExcelStudentsBulk() {
    const payload = parsedExcelStudents.map(r => ({
        nisn: r.nisn,
        full_name: r.full_name,
        gender: r.gender,
        class_id: r.class_id,
        status: r.status
    }));

    try {
        setLoading(true);
        const { error } = await db.from('students').upsert(payload, { onConflict: 'nisn' });
        if (error) throw error;
        showToast(`${payload.length} siswa berhasil diimport ke database!`);
        lateAllStudentsCache = [];
        document.getElementById('excelPreviewBox').classList.add('hidden');
        document.getElementById('excelFileInput').value = '';
        parsedExcelStudents = [];
        loadStudentsTable();
    } catch (err) {
        showToast('Gagal import Excel: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// FITUR 4: ADMIN — TAHUN AJARAN, KELOLA AKUN (DENGAN INTIP PIN) & WIZARD
// =================================================================
async function loadAdminSettings() {
    if (!currentUser || currentUser.role !== 'ADMIN') return;

    try {
        setLoading(true);
        const [periodsRes, classesRes, usersRes] = await Promise.all([
            db.from('academic_periods').select('*').order('created_at', { ascending: false }),
            db.from('classes').select('*').order('level', { ascending: true }),
            // pin_plain hanya diambil khusus saat ADMIN membuka Pengaturan
            db.from('users')
                .select('id, full_name, role, class_id, is_active, pin_plain, classes(name)')
                .eq('is_active', true)
                .order('role', { ascending: true })
        ]);

        if (periodsRes.error) throw periodsRes.error;
        if (classesRes.error) throw classesRes.error;
        if (usersRes.error) throw usersRes.error;

        allPeriods = periodsRes.data || [];
        activePeriod = allPeriods.find(p => p.is_active) || allPeriods[0] || null;
        allClasses = classesRes.data || [];
        allUsersList = usersRes.data || [];
    } catch (err) {
        showToast('Gagal memuat pengaturan admin: ' + err.message, 'error');
        return;
    } finally {
        setLoading(false);
    }

    const periodsContainer = document.getElementById('academicYearsList');
    if (periodsContainer) {
        periodsContainer.innerHTML = allPeriods.map(p => `
            <div class="flex items-center justify-between p-2.5 rounded-lg border ${p.is_active ? 'bg-emerald-50 border-emerald-300' : 'bg-white'}">
                <div>
                    <div class="font-semibold text-sm">${p.name} - Semester ${p.semester}</div>
                    <div class="text-xs text-slate-500">${p.is_active ? '🟢 Sedang Aktif' : 'Arsip'}</div>
                </div>
                ${!p.is_active ? `<button onclick="activatePeriod('${p.id}')" class="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Aktifkan</button>` : ''}
            </div>
        `).join('');
    }

    const usersContainer = document.getElementById('adminUsersList');
    if (usersContainer) {
        usersContainer.innerHTML = allUsersList.map(u => {
            const safePin = u.pin_plain ? u.pin_plain : 'Belum tercatat';
            const maskedPin = u.pin_plain ? '••••' : '—';
            return `
            <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs">
                <div class="min-w-0">
                    <div class="font-bold text-slate-800 truncate">${u.full_name}</div>
                    <div class="text-[11px] text-slate-500">${u.role.replace(/_/g, ' ')} • ${u.classes?.name || 'Semua Kelas'}</div>
                    <div class="mt-1 flex items-center gap-1.5 text-[11px]">
                        <span class="text-slate-500">PIN:</span>
                        <span id="pin-text-${u.id}" data-real="${safePin}" data-masked="${maskedPin}" data-shown="0"
                            class="font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                            ${maskedPin}
                        </span>
                        <button type="button" onclick="toggleListPin('${u.id}', this)"
                            class="text-slate-500 hover:text-emerald-700" title="Lihat/Sembunyikan PIN">
                            👁️
                        </button>
                    </div>
                </div>
                <button type="button" onclick='openUserModal(${escapeJsonAttr(u)})'
                    class="shrink-0 px-3 py-1.5 rounded-lg bg-sky-100 text-sky-700 font-bold hover:bg-sky-200 transition">
                    Edit
                </button>
            </div>`;
        }).join('');
    }
}

async function activatePeriod(periodId) {
    try {
        setLoading(true);
        const resetRes = await db.from('academic_periods').update({ is_active: false }).neq('id', periodId);
        if (resetRes.error) throw resetRes.error;
        const { error } = await db.from('academic_periods').update({ is_active: true }).eq('id', periodId);
        if (error) throw error;
        showToast('Tahun ajaran aktif berhasil diganti!');
        await loadAdminSettings();
        document.getElementById('headerActivePeriod').textContent = `${activePeriod.name} (${activePeriod.semester})`;
    } catch (err) {
        showToast('Gagal mengganti periode: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function openPromotionWizard() {
    try {
        setLoading(true);
        const { data, error } = await db.from('students')
            .select('*, classes(name, level)')
            .eq('status', 'AKTIF')
            .order('full_name', { ascending: true });
        if (error) throw error;

        promoteCandidates = { 7: [], 8: [], 9: [] };
        (data || []).forEach(s => {
            const lvl = s.classes?.level;
            if (lvl === 7 || lvl === 8 || lvl === 9) promoteCandidates[lvl].push(s);
        });

        const renderList = (lvl, label) => promoteCandidates[lvl].map(s => `
            <label class="flex items-center gap-2 p-1.5 border-b text-xs cursor-pointer">
                <input type="checkbox" checked value="${s.id}" data-lvl="${lvl}" class="promote-check w-4 h-4 accent-emerald-600">
                <span class="font-medium">${s.full_name}</span>
                <span class="text-slate-400">(${s.nisn})</span>
                <span class="ml-auto text-[10px] text-emerald-700 font-semibold">${label}</span>
            </label>
        `).join('') || `<div class="text-xs text-slate-400 p-2">Tidak ada siswa aktif.</div>`;

        document.getElementById('promoList9').innerHTML = renderList(9, '→ TAMAT (Alumni)');
        document.getElementById('promoList8').innerHTML = renderList(8, '→ Naik Kelas 9');
        document.getElementById('promoList7').innerHTML = renderList(7, '→ Naik Kelas 8');
        document.getElementById('promotionModal').classList.remove('hidden');
    } catch (err) {
        showToast('Gagal memuat data kenaikan kelas: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function closePromotionModal() {
    document.getElementById('promotionModal').classList.add('hidden');
}

async function executePromotion() {
    if (!confirm('YAKIN ingin memproses kenaikan kelas & kelulusan? Pastikan tahun ajaran sekarang sudah benar.')) return;

    const gradYear = activePeriod?.name || '2026/2027';
    const class8Id = allClasses.find(c => c.level === 8)?.id;
    const class9Id = allClasses.find(c => c.level === 9)?.id;

    const checks = Array.from(document.querySelectorAll('.promote-check:checked'));
    const ids9 = checks.filter(c => c.dataset.lvl === '9').map(c => c.value);
    const ids8 = checks.filter(c => c.dataset.lvl === '8').map(c => c.value);
    const ids7 = checks.filter(c => c.dataset.lvl === '7').map(c => c.value);

    try {
        setLoading(true);
        if (ids9.length > 0) {
            const { error } = await db.from('students').update({ status: 'TAMAT', graduated_year: gradYear }).in('id', ids9);
            if (error) throw error;
        }
        if (ids8.length > 0 && class9Id) {
            const { error } = await db.from('students').update({ class_id: class9Id }).in('id', ids8);
            if (error) throw error;
        }
        if (ids7.length > 0 && class8Id) {
            const { error } = await db.from('students').update({ class_id: class8Id }).in('id', ids7);
            if (error) throw error;
        }

        showToast(`Berhasil! Tamat: ${ids9.length}, Naik Kls 9: ${ids8.length}, Naik Kls 8: ${ids7.length}.`);
        lateAllStudentsCache = [];
        closePromotionModal();
        loadStudentsTable();
    } catch (err) {
        showToast('Gagal memproses kenaikan kelas: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// MODUL SIRAH: RUTINITAS PER SISWA (SINKRON OTOMATIS DENGAN ABSENSI)
// =================================================================
async function loadAdminRoutines() {
    const container = document.getElementById('adminRoutineList');
    if (!container) return;

    try {
        const { data, error } = await db
            .from('routine_activities')
            .select('*')
            .order('urutan', { ascending: true })
            .order('created_at', { ascending: true });
        if (error) throw error;

        routineActivities = data || [];
        if (routineActivities.length === 0) {
            container.innerHTML = `<p class="text-xs text-slate-400">Belum ada kegiatan. Klik "+ Kegiatan" untuk menambah.</p>`;
            return;
        }

        container.innerHTML = routineActivities.map(a => `
            <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                <div class="min-w-0">
                    <div class="text-xs font-bold text-slate-800 truncate">${a.nama_kegiatan}</div>
                    <div class="text-[10px] text-slate-500">Status: ${a.is_active ? 'Aktif' : 'Nonaktif'}</div>
                </div>
                <div class="flex gap-1.5 shrink-0">
                    <button type="button" onclick="toggleActivityActive('${a.id}', ${!a.is_active})"
                        class="px-2 py-1 rounded-lg text-[10px] font-bold ${a.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}">
                        ${a.is_active ? 'AKTIF' : 'NONAKTIF'}
                    </button>
                    <button type="button" onclick="deleteRoutineActivity('${a.id}')"
                        class="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 text-[11px] font-semibold hover:bg-rose-200">
                        Hapus
                    </button>
                </div>
            </div>
        `).join('');
    } catch (err) {
        showToast('Gagal memuat daftar kegiatan: ' + err.message, 'error');
    }
}

async function openRoutineModal() {
    const nama = prompt('Masukkan nama kegiatan rutinitas baru (misal: Sholat Dhuha, Yasinan, Piket Kebersihan):');
    if (!nama || !nama.trim()) return;

    try {
        setLoading(true);
        const { error } = await db.from('routine_activities').insert({
            nama_kegiatan: nama.trim(),
            tipe_input: 'YA_TIDAK',
            is_active: true,
            urutan: routineActivities.length + 1
        });
        if (error) throw error;
        showToast('Kegiatan baru berhasil ditambahkan!');
        await loadAdminRoutines();
    } catch (err) {
        showToast('Gagal menambah kegiatan: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function toggleActivityActive(id, newState) {
    try {
        setLoading(true);
        const { error } = await db.from('routine_activities').update({ is_active: newState }).eq('id', id);
        if (error) throw error;
        showToast(newState ? 'Kegiatan diaktifkan!' : 'Kegiatan dinonaktifkan.');
        loadAdminRoutines();
    } catch (err) {
        showToast('Gagal mengubah status: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function deleteRoutineActivity(id) {
    if (!confirm('Hapus kegiatan ini beserta seluruh catatan siswanya?')) return;
    try {
        setLoading(true);
        const { error } = await db.from('routine_activities').delete().eq('id', id);
        if (error) throw error;
        showToast('Kegiatan berhasil dihapus.');
        loadAdminRoutines();
    } catch (err) {
        showToast('Gagal menghapus kegiatan: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

async function loadRoutineView() {
    const dateEl = document.getElementById('routineDateInput');
    const classEl = document.getElementById('routineClassSelect');
    const actEl = document.getElementById('routineActivitySelect');
    const listEl = document.getElementById('routineStudentList');
    const badgeEl = document.getElementById('routineSavedBadge');
    const btnSave = document.getElementById('btnSaveRoutine');

    if (!dateEl || !classEl || !actEl || !listEl) return;

    if (!dateEl.value) dateEl.value = getTodayISO();
    if (classEl.options.length === 0) {
        classEl.innerHTML = allClasses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
        if (currentUser.role !== 'ADMIN' && currentUser.class_id) {
            classEl.value = currentUser.class_id;
            classEl.disabled = true;
        }
    }

    try {
        setLoading(true);
        const { data: activities, error: actErr } = await db
            .from('routine_activities')
            .select('*')
            .eq('is_active', true)
            .order('urutan', { ascending: true });
        if (actErr) throw actErr;

        const prevAct = actEl.value;
        actEl.innerHTML = (activities || []).map(a =>
            `<option value="${a.id}">${a.nama_kegiatan}</option>`
        ).join('') || `<option value="">Belum ada kegiatan aktif</option>`;
        if (prevAct && activities?.some(a => a.id === prevAct)) {
            actEl.value = prevAct;
        }

        routineDate = dateEl.value;
        routineClassId = classEl.value;
        const activityId = actEl.value;
        const editable = canEditDate(routineDate);

        if (!activePeriod || !routineClassId || !activityId) {
            listEl.innerHTML = `<div class="bg-white p-4 rounded-xl border text-center text-xs text-slate-400">Pilih tanggal, kelas, dan kegiatan terlebih dahulu.</div>`;
            return;
        }

        const [studentsRes, logsRes, attRes, holRes] = await Promise.all([
            db.from('students')
                .select('id, nisn, full_name, gender')
                .eq('class_id', routineClassId)
                .eq('status', 'AKTIF')
                .order('full_name', { ascending: true }),
            db.from('student_routine_logs')
                .select('*')
                .eq('period_id', activePeriod.id)
                .eq('class_id', routineClassId)
                .eq('activity_id', activityId)
                .eq('date', routineDate),
            db.from('attendance_records')
                .select('student_id, status')
                .eq('period_id', activePeriod.id)
                .eq('class_id', routineClassId)
                .eq('date', routineDate),
            db.from('holidays')
                .select('*')
                .eq('period_id', activePeriod.id)
                .eq('date', routineDate)
                .maybeSingle()
        ]);

        if (studentsRes.error) throw studentsRes.error;
        if (logsRes.error) throw logsRes.error;
        if (attRes.error) throw attRes.error;
        if (holRes.error) throw holRes.error;

        routineStudentsCache = studentsRes.data || [];
        routineHoliday = holRes.data || null;
        routineAttendanceMap = {};
        routineState = {};

        const attRecords = attRes.data || [];
        const hasAttendanceToday = attRecords.length > 0;
        attRecords.forEach(a => {
            routineAttendanceMap[a.student_id] = a.status;
        });

        const logMap = {};
        let savedInfo = null;
        (logsRes.data || []).forEach(l => {
            logMap[l.student_id] = l.status;
            savedInfo = { by: l.recorded_by, at: l.updated_at };
        });

        // JIKA HARI LIBUR -> otomatis kunci tab Kegiatan
        if (routineHoliday) {
            badgeEl.classList.remove('hidden');
            badgeEl.innerHTML = `📅 <strong>Hari Libur:</strong> ${routineHoliday.description}. Laporan kegiatan dikunci otomatis mengikuti Absensi.`;
            if (btnSave) btnSave.classList.add('hidden');
            listEl.classList.add('opacity-40', 'pointer-events-none');
            listEl.innerHTML = `<div class="bg-slate-100 p-6 rounded-xl border border-slate-300 text-center text-xs text-slate-600 font-medium">📅 Tidak ada kegiatan pada hari libur (${routineHoliday.description}).</div>`;
            updateRoutineCounters();
            return;
        }

        if (btnSave) btnSave.classList.toggle('hidden', !editable);
        listEl.classList.toggle('opacity-60', !editable);
        listEl.classList.toggle('pointer-events-none', !editable);
        listEl.classList.remove('opacity-40');

        const badgeParts = [];
        if (savedInfo) {
            badgeParts.push(`✅ <strong>Sudah Diisi</strong> oleh ${savedInfo.by} (${formatTimeID(savedInfo.at)})`);
        }
        if (!hasAttendanceToday) {
            badgeParts.push(`⚠️ <strong>Info:</strong> Absensi kelas ini belum diisi hari ini. Isi Absensi dulu agar status S/I/A otomatis tersinkron.`);
        }
        if (!editable) {
            badgeParts.push(`🔒 <strong>Terkunci:</strong> Edit/input kegiatan hanya dapat dilakukan di hari yang sama. Hubungi Admin.`);
        }

        if (badgeParts.length > 0) {
            badgeEl.classList.remove('hidden');
            badgeEl.innerHTML = badgeParts.join(' • ');
        } else {
            badgeEl.classList.add('hidden');
        }

        if (routineStudentsCache.length === 0) {
            listEl.innerHTML = `<div class="bg-white p-6 rounded-xl border text-center text-xs text-slate-400">Belum ada siswa aktif di kelas ini.</div>`;
            updateRoutineCounters();
            return;
        }

        const absLabelMap = {
            S: { text: 'Sakit (Absensi)', cls: 'bg-amber-100 text-amber-800 border-amber-300', routine: 'I' },
            I: { text: 'Izin (Absensi)', cls: 'bg-sky-100 text-sky-800 border-sky-300', routine: 'I' },
            A: { text: 'Alpa (Absensi)', cls: 'bg-rose-100 text-rose-800 border-rose-300', routine: 'T' }
        };

        listEl.innerHTML = routineStudentsCache.map((s, idx) => {
            const absSt = routineAttendanceMap[s.id]; // 'H', 'S', 'I', 'A', atau undefined
            const lockedByAbs = absSt && absSt !== 'H';

            if (lockedByAbs) {
                const info = absLabelMap[absSt];
                routineState[s.id] = info.routine;
                return `
                <div class="bg-slate-50 rounded-xl border border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 opacity-80">
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-slate-600 truncate">${idx + 1}. ${s.full_name}</div>
                        <div class="text-[10px] text-slate-400">${s.gender || '-'} • ${s.nisn || '-'}</div>
                    </div>
                    <span class="shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-bold border ${info.cls}">
                        🔒 ${info.text}
                    </span>
                </div>`;
            }

            const st = logMap[s.id] || 'H';
            routineState[s.id] = st;
            return `
            <div class="bg-white rounded-xl border border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 shadow-sm">
                <div class="min-w-0">
                    <div class="text-xs font-bold text-slate-800 truncate">${idx + 1}. ${s.full_name}</div>
                    <div class="text-[10px] text-slate-400">${s.gender || '-'} • ${s.nisn || '-'}</div>
                </div>
                <div class="flex gap-1 shrink-0" id="rbtn-group-${s.id}">
                    <button type="button" onclick="setRoutineStatus('${s.id}','H')"
                        class="w-9 h-8 rounded-lg text-xs font-bold border transition ${st === 'H' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-600 border-slate-200'}">H</button>
                    <button type="button" onclick="setRoutineStatus('${s.id}','T')"
                        class="w-9 h-8 rounded-lg text-xs font-bold border transition ${st === 'T' ? 'bg-rose-600 text-white border-rose-600' : 'bg-slate-50 text-slate-600 border-slate-200'}">T</button>
                    <button type="button" onclick="setRoutineStatus('${s.id}','I')"
                        class="w-9 h-8 rounded-lg text-xs font-bold border transition ${st === 'I' ? 'bg-amber-500 text-white border-amber-500' : 'bg-slate-50 text-slate-600 border-slate-200'}">I</button>
                </div>
            </div>`;
        }).join('');

        updateRoutineCounters();
    } catch (err) {
        showToast('Gagal memuat rutinitas siswa: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

function setRoutineStatus(studentId, status) {
    if (!canEditDate(routineDate) || routineHoliday) return;
    const absSt = routineAttendanceMap[studentId];
    if (absSt && absSt !== 'H') return; // Terkunci otomatis mengikuti absensi

    routineState[studentId] = status;
    const group = document.getElementById(`rbtn-group-${studentId}`);
    if (group) {
        const btns = group.querySelectorAll('button');
        const map = ['H', 'T', 'I'];
        const activeClasses = {
            H: 'bg-emerald-600 text-white border-emerald-600',
            T: 'bg-rose-600 text-white border-rose-600',
            I: 'bg-amber-500 text-white border-amber-500'
        };
        btns.forEach((b, i) => {
            const code = map[i];
            b.className = `w-9 h-8 rounded-lg text-xs font-bold border transition ${
                code === status ? activeClasses[code] : 'bg-slate-50 text-slate-600 border-slate-200'
            }`;
        });
    }
    updateRoutineCounters();
}

function updateRoutineCounters() {
    let h = 0, t = 0, i = 0;
    Object.values(routineState).forEach(v => {
        if (v === 'H') h++;
        else if (v === 'T') t++;
        else if (v === 'I') i++;
    });
    const elH = document.getElementById('rCntH');
    const elT = document.getElementById('rCntT');
    const elI = document.getElementById('rCntI');
    if (elH) elH.textContent = h;
    if (elT) elT.textContent = t;
    if (elI) elI.textContent = i;
}

async function saveRoutineReport() {
    if (routineHoliday) {
        showToast('Tidak dapat menyimpan kegiatan pada Hari Libur!', 'error');
        return;
    }
    if (!canEditDate(routineDate)) {
        showToast('Edit/simpan rutinitas hanya diperbolehkan di hari yang sama! Hubungi Admin.', 'error');
        return;
    }
    const activityId = document.getElementById('routineActivitySelect')?.value;
    if (!activePeriod || !routineClassId || !activityId || routineStudentsCache.length === 0) {
        showToast('Pastikan tanggal, kelas, kegiatan, dan siswa tersedia!', 'warning');
        return;
    }

    const payload = routineStudentsCache.map(s => {
        const absSt = routineAttendanceMap[s.id];
        let finalStatus = routineState[s.id] || 'H';
        if (absSt === 'S' || absSt === 'I') finalStatus = 'I';
        else if (absSt === 'A') finalStatus = 'T';

        return {
            period_id: activePeriod.id,
            class_id: routineClassId,
            activity_id: activityId,
            student_id: s.id,
            date: routineDate,
            status: finalStatus,
            recorded_by: currentUser.full_name,
            updated_at: new Date().toISOString()
        };
    });

    try {
        setLoading(true);
        const { error } = await db
            .from('student_routine_logs')
            .upsert(payload, { onConflict: 'period_id,activity_id,student_id,date' });
        if (error) throw error;
        showToast('Rutinitas siswa hari ini berhasil disimpan & disinkronkan dengan Absensi!');
        await loadRoutineView();
    } catch (err) {
        showToast('Gagal menyimpan rutinitas: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// FITUR MODAL TAMBAH / EDIT AKUN PETUGAS
// =================================================================
function toggleUserClassField() {
    const role = document.getElementById('userFormRole')?.value;
    const wrap = document.getElementById('userFormClassWrap');
    const needsClass = role === 'SEKRETARIS' || role === 'WALI_KELAS';
    if (wrap) wrap.classList.toggle('hidden', !needsClass);
}

function openUserModal(user = null) {
    const modal = document.getElementById('userModal');
    const title = document.getElementById('userModalTitle');
    const idEl = document.getElementById('userFormId');
    const nameEl = document.getElementById('userFormName');
    const roleEl = document.getElementById('userFormRole');
    const classEl = document.getElementById('userFormClass');
    const pinEl = document.getElementById('userFormPin');
    const pinHint = document.getElementById('userFormPinHint');

    if (!modal) return;

    if (classEl) {
        classEl.innerHTML = allClasses.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
    }

    if (user) {
        title.textContent = 'Edit Akun Petugas';
        idEl.value = user.id;
        nameEl.value = user.full_name;
        roleEl.value = user.role;
        if (classEl && user.class_id) classEl.value = user.class_id;
        pinEl.value = user.pin_plain || '';
        pinEl.required = true;
        pinHint.textContent = 'Masukkan/perbarui PIN / Password (minimal 4 karakter).';
    } else {
        title.textContent = 'Tambah Akun Petugas';
        idEl.value = '';
        nameEl.value = '';
        roleEl.value = 'GURU_PIKET';
        pinEl.value = '';
        pinEl.required = true;
        pinHint.textContent = 'Wajib diisi minimal 4 karakter (boleh huruf/angka).';
    }

    toggleUserClassField();
    modal.classList.remove('hidden');
}

function closeUserModal() {
    const modal = document.getElementById('userModal');
    if (modal) modal.classList.add('hidden');
}

async function saveUserForm(e) {
    e.preventDefault();
    const id = document.getElementById('userFormId').value || null;
    const full_name = document.getElementById('userFormName').value.trim();
    const role = document.getElementById('userFormRole').value;
    const needsClass = role === 'SEKRETARIS' || role === 'WALI_KELAS';
    const class_id = needsClass ? (document.getElementById('userFormClass').value || null) : null;
    const pin = document.getElementById('userFormPin').value.trim();

    if (!full_name || pin.length < 4) {
        showToast('Nama wajib diisi & PIN/Password minimal 4 karakter!', 'warning');
        return;
    }

    try {
        setLoading(true);
        const { error } = await db.rpc('upsert_user_account', {
            p_id: id,
            p_full_name: full_name,
            p_role: role,
            p_class_id: class_id,
            p_pin: pin
        });
        if (error) throw error;

        showToast(id ? 'Akun berhasil diperbarui!' : 'Akun baru berhasil ditambahkan!');
        closeUserModal();
        await loadAdminSettings();
    } catch (err) {
        showToast('Gagal menyimpan akun: ' + err.message, 'error');
    } finally {
        setLoading(false);
    }
}

// =================================================================
// UTILITAS: TOMBOL INTIP / SEMBUNYIKAN PIN
// =================================================================
function togglePinVisibility(inputId, btnEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (input.type === 'password') {
        input.type = 'text';
        btnEl.textContent = '🙈';
    } else {
        input.type = 'password';
        btnEl.textContent = '👁️';
    }
}

function toggleListPin(userId, btnEl) {
    const el = document.getElementById(`pin-text-${userId}`);
    if (!el) return;
    const isShown = el.getAttribute('data-shown') === '1';
    if (isShown) {
        el.textContent = el.getAttribute('data-masked');
        el.setAttribute('data-shown', '0');
        btnEl.textContent = '👁️';
    } else {
        el.textContent = el.getAttribute('data-real');
        el.setAttribute('data-shown', '1');
        btnEl.textContent = '🙈';
    }
}

// =================================================================
// DOWNLOAD DAFTAR AKUN PETUGAS KE EXCEL (.xlsx)
// =================================================================
function downloadUsersToExcel() {
    if (!allUsersList || allUsersList.length === 0) {
        showToast('Daftar akun belum dimuat atau masih kosong!', 'warning');
        return;
    }

    const schoolLabel = typeof SCHOOL_NAME !== 'undefined' && SCHOOL_NAME ? SCHOOL_NAME : 'MTsS Al-Muttaqiin';
    const rows = [
        [`DAFTAR AKUN & PIN PETUGAS SIRAH - ${schoolLabel}`],
        ['No', 'Nama / Jabatan', 'Role (Hak Akses)', 'Kelas', 'PIN / Password', 'Status']
    ];

    allUsersList.forEach((u, idx) => {
        rows.push([
            idx + 1,
            u.full_name || '-',
            (u.role || '-').replace(/_/g, ' '),
            u.classes?.name || 'Semua Kelas',
            u.pin_plain || 'Belum tercatat',
            u.is_active ? 'AKTIF' : 'NONAKTIF'
        ]);
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [
        { wch: 5 },
        { wch: 28 },
        { wch: 20 },
        { wch: 15 },
        { wch: 18 },
        { wch: 12 }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Daftar_Akun');
    XLSX.writeFile(wb, `Daftar_Akun_SIRAH_${getTodayISO()}.xlsx`);
    showToast('Daftar akun berhasil diunduh ke Excel!');
}

// =================================================================
// BAGIKAN / SALIN LAPORAN HARIAN (UNTUK KOMUNITAS WA, GRUP & KEPSEK)
// =================================================================
function shareDailyReportToWA() {
    if (!latestMonitoringReportText) {
        showToast('Data laporan hari ini belum dimuat!', 'warning');
        return;
    }
    const encodedText = encodeURIComponent(latestMonitoringReportText);
    // Membuka WhatsApp agar Admin bebas memilih Komunitas WA, Grup Guru, atau Kepala Madrasah
    window.open(`https://wa.me/?text=${encodedText}`, '_blank');
}

async function copyMonitoringReport() {
    if (!latestMonitoringReportText) {
        showToast('Data laporan hari ini belum dimuat!', 'warning');
        return;
    }
    try {
        await navigator.clipboard.writeText(latestMonitoringReportText);
        showToast('Teks laporan berhasil disalin! Tinggal paste di Komunitas/Grup WA.');
    } catch (err) {
        showToast('Gagal menyalin otomatis, gunakan tombol Bagikan ke WA.', 'warning');
    }
}
