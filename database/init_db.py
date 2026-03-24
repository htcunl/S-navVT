# -*- coding: utf-8 -*-
"""Veritabanı şemasını oluşturur ve demo kullanıcıları ekler."""
import os
import sys
import psycopg2
import bcrypt

# Proje kökünü path'e ekle
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import Config

def get_connection():
    return psycopg2.connect(Config.DATABASE_URL)

def init_schema(conn):
    with open(os.path.join(os.path.dirname(__file__), 'schema.sql'), 'r', encoding='utf-8') as f:
        sql = f.read()
    with conn.cursor() as cur:
        cur.execute(sql)
    conn.commit()

def create_demo_users(conn):
    pw_hash = bcrypt.hashpw(b'123456', bcrypt.gensalt()).decode('utf-8')
    with conn.cursor() as cur:
        # Öğretmen
        cur.execute("""
            INSERT INTO users (email, password_hash, full_name, role) VALUES
            (%s, %s, %s, 'teacher')
            ON CONFLICT (email) DO NOTHING
        """, ('ogretmen@test.com', pw_hash, 'Demo Öğretmen'))
        # Öğrenciler: Ali, Ayşe, Mehmet, Fatma (hepsi şifre: 123456)
        students = [
            ('ali@test.com', 'Ali'),
            ('ayse@test.com', 'Ayşe'),
            ('mehmet@test.com', 'Mehmet'),
            ('fatma@test.com', 'Fatma'),
        ]
        for email, full_name in students:
            cur.execute("""
                INSERT INTO users (email, password_hash, full_name, role) VALUES (%s, %s, %s, 'student')
                ON CONFLICT (email) DO NOTHING
            """, (email, pw_hash, full_name))
    conn.commit()

def main():
    conn = get_connection()
    try:
        init_schema(conn)
        create_demo_users(conn)
        print('Veritabanı başarıyla oluşturuldu.')
        print('Öğretmen: ogretmen@test.com / 123456')
        print('Öğrenciler (şifre hepsi 123456): ali@test.com, ayse@test.com, mehmet@test.com, fatma@test.com')
    finally:
        conn.close()

if __name__ == '__main__':
    main()
