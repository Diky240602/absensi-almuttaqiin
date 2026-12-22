// =================================================================
// KONFIGURASI SUPABASE - MTSS AL-MUTTAQIIN
// =================================================================
const SUPABASE_URL = 'https://dkaftkdodelliyhsrwwe.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_IkeSwXMrYKiw0DPvEkmVWQ_QdWOnnRV';

// Inisialisasi client Supabase
const db = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Nama Sekolah untuk Kop Laporan Excel
const SCHOOL_NAME = 'MTSS AL-MUTTAQIIN';