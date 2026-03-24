/**
 * Ödev & Sınav - Frontend
 * Giriş, öğretmen/öğrenci panelleri, sınav girişi, sonuçlar
 */

const API = '/api';

function getSessionToken() {
  return document.cookie.replace(/(?:(?:^|.*;\s*)session_id\s*=\s*([^;]*).*$)|^.*$/, '$1') || '';
}

async function api(method, path, body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
  };
  if (body && (method === 'POST' || method === 'PUT')) opts.body = JSON.stringify(body);
  const token = getSessionToken();
  if (token) opts.headers['Authorization'] = 'Bearer ' + token;
  try {
    const res = await fetch(API + path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errorMsg = data.error || res.statusText || 'İstek başarısız';
      console.error('API Hatası:', { method, path, status: res.status, error: errorMsg, data });
      throw new Error(errorMsg);
    }
    return data;
  } catch (err) {
    console.error('API İstek Hatası:', { method, path, error: err });
    throw err;
  }
}

/** FormData ile istek (dosya yükleme); Content-Type ekleme. */
async function apiForm(method, path, formData) {
  const opts = { method, credentials: 'include', body: formData };
  const token = getSessionToken();
  if (token) opts.headers = { 'Authorization': 'Bearer ' + token };
  const res = await fetch(API + path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// --- Ekran geçişleri ---
function showScreen(id) {
  console.log('showScreen çağrıldı:', id);
  document.querySelectorAll('.screen').forEach(el => el.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) {
    el.classList.add('active');
    console.log('Ekran gösterildi:', id);
  } else {
    console.error('Ekran bulunamadı:', id);
  }
}

// --- Giriş ---
let currentUser = null;

// Login form event listener - DOM yüklendikten sonra ekle
function initLoginForm() {
  const loginForm = document.getElementById('form-login');
  if (!loginForm) {
    console.error('Login form bulunamadı! Sayfa yüklendikten sonra tekrar deneyin.');
    // DOMContentLoaded ile tekrar dene
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initLoginForm);
    }
    return;
  }
  
  console.log('Login form bulundu, event listener ekleniyor...');
  
  // Önceki event listener'ı kaldır (varsa)
  const newForm = loginForm.cloneNode(true);
  loginForm.parentNode.replaceChild(newForm, loginForm);
  
  newForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    console.log('Login form submit edildi');
    
    const errEl = document.getElementById('login-error');
    if (errEl) errEl.textContent = '';
    
    const emailEl = document.getElementById('login-email');
    const passwordEl = document.getElementById('login-password');
    
    if (!emailEl || !passwordEl) {
      console.error('Login form elemanları bulunamadı');
      if (errEl) errEl.textContent = 'Form elemanları bulunamadı';
      return;
    }
    
    const email = emailEl.value.trim();
    const password = passwordEl.value;
    
    if (!email || !password) {
      if (errEl) errEl.textContent = 'E-posta ve şifre gerekli';
      return;
    }
    
    // Butonu devre dışı bırak (çift tıklamayı önle)
    const submitBtn = newForm.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Giriş yapılıyor...';
    }
    
    console.log('Login isteği gönderiliyor...', { email });
    
    try {
      const data = await api('POST', '/login', { email, password });
      console.log('Login başarılı:', data);
      
      if (!data || !data.user) {
        throw new Error('Geçersiz yanıt: Kullanıcı bilgisi bulunamadı');
      }
      
      currentUser = data.user;
      
      if (data.user.role === 'teacher') {
        const teacherUserEl = document.getElementById('teacher-user');
        if (teacherUserEl) teacherUserEl.textContent = 'Öğretmen';
        showScreen('screen-teacher');
        try {
          initTeacherNavigation();
          loadTeacherDashboard();
          updateNotificationCounts();
          updateMessageCounts();
        } catch (loadErr) {
          console.error('Öğretmen paneli yüklenirken hata:', loadErr);
        }
      } else {
        const studentUserEl = document.getElementById('student-user');
        if (studentUserEl) studentUserEl.textContent = data.user.full_name + ' (Öğrenci)';
        showScreen('screen-student');
        try {
          initStudentNavigation();
          loadStudentDashboard();
          loadStudentAnnouncements();
          updateNotificationCounts();
          updateMessageCounts();
        } catch (loadErr) {
          console.error('Öğrenci paneli yüklenirken hata:', loadErr);
        }
      }
      
      // Butonu tekrar aktif et (başarılı olsa bile)
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Giriş Yap';
      }
    } catch (err) {
      console.error('Login hatası:', err);
      if (errEl) errEl.textContent = err.message || 'Giriş başarısız';
      // Butonu tekrar aktif et
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Giriş Yap';
      }
    }
  });
  
  console.log('Login form event listener başarıyla eklendi');
}

// Sayfa yüklendiğinde login formunu başlat
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initLoginForm);
} else {
  // Sayfa zaten yüklendi, hemen başlat
  setTimeout(initLoginForm, 100);
}

document.getElementById('teacher-logout')?.addEventListener('click', () => logout('screen-teacher'));
document.getElementById('student-logout')?.addEventListener('click', () => logout('screen-student'));
document.getElementById('teacher-logout-nav')?.addEventListener('click', () => logout('screen-teacher'));
document.getElementById('student-logout-nav')?.addEventListener('click', () => logout('screen-student'));

async function logout(screenId) {
  try { await api('POST', '/logout'); } catch (_) {}
  currentUser = null;
  showScreen('screen-login');
  document.getElementById('login-password').value = '';
}

// --- Navigation ---
function initTeacherNavigation() {
  console.log('initTeacherNavigation çağrıldı');
  const navItems = document.querySelectorAll('#screen-teacher .nav-item');
  console.log('Navigation items bulundu:', navItems.length);
  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const nav = item.dataset.nav;
      console.log('Navigation tıklandı:', nav);
      if (nav === 'logout') {
        logout('screen-teacher');
        return;
      }
      // Update active nav
      document.querySelectorAll('#screen-teacher .nav-item').forEach(n => n.classList.remove('active'));
      item.classList.add('active');
      // Show corresponding tab
      document.querySelectorAll('#screen-teacher .tab-panel').forEach(p => {
        if (p && p.style) {
          p.style.display = 'none';
          p.classList.remove('active');
        }
      });
      const tabId = nav === 'dashboard' ? 'tab-dashboard' : `tab-${nav}`;
      console.log('Tab ID:', tabId);
      const tab = document.getElementById(tabId);
      if (tab) {
        console.log('Tab bulundu, gösteriliyor:', tabId);
        if (tab.style) tab.style.display = 'block';
        tab.classList.add('active');
        // Update page title
        const titles = {
          'dashboard': 'Ana Sayfa',
          'courses': 'Dersler',
          'exams': 'Sınavlar',
          'assignments': 'Ödevler',
          'grades': 'Notlar',
          'announcements': 'Duyurular',
          'messages': 'Mesajlar',
          'profile': 'Profil'
        };
        const titleEl = document.getElementById('teacher-page-title');
        if (titleEl) titleEl.textContent = titles[nav] || 'Ana Sayfa';
        // Load data if needed
        if (nav === 'dashboard') loadTeacherDashboard();
        else if (nav === 'courses') loadTeacherCourses();
        else if (nav === 'exams') {
          // Load all exams from all courses
          loadAllExams();
        }
        else if (nav === 'assignments') {
          // Load all assignments from all courses
          loadAllAssignments();
        }
        else if (nav === 'grades') {
          // Grades tab - can show exam results
          loadTeacherCourses();
        }
        else if (nav === 'announcements') {
          // Load all announcements
          loadAllAnnouncements();
        }
        else if (nav === 'messages') {
          loadMessages('inbox');
        }
        else if (nav === 'profile') {
          // Profile tab - show user info
          loadStudentProfile();
        }
      } else {
        console.warn('Tab bulunamadı:', tabId);
      }
    });
  });
}

function initStudentNavigation() {
  console.log('initStudentNavigation çağrıldı');
  const navItems = document.querySelectorAll('#screen-student .nav-item');
  console.log('Navigation items bulundu:', navItems.length);
  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const nav = item.dataset.nav;
      console.log('Navigation tıklandı:', nav);
      if (nav === 'logout') {
        logout('screen-student');
        return;
      }
      // Update active nav
      document.querySelectorAll('#screen-student .nav-item').forEach(n => n.classList.remove('active'));
      item.classList.add('active');
      // Show corresponding tab
      document.querySelectorAll('#screen-student .tab-panel').forEach(p => {
        if (p && p.style) p.style.display = 'none';
      });
      const tabId = `student-tab-${nav}`;
      console.log('Tab ID:', tabId);
      const tab = document.getElementById(tabId);
      if (tab) {
        console.log('Tab bulundu, gösteriliyor:', tabId);
        tab.style.display = 'block';
        // Update page title
        const titles = {
          'dashboard': 'Ana Sayfa',
          'courses': 'Dersler',
          'exams': 'Sınavlar',
          'assignments': 'Ödevler',
          'grades': 'Notlar',
          'announcements': 'Duyurular',
          'messages': 'Mesajlar',
          'profile': 'Profil'
        };
        const studentTitleEl = document.getElementById('student-page-title');
        if (studentTitleEl) studentTitleEl.textContent = titles[nav] || 'Ana Sayfa';
        // Load data if needed
        if (nav === 'dashboard') loadStudentDashboard();
        else if (nav === 'courses') {
          api('GET', '/student/courses').then(({ courses }) => {
            const list = document.getElementById('student-course-list');
            list.innerHTML = courses.length
              ? courses.map(c => `
                  <div class="card-item">
                    <h3 class="card-item-title">${escapeHtml(c.name)}</h3>
                    <p class="card-item-meta">${c.active_exam_count} aktif sınav</p>
                  </div>
                `).join('')
              : '<div class="empty-state"><p>Kayıtlı ders yok</p></div>';
          }).catch(console.error);
        }
        else if (nav === 'exams') {
          api('GET', '/student/active-exams').then(({ exams }) => {
            const list = document.getElementById('student-exams-list');
            list.innerHTML = exams.length
              ? exams.map(e => `
                  <div class="card-item">
                    <div class="card-item-header">
                      <h3 class="card-item-title">${escapeHtml(e.title)}</h3>
                      <button type="button" class="btn btn-primary btn-small" data-start-exam="${e.id}">Sınava Gir</button>
                    </div>
                    <p class="card-item-meta">${escapeHtml(e.course_name)} · ${e.duration_minutes} dk · ${e.question_count} soru</p>
                  </div>
                `).join('')
              : '<div class="empty-state"><p>Aktif sınav yok</p></div>';
            list.querySelectorAll('[data-start-exam]').forEach(btn => {
              btn.addEventListener('click', () => startExam(parseInt(btn.dataset.startExam)));
            });
          }).catch(console.error);
        }
        else if (nav === 'assignments') {
          api('GET', '/student/assignments').then(({ assignments }) => {
            const list = document.getElementById('student-assignments-list');
            list.innerHTML = assignments.length
              ? assignments.map(a => `
                  <div class="card-item">
                    <div class="card-item-header">
                      <h3 class="card-item-title">${escapeHtml(a.title)} · ${escapeHtml(a.course_name)}</h3>
                      <button type="button" class="btn btn-primary btn-small" data-submit-assignment="${a.id}">${a.has_submitted ? 'Yeniden Teslim Et' : 'Teslim Et'}</button>
                    </div>
                    ${a.description ? `<p class="card-item-meta">${escapeHtml(a.description.slice(0, 150))}${a.description.length > 150 ? '...' : ''}</p>` : ''}
                  </div>
                `).join('')
              : '<div class="empty-state"><p>Ödev yok</p></div>';
            list.querySelectorAll('[data-submit-assignment]').forEach(btn => {
              btn.addEventListener('click', () => {
                currentSubmitAssignmentId = parseInt(btn.dataset.submitAssignment, 10);
                const card = btn.closest('.card-item');
                const submitTitleEl = document.getElementById('submit-assignment-title');
                if (submitTitleEl) submitTitleEl.textContent = card ? (card.querySelector('.card-item-title')?.textContent) || 'Ödev' : 'Ödev';
                document.getElementById('form-submit-assignment').reset();
                showModal('modal-submit-assignment');
              });
            });
          }).catch(console.error);
        }
        else if (nav === 'messages') loadMessages('inbox');
        else if (nav === 'profile') {
          loadStudentProfile();
        }
      }
    });
  });
}

// --- Dashboard Loading ---
function loadTeacherDashboard() {
  // Load courses count
  api('GET', '/courses').then(({ courses }) => {
    document.getElementById('dashboard-courses-count').textContent = courses.length || 0;
    // Count exams and assignments
    let examCount = 0;
    let assignmentCount = 0;
    Promise.all(courses.map(c => 
      Promise.all([
        api('GET', `/courses/${c.id}/exams`).then(({ exams }) => {
          examCount += exams.filter(e => e.is_active).length;
        }),
        api('GET', `/courses/${c.id}/assignments`).then(({ assignments }) => {
          assignmentCount += assignments.length;
        })
      ])
    )).then(() => {
      document.getElementById('dashboard-exams-count').textContent = examCount;
      document.getElementById('dashboard-assignments-count').textContent = assignmentCount;
    });
    // Load students count
    api('GET', '/students').then(({ students }) => {
      document.getElementById('dashboard-students-count').textContent = students.length || 0;
    });
    // Load recent announcements
    Promise.all(courses.map(c => 
      api('GET', `/courses/${c.id}/announcements`).then(({ announcements }) => 
        announcements.map(a => ({ ...a, course_name: c.name }))
      ).catch(() => [])
    )).then(allAnnouncements => {
      const flat = allAnnouncements.flat().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 5);
      const list = document.getElementById('dashboard-announcements');
      list.innerHTML = flat.length
        ? flat.map(a => `
            <div class="card-item">
              <h3 class="card-item-title">${escapeHtml(a.title)} <span class="muted">· ${escapeHtml(a.course_name)}</span></h3>
              <p class="card-item-meta">${escapeHtml(a.content.slice(0, 100))}${a.content.length > 100 ? '...' : ''}</p>
              <p class="card-item-meta" style="font-size:0.8rem; color:var(--text-muted)">${new Date(a.created_at).toLocaleString('tr-TR')}</p>
            </div>
          `).join('')
        : '<div class="empty-state"><p>Henüz duyuru yok</p></div>';
    });
  }).catch(console.error);
}

function loadStudentDashboard() {
  // Load active exams
  api('GET', '/student/active-exams').then(({ exams }) => {
    const countEl = document.getElementById('student-dashboard-exams-count');
    if (countEl) countEl.textContent = exams.length || 0;
    const list = document.getElementById('active-exam-list');
    if (!list) {
      console.error('active-exam-list elementi bulunamadı');
      return;
    }
    list.innerHTML = exams.length
      ? exams.map(e => `
          <div class="card">
            <h4>${escapeHtml(e.title)}</h4>
            <p class="meta">${escapeHtml(e.course_name)} · ${e.duration_minutes} dk · ${e.question_count || 0} soru</p>
            <button type="button" class="btn-primary" style="margin-top:0.5rem" data-start-exam="${e.id}">Sınava Gir</button>
          </div>
        `).join('')
      : '<p class="muted">Aktif sınav yok.</p>';
    list.querySelectorAll('[data-start-exam]').forEach(btn => {
      btn.addEventListener('click', () => startExam(parseInt(btn.dataset.startExam)));
    });
  }).catch(err => {
    console.error('Aktif sınavlar yüklenirken hata:', err);
  });
  
  // Load assignments
  api('GET', '/student/assignments').then(({ assignments }) => {
    const countEl = document.getElementById('student-dashboard-assignments-count');
    if (countEl) countEl.textContent = assignments.length || 0;
    const list = document.getElementById('student-assignment-list');
    if (!list) {
      console.error('student-assignment-list elementi bulunamadı');
      return;
    }
    list.innerHTML = assignments.length
      ? assignments.map(a => `
          <div class="card">
            <div class="card-head">
              <h4>${escapeHtml(a.title)} · ${escapeHtml(a.course_name)}</h4>
              <button type="button" class="btn-primary btn-small" data-submit-assignment="${a.id}">${a.has_submitted ? 'Yeniden Teslim Et' : 'Teslim Et'}</button>
            </div>
            ${a.description ? `<p class="meta">${escapeHtml(a.description.slice(0, 150))}${a.description.length > 150 ? '...' : ''}</p>` : ''}
          </div>
        `).join('')
      : '<p class="muted">Ödev yok.</p>';
    list.querySelectorAll('[data-submit-assignment]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentSubmitAssignmentId = parseInt(btn.dataset.submitAssignment, 10);
        const card = btn.closest('.card');
        const titleEl = card ? card.querySelector('h4') : null;
        const titleText = titleEl ? titleEl.textContent : 'Ödev';
        const submitTitleEl = document.getElementById('submit-assignment-title');
        if (submitTitleEl) submitTitleEl.textContent = titleText;
        const form = document.getElementById('form-submit-assignment');
        if (form) form.reset();
        showModal('modal-submit-assignment');
      });
    });
  }).catch(console.error);
  
  // Load announcements
  loadStudentAnnouncements();
  const announcementList = document.getElementById('student-announcement-list');
  if (announcementList) {
    setTimeout(() => {
      const count = announcementList.querySelectorAll('.card').length;
      const countEl = document.getElementById('student-dashboard-announcements-count');
      if (countEl) countEl.textContent = count;
    }, 500);
  }

  // Load average grade
  api('GET', '/student/average-grade').then(({ average }) => {
    const gradeEl = document.getElementById('student-dashboard-grade');
    if (!gradeEl) return;
    if (average === null || average === undefined) {
      gradeEl.textContent = '-';
    } else {
      const val = Number(average);
      gradeEl.textContent = Number.isNaN(val) ? '-' : `${val.toFixed(1)}%`;
    }
  }).catch(err => {
    console.error('Ortalama not yüklenirken hata:', err);
  });
}

// --- Öğretmen: Dersler ---
let currentCourseId = null;
let currentExamId = null;

function loadTeacherCourses() {
  api('GET', '/courses').then(({ courses }) => {
    const list = document.getElementById('course-list');
    if (!list) {
      console.error('course-list elementi bulunamadı');
      return;
    }
    list.innerHTML = courses.length
      ? courses.map(c => `
          <div class="card" data-course-id="${c.id}">
            <div class="card-head">
              <h4>${escapeHtml(c.name)}</h4>
              <button type="button" class="btn-danger btn-small" data-delete-course="${c.id}" title="Dersi sil">Sil</button>
            </div>
            <p class="meta">${c.exam_count || 0} aktif sınav</p>
          </div>
        `).join('')
      : '<p class="muted">Henüz ders yok. "Yeni Ders" ile ekleyin.</p>';
    list.querySelectorAll('.card').forEach(card => {
      const id = parseInt(card.dataset.courseId);
      card.addEventListener('click', (e) => { if (!e.target.closest('button')) openCourse(id); });
    });
    list.querySelectorAll('[data-open-course]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = parseInt(btn.dataset.openCourse, 10);
        openCourse(id);
      });
    });
    list.querySelectorAll('[data-delete-course]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu dersi silmek istediğinize emin misiniz? Tüm sınavlar ve sorular da silinecektir.')) {
          api('DELETE', '/courses/' + btn.dataset.deleteCourse).then(() => loadTeacherCourses()).catch(alert);
        }
      });
    });
  }).catch(err => {
    console.error('Dersler yüklenirken hata:', err);
    alert('Dersler yüklenirken bir hata oluştu: ' + (err.message || 'Bilinmeyen hata'));
  });
}

function openCourse(id) {
  currentCourseId = id;
  currentExamId = null;
  const courseList = document.getElementById('course-list');
  const courseDetail = document.getElementById('course-detail');
  if (courseList) courseList.style.display = 'none';
  if (courseDetail) courseDetail.style.display = 'block';
  
  api('GET', '/courses').then(({ courses }) => {
    const c = courses.find(x => x.id === id);
    if (c) {
      const titleEl = document.getElementById('course-detail-title');
      if (titleEl) titleEl.textContent = c.name;
    }
  });
  loadExams(id);
  loadAssignments(id);
  loadAnnouncements(id);
}

function loadAssignments(courseId) {
  api('GET', `/courses/${courseId}/assignments`).then(({ assignments }) => {
    const list = document.getElementById('assignment-list');
    list.innerHTML = assignments.length
      ? assignments.map(a => `
          <div class="card">
            <div class="card-head">
              <h4>${escapeHtml(a.title)}</h4>
              <div>
                <button type="button" class="btn-secondary btn-small" data-submissions="${a.id}" title="Teslimleri gör">Teslimler (${a.submission_count || 0})</button>
                <button type="button" class="btn-danger btn-small" data-delete-assignment="${a.id}">Sil</button>
              </div>
            </div>
            <p class="meta">${a.description ? escapeHtml(a.description.slice(0, 100)) + (a.description.length > 100 ? '...' : '') : ''}</p>
            ${a.file_name ? `<p class="meta"><a href="/uploads/${a.file_path}" target="_blank" rel="noopener">📎 ${escapeHtml(a.file_name)}</a></p>` : ''}
          </div>
        `).join('')
      : '<p class="muted">Henüz ödev yok. "Ödev Ekle" ile ekleyin.</p>';
    list.querySelectorAll('[data-delete-assignment]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu ödevi silmek istediğinize emin misiniz?')) {
          api('DELETE', '/assignments/' + btn.dataset.deleteAssignment).then(() => loadAssignments(courseId)).catch(alert);
        }
      });
    });
    list.querySelectorAll('[data-submissions]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); showSubmissions(parseInt(btn.dataset.submissions)); });
    });
  }).catch(console.error);
}

function loadExams(courseId) {
  api('GET', `/courses/${courseId}/exams`).then(({ exams }) => {
    const list = document.getElementById('exam-list');
    list.innerHTML = exams.length
      ? exams.map(e => `
          <div class="card" data-exam-id="${e.id}">
            <div class="card-head">
              <h4>${escapeHtml(e.title)}</h4>
              <button type="button" class="btn-danger btn-small" data-delete-exam="${e.id}" title="Sınavı sil">Sil</button>
            </div>
            <p class="meta">${e.duration_minutes} dk · Aktif: ${e.is_active ? 'Evet' : 'Hayır'}</p>
          </div>
        `).join('')
      : '<p class="muted">Bu derste sınav yok.</p>';
    list.querySelectorAll('.card').forEach(card => {
      const id = parseInt(card.dataset.examId);
      card.addEventListener('click', (e) => { if (!e.target.closest('[data-delete-exam]')) openExam(id); });
    });
    list.querySelectorAll('[data-delete-exam]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu sınavı silmek istediğinize emin misiniz? Tüm sorular ve sonuçlar da silinecektir.')) {
          api('DELETE', '/exams/' + btn.dataset.deleteExam).then(() => loadExams(courseId)).catch(alert);
        }
      });
    });
  }).catch(console.error);
}

function openExam(id) {
  currentExamId = id;
  const examDetail = document.getElementById('exam-detail');
  const examList = document.getElementById('exam-list');
  if (examDetail) examDetail.style.display = 'block';
  if (examList) examList.style.display = 'none';
  
  api('GET', `/exams/${id}`).then(({ exam }) => {
    const titleEl = document.getElementById('exam-detail-title');
    if (titleEl) titleEl.textContent = exam.title;
  });
  loadQuestions(id);
}

function loadQuestions(examId) {
  api('GET', `/exams/${examId}/questions`).then(({ questions }) => {
    const list = document.getElementById('question-list');
    list.innerHTML = questions.length
      ? questions.map((q, i) => `
          <div class="card">
            <h4>Soru ${i + 1}</h4>
            <p class="meta">${escapeHtml(q.question_text.slice(0, 120))}${q.question_text.length > 120 ? '...' : ''}</p>
            <p class="meta">${q.points} puan · ${q.options.length} seçenek</p>
            <button type="button" class="btn-secondary" style="margin-top:0.5rem" data-delete-question="${q.id}">Sil</button>
          </div>
        `).join('')
      : '<p class="muted">Henüz soru yok. "Soru Ekle" ile ekleyin.</p>';
    list.querySelectorAll('[data-delete-question]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu soruyu silmek istediğinize emin misiniz?')) {
          api('DELETE', `/questions/${btn.dataset.deleteQuestion}`).then(() => loadQuestions(examId)).catch(alert);
        }
      });
    });
  }).catch(console.error);
}

const backFromCourseBtn = document.getElementById('back-from-course');
if (backFromCourseBtn) {
  backFromCourseBtn.addEventListener('click', () => {
    const courseDetail = document.getElementById('course-detail');
    const courseList = document.getElementById('course-list');
    if (courseDetail) courseDetail.style.display = 'none';
    if (courseList) courseList.style.display = 'block';
    currentCourseId = null;
    loadTeacherCourses();
  });
}

const backFromExamBtn = document.getElementById('back-from-exam');
if (backFromExamBtn) {
  backFromExamBtn.addEventListener('click', () => {
    const examDetail = document.getElementById('exam-detail');
    const examList = document.getElementById('exam-list');
    if (examDetail) examDetail.style.display = 'none';
    if (examList) examList.style.display = 'block';
    currentExamId = null;
    if (currentCourseId) loadExams(currentCourseId);
  });
}

// Dersi sil (detay sayfasından)
const btnDeleteCourse = document.getElementById('btn-delete-course');
if (btnDeleteCourse) {
  btnDeleteCourse.addEventListener('click', () => {
    if (!currentCourseId) return;
    if (!confirm('Bu dersi silmek istediğinize emin misiniz? Tüm sınavlar ve sorular da silinecektir.')) return;
    api('DELETE', '/courses/' + currentCourseId).then(() => {
      const courseDetail = document.getElementById('course-detail');
      const courseList = document.getElementById('course-list');
      if (courseDetail) courseDetail.style.display = 'none';
      if (courseList) courseList.style.display = 'block';
      currentCourseId = null;
      currentExamId = null;
      loadTeacherCourses();
    }).catch(alert);
  });
}

// Sınavı sil (detay sayfasından)
const btnDeleteExam = document.getElementById('btn-delete-exam');
if (btnDeleteExam) {
  btnDeleteExam.addEventListener('click', () => {
    if (!currentExamId) return;
    if (!confirm('Bu sınavı silmek istediğinize emin misiniz? Tüm sorular ve sonuçlar da silinecektir.')) return;
    api('DELETE', '/exams/' + currentExamId).then(() => {
      const examDetail = document.getElementById('exam-detail');
      const examList = document.getElementById('exam-list');
      if (examDetail) examDetail.style.display = 'none';
      if (examList) examList.style.display = 'block';
      currentExamId = null;
      if (currentCourseId) loadExams(currentCourseId);
    }).catch(alert);
  });
}

// Yeni ders
const btnNewCourse = document.getElementById('btn-new-course');
const btnNewCourseDashboard = document.getElementById('btn-new-course-dashboard');
const handleNewCourseClick = () => {
  const form = document.getElementById('form-course');
  const nameEl = document.getElementById('course-name');
  const descEl = document.getElementById('course-desc');
  if (form) form.reset();
  if (nameEl) nameEl.value = '';
  if (descEl) descEl.value = '';
  showModal('modal-course');
};
if (btnNewCourse) {
  btnNewCourse.addEventListener('click', handleNewCourseClick);
}
if (btnNewCourseDashboard) {
  btnNewCourseDashboard.addEventListener('click', handleNewCourseClick);
}
const formCourse = document.getElementById('form-course');
if (formCourse) {
  formCourse.addEventListener('submit', async (e) => {
    e.preventDefault();
    console.log('Ders formu submit edildi');
    const nameEl = document.getElementById('course-name');
    const descEl = document.getElementById('course-desc');
    if (!nameEl || !descEl) {
      console.error('Form elemanları bulunamadı');
      alert('Form elemanları bulunamadı');
      return;
    }
    const name = nameEl.value.trim();
    const description = descEl.value.trim();
    if (!name) {
      alert('Ders adı boş olamaz');
      return;
    }
    console.log('API çağrısı yapılıyor:', { name, description });
    try {
      const result = await api('POST', '/courses', { name, description });
      console.log('Ders eklendi:', result);
      hideModal();
      loadTeacherCourses();
      alert('Ders başarıyla eklendi!');
    } catch (err) {
      console.error('Ders ekleme hatası:', err);
      alert('Hata: ' + err.message);
    }
  });
} else {
  console.error('form-course elementi bulunamadı');
}

// Yeni sınav
const btnNewExam = document.getElementById('btn-new-exam');
if (btnNewExam) {
  btnNewExam.addEventListener('click', () => {
    if (!currentCourseId) {
      alert('Lütfen önce bir ders seçin.');
      return;
    }
    const form = document.getElementById('form-exam');
    const titleEl = document.getElementById('exam-title');
    const descEl = document.getElementById('exam-desc');
    const durationEl = document.getElementById('exam-duration');
    if (form) form.reset();
    if (titleEl) titleEl.value = '';
    if (descEl) descEl.value = '';
    if (durationEl) durationEl.value = 60;
    showModal('modal-exam');
  });
}
const formExam = document.getElementById('form-exam');
if (formExam) {
  formExam.addEventListener('submit', async (e) => {
    e.preventDefault();
    console.log('Sınav formu submit edildi');
    if (!currentCourseId) {
      alert('Lütfen önce bir ders seçin.');
      return;
    }
    const titleEl = document.getElementById('exam-title');
    const descEl = document.getElementById('exam-desc');
    const durationEl = document.getElementById('exam-duration');
    if (!titleEl || !descEl || !durationEl) {
      console.error('Form elemanları bulunamadı');
      alert('Form elemanları bulunamadı');
      return;
    }
    const title = titleEl.value.trim();
    const description = descEl.value.trim();
    const duration_minutes = parseInt(durationEl.value, 10) || 60;
    if (!title) {
      alert('Sınav başlığı boş olamaz');
      return;
    }
    console.log('API çağrısı yapılıyor:', { title, description, duration_minutes, courseId: currentCourseId });
    try {
      const result = await api('POST', `/courses/${currentCourseId}/exams`, { title, description, duration_minutes });
      console.log('Sınav eklendi:', result);
      hideModal();
      loadExams(currentCourseId);
      alert('Sınav başarıyla eklendi!');
    } catch (err) {
      console.error('Sınav ekleme hatası:', err);
      alert('Hata: ' + err.message);
    }
  });
}

// Yeni soru
document.getElementById('btn-new-question').addEventListener('click', () => {
  if (!currentExamId) return;
  document.getElementById('form-question').reset();
  document.getElementById('question-text').value = '';
  document.getElementById('question-points').value = 1;
  document.querySelectorAll('#question-options .option-text').forEach((inp, i) => { inp.value = ''; });
  document.querySelectorAll('#question-options input[type="radio"]').forEach((r, i) => { r.checked = i === 0; });
  showModal('modal-question');
});
document.getElementById('form-question').addEventListener('submit', async (e) => {
  e.preventDefault();
  const question_text = document.getElementById('question-text').value.trim();
  const points = parseInt(document.getElementById('question-points').value, 10) || 1;
  const optionInputs = document.querySelectorAll('#question-options .option-text');
  const radios = document.querySelectorAll('#question-options input[type="radio"]');
  const options = [];
  optionInputs.forEach((inp, i) => {
    const text = inp.value.trim();
    if (text) options.push({ option_text: text, is_correct: radios[i] && radios[i].checked });
  });
  if (options.length < 2) {
    alert('En az 2 seçenek girin.');
    return;
  }
  try {
    await api('POST', `/exams/${currentExamId}/questions`, { question_text, points, options });
    hideModal();
    loadQuestions(currentExamId);
  } catch (err) {
    alert(err.message);
  }
});

// Sonuçlar / İstatistik
document.getElementById('btn-exam-results').addEventListener('click', () => {
  if (!currentExamId) return;
  api('GET', `/exams/${currentExamId}/results`).then(({ results }) => {
    const html = results.length
      ? `<table class="results-table">
          <thead><tr><th>Öğrenci</th><th>E-posta</th><th>Puan</th><th>Toplam</th><th>Süre</th><th>Bitiş</th></tr></thead>
          <tbody>
            ${results.map(r => `
              <tr>
                <td>${escapeHtml(r.full_name)}</td>
                <td>${escapeHtml(r.email)}</td>
                <td>${r.score}</td>
                <td>${r.total_points}</td>
                <td>${r.time_taken_seconds != null ? r.time_taken_seconds + ' sn' : '-'}</td>
                <td>${r.submitted_at ? new Date(r.submitted_at).toLocaleString('tr-TR') : '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>`
      : '<p class="muted">Henüz sonuç yok.</p>';
    document.getElementById('results-table-wrap').innerHTML = html;
    showModal('modal-results');
  }).catch(alert);
});

document.getElementById('btn-exam-stats').addEventListener('click', () => {
  if (!currentExamId) return;
  api('GET', `/exams/${currentExamId}/statistics`).then(({ statistics }) => {
    const s = statistics || {};
    document.getElementById('stats-content').innerHTML = `
      <div class="stats-grid">
        <div class="stat-box"><div class="value">${s.total_attempts ?? 0}</div><div class="label">Toplam Giriş</div></div>
        <div class="stat-box"><div class="value">%${Number(s.avg_percentage || 0).toFixed(1)}</div><div class="label">Ortalama</div></div>
        <div class="stat-box"><div class="value">%${Number(s.min_percentage || 0).toFixed(1)}</div><div class="label">Min</div></div>
        <div class="stat-box"><div class="value">%${Number(s.max_percentage || 0).toFixed(1)}</div><div class="label">Max</div></div>
        <div class="stat-box"><div class="value">${s.avg_time_seconds != null ? Math.round(s.avg_time_seconds / 60) + ' dk' : '-'}</div><div class="label">Ort. Süre</div></div>
      </div>`;
    showModal('modal-stats');
  }).catch(alert);
});

// Öğrenci ekleme (çoklu seçim)
document.getElementById('btn-enroll-student').addEventListener('click', () => {
  if (!currentCourseId) return;
  api('GET', '/students').then(({ students }) => {
    const list = document.getElementById('enroll-student-list');
    list.innerHTML = students.map(s => `
      <label class="enroll-item">
        <input type="checkbox" class="enroll-checkbox" value="${s.id}" data-student-id="${s.id}">
        <span>${escapeHtml(s.full_name)} <span class="muted">(${escapeHtml(s.email)})</span></span>
      </label>
    `).join('');
    showModal('modal-enroll');
  }).catch(alert);
});
document.getElementById('enroll-select-all').addEventListener('click', () => {
  document.querySelectorAll('#enroll-student-list .enroll-checkbox').forEach(cb => cb.checked = true);
});
document.getElementById('enroll-select-none').addEventListener('click', () => {
  document.querySelectorAll('#enroll-student-list .enroll-checkbox').forEach(cb => cb.checked = false);
});
document.getElementById('btn-do-enroll').addEventListener('click', () => {
  const checked = document.querySelectorAll('#enroll-student-list .enroll-checkbox:checked');
  const studentIds = Array.from(checked).map(cb => parseInt(cb.dataset.studentId, 10));
  if (studentIds.length === 0) { alert('En az bir öğrenci seçin.'); return; }
  api('POST', `/student/courses/${currentCourseId}/enroll`, { student_ids: studentIds }).then((res) => {
    hideModal();
    alert(res.enrolled ? res.enrolled + ' öğrenci derse eklendi.' : 'Kayıt eklendi.');
  }).catch(alert);
});

// Ödev ekleme (öğretmen)
const btnNewAssignment = document.getElementById('btn-new-assignment');
if (btnNewAssignment) {
  btnNewAssignment.addEventListener('click', () => {
    if (!currentCourseId) {
      alert('Lütfen önce bir ders seçin.');
      return;
    }
    const form = document.getElementById('form-assignment');
    const titleEl = document.getElementById('assignment-title');
    const descEl = document.getElementById('assignment-desc');
    const deadlineEl = document.getElementById('assignment-deadline');
    const fileEl = document.getElementById('assignment-file');
    if (form) form.reset();
    if (titleEl) titleEl.value = '';
    if (descEl) descEl.value = '';
    if (deadlineEl) deadlineEl.value = '';
    if (fileEl) fileEl.value = '';
    showModal('modal-assignment');
  });
}
const formAssignment = document.getElementById('form-assignment');
if (formAssignment) {
  formAssignment.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentCourseId) {
      alert('Lütfen önce bir ders seçin.');
      return;
    }
    const formData = new FormData();
    const titleEl = document.getElementById('assignment-title');
    const descEl = document.getElementById('assignment-desc');
    const deadlineEl = document.getElementById('assignment-deadline');
    const fileInput = document.getElementById('assignment-file');
    if (!titleEl || !descEl) return;
    formData.append('title', titleEl.value.trim());
    formData.append('description', descEl.value.trim());
    if (deadlineEl && deadlineEl.value) formData.append('deadline', deadlineEl.value);
    if (fileInput && fileInput.files && fileInput.files[0]) formData.append('file', fileInput.files[0]);
    try {
      await apiForm('POST', `/courses/${currentCourseId}/assignments`, formData);
      hideModal();
      loadAssignments(currentCourseId);
    } catch (err) { alert(err.message); }
  });
}

function showSubmissions(assignmentId) {
  api('GET', `/assignments/${assignmentId}/submissions`).then(({ submissions }) => {
    const wrap = document.getElementById('submissions-list-wrap');
    wrap.innerHTML = submissions.length
      ? `<table class="results-table">
          <thead><tr><th>Öğrenci</th><th>E-posta</th><th>Dosya</th><th>Not</th><th>Tarih</th></tr></thead>
          <tbody>${submissions.map(s => `
            <tr>
              <td>${escapeHtml(s.full_name)}</td>
              <td>${escapeHtml(s.email)}</td>
              <td>${s.file_name ? `<a href="/uploads/${s.file_path}" target="_blank" rel="noopener">${escapeHtml(s.file_name)}</a>` : '-'}</td>
              <td>${escapeHtml((s.note || '').slice(0, 50))}${(s.note && s.note.length > 50) ? '...' : ''}</td>
              <td>${s.submitted_at ? new Date(s.submitted_at).toLocaleString('tr-TR') : '-'}</td>
            </tr>
          `).join('')}</tbody></table>`
      : '<p class="muted">Henüz teslim yok.</p>';
    showModal('modal-submissions');
  }).catch(alert);
}

// --- Öğrenci: Aktif sınavlar ve sınava giriş ---
function loadStudentDashboard() {
  api('GET', '/student/active-exams').then(({ exams }) => {
    const list = document.getElementById('active-exam-list');
    list.innerHTML = exams.length
      ? exams.map(e => `
          <div class="card" data-exam-id="${e.id}">
            <h4>${escapeHtml(e.title)}</h4>
            <p class="meta">${escapeHtml(e.course_name)} · ${e.duration_minutes} dk · ${e.question_count} soru</p>
            <button type="button" class="btn-primary" style="margin-top:0.5rem" data-start-exam="${e.id}">Sınava Gir</button>
          </div>
        `).join('')
      : '<p class="muted">Aktif sınav yok.</p>';
    list.querySelectorAll('[data-start-exam]').forEach(btn => {
      btn.addEventListener('click', (e) => { e.stopPropagation(); startExam(parseInt(btn.dataset.startExam)); });
    });
  }).catch(console.error);

  api('GET', '/student/courses').then(({ courses }) => {
    const list = document.getElementById('student-course-list');
    list.innerHTML = courses.length
      ? courses.map(c => `<div class="card"><h4>${escapeHtml(c.name)}</h4><p class="meta">${c.active_exam_count} aktif sınav</p></div>`).join('')
      : '<p class="muted">Kayıtlı ders yok.</p>';
  }).catch(console.error);

  api('GET', '/student/assignments').then(({ assignments }) => {
    const list = document.getElementById('student-assignment-list');
    list.innerHTML = assignments.length
      ? assignments.map(a => `
          <div class="card">
            <div class="card-head">
              <h4>${escapeHtml(a.title)} · ${escapeHtml(a.course_name)}</h4>
              <button type="button" class="btn-primary btn-small" data-submit-assignment="${a.id}">${a.has_submitted ? 'Yeniden Teslim Et' : 'Teslim Et'}</button>
            </div>
            ${a.description ? `<p class="meta">${escapeHtml(a.description.slice(0, 150))}${a.description.length > 150 ? '...' : ''}</p>` : ''}
            ${a.file_name ? `<p class="meta"><a href="/uploads/${a.file_path}" target="_blank" rel="noopener">📎 ${escapeHtml(a.file_name)}</a></p>` : ''}
          </div>
        `).join('')
      : '<p class="muted">Ödev yok.</p>';
    list.querySelectorAll('[data-submit-assignment]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentSubmitAssignmentId = parseInt(btn.dataset.submitAssignment, 10);
        const card = btn.closest('.card');
        document.getElementById('submit-assignment-title').textContent = card ? (card.querySelector('h4') && card.querySelector('h4').textContent) || 'Ödev' : 'Ödev';
        document.getElementById('form-submit-assignment').reset();
        document.getElementById('submit-assignment-file').value = '';
        showModal('modal-submit-assignment');
      });
    });
  }).catch(console.error);
}

document.getElementById('form-submit-assignment').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentSubmitAssignmentId) return;
  const formData = new FormData();
  const fileInput = document.getElementById('submit-assignment-file');
  if (fileInput.files && fileInput.files[0]) formData.append('file', fileInput.files[0]);
  const note = document.getElementById('submit-assignment-note').value.trim();
  if (note) formData.append('note', note);
  if (!formData.has('file') && !note) { alert('Dosya yükleyin veya kısa bir not yazın.'); return; }
  try {
    await apiForm('POST', `/assignments/${currentSubmitAssignmentId}/submit`, formData);
    hideModal();
    loadStudentDashboard();
  } catch (err) { alert(err.message); }
});

let currentSubmitAssignmentId = null;
let currentAttemptId = null;
let examDurationMinutes = 0;
let timerInterval = null;

function startExam(examId) {
  api('POST', `/exams/${examId}/start`).then(({ attempt, exam, duration_minutes }) => {
    currentAttemptId = attempt.id;
    examDurationMinutes = duration_minutes;
    const dashboard = document.getElementById('student-dashboard');
    const examTaking = document.getElementById('exam-taking');
    const examResult = document.getElementById('exam-result');
    const examTitle = document.getElementById('exam-taking-title');
    
    if (dashboard) dashboard.style.display = 'none';
    if (examTaking) examTaking.style.display = 'block';
    if (examResult) examResult.style.display = 'none';
    if (examTitle) examTitle.textContent = exam.title;
    
    startTimer(duration_minutes * 60);
    loadAttemptQuestions();
  }).catch(err => alert(err.message));
}

function loadAttemptQuestions() {
  api('GET', `/attempts/${currentAttemptId}/questions`).then(({ questions }) => {
    const wrap = document.getElementById('exam-questions');
    wrap.innerHTML = questions.map((q, i) => `
      <div class="question-block" data-question-id="${q.id}">
        <h4>${i + 1}. ${escapeHtml(q.question_text)}</h4>
        <div class="options-list">
          ${(q.options || []).map(o => `
            <label class="option-label">
              <input type="radio" name="q_${q.id}" value="${o.id}" data-question-id="${q.id}">
              <span>${escapeHtml(o.option_text)}</span>
            </label>
          `).join('')}
        </div>
      </div>
    `).join('');
    wrap.querySelectorAll('input[type="radio"]').forEach(radio => {
      radio.addEventListener('change', () => {
        const questionId = radio.dataset.questionId;
        const optionId = parseInt(radio.value, 10);
        api('POST', `/attempts/${currentAttemptId}/answer`, { question_id: parseInt(questionId, 10), selected_option_id: optionId }).catch(console.error);
      });
    });
  }).catch(alert);
}

function startTimer(secondsTotal) {
  let remaining = secondsTotal;
  const el = document.getElementById('exam-timer');
  function tick() {
    const m = Math.floor(remaining / 60);
    const s = remaining % 60;
    el.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    el.classList.remove('warning', 'danger');
    if (remaining <= 60) el.classList.add('danger');
    else if (remaining <= 300) el.classList.add('warning');
    if (remaining <= 0) {
      clearInterval(timerInterval);
      submitExam();
      return;
    }
    remaining--;
  }
  tick();
  timerInterval = setInterval(tick, 1000);
}

const btnSubmitExam = document.getElementById('btn-submit-exam');
if (btnSubmitExam) {
  btnSubmitExam.addEventListener('click', () => {
    if (confirm('Sınavı bitirip göndermek istediğinize emin misiniz?')) submitExam();
  });
}

function submitExam() {
  if (timerInterval) clearInterval(timerInterval);
  api('POST', `/attempts/${currentAttemptId}/submit`).then(({ score, total_points, percentage }) => {
    const examTaking = document.getElementById('exam-taking');
    const examResult = document.getElementById('exam-result');
    const resultScore = document.getElementById('result-score');
    const resultTotal = document.getElementById('result-total');
    const resultPercent = document.getElementById('result-percent');
    const resultTime = document.getElementById('result-time');
    const resultDetails = document.getElementById('result-details');
    
    if (examTaking) examTaking.style.display = 'none';
    if (examResult) examResult.style.display = 'block';
    if (resultScore) resultScore.textContent = score;
    if (resultTotal) resultTotal.textContent = total_points;
    if (resultPercent) resultPercent.textContent = '%' + percentage;
    if (resultTime) resultTime.textContent = '';
    if (resultDetails) resultDetails.innerHTML = '';
    
    api('GET', `/attempts/${currentAttemptId}/result`).then(({ attempt, details }) => {
      if (attempt.time_taken_seconds != null && resultTime) {
        resultTime.textContent = 'Süre: ' + Math.floor(attempt.time_taken_seconds / 60) + ' dakika';
      }
      if (details && details.length && resultDetails) {
        resultDetails.innerHTML = '<h4>Soru bazında</h4>' + details.map((d, i) => `
          <div class="result-detail ${d.is_correct ? 'correct' : 'incorrect'}">
            ${i + 1}. ${d.is_correct ? 'Doğru' : 'Yanlış'} ${d.points ? '(' + d.points + ' puan)' : ''}
          </div>
        `).join('');
      }
    }).catch(() => {});
  }).catch(alert);
}

const btnBackToExams = document.getElementById('btn-back-to-exams');
if (btnBackToExams) {
  btnBackToExams.addEventListener('click', () => {
    const examResult = document.getElementById('exam-result');
    const studentDashboard = document.getElementById('student-dashboard');
    if (examResult) examResult.style.display = 'none';
    if (studentDashboard) studentDashboard.style.display = 'block';
    currentAttemptId = null;
    loadStudentDashboard();
  });
}

// --- Modaller ---
function showModal(id) {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) overlay.style.display = 'flex';
  const modal = document.getElementById(id);
  if (modal) {
    modal.style.display = 'block';
    // Move modal inside overlay if not already
    if (overlay && !overlay.contains(modal)) {
      overlay.appendChild(modal);
    }
  }
}
function hideModal() {
  const overlay = document.getElementById('modal-overlay');
  if (overlay) overlay.style.display = 'none';
  document.querySelectorAll('.modal').forEach(m => {
    if (m && m.style) m.style.display = 'none';
  });
}
document.getElementById('modal-overlay')?.addEventListener('click', (e) => {
  if (e.target.id === 'modal-overlay') hideModal();
});
document.querySelectorAll('[data-dismiss="modal"]').forEach(btn => btn.addEventListener('click', hideModal));

// Tabs
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    const panel = document.getElementById('tab-' + tab.dataset.tab);
    if (panel) panel.classList.add('active');
  });
});

function escapeHtml(s) {
  if (s == null) return '';
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

// --- Duyurular ---
function loadAnnouncements(courseId) {
  if (!courseId) return;
  api('GET', `/courses/${courseId}/announcements`).then(({ announcements }) => {
    const list = document.getElementById('announcement-list');
    if (!list) return;
    list.innerHTML = announcements.length
      ? announcements.map(a => `
          <div class="card">
            <div class="card-head">
              <h4>${escapeHtml(a.title)}</h4>
              ${currentUser && currentUser.role === 'teacher' ? `<button type="button" class="btn-danger btn-small" data-delete-announcement="${a.id}">Sil</button>` : ''}
            </div>
            <p class="meta">${escapeHtml(a.content)}</p>
            <p class="meta" style="font-size:0.85rem; color:#666">${a.teacher_name} · ${new Date(a.created_at).toLocaleString('tr-TR')}</p>
          </div>
        `).join('')
      : '<p class="muted">Henüz duyuru yok.</p>';
    list.querySelectorAll('[data-delete-announcement]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu duyuruyu silmek istediğinize emin misiniz?')) {
          api('DELETE', '/announcements/' + btn.dataset.deleteAnnouncement).then(() => loadAnnouncements(courseId)).catch(alert);
        }
      });
    });
  }).catch(console.error);
}

// Tüm sınavları yükle
function loadAllExams() {
  api('GET', '/courses').then(({ courses }) => {
    const list = document.getElementById('all-exams-list');
    if (!list) return;
    Promise.all(courses.map(c => 
      api('GET', `/courses/${c.id}/exams`).then(({ exams }) => 
        exams.map(e => ({ ...e, course_name: c.name, course_id: c.id }))
      ).catch(() => [])
    )).then(allExams => {
      const flat = allExams.flat();
      list.innerHTML = flat.length
        ? flat.map(e => `
            <div class="card" data-exam-id="${e.id}" data-course-id="${e.course_id}">
              <div class="card-head">
                <h4>${escapeHtml(e.title)} <span class="muted" style="font-size:0.9rem">· ${escapeHtml(e.course_name)}</span></h4>
                <button type="button" class="btn-danger btn-small" data-delete-exam="${e.id}" title="Sınavı sil">Sil</button>
              </div>
              <p class="meta">${e.duration_minutes} dk · Aktif: ${e.is_active ? 'Evet' : 'Hayır'}</p>
            </div>
          `).join('')
        : '<p class="muted">Henüz sınav yok.</p>';
      list.querySelectorAll('.card').forEach(card => {
        const examId = parseInt(card.dataset.examId);
        const courseId = parseInt(card.dataset.courseId);
        card.addEventListener('click', (e) => {
          if (!e.target.closest('[data-delete-exam]')) {
            currentCourseId = courseId;
            openCourse(courseId);
            setTimeout(() => openExam(examId), 100);
          }
        });
      });
      list.querySelectorAll('[data-delete-exam]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (confirm('Bu sınavı silmek istediğinize emin misiniz?')) {
            api('DELETE', '/exams/' + btn.dataset.deleteExam).then(() => loadAllExams()).catch(alert);
          }
        });
      });
    });
  }).catch(console.error);
}

// Tüm ödevleri yükle
function loadAllAssignments() {
  api('GET', '/courses').then(({ courses }) => {
    const list = document.getElementById('all-assignments-list');
    if (!list) return;
    Promise.all(courses.map(c => 
      api('GET', `/courses/${c.id}/assignments`).then(({ assignments }) => 
        assignments.map(a => ({ ...a, course_name: c.name, course_id: c.id }))
      ).catch(() => [])
    )).then(allAssignments => {
      const flat = allAssignments.flat();
      list.innerHTML = flat.length
        ? flat.map(a => `
            <div class="card">
              <div class="card-head">
                <h4>${escapeHtml(a.title)} <span class="muted" style="font-size:0.9rem">· ${escapeHtml(a.course_name)}</span></h4>
                <div>
                  <button type="button" class="btn-secondary btn-small" data-submissions="${a.id}">Teslimler (${a.submission_count || 0})</button>
                  <button type="button" class="btn-danger btn-small" data-delete-assignment="${a.id}">Sil</button>
                </div>
              </div>
              <p class="meta">${a.description ? escapeHtml(a.description.slice(0, 100)) + (a.description.length > 100 ? '...' : '') : ''}</p>
              ${a.file_name ? `<p class="meta"><a href="/uploads/${a.file_path}" target="_blank" rel="noopener">📎 ${escapeHtml(a.file_name)}</a></p>` : ''}
            </div>
          `).join('')
        : '<p class="muted">Henüz ödev yok.</p>';
      list.querySelectorAll('[data-delete-assignment]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (confirm('Bu ödevi silmek istediğinize emin misiniz?')) {
            api('DELETE', '/assignments/' + btn.dataset.deleteAssignment).then(() => loadAllAssignments()).catch(alert);
          }
        });
      });
      list.querySelectorAll('[data-submissions]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          showSubmissions(parseInt(btn.dataset.submissions));
        });
      });
    });
  }).catch(console.error);
}

// Tüm duyuruları yükle
function loadAllAnnouncements() {
  api('GET', '/courses').then(({ courses }) => {
    const list = document.getElementById('all-announcements-list');
    if (!list) return;
    Promise.all(courses.map(c => 
      api('GET', `/courses/${c.id}/announcements`).then(({ announcements }) => 
        announcements.map(a => ({ ...a, course_name: c.name, course_id: c.id }))
      ).catch(() => [])
    )).then(allAnnouncements => {
      const flat = allAnnouncements.flat().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      list.innerHTML = flat.length
        ? flat.map(a => `
            <div class="card">
              <div class="card-head">
                <h4>${escapeHtml(a.title)} <span class="muted" style="font-size:0.9rem">· ${escapeHtml(a.course_name)}</span></h4>
                <button type="button" class="btn-danger btn-small" data-delete-announcement="${a.id}">Sil</button>
              </div>
              <p class="meta">${escapeHtml(a.content)}</p>
              <p class="meta" style="font-size:0.85rem; color:#666">${new Date(a.created_at).toLocaleString('tr-TR')}</p>
            </div>
          `).join('')
        : '<p class="muted">Henüz duyuru yok.</p>';
      list.querySelectorAll('[data-delete-announcement]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (confirm('Bu duyuruyu silmek istediğinize emin misiniz?')) {
            api('DELETE', '/announcements/' + btn.dataset.deleteAnnouncement).then(() => loadAllAnnouncements()).catch(alert);
          }
        });
      });
    });
  }).catch(console.error);
}

// Profil bilgilerini yükle (öğretmen)
function loadProfile() {
  const profileInfo = document.getElementById('profile-info');
  if (!profileInfo) return;
  if (!currentUser) {
    profileInfo.innerHTML = '<p class="muted">Kullanıcı bilgisi bulunamadı.</p>';
    return;
  }
  profileInfo.innerHTML = `
    <div style="padding: 1rem;">
      <h3>${escapeHtml(currentUser.full_name || currentUser.email)}</h3>
      <p><strong>E-posta:</strong> ${escapeHtml(currentUser.email)}</p>
      <p><strong>Rol:</strong> Öğretmen</p>
      ${currentUser.full_name ? `<p><strong>Ad Soyad:</strong> ${escapeHtml(currentUser.full_name)}</p>` : ''}
    </div>
  `;
}

// Öğrenci profil bilgilerini yükle
function loadStudentProfile() {
  const profileInfo = document.getElementById('student-profile-info');
  if (!profileInfo) {
    console.error('student-profile-info elementi bulunamadı');
    return;
  }
  if (!currentUser) {
    profileInfo.innerHTML = '<p class="muted">Kullanıcı bilgisi bulunamadı.</p>';
    return;
  }
  profileInfo.innerHTML = `
    <div style="padding: 1.5rem;">
      <h3 style="margin-bottom: 1rem; color: var(--primary);">${escapeHtml(currentUser.full_name || currentUser.email)}</h3>
      <div style="display: grid; gap: 0.75rem;">
        <p><strong>E-posta:</strong> ${escapeHtml(currentUser.email)}</p>
        <p><strong>Rol:</strong> Öğrenci</p>
        ${currentUser.full_name ? `<p><strong>Ad Soyad:</strong> ${escapeHtml(currentUser.full_name)}</p>` : ''}
      </div>
    </div>
  `;
}

// Duyuru ekleme (öğretmen)
document.getElementById('btn-new-announcement')?.addEventListener('click', () => {
  if (!currentCourseId) return;
  document.getElementById('form-announcement').reset();
  document.getElementById('announcement-title').value = '';
  document.getElementById('announcement-content').value = '';
  showModal('modal-announcement');
});
document.getElementById('form-announcement')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = document.getElementById('announcement-title').value.trim();
  const content = document.getElementById('announcement-content').value.trim();
  const allStudentsCheck = document.getElementById('announcement-all-students');
  const all_students = allStudentsCheck && allStudentsCheck.checked;
  try {
    const result = await api('POST', `/courses/${currentCourseId}/announcements`, { title, content, all_students });
    hideModal();
    if (all_students) {
      alert('Duyuru tüm öğrencilere gönderildi.');
    }
    loadAnnouncements(currentCourseId);
  } catch (err) {
    alert(err.message);
  }
});

// Öğrenci duyuruları
function loadStudentAnnouncements() {
  api('GET', '/student/courses').then(({ courses }) => {
    const list = document.getElementById('student-announcement-list');
    if (!list) return;
    Promise.all(courses.map(c => api('GET', `/courses/${c.id}/announcements`).then(({ announcements }) => announcements.map(a => ({ ...a, course_name: c.name }))).catch(() => [])))
      .then(allAnnouncements => {
        const flat = allAnnouncements.flat().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        list.innerHTML = flat.length
          ? flat.map(a => `
              <div class="card">
                <h4>${escapeHtml(a.title)} <span class="muted" style="font-size:0.9rem">· ${escapeHtml(a.course_name)}</span></h4>
                <p class="meta">${escapeHtml(a.content)}</p>
                <p class="meta" style="font-size:0.85rem; color:#666">${a.teacher_name} · ${new Date(a.created_at).toLocaleString('tr-TR')}</p>
              </div>
            `).join('')
          : '<p class="muted">Henüz duyuru yok.</p>';
      }).catch(console.error);
  }).catch(console.error);
}

// --- Bildirimler ---
function loadNotifications() {
  api('GET', '/notifications').then(({ notifications }) => {
    const list = document.getElementById('notifications-list');
    if (!list) return;
    list.innerHTML = notifications.length
      ? notifications.map(n => `
          <div class="card ${n.is_read ? '' : 'unread'}" data-notification-id="${n.id}">
            <div class="card-head">
              <h4>${escapeHtml(n.title)}</h4>
              <div style="display:flex; gap:0.5rem; align-items:center;">
                ${!n.is_read ? '<button type="button" class="btn-secondary btn-small" data-mark-read="${n.id}">Okundu</button>' : ''}
                <button type="button" class="btn-danger btn-small" data-delete-notification="${n.id}" title="Bildirimi sil">Sil</button>
              </div>
            </div>
            <p class="meta">${escapeHtml(n.message)}</p>
            <p class="meta" style="font-size:0.85rem; color:#666">${new Date(n.created_at).toLocaleString('tr-TR')}</p>
          </div>
        `).join('')
      : '<p class="muted">Bildirim yok.</p>';
    list.querySelectorAll('[data-mark-read]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        api('POST', `/notifications/${btn.dataset.markRead}/read`).then(() => {
          loadNotifications();
          updateNotificationCounts();
        }).catch(console.error);
      });
    });
    list.querySelectorAll('[data-delete-notification]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu bildirimi silmek istediğinize emin misiniz?')) {
          api('DELETE', `/notifications/${btn.dataset.deleteNotification}`).then(() => {
            loadNotifications();
            updateNotificationCounts();
          }).catch(alert);
        }
      });
    });
  }).catch(console.error);
}

function updateNotificationCounts() {
  api('GET', '/notifications/unread-count').then(({ count }) => {
    const teacherEl = document.getElementById('teacher-notification-count');
    const studentEl = document.getElementById('student-notification-count');
    if (teacherEl) {
      teacherEl.textContent = count;
      teacherEl.style.display = count > 0 ? 'inline' : 'none';
    }
    if (studentEl) {
      studentEl.textContent = count;
      studentEl.style.display = count > 0 ? 'inline' : 'none';
    }
  }).catch(() => {});
}

const teacherNotificationsBtn = document.getElementById('teacher-notifications');
if (teacherNotificationsBtn) {
  teacherNotificationsBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    loadNotifications();
    showModal('modal-notifications');
  });
}
const studentNotificationsBtn = document.getElementById('student-notifications');
if (studentNotificationsBtn) {
  studentNotificationsBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    loadNotifications();
    showModal('modal-notifications');
  });
}
document.getElementById('btn-mark-all-read')?.addEventListener('click', () => {
  api('POST', '/notifications/read-all').then(() => {
    loadNotifications();
    updateNotificationCounts();
  }).catch(console.error);
});

// --- Mesajlaşma ---
function loadMessages(tab = 'inbox') {
  const endpoint = tab === 'inbox' ? '/messages/inbox' : '/messages/sent';
  const listId = currentUser && currentUser.role === 'teacher' ? 'teacher-message-list' : 'student-message-list';
  api('GET', endpoint).then(({ messages }) => {
    const list = document.getElementById(listId);
    if (!list) return;
    list.innerHTML = messages.length
      ? messages.map(m => `
          <div class="card ${!m.is_read && tab === 'inbox' ? 'unread' : ''}" data-message-id="${m.id}">
            <div class="card-head">
              <h4>${escapeHtml(m.subject || '(Konu yok)')}</h4>
              <div style="display:flex; gap:0.5rem; align-items:center;">
                ${!m.is_read && tab === 'inbox' ? '<button type="button" class="btn-secondary btn-small" data-mark-msg-read="${m.id}">Okundu</button>' : ''}
                <button type="button" class="btn-danger btn-small" data-delete-message="${m.id}" title="Mesajı sil">Sil</button>
              </div>
            </div>
            <p class="meta">${tab === 'inbox' ? `Gönderen: ${escapeHtml(m.sender_name)}` : `Alıcı: ${escapeHtml(m.receiver_name)}`}</p>
            <p class="meta">${escapeHtml(m.content)}</p>
            <p class="meta" style="font-size:0.85rem; color:#666">${new Date(m.created_at).toLocaleString('tr-TR')}</p>
          </div>
        `).join('')
      : '<p class="muted">Mesaj yok.</p>';
    list.querySelectorAll('[data-mark-msg-read]').forEach(btn => {
      btn.addEventListener('click', () => {
        api('POST', `/messages/${btn.dataset.markMsgRead}/read`).then(() => {
          loadMessages(tab);
          updateMessageCounts();
        }).catch(console.error);
      });
    });
    list.querySelectorAll('[data-delete-message]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (confirm('Bu mesajı silmek istediğinize emin misiniz?')) {
          api('DELETE', '/messages/' + btn.dataset.deleteMessage).then(() => {
            loadMessages(tab);
            updateMessageCounts();
          }).catch(alert);
        }
      });
    });
  }).catch(console.error);
}

function updateMessageCounts() {
  api('GET', '/messages/unread-count').then(({ count }) => {
    const teacherEl = document.getElementById('teacher-message-count');
    const studentEl = document.getElementById('student-message-count');
    if (teacherEl) {
      teacherEl.textContent = count;
      teacherEl.style.display = count > 0 ? 'inline' : 'none';
    }
    if (studentEl) {
      studentEl.textContent = count;
      studentEl.style.display = count > 0 ? 'inline' : 'none';
    }
  }).catch(() => {});
}

document.getElementById('teacher-messages')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const navItem = document.querySelector('#screen-teacher .nav-item[data-nav="messages"]');
  if (navItem) {
    navItem.click();
  } else {
    // Eski yapı için geriye dönük destek
    document.getElementById('tab-messages')?.classList.add('active');
    loadMessages('inbox');
  }
});
document.getElementById('student-messages')?.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const navItem = document.querySelector('#screen-student .nav-item[data-nav="messages"]');
  if (navItem) {
    navItem.click();
  } else {
    const tab = document.getElementById('student-tab-messages');
    if (tab) {
      document.querySelectorAll('#screen-student .tab-panel').forEach(p => {
        if (p && p.style) p.style.display = 'none';
      });
      tab.style.display = 'block';
    }
  }
  loadMessages('inbox');
});

document.getElementById('btn-new-message-teacher')?.addEventListener('click', () => {
  loadUsersForMessage();
  showModal('modal-message');
});
document.getElementById('btn-new-message-student')?.addEventListener('click', () => {
  loadUsersForMessage();
  showModal('modal-message');
});

function loadUsersForMessage() {
  const select = document.getElementById('message-receiver');
  const allStudentsWrapper = document.getElementById('message-all-students-wrapper');
  const receiverWrapper = document.getElementById('message-receiver-wrapper');
  if (!select) return;
  
  if (currentUser && currentUser.role === 'student') {
    // Öğrenci sadece öğretmenleri görebilir
    if (allStudentsWrapper) allStudentsWrapper.style.display = 'none';
    if (receiverWrapper) receiverWrapper.style.display = 'block';
    api('GET', '/teachers').then(({ teachers }) => {
      select.innerHTML = '<option value="">Seçiniz...</option>' + teachers.map(t => `<option value="${t.id}">${escapeHtml(t.full_name)} (${escapeHtml(t.email)})</option>`).join('');
      select.required = true;
    }).catch(() => {});
  } else {
    // Öğretmen tüm öğrencileri görebilir ve "tüm öğrencilere" seçeneği var
    if (allStudentsWrapper) allStudentsWrapper.style.display = 'block';
    api('GET', '/students').then(({ students }) => {
      select.innerHTML = '<option value="">Seçiniz...</option>' + students.map(s => `<option value="${s.id}">${escapeHtml(s.full_name)} (${escapeHtml(s.email)})</option>`).join('');
      select.required = false;
    }).catch(() => {});
    
    // "Tüm öğrencilere" checkbox'ı değiştiğinde
    const allStudentsCheck = document.getElementById('message-all-students');
    if (allStudentsCheck) {
      // Mevcut event listener'ı kaldır ve yenisini ekle
      const newCheck = allStudentsCheck.cloneNode(true);
      allStudentsCheck.parentNode.replaceChild(newCheck, allStudentsCheck);
      newCheck.addEventListener('change', (e) => {
        if (receiverWrapper) receiverWrapper.style.display = e.target.checked ? 'none' : 'block';
        select.required = !e.target.checked;
        if (e.target.checked) {
          select.value = '';
        }
      });
    }
  }
}

document.getElementById('form-message')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const allStudentsCheck = document.getElementById('message-all-students');
  const all_students = allStudentsCheck && allStudentsCheck.checked;
  const receiver_id = all_students ? null : parseInt(document.getElementById('message-receiver').value, 10);
  const subject = document.getElementById('message-subject').value.trim();
  const content = document.getElementById('message-content').value.trim();
  
  if (!all_students && !receiver_id) {
    alert('Lütfen bir alıcı seçin veya "Tüm öğrencilere gönder" seçeneğini işaretleyin.');
    return;
  }
  
  try {
    const result = await api('POST', '/messages', { receiver_id, all_students, subject, content });
    hideModal();
    if (all_students && result.sent_count) {
      alert(`${result.sent_count} öğrenciye mesaj gönderildi.`);
    }
    loadMessages('sent');
    updateMessageCounts();
  } catch (err) {
    alert(err.message);
  }
});

// Mesaj tab'ları
document.querySelectorAll('[data-msg-tab]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-msg-tab]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    loadMessages(btn.dataset.msgTab);
  });
});