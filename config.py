# -*- coding: utf-8 -*-
import os
from dotenv import load_dotenv

load_dotenv()

class Config:
    SECRET_KEY = os.getenv('SECRET_KEY', 'sinav-vt-guvenlik-anahtari')
    # PostgreSQL bağlantısı - .env'den veya varsayılan
    DATABASE_URL = os.getenv(
        'DATABASE_URL',
        'postgresql://postgres:postgres@localhost:5432/sinavvt'
    )
    # SQLAlchemy formatı (psycopg2 kullanıyoruz, URL aynı kalabilir)
    SQLALCHEMY_DATABASE_URI = DATABASE_URL
