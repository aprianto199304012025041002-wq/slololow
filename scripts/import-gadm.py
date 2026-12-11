#!/usr/bin/env python3
"""
Import GADM Level 4 Indonesia ke Supabase PostGIS.

Prasyarat:
  pip install psycopg2-binary

Cara pakai:
  python3 import-gadm.py --password <DB_PASSWORD> --geojson gadm41_IDN_4.json

Supabase DB password ada di:
  Supabase Dashboard → Project Settings → Database → Database password
"""

import argparse
import json
import sys
import time

try:
    import psycopg2
    import psycopg2.extras
except ImportError:
    print("Error: psycopg2 belum terinstall.")
    print("Jalankan: pip install psycopg2-binary")
    sys.exit(1)

# ── Konfigurasi koneksi ───────────────────────────────────────
HOST     = "aws-0-ap-northeast-2.pooler.supabase.com"
PORT     = 6543
DBNAME   = "postgres"
USER     = "postgres.wgmkveyyjtdfojsjvdid"
SSLMODE  = "require"

BATCH_SIZE = 50  # features per INSERT batch

def fix_name(s):
    """GADM menyimpan nama tanpa spasi (AcehBarat → Aceh Barat)."""
    if not s:
        return s
    # Tambah spasi sebelum huruf kapital yang diikuti huruf kecil
    # AcehBarat → Aceh Barat, KotaBandung → Kota Bandung
    import re
    return re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', s).strip()

def geom_to_wkt(geometry):
    """Convert GeoJSON geometry dict ke WKT string sederhana via JSON."""
    return json.dumps(geometry)  # pakai ST_GeomFromGeoJSON

def main():
    parser = argparse.ArgumentParser(description='Import GADM IDN Level 4 ke Supabase')
    parser.add_argument('--password', required=True, help='Database password Supabase')
    parser.add_argument('--geojson',  default='gadm41_IDN_4.json', help='Path ke file GeoJSON')
    parser.add_argument('--start',    type=int, default=0, help='Mulai dari feature ke-N (untuk resume)')
    args = parser.parse_args()

    print(f"Membaca {args.geojson}...")
    with open(args.geojson, encoding='utf-8') as f:
        data = json.load(f)

    features = data['features']
    total = len(features)
    print(f"Total features: {total:,}")

    print(f"Menghubungkan ke Supabase ({HOST}:{PORT})...")
    conn = psycopg2.connect(
        host=HOST, port=PORT, dbname=DBNAME,
        user=USER, password=args.password,
        sslmode=SSLMODE,
        connect_timeout=15,
    )
    conn.autocommit = False
    cur = conn.cursor()

    # Pastikan tabel ada
    cur.execute("""
        CREATE TABLE IF NOT EXISTS gadm_id4 (
            gid    SERIAL PRIMARY KEY,
            name_1 TEXT,
            name_2 TEXT,
            name_3 TEXT,
            name_4 TEXT,
            geom   geometry(MultiPolygon, 4326)
        );
        CREATE INDEX IF NOT EXISTS idx_gadm_geom ON gadm_id4 USING GIST(geom);
    """)
    conn.commit()
    print("Tabel gadm_id4 siap.")

    # Hapus data lama jika mulai dari awal
    if args.start == 0:
        cur.execute("TRUNCATE gadm_id4 RESTART IDENTITY;")
        conn.commit()
        print("Tabel dikosongkan, mulai import...")

    inserted = 0
    errors   = 0
    batch    = []

    start_time = time.time()

    for i, feat in enumerate(features):
        if i < args.start:
            continue

        props = feat.get('properties', {})
        geom  = feat.get('geometry')
        if not geom:
            continue

        batch.append((
            fix_name(props.get('NAME_1')),
            fix_name(props.get('NAME_2')),
            fix_name(props.get('NAME_3')),
            fix_name(props.get('NAME_4')),
            json.dumps(geom),
        ))

        if len(batch) >= BATCH_SIZE or i == total - 1:
            try:
                psycopg2.extras.execute_values(
                    cur,
                    """INSERT INTO gadm_id4 (name_1, name_2, name_3, name_4, geom)
                       VALUES %s""",
                    [(r[0], r[1], r[2], r[3],
                      psycopg2.extras.Json(json.loads(r[4])))
                     for r in batch],
                    template="(%s, %s, %s, %s, ST_SetSRID(ST_GeomFromGeoJSON(%s::text), 4326))",
                    page_size=BATCH_SIZE,
                )
                conn.commit()
                inserted += len(batch)
            except Exception as e:
                conn.rollback()
                errors += len(batch)
                print(f"\nError batch {i}: {e}")

            batch = []

            # Progress
            elapsed = time.time() - start_time
            pct     = (i + 1) / total * 100
            rate    = inserted / elapsed if elapsed > 0 else 0
            eta     = (total - i - 1) / rate if rate > 0 else 0
            print(f"\r[{pct:5.1f}%] {inserted:,}/{total:,} inserted | "
                  f"{rate:.0f} feat/s | ETA {eta:.0f}s   ", end='', flush=True)

    print(f"\n\nSelesai! {inserted:,} inserted, {errors:,} errors.")
    print(f"Total waktu: {time.time() - start_time:.0f}s")

    # Verifikasi
    cur.execute("SELECT COUNT(*) FROM gadm_id4;")
    count = cur.fetchone()[0]
    print(f"Total rows di DB: {count:,}")

    cur.close()
    conn.close()

if __name__ == '__main__':
    main()
