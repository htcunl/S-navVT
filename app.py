# -*- coding: utf-8 -*-
"""
Ödev & Sınav - PostgreSQL tabanlı web sınav ve ödev uygulaması.
Öğretmen: ders/sınav/soru tanımlama, sonuç inceleme.
Öğrenci: giriş, aktif sınavlar, sınava girme, anında sonuç.
"""
import os
import time
from functools import wraps
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS
import psycopg2
from psycopg2.extras import RealDictCursor
import bcrypt
import uuid
from werkzeug.utils import secure_filename

from config import Config

app = Flask(__name__, static_folder='static')
app.config.from_object(Config)
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024  # 16 MB
UPLOAD_FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'uploads')
os.makedirs(os.path.join(UPLOAD_FOLDER, 'assignments'), exist_ok=True)
os.makedirs(os.path.join(UPLOAD_FOLDER, 'submissions'), exist_ok=True)
CORS(app, supports_credentials=True)

ALLOWED_EXTENSIONS = {'pdf', 'doc', 'docx', 'txt', 'zip', 'rar', 'png', 'jpg', 'jpeg'}
def allowed_file(filename):
    return filename and '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

# Basit oturum: { session_id: { user_id, role, ... } }
sessions = {}

def get_db():
    conn = psycopg2.connect(Config.DATABASE_URL)
    conn.autocommit = False
    return conn

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get('Authorization') or request.cookies.get('session_id')
        if not token:
            return jsonify({'error': 'Oturum gerekli'}), 401
        if token.startswith('Bearer '):
            token = token[7:]
        if token not in sessions:
            return jsonify({'error': 'Geçersiz oturum'}), 401
        request.current_user = sessions[token]
        return f(*args, **kwargs)
    return decorated

def teacher_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get('Authorization') or request.cookies.get('session_id')
        if not token:
            return jsonify({'error': 'Oturum gerekli'}), 401
        if token.startswith('Bearer '):
            token = token[7:]
        if token not in sessions:
            return jsonify({'error': 'Geçersiz oturum'}), 401
        request.current_user = sessions[token]
        if request.current_user.get('role') != 'teacher':
            return jsonify({'error': 'Yetkisiz'}), 403
        return f(*args, **kwargs)
    return decorated

def student_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.headers.get('Authorization') or request.cookies.get('session_id')
        if not token:
            return jsonify({'error': 'Oturum gerekli'}), 401
        if token.startswith('Bearer '):
            token = token[7:]
        if token not in sessions:
            return jsonify({'error': 'Geçersiz oturum'}), 401
        request.current_user = sessions[token]
        if request.current_user.get('role') != 'student':
            return jsonify({'error': 'Yetkisiz'}), 403
        return f(*args, **kwargs)
    return decorated

# ---------- Auth ----------
@app.route('/api/login', methods=['POST'])
def login():
    data = request.get_json() or {}
    email = (data.get('email') or '').strip()
    password = data.get('password') or ''
    if not email or not password:
        return jsonify({'error': 'E-posta ve şifre gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                'SELECT id, email, password_hash, full_name, role FROM users WHERE email = %s',
                (email,)
            )
            user = cur.fetchone()
        if not user or not bcrypt.checkpw(password.encode(), user['password_hash'].encode()):
            return jsonify({'error': 'Geçersiz e-posta veya şifre'}), 401
        session_id = str(uuid.uuid4())
        sessions[session_id] = {
            'user_id': user['id'],
            'email': user['email'],
            'full_name': user['full_name'],
            'role': user['role'],
        }
        resp = jsonify({
            'user': {
                'id': user['id'],
                'email': user['email'],
                'full_name': user['full_name'],
                'role': user['role'],
            },
            'session_id': session_id,
        })
        resp.set_cookie('session_id', session_id, httponly=True, samesite='Lax', max_age=86400*7)
        return resp
    finally:
        conn.close()

@app.route('/api/logout', methods=['POST'])
def logout():
    token = request.headers.get('Authorization') or request.cookies.get('session_id')
    if token and token.startswith('Bearer '):
        token = token[7:]
    if token and token in sessions:
        del sessions[token]
    return jsonify({'ok': True})

@app.route('/api/me', methods=['GET'])
@login_required
def me():
    return jsonify({'user': request.current_user})

# ---------- Öğretmen: Dersler ----------
@app.route('/api/courses', methods=['GET'])
@teacher_required
def list_courses():
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT c.id, c.name, c.description, c.created_at,
                       (SELECT COUNT(*) FROM exams WHERE course_id = c.id) AS exam_count
                FROM courses c
                WHERE c.teacher_id = %s
                ORDER BY c.created_at DESC
            ''', (request.current_user['user_id'],))
            rows = cur.fetchall()
        return jsonify({'courses': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/courses', methods=['POST'])
@teacher_required
def create_course():
    data = request.get_json() or {}
    name = (data.get('name') or '').strip()
    description = (data.get('description') or '').strip()
    if not name:
        return jsonify({'error': 'Ders adı gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                'INSERT INTO courses (name, description, teacher_id) VALUES (%s, %s, %s) RETURNING id, name, description, created_at',
                (name, description, request.current_user['user_id'])
            )
            row = cur.fetchone()
            course_id = row['id']
            # Yeni derse tüm öğrencileri otomatik kaydet (öğrenci panelinde görünsün)
            cur.execute("SELECT id FROM users WHERE role = 'student'")
            for r in cur.fetchall():
                cur.execute(
                    'INSERT INTO course_enrollments (course_id, student_id) VALUES (%s, %s) ON CONFLICT (course_id, student_id) DO NOTHING',
                    (course_id, r['id'])
                )
        conn.commit()
        return jsonify({'course': dict(row)}), 201
    finally:
        conn.close()

@app.route('/api/courses/<int:course_id>', methods=['PUT'])
@teacher_required
def update_course(course_id):
    data = request.get_json() or {}
    name = (data.get('name') or '').strip()
    description = (data.get('description') or '').strip()
    if not name:
        return jsonify({'error': 'Ders adı gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                'UPDATE courses SET name=%s, description=%s WHERE id=%s AND teacher_id=%s',
                (name, description, course_id, request.current_user['user_id'])
            )
            if cur.rowcount == 0:
                return jsonify({'error': 'Ders bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/courses/<int:course_id>', methods=['DELETE'])
@teacher_required
def delete_course(course_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('DELETE FROM courses WHERE id=%s AND teacher_id=%s', (course_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Ders bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Öğretmen: Sınavlar ----------
@app.route('/api/courses/<int:course_id>/exams', methods=['GET'])
@login_required
def list_exams(course_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            if request.current_user.get('role') == 'teacher':
                cur.execute(
                    'SELECT e.* FROM exams e JOIN courses c ON e.course_id = c.id WHERE c.id = %s AND c.teacher_id = %s ORDER BY e.created_at DESC',
                    (course_id, request.current_user['user_id'])
                )
            else:
                cur.execute('''
                    SELECT e.* FROM exams e
                    JOIN course_enrollments ce ON ce.course_id = e.course_id AND ce.student_id = %s
                    WHERE e.course_id = %s AND e.is_active = true
                    ORDER BY e.created_at DESC
                ''', (request.current_user['user_id'], course_id))
            rows = cur.fetchall()
        return jsonify({'exams': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/courses/<int:course_id>/exams', methods=['POST'])
@teacher_required
def create_exam(course_id):
    data = request.get_json() or {}
    title = (data.get('title') or '').strip()
    description = (data.get('description') or '').strip()
    duration_minutes = int(data.get('duration_minutes') or 60)
    start_time = data.get('start_time')  # ISO string veya null
    end_time = data.get('end_time')
    if not title:
        return jsonify({'error': 'Sınav başlığı gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM courses WHERE id=%s AND teacher_id=%s', (course_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Ders bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                INSERT INTO exams (course_id, title, description, duration_minutes, start_time, end_time, is_active)
                VALUES (%s, %s, %s, %s, %s, %s, true)
                RETURNING id, course_id, title, description, duration_minutes, start_time, end_time, is_active, created_at
            ''', (course_id, title, description, duration_minutes, start_time, end_time))
            row = cur.fetchone()
            exam_id = row['id']
            # Derse kayıtlı tüm öğrencilere bildirim gönder
            cur.execute('SELECT student_id FROM course_enrollments WHERE course_id = %s', (course_id,))
            students = cur.fetchall()
            for student in students:
                create_notification(
                    conn, student['student_id'], 'new_exam',
                    f'Yeni Sınav: {title}',
                    f'{description[:100] if description else "Yeni bir sınav oluşturuldu"}...',
                    exam_id
                )
        conn.commit()
        return jsonify({'exam': dict(row)}), 201
    finally:
        conn.close()

@app.route('/api/exams/<int:exam_id>', methods=['GET'])
@login_required
def get_exam(exam_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exams WHERE id = %s', (exam_id,))
            exam = cur.fetchone()
        if not exam:
            return jsonify({'error': 'Sınav bulunamadı'}), 404
        return jsonify({'exam': dict(exam)})
    finally:
        conn.close()

@app.route('/api/exams/<int:exam_id>', methods=['PUT'])
@teacher_required
def update_exam(exam_id):
    data = request.get_json() or {}
    title = (data.get('title') or '').strip()
    description = data.get('description')
    duration_minutes = data.get('duration_minutes')
    start_time = data.get('start_time')
    end_time = data.get('end_time')
    is_active = data.get('is_active')
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT e.* FROM exams e JOIN courses c ON e.course_id = c.id WHERE e.id=%s AND c.teacher_id=%s', (exam_id, request.current_user['user_id']))
            exam = cur.fetchone()
        if not exam:
            return jsonify({'error': 'Sınav bulunamadı'}), 404
        updates = []
        params = []
        if title is not None: updates.append('title=%s'); params.append(title)
        if description is not None: updates.append('description=%s'); params.append(description)
        if duration_minutes is not None: updates.append('duration_minutes=%s'); params.append(duration_minutes)
        if start_time is not None: updates.append('start_time=%s'); params.append(start_time)
        if end_time is not None: updates.append('end_time=%s'); params.append(end_time)
        if is_active is not None: updates.append('is_active=%s'); params.append(is_active)
        if not updates:
            return jsonify({'exam': dict(exam)})
        params.append(exam_id)
        with conn.cursor() as cur:
            cur.execute('UPDATE exams SET ' + ', '.join(updates) + ' WHERE id=%s', params)
        conn.commit()
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exams WHERE id = %s', (exam_id,))
            exam = cur.fetchone()
        return jsonify({'exam': dict(exam)})
    finally:
        conn.close()

@app.route('/api/exams/<int:exam_id>', methods=['DELETE'])
@teacher_required
def delete_exam(exam_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('DELETE FROM exams e USING courses c WHERE e.course_id = c.id AND e.id=%s AND c.teacher_id=%s', (exam_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Sınav bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Öğretmen: Sorular ----------
@app.route('/api/exams/<int:exam_id>/questions', methods=['GET'])
@login_required
def list_questions(exam_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM questions WHERE exam_id = %s ORDER BY order_index, id', (exam_id,))
            questions = cur.fetchall()
        for q in questions:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SELECT id, option_text, is_correct, order_index FROM question_options WHERE question_id = %s ORDER BY order_index', (q['id'],))
                q['options'] = cur.fetchall()
        return jsonify({'questions': [dict(q) for q in questions]})
    finally:
        conn.close()

@app.route('/api/exams/<int:exam_id>/questions', methods=['POST'])
@teacher_required
def add_question(exam_id):
    data = request.get_json() or {}
    question_text = (data.get('question_text') or '').strip()
    points = int(data.get('points') or 1)
    options = data.get('options') or []  # [ { "option_text": "...", "is_correct": true/false }, ... ]
    if not question_text:
        return jsonify({'error': 'Soru metni gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT e.id FROM exams e JOIN courses c ON e.course_id = c.id WHERE e.id=%s AND c.teacher_id=%s', (exam_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Sınav bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT COALESCE(MAX(order_index), -1) + 1 AS next_idx FROM questions WHERE exam_id = %s', (exam_id,))
            next_idx = cur.fetchone()['next_idx']
            cur.execute(
                'INSERT INTO questions (exam_id, question_text, question_type, points, order_index) VALUES (%s, %s, %s, %s, %s) RETURNING id, exam_id, question_text, question_type, points, order_index',
                (exam_id, question_text, 'multiple_choice', points, next_idx)
            )
            q = cur.fetchone()
            question_id = q['id']
            for i, opt in enumerate(options):
                cur.execute(
                    'INSERT INTO question_options (question_id, option_text, is_correct, order_index) VALUES (%s, %s, %s, %s)',
                    (question_id, (opt.get('option_text') or '').strip(), bool(opt.get('is_correct')), i)
                )
        conn.commit()
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT id, option_text, is_correct, order_index FROM question_options WHERE question_id = %s ORDER BY order_index', (question_id,))
            opts = cur.fetchall()
        q['options'] = [dict(o) for o in opts]
        return jsonify({'question': dict(q)}), 201
    finally:
        conn.close()

@app.route('/api/questions/<int:qid>', methods=['DELETE'])
@teacher_required
def delete_question(qid):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                DELETE FROM questions WHERE id = %s AND exam_id IN (SELECT id FROM exams WHERE course_id IN (SELECT id FROM courses WHERE teacher_id = %s))
            ''', (qid, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Soru bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Öğrenci: Kayıtlı dersler ve aktif sınavlar ----------
def _ensure_student_enrolled_in_all_courses(conn, student_id):
    """Öğrenciyi henüz kayıtlı olmadığı tüm derslere kaydeder (öğrenci panelinde görünsün)."""
    with conn.cursor() as cur:
        cur.execute('''
            INSERT INTO course_enrollments (course_id, student_id)
            SELECT c.id, %s FROM courses c
            WHERE NOT EXISTS (
                SELECT 1 FROM course_enrollments ce WHERE ce.course_id = c.id AND ce.student_id = %s
            )
        ''', (student_id, student_id))
    conn.commit()

@app.route('/api/student/courses', methods=['GET'])
@student_required
def student_courses():
    conn = get_db()
    try:
        student_id = request.current_user['user_id']
        _ensure_student_enrolled_in_all_courses(conn, student_id)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT c.id, c.name, c.description,
                       (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id AND e.is_active = true) AS active_exam_count
                FROM courses c
                JOIN course_enrollments ce ON ce.course_id = c.id AND ce.student_id = %s
                ORDER BY c.name
            ''', (student_id,))
            rows = cur.fetchall()
        return jsonify({'courses': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/student/courses/<int:course_id>/enroll', methods=['POST'])
@teacher_required
def enroll_student(course_id):
    """Öğretmen öğrenci/leri derse kaydeder. Body: student_id (tek) veya student_ids (liste)."""
    data = request.get_json() or {}
    student_ids = data.get('student_ids')
    if student_ids is None:
        sid = data.get('student_id')
        student_ids = [sid] if sid is not None else []
    if not student_ids:
        return jsonify({'error': 'student_id veya student_ids gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM courses WHERE id=%s AND teacher_id=%s', (course_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Ders bulunamadı'}), 404
            for student_id in student_ids:
                cur.execute(
                    'INSERT INTO course_enrollments (course_id, student_id) VALUES (%s, %s) ON CONFLICT (course_id, student_id) DO NOTHING',
                    (course_id, student_id)
                )
        conn.commit()
        return jsonify({'ok': True, 'enrolled': len(student_ids)})
    finally:
        conn.close()

@app.route('/api/student/active-exams', methods=['GET'])
@student_required
def active_exams():
    """Öğrencinin girebileceği tüm aktif sınavlar."""
    conn = get_db()
    try:
        student_id = request.current_user['user_id']
        _ensure_student_enrolled_in_all_courses(conn, student_id)
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT e.id, e.course_id, e.title, e.description, e.duration_minutes, e.start_time, e.end_time, c.name AS course_name,
                       (SELECT COUNT(*) FROM questions WHERE exam_id = e.id) AS question_count
                FROM exams e
                JOIN courses c ON c.id = e.course_id
                JOIN course_enrollments ce ON ce.course_id = e.course_id AND ce.student_id = %s
                WHERE e.is_active = true
                ORDER BY e.start_time NULLS LAST, e.id
            ''', (student_id,))
            rows = cur.fetchall()
        return jsonify({'exams': [dict(r) for r in rows]})
    finally:
        conn.close()

# ---------- Sınava başlama / süre / cevaplama / bitirme (otomatik puanlama) ----------
@app.route('/api/exams/<int:exam_id>/start', methods=['POST'])
@student_required
def start_exam(exam_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT e.*, c.name AS course_name FROM exams e JOIN courses c ON c.id = e.course_id WHERE e.id = %s AND e.is_active = true', (exam_id,))
            exam = cur.fetchone()
        if not exam:
            return jsonify({'error': 'Sınav bulunamadı veya aktif değil'}), 404
        with conn.cursor() as cur:
            cur.execute('SELECT 1 FROM course_enrollments WHERE course_id = %s AND student_id = %s', (exam['course_id'], request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Bu derse kayıtlı değilsiniz'}), 403
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                INSERT INTO exam_attempts (exam_id, user_id, started_at)
                VALUES (%s, %s, CURRENT_TIMESTAMP)
                RETURNING id, exam_id, user_id, started_at
            ''', (exam_id, request.current_user['user_id']))
            attempt = cur.fetchone()
        conn.commit()
        return jsonify({
            'attempt': dict(attempt),
            'exam': dict(exam),
            'duration_minutes': exam['duration_minutes'],
        })
    finally:
        conn.close()

@app.route('/api/attempts/<int:attempt_id>', methods=['GET'])
@student_required
def get_attempt(attempt_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exam_attempts WHERE id = %s AND user_id = %s', (attempt_id, request.current_user['user_id']))
            attempt = cur.fetchone()
        if not attempt:
            return jsonify({'error': 'Giriş bulunamadı'}), 404
        return jsonify({'attempt': dict(attempt)})
    finally:
        conn.close()

@app.route('/api/attempts/<int:attempt_id>/questions', methods=['GET'])
@student_required
def get_attempt_questions(attempt_id):
    """Sınav sorularını seçeneklerle getirir (doğru cevap işareti ÖĞRENCİYE GÖSTERİLMEZ)."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT exam_id, user_id FROM exam_attempts WHERE id = %s', (attempt_id,))
            row = cur.fetchone()
        if not row or row[1] != request.current_user['user_id']:
            return jsonify({'error': 'Giriş bulunamadı'}), 404
        exam_id = row[0]
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT id, question_text, points, order_index FROM questions WHERE exam_id = %s ORDER BY order_index, id', (exam_id,))
            questions = cur.fetchall()
        for q in questions:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute('SELECT id, option_text, order_index FROM question_options WHERE question_id = %s ORDER BY order_index', (q['id'],))
                q['options'] = [{'id': o['id'], 'option_text': o['option_text'], 'order_index': o['order_index']} for o in cur.fetchall()]
        return jsonify({'questions': [dict(q) for q in questions]})
    finally:
        conn.close()

@app.route('/api/attempts/<int:attempt_id>/answer', methods=['POST'])
@student_required
def submit_answer(attempt_id):
    data = request.get_json() or {}
    question_id = data.get('question_id')
    selected_option_id = data.get('selected_option_id')
    if not question_id:
        return jsonify({'error': 'question_id gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id, exam_id FROM exam_attempts WHERE id = %s AND user_id = %s AND submitted_at IS NULL', (attempt_id, request.current_user['user_id']))
            att = cur.fetchone()
        if not att:
            return jsonify({'error': 'Giriş bulunamadı veya zaten gönderildi'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT is_correct FROM question_options WHERE id = %s AND question_id = %s', (selected_option_id, question_id))
            opt = cur.fetchone()
        is_correct = bool(opt and opt['is_correct']) if selected_option_id else False
        with conn.cursor() as cur:
            cur.execute('''
                INSERT INTO attempt_answers (attempt_id, question_id, selected_option_id, is_correct)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (attempt_id, question_id) DO UPDATE SET selected_option_id = EXCLUDED.selected_option_id, is_correct = EXCLUDED.is_correct
            ''', (attempt_id, question_id, selected_option_id, is_correct))
        conn.commit()
        return jsonify({'ok': True, 'is_correct': is_correct})
    finally:
        conn.close()

@app.route('/api/attempts/<int:attempt_id>/submit', methods=['POST'])
@student_required
def submit_exam(attempt_id):
    """Sınavı bitirir; süreyi kaydeder ve otomatik puanlama yapar."""
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exam_attempts WHERE id = %s AND user_id = %s AND submitted_at IS NULL', (attempt_id, request.current_user['user_id']))
            attempt = cur.fetchone()
        if not attempt:
            return jsonify({'error': 'Giriş bulunamadı veya zaten gönderildi'}), 404
        started = attempt['started_at']
        # Toplam puan ve alınan puan
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT q.id, q.points,
                       (SELECT aa.is_correct FROM attempt_answers aa WHERE aa.attempt_id = %s AND aa.question_id = q.id LIMIT 1) AS is_correct
                FROM questions q WHERE q.exam_id = %s
            ''', (attempt_id, attempt['exam_id']))
            rows = cur.fetchall()
        total_points = sum(r['points'] for r in rows)
        score = sum(r['points'] for r in rows if r.get('is_correct'))
        time_taken = int((time.time() - started.timestamp())) if hasattr(started, 'timestamp') else None
        with conn.cursor() as cur:
            cur.execute(
                'UPDATE exam_attempts SET submitted_at = CURRENT_TIMESTAMP, score = %s, total_points = %s, time_taken_seconds = %s WHERE id = %s',
                (float(score), total_points, time_taken, attempt_id)
            )
        conn.commit()
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exam_attempts WHERE id = %s', (attempt_id,))
            attempt = cur.fetchone()
            # Öğrenciye not açıklandı bildirimi gönder
            cur.execute('SELECT title FROM exams WHERE id = %s', (attempt['exam_id'],))
            exam = cur.fetchone()
            exam_title = exam['title'] if exam else 'Sınav'
            percentage = round(100.0 * score / total_points, 1) if total_points else 0
            create_notification(
                conn, request.current_user['user_id'], 'grade_released',
                f'Sınav Sonucu: {exam_title}',
                f'Sınavınız değerlendirildi. Puanınız: {score}/{total_points} (%{percentage})',
                attempt_id
            )
        conn.commit()
        return jsonify({
            'attempt': dict(attempt),
            'score': score,
            'total_points': total_points,
            'percentage': round(100.0 * score / total_points, 1) if total_points else 0,
        })
    finally:
        conn.close()

# ---------- Öğrenci: Sonuç detayı ----------
@app.route('/api/attempts/<int:attempt_id>/result', methods=['GET'])
@student_required
def get_attempt_result(attempt_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT * FROM exam_attempts WHERE id = %s AND user_id = %s', (attempt_id, request.current_user['user_id']))
            attempt = cur.fetchone()
        if not attempt or not attempt['submitted_at']:
            return jsonify({'error': 'Sonuç bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT q.id, q.question_text, q.points, aa.selected_option_id, aa.is_correct,
                       (SELECT option_text FROM question_options WHERE id = aa.selected_option_id) AS selected_text
                FROM questions q
                LEFT JOIN attempt_answers aa ON aa.question_id = q.id AND aa.attempt_id = %s
                WHERE q.exam_id = %s
                ORDER BY q.order_index
            ''', (attempt_id, attempt['exam_id']))
            details = cur.fetchall()
        return jsonify({'attempt': dict(attempt), 'details': [dict(d) for d in details]})
    finally:
        conn.close()

# ---------- Öğretmen: Sonuçlar ve istatistik ----------
@app.route('/api/exams/<int:exam_id>/results', methods=['GET'])
@teacher_required
def exam_results(exam_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT e.id FROM exams e JOIN courses c ON e.course_id = c.id WHERE e.id=%s AND c.teacher_id=%s', (exam_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Sınav bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT ea.id, ea.user_id, ea.started_at, ea.submitted_at, ea.score, ea.total_points, ea.time_taken_seconds,
                       u.full_name, u.email
                FROM exam_attempts ea
                JOIN users u ON u.id = ea.user_id
                WHERE ea.exam_id = %s AND ea.submitted_at IS NOT NULL
                ORDER BY ea.submitted_at DESC
            ''', (exam_id,))
            rows = cur.fetchall()
        return jsonify({'results': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/exams/<int:exam_id>/statistics', methods=['GET'])
@teacher_required
def exam_statistics(exam_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT e.id FROM exams e JOIN courses c ON e.course_id = c.id WHERE e.id=%s AND c.teacher_id=%s', (exam_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Sınav bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT COUNT(*) AS total_attempts,
                       AVG(CASE WHEN total_points > 0 THEN 100.0 * score / total_points ELSE 0 END)::numeric(5,2) AS avg_percentage,
                       MIN(CASE WHEN total_points > 0 THEN 100.0 * score / total_points ELSE 0 END)::numeric(5,2) AS min_percentage,
                       MAX(CASE WHEN total_points > 0 THEN 100.0 * score / total_points ELSE 0 END)::numeric(5,2) AS max_percentage,
                       AVG(time_taken_seconds)::integer AS avg_time_seconds
                FROM exam_attempts WHERE exam_id = %s AND submitted_at IS NOT NULL
            ''', (exam_id,))
            stats = cur.fetchone()
        return jsonify({'statistics': dict(stats)})
    finally:
        conn.close()

# Öğrenci listesi (öğretmen derse kayıt için)
@app.route('/api/students', methods=['GET'])
@teacher_required
def list_students():
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SELECT id, email, full_name FROM users WHERE role = 'student' ORDER BY full_name")
            rows = cur.fetchall()
        return jsonify({'students': [dict(r) for r in rows]})
    finally:
        conn.close()

# Öğretmen listesi (öğrenci mesaj göndermek için)
@app.route('/api/teachers', methods=['GET'])
@login_required
def list_teachers():
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute("SELECT id, email, full_name FROM users WHERE role = 'teacher' ORDER BY full_name")
            rows = cur.fetchall()
        return jsonify({'teachers': [dict(r) for r in rows]})
    finally:
        conn.close()

# ---------- Ödevler (öğretmen: ekle/listele/sil; öğrenci: listele/teslim yükle) ----------
@app.route('/api/courses/<int:course_id>/assignments', methods=['GET'])
@login_required
def list_assignments(course_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM courses WHERE id = %s', (course_id,))
            if not cur.fetchone():
                return jsonify({'error': 'Ders bulunamadı'}), 404
        if request.current_user.get('role') == 'teacher':
            with conn.cursor() as cur:
                cur.execute('SELECT id FROM courses WHERE id = %s AND teacher_id = %s', (course_id, request.current_user['user_id']))
                if not cur.fetchone():
                    return jsonify({'error': 'Yetkisiz'}), 403
        else:
            with conn.cursor() as cur:
                cur.execute('SELECT 1 FROM course_enrollments WHERE course_id = %s AND student_id = %s', (course_id, request.current_user['user_id']))
                if not cur.fetchone():
                    return jsonify({'error': 'Bu derse kayıtlı değilsiniz'}), 403
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT a.id, a.course_id, a.title, a.description, a.file_path, a.file_name, a.deadline, a.created_at,
                       (SELECT COUNT(*) FROM assignment_submissions WHERE assignment_id = a.id) AS submission_count
                FROM assignments a WHERE a.course_id = %s ORDER BY a.created_at DESC
            ''', (course_id,))
            rows = cur.fetchall()
        return jsonify({'assignments': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/courses/<int:course_id>/assignments', methods=['POST'])
@teacher_required
def create_assignment(course_id):
    title = (request.form.get('title') or '').strip()
    if not title:
        return jsonify({'error': 'Ödev başlığı gerekli'}), 400
    description = (request.form.get('description') or '').strip()
    deadline = request.form.get('deadline') or None
    file_path = None
    file_name = None
    if 'file' in request.files:
        f = request.files['file']
        if f and f.filename and allowed_file(f.filename):
            file_name = secure_filename(f.filename)
            file_path = os.path.join('assignments', str(uuid.uuid4()) + '_' + file_name)
            full_path = os.path.join(UPLOAD_FOLDER, file_path)
            os.makedirs(os.path.dirname(full_path), exist_ok=True)
            f.save(full_path)
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM courses WHERE id = %s AND teacher_id = %s', (course_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Ders bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                INSERT INTO assignments (course_id, title, description, file_path, file_name, deadline)
                VALUES (%s, %s, %s, %s, %s, %s) RETURNING id, course_id, title, description, file_path, file_name, deadline, created_at
            ''', (course_id, title, description, file_path, file_name, deadline))
            row = cur.fetchone()
            assignment_id = row['id']
            # Derse kayıtlı tüm öğrencilere bildirim gönder
            cur.execute('SELECT student_id FROM course_enrollments WHERE course_id = %s', (course_id,))
            students = cur.fetchall()
            for student in students:
                create_notification(
                    conn, student['student_id'], 'new_assignment',
                    f'Yeni Ödev: {title}',
                    f'{description[:100] if description else "Yeni bir ödev oluşturuldu"}...',
                    assignment_id
                )
        conn.commit()
        return jsonify({'assignment': dict(row)}), 201
    finally:
        conn.close()

@app.route('/api/assignments/<int:assignment_id>', methods=['GET'])
@login_required
def get_assignment(assignment_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT a.*, c.name AS course_name FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = %s', (assignment_id,))
            row = cur.fetchone()
        if not row:
            return jsonify({'error': 'Ödev bulunamadı'}), 404
        if request.current_user.get('role') == 'student':
            with conn.cursor() as cur:
                cur.execute('SELECT 1 FROM course_enrollments WHERE course_id = %s AND student_id = %s', (row['course_id'], request.current_user['user_id']))
                if not cur.fetchone():
                    return jsonify({'error': 'Yetkisiz'}), 403
        return jsonify({'assignment': dict(row)})
    finally:
        conn.close()

@app.route('/api/assignments/<int:assignment_id>', methods=['DELETE'])
@teacher_required
def delete_assignment(assignment_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                DELETE FROM assignments WHERE id = %s AND course_id IN (SELECT id FROM courses WHERE teacher_id = %s)
            ''', (assignment_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Ödev bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/assignments/<int:assignment_id>/submit', methods=['POST'])
@student_required
def submit_assignment(assignment_id):
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('SELECT id, course_id FROM assignments WHERE id = %s', (assignment_id,))
            row = cur.fetchone()
        if not row:
            return jsonify({'error': 'Ödev bulunamadı'}), 404
        with conn.cursor() as cur:
            cur.execute('SELECT 1 FROM course_enrollments WHERE course_id = %s AND student_id = %s', (row['course_id'], request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Bu derse kayıtlı değilsiniz'}), 403
        note = (request.form.get('note') or '').strip()
        file_path = None
        file_name = None
        if 'file' in request.files:
            f = request.files['file']
            if f and f.filename and allowed_file(f.filename):
                file_name = secure_filename(f.filename)
                file_path = os.path.join('submissions', str(assignment_id), str(request.current_user['user_id']) + '_' + str(uuid.uuid4())[:8] + '_' + file_name)
                full_path = os.path.join(UPLOAD_FOLDER, file_path)
                os.makedirs(os.path.dirname(full_path), exist_ok=True)
                f.save(full_path)
        if not file_path and not note:
            return jsonify({'error': 'Dosya veya kısa bir not girin'}), 400
        with conn.cursor() as cur:
            cur.execute('''
                INSERT INTO assignment_submissions (assignment_id, student_id, file_path, file_name, note)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (assignment_id, student_id) DO UPDATE SET file_path = EXCLUDED.file_path, file_name = EXCLUDED.file_name, note = EXCLUDED.note, submitted_at = CURRENT_TIMESTAMP
            ''', (assignment_id, request.current_user['user_id'], file_path, file_name, note))
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/assignments/<int:assignment_id>/submissions', methods=['GET'])
@teacher_required
def list_assignment_submissions(assignment_id):
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT a.course_id FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.id = %s AND c.teacher_id = %s', (assignment_id, request.current_user['user_id']))
            row = cur.fetchone()
        if not row:
            return jsonify({'error': 'Ödev bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT s.id, s.student_id, s.file_path, s.file_name, s.note, s.submitted_at, u.full_name, u.email
                FROM assignment_submissions s JOIN users u ON u.id = s.student_id WHERE s.assignment_id = %s ORDER BY s.submitted_at DESC
            ''', (assignment_id,))
            rows = cur.fetchall()
        return jsonify({'submissions': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/student/assignments', methods=['GET'])
@student_required
def student_assignments():
    """Öğrencinin kayıtlı olduğu derslerdeki tüm ödevler."""
    conn = get_db()
    try:
        _ensure_student_enrolled_in_all_courses(conn, request.current_user['user_id'])
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT a.id, a.course_id, a.title, a.description, a.file_path, a.file_name, a.deadline, a.created_at, c.name AS course_name,
                       (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id = a.id AND sub.student_id = %s) AS has_submitted
                FROM assignments a
                JOIN courses c ON c.id = a.course_id
                JOIN course_enrollments ce ON ce.course_id = a.course_id AND ce.student_id = %s
                ORDER BY a.created_at DESC
            ''', (request.current_user['user_id'], request.current_user['user_id']))
            rows = cur.fetchall()
        return jsonify({'assignments': [dict(r) for r in rows]})
    finally:
        conn.close()


@app.route('/api/student/average-grade', methods=['GET'])
@student_required
def student_average_grade():
    """Öğrencinin tüm sınav girişlerinden ortalama yüzdelik notunu döner."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute(
                '''
                SELECT AVG(
                    CASE
                        WHEN total_points > 0 THEN 100.0 * score / total_points
                        ELSE NULL
                    END
                )
                FROM exam_attempts
                WHERE user_id = %s AND submitted_at IS NOT NULL
                ''',
                (request.current_user['user_id'],),
            )
            row = cur.fetchone()
            avg = row[0] if row is not None else None
        return jsonify({'average': float(avg) if avg is not None else None})
    finally:
        conn.close()

@app.route('/uploads/<path:filename>')
def serve_upload(filename):
    return send_from_directory(UPLOAD_FOLDER, filename, as_attachment=True)

# ---------- Bildirim oluşturma yardımcı fonksiyonu ----------
def create_notification(conn, user_id, notification_type, title, message, related_id=None):
    """Bildirim oluşturur."""
    with conn.cursor() as cur:
        cur.execute('''
            INSERT INTO notifications (user_id, type, title, message, related_id)
            VALUES (%s, %s, %s, %s, %s)
        ''', (user_id, notification_type, title, message, related_id))

# ---------- Duyurular ----------
@app.route('/api/courses/<int:course_id>/announcements', methods=['GET'])
@login_required
def list_announcements(course_id):
    """Ders duyurularını listeler."""
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            if request.current_user.get('role') == 'teacher':
                cur.execute('SELECT id FROM courses WHERE id = %s AND teacher_id = %s', (course_id, request.current_user['user_id']))
                if not cur.fetchone():
                    return jsonify({'error': 'Ders bulunamadı'}), 404
            else:
                cur.execute('SELECT 1 FROM course_enrollments WHERE course_id = %s AND student_id = %s', (course_id, request.current_user['user_id']))
                if not cur.fetchone():
                    return jsonify({'error': 'Bu derse kayıtlı değilsiniz'}), 403
            cur.execute('''
                SELECT a.id, a.course_id, a.title, a.content, a.created_at,
                       u.full_name AS teacher_name
                FROM announcements a
                JOIN users u ON u.id = a.teacher_id
                WHERE a.course_id = %s
                ORDER BY a.created_at DESC
            ''', (course_id,))
            rows = cur.fetchall()
        return jsonify({'announcements': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/courses/<int:course_id>/announcements', methods=['POST'])
@teacher_required
def create_announcement(course_id):
    """Öğretmen duyuru oluşturur. all_students: true ise tüm öğrencilere gönderilir."""
    data = request.get_json() or {}
    title = (data.get('title') or '').strip()
    content = (data.get('content') or '').strip()
    all_students = data.get('all_students', False)
    if not title or not content:
        return jsonify({'error': 'Başlık ve içerik gerekli'}), 400
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT id FROM courses WHERE id = %s AND teacher_id = %s', (course_id, request.current_user['user_id']))
            if not cur.fetchone():
                return jsonify({'error': 'Ders bulunamadı'}), 404
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                INSERT INTO announcements (course_id, teacher_id, title, content)
                VALUES (%s, %s, %s, %s)
                RETURNING id, course_id, title, content, created_at
            ''', (course_id, request.current_user['user_id'], title, content))
            row = cur.fetchone()
            
            if all_students:
                # Tüm öğrencilere bildirim gönder
                cur.execute("SELECT id FROM users WHERE role = 'student'")
                students = cur.fetchall()
            else:
                # Sadece bu derse kayıtlı öğrencilere bildirim gönder
                cur.execute('SELECT student_id FROM course_enrollments WHERE course_id = %s', (course_id,))
                students = [{'id': s['student_id']} for s in cur.fetchall()]
            
            for student in students:
                student_id = student.get('id') or student.get('student_id')
                create_notification(
                    conn, student_id, 'system',
                    f'Yeni Duyuru: {title}',
                    f'{content[:100]}...',
                    row['id']
                )
        conn.commit()
        return jsonify({'announcement': dict(row), 'sent_to_all': all_students}), 201
    finally:
        conn.close()

@app.route('/api/announcements/<int:announcement_id>', methods=['DELETE'])
@teacher_required
def delete_announcement(announcement_id):
    """Öğretmen duyuruyu siler."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                DELETE FROM announcements WHERE id = %s AND teacher_id = %s
            ''', (announcement_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Duyuru bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Bildirimler ----------
@app.route('/api/notifications', methods=['GET'])
@login_required
def list_notifications():
    """Kullanıcının bildirimlerini listeler."""
    conn = get_db()
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT id, type, title, message, related_id, is_read, created_at
                FROM notifications
                WHERE user_id = %s
                ORDER BY created_at DESC
                LIMIT 50
            ''', (request.current_user['user_id'],))
            rows = cur.fetchall()
        return jsonify({'notifications': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/notifications/unread-count', methods=['GET'])
@login_required
def unread_notifications_count():
    """Okunmamış bildirim sayısını döner."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT COUNT(*) FROM notifications WHERE user_id = %s AND is_read = false', (request.current_user['user_id'],))
            count = cur.fetchone()[0]
        return jsonify({'count': count})
    finally:
        conn.close()

@app.route('/api/notifications/<int:notification_id>/read', methods=['POST'])
@login_required
def mark_notification_read(notification_id):
    """Bildirimi okundu olarak işaretler."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                UPDATE notifications SET is_read = true
                WHERE id = %s AND user_id = %s
            ''', (notification_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Bildirim bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/notifications/read-all', methods=['POST'])
@login_required
def mark_all_notifications_read():
    """Tüm bildirimleri okundu olarak işaretler."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                UPDATE notifications SET is_read = true
                WHERE user_id = %s AND is_read = false
            ''', (request.current_user['user_id'],))
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/notifications/<int:notification_id>', methods=['DELETE'])
@login_required
def delete_notification(notification_id):
    """Bildirimi siler."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                DELETE FROM notifications
                WHERE id = %s AND user_id = %s
            ''', (notification_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Bildirim bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Mesajlaşma ----------
@app.route('/api/messages', methods=['GET'])
@login_required
def list_messages():
    """Kullanıcının mesajlarını listeler (gelen ve giden)."""
    conn = get_db()
    try:
        user_id = request.current_user['user_id']
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT m.id, m.sender_id, m.receiver_id, m.subject, m.content, m.is_read, m.created_at,
                       sender.full_name AS sender_name, receiver.full_name AS receiver_name
                FROM messages m
                JOIN users sender ON sender.id = m.sender_id
                JOIN users receiver ON receiver.id = m.receiver_id
                WHERE m.sender_id = %s OR m.receiver_id = %s
                ORDER BY m.created_at DESC
                LIMIT 100
            ''', (user_id, user_id))
            rows = cur.fetchall()
        return jsonify({'messages': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/messages/inbox', methods=['GET'])
@login_required
def list_inbox():
    """Gelen mesajları listeler."""
    conn = get_db()
    try:
        user_id = request.current_user['user_id']
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT m.id, m.sender_id, m.receiver_id, m.subject, m.content, m.is_read, m.created_at,
                       sender.full_name AS sender_name, sender.email AS sender_email
                FROM messages m
                JOIN users sender ON sender.id = m.sender_id
                WHERE m.receiver_id = %s
                ORDER BY m.created_at DESC
            ''', (user_id,))
            rows = cur.fetchall()
        return jsonify({'messages': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/messages/sent', methods=['GET'])
@login_required
def list_sent():
    """Gönderilen mesajları listeler."""
    conn = get_db()
    try:
        user_id = request.current_user['user_id']
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                SELECT m.id, m.sender_id, m.receiver_id, m.subject, m.content, m.is_read, m.created_at,
                       receiver.full_name AS receiver_name, receiver.email AS receiver_email
                FROM messages m
                JOIN users receiver ON receiver.id = m.receiver_id
                WHERE m.sender_id = %s
                ORDER BY m.created_at DESC
            ''', (user_id,))
            rows = cur.fetchall()
        return jsonify({'messages': [dict(r) for r in rows]})
    finally:
        conn.close()

@app.route('/api/messages', methods=['POST'])
@login_required
def send_message():
    """Mesaj gönderir. Öğretmen tüm öğrencilere mesaj gönderebilir (all_students: true)."""
    data = request.get_json() or {}
    receiver_id = data.get('receiver_id')
    all_students = data.get('all_students', False)
    subject = (data.get('subject') or '').strip()
    content = (data.get('content') or '').strip()
    
    if not content:
        return jsonify({'error': 'Mesaj içeriği gerekli'}), 400
    
    # Tüm öğrencilere mesaj gönderme sadece öğretmenler için
    if all_students:
        if request.current_user.get('role') != 'teacher':
            return jsonify({'error': 'Sadece öğretmenler tüm öğrencilere mesaj gönderebilir'}), 403
        conn = get_db()
        try:
            # Tüm öğrencileri al
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT id FROM users WHERE role = 'student'")
                students = cur.fetchall()
                if not students:
                    return jsonify({'error': 'Öğrenci bulunamadı'}), 404
                
                message_ids = []
                sender_name = request.current_user.get('full_name', 'Öğretmen')
                for student in students:
                    cur.execute('''
                        INSERT INTO messages (sender_id, receiver_id, subject, content)
                        VALUES (%s, %s, %s, %s)
                        RETURNING id
                    ''', (request.current_user['user_id'], student['id'], subject, content))
                    msg_row = cur.fetchone()
                    message_ids.append(msg_row['id'])
                    # Her öğrenciye bildirim gönder
                    create_notification(
                        conn, student['id'], 'system',
                        'Yeni Mesaj',
                        f'{sender_name} size mesaj gönderdi: {subject or content[:50]}...',
                        msg_row['id']
                    )
            conn.commit()
            return jsonify({'ok': True, 'sent_count': len(message_ids), 'message': 'Tüm öğrencilere mesaj gönderildi'}), 201
        finally:
            conn.close()
    
    # Tek bir alıcıya mesaj gönderme
    if not receiver_id:
        return jsonify({'error': 'Alıcı gerekli'}), 400
    if receiver_id == request.current_user['user_id']:
        return jsonify({'error': 'Kendinize mesaj gönderemezsiniz'}), 400
    conn = get_db()
    try:
        # Alıcının var olduğunu kontrol et
        with conn.cursor() as cur:
            cur.execute('SELECT id, role FROM users WHERE id = %s', (receiver_id,))
            receiver = cur.fetchone()
            if not receiver:
                return jsonify({'error': 'Alıcı bulunamadı'}), 404
            # Öğrenci sadece öğretmene, öğretmen herkese mesaj gönderebilir
            if request.current_user.get('role') == 'student' and receiver[1] != 'teacher':
                return jsonify({'error': 'Öğrenciler sadece öğretmenlere mesaj gönderebilir'}), 403
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute('''
                INSERT INTO messages (sender_id, receiver_id, subject, content)
                VALUES (%s, %s, %s, %s)
                RETURNING id, sender_id, receiver_id, subject, content, is_read, created_at
            ''', (request.current_user['user_id'], receiver_id, subject, content))
            row = cur.fetchone()
            # Alıcıya bildirim gönder
            sender_name = request.current_user.get('full_name', 'Birisi')
            create_notification(
                conn, receiver_id, 'system',
                'Yeni Mesaj',
                f'{sender_name} size mesaj gönderdi: {subject or content[:50]}...',
                row['id']
            )
        conn.commit()
        return jsonify({'message': dict(row)}), 201
    finally:
        conn.close()

@app.route('/api/messages/<int:message_id>/read', methods=['POST'])
@login_required
def mark_message_read(message_id):
    """Mesajı okundu olarak işaretler."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('''
                UPDATE messages SET is_read = true
                WHERE id = %s AND receiver_id = %s
            ''', (message_id, request.current_user['user_id']))
            if cur.rowcount == 0:
                return jsonify({'error': 'Mesaj bulunamadı'}), 404
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

@app.route('/api/messages/unread-count', methods=['GET'])
@login_required
def unread_messages_count():
    """Okunmamış mesaj sayısını döner."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT COUNT(*) FROM messages WHERE receiver_id = %s AND is_read = false', (request.current_user['user_id'],))
            count = cur.fetchone()[0]
        return jsonify({'count': count})
    finally:
        conn.close()

@app.route('/api/messages/<int:message_id>', methods=['DELETE'])
@login_required
def delete_message(message_id):
    """Mesajı siler. Hem gönderen hem de alıcı silebilir."""
    conn = get_db()
    try:
        with conn.cursor() as cur:
            # Mesajın gönderen veya alıcısı olduğunu kontrol et
            cur.execute('SELECT sender_id, receiver_id FROM messages WHERE id = %s', (message_id,))
            msg = cur.fetchone()
            if not msg:
                return jsonify({'error': 'Mesaj bulunamadı'}), 404
            sender_id, receiver_id = msg
            user_id = request.current_user['user_id']
            if sender_id != user_id and receiver_id != user_id:
                return jsonify({'error': 'Bu mesajı silme yetkiniz yok'}), 403
            # Mesajı sil
            cur.execute('DELETE FROM messages WHERE id = %s', (message_id,))
        conn.commit()
        return jsonify({'ok': True})
    finally:
        conn.close()

# ---------- Static (SPA) ----------
@app.route('/')
def index():
    return send_from_directory(app.static_folder, 'index.html')

@app.route('/<path:path>')
def static_file(path):
    return send_from_directory(app.static_folder, path)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)
