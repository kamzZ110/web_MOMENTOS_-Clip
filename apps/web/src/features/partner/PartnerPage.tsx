import React, { useState } from 'react';
import type { ScreenId } from '@momentos/shared';
import { DEMO_EVENT_KEY } from '../../config/events';

interface PartnerPageProps {
  onSelectScreen: (screen: ScreenId) => void;
  onOpenEventDemo: (eventKey: string) => void;
}

const VITE_ENV: Record<string, string | undefined> =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env) ?? {};

// Atur via environment variable VITE_PARTNER_WA (format 62812xxxx tanpa +) & VITE_PARTNER_EMAIL.
const PARTNER_WA_NUMBER = (VITE_ENV.VITE_PARTNER_WA ?? '').replace(/\D/g, '');
const PARTNER_EMAIL = (VITE_ENV.VITE_PARTNER_EMAIL ?? '').trim();

const EVENT_TYPE_OPTIONS = [
  'Wedding / Resepsi',
  'Ulang Tahun / Private Party',
  'Acara Kampus / Komunitas',
  'Konser / Festival',
  'Brand Activation / Launching',
  'Lainnya',
] as const;

interface PricingTier {
  id: string;
  badge?: string;
  name: string;
  price: string;
  audience: string;
  features: string[];
  defaultEventType: (typeof EVENT_TYPE_OPTIONS)[number];
  highlighted?: boolean;
}

const PRICING_TIERS: PricingTier[] = [
  {
    id: 'starter',
    name: 'Event Starter',
    price: 'Rp 49.000 – Rp 79.000',
    audience: 'Ulang tahun, arisan, bukber, atau acara kecil.',
    features: [
      '1 Link & Kode Event eksklusif (aktif 3 hari)',
      '1 warna / tema kertas strip custom',
      'Caption acara di bagian bawah foto',
      'Maks. 5 stiker teks / emoji bertema',
    ],
    defaultEventType: 'Ulang Tahun / Private Party',
  },
  {
    id: 'pro',
    badge: 'Paling Populer',
    name: 'Wedding / Campus Pro',
    price: 'Rp 149.000 – Rp 249.000',
    audience: 'Wedding, wisuda, acara kampus & komunitas.',
    features: [
      'Link & QR siap cetak meja tamu (aktif 7–14 hari)',
      'Frame & warna sesuai palet acara',
      'Custom stiker inisial pengantin / logo acara',
      'Mode Solo, Duo & Squad + prioritas support',
    ],
    defaultEventType: 'Wedding / Resepsi',
    highlighted: true,
  },
  {
    id: 'brand',
    name: 'Brand Activation',
    price: 'Rp 499.000 – Rp 1.500.000+',
    audience: 'Brand, cafe, konser & launching produk.',
    features: [
      'Template frame eksklusif & paket stiker logo',
      'Mini Welcome Screen custom penuh',
      'Masa aktif link hingga 30 hari',
      'Opsional domain / subdomain khusus acara',
    ],
    defaultEventType: 'Brand Activation / Launching',
  },
];

const PARTNER_FAQS = [
  {
    q: 'Berapa lama pengerjaan link & desain event?',
    a: 'Rata-rata 1–2 hari kerja setelah brief, warna acara, dan aset stiker/logo kami terima. Disarankan memesan minimal H-3 sebelum acara.',
  },
  {
    q: 'Apakah bisa revisi desain frame & stiker?',
    a: 'Bisa. Setiap paket termasuk hingga 2 kali revisi minor pada warna strip, teks caption, dan susunan stiker sebelum link diaktifkan.',
  },
  {
    q: 'Apakah foto tamu aman dan disimpan di server?',
    a: 'Tidak disimpan di server. Momentos Clip berjalan tanpa login dan tanpa galeri publik — foto diproses langsung di browser tamu dan langsung diunduh ke perangkat masing-masing.',
  },
  {
    q: 'Bagaimana alur pembayaran dan aktivasi Kode Event?',
    a: 'Setelah brief dikonfirmasi lewat WhatsApp atau Email, pembayaran dilakukan via Transfer / QRIS / Invoice. Setelah itu Link & Kode Event langsung kami aktifkan sesuai jadwal acaramu.',
  },
] as const;

export const PartnerPage: React.FC<PartnerPageProps> = ({
  onSelectScreen,
  onOpenEventDemo,
}) => {
  const [nameOrEvent, setNameOrEvent] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [eventType, setEventType] = useState<string>(EVENT_TYPE_OPTIONS[0]);
  const [eventDate, setEventDate] = useState('');
  const [guestEstimate, setGuestEstimate] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const buildBriefText = () => {
    const lines = [
      'Halo Momentos Clip, saya ingin diskusi kerja sama photobooth online khusus event:',
      '',
      `• Nama / Acara / Brand: ${nameOrEvent.trim() || '-'}`,
      `• Jenis Event: ${eventType}`,
      `• Tanggal Event: ${eventDate.trim() || 'Belum ditentukan'}`,
      `• Perkiraan Tamu: ${guestEstimate.trim() || 'Belum ditentukan'}`,
      `• Kontak WA: ${whatsapp.trim() || '-'}`,
      `• Email: ${email.trim() || '-'}`,
    ];
    if (notes.trim()) {
      lines.push(`• Kebutuhan Khusus: ${notes.trim()}`);
    }
    return lines.join('\n');
  };

  const validateBrief = (): boolean => {
    if (!nameOrEvent.trim()) {
      setFormError('Isi dulu nama kamu atau nama acara/brand.');
      setFeedback(null);
      return false;
    }
    if (!whatsapp.trim() && !email.trim()) {
      setFormError('Cantumkan minimal salah satu kontak balik: Nomor WhatsApp atau Email.');
      setFeedback(null);
      return false;
    }
    setFormError(null);
    return true;
  };

  const copyBriefText = async (customNotice?: string) => {
    const text = buildBriefText();
    try {
      await navigator.clipboard.writeText(text);
      setFeedback(customNotice ?? 'Ringkasan brief disalin. Tinggal tempel di chat atau email.');
    } catch {
      setFeedback('Tidak bisa menyalin otomatis — silakan salin manual dari ringkasan form.');
    }
  };

  const handleOpenWhatsApp = (event: React.FormEvent) => {
    event.preventDefault();
    if (!validateBrief()) return;

    const text = buildBriefText();
    if (!PARTNER_WA_NUMBER) {
      void copyBriefText(
        'Nomor WhatsApp admin belum diisi di konfigurasi (VITE_PARTNER_WA). Brief sudah disalin otomatis ke clipboard.'
      );
      return;
    }
    const url = `https://wa.me/${PARTNER_WA_NUMBER}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setFeedback('Tab WhatsApp dibuka dengan brief yang sudah terformat rapi.');
  };

  const handleOpenEmail = () => {
    if (!validateBrief()) return;

    const subject = `Kerja Sama Event Photobooth — ${nameOrEvent.trim()}`;
    const body = buildBriefText();
    if (!PARTNER_EMAIL) {
      void copyBriefText(
        'Alamat email admin belum diisi di konfigurasi (VITE_PARTNER_EMAIL). Brief sudah disalin otomatis ke clipboard.'
      );
      return;
    }
    window.location.href = `mailto:${PARTNER_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setFeedback('Aplikasi email dibuka dengan ringkasan brief.');
  };

  const scrollToForm = () => {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('partner-brief-form');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectTier = (tier: PricingTier) => {
    setEventType(tier.defaultEventType);
    setNotes((prev) => (prev.trim() ? prev : `Tertarik paket ${tier.name} (${tier.price}).`));
    scrollToForm();
  };

  return (
    <div className="page-stack" style={{ maxWidth: 1040, margin: '0 auto' }}>
      {/* Hero */}
      <section>
        <div className="page-intro" style={{ maxWidth: 740, marginBottom: 32 }}>
          <h1 className="heading-display" style={{ marginBottom: 16 }}>
            Photobooth online <span className="font-upright-serif">khusus</span> untuk acaramu.
          </h1>
          <p className="text-muted" style={{ fontSize: '1.04rem', marginBottom: 24 }}>
            Hadirkan pengalaman photobooth Momentos Clip bertema acaramu sendiri — lengkap dengan
            link undangan eksklusif, Kode Event cadangan, frame &amp; stiker custom, langsung di
            browser tamu tanpa unduh aplikasi.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary-pop"
              onClick={scrollToForm}
            >
              Isi Brief Kerja Sama ↓
            </button>
            <button
              type="button"
              className="btn btn-lift"
              onClick={() => onOpenEventDemo(DEMO_EVENT_KEY)}
            >
              Lihat Contoh Event Demo ↗
            </button>
            <button
              type="button"
              className="btn btn-lift"
              onClick={() => onSelectScreen('event')}
            >
              Punya Kode Event?
            </button>
          </div>
        </div>

        {/* 3 Editorial Scope Cards */}
        <div className="grid-3">
          <div className="clean-card card-tone-neutral">
            <div className="squircle-icon" style={{ background: '#F5F0E8' }}>
              01
            </div>
            <h2 className="heading-h2" style={{ marginBottom: 8 }}>
              Link Otomatis &amp; Kode Event
            </h2>
            <p className="text-muted" style={{ fontSize: '0.92rem' }}>
              Tamu cukup klik satu link atau scan QR acara untuk langsung masuk ke Mini Welcome
              Screen event. Jika link terpotong, cukup ketik Kode Event manual di web.
            </p>
          </div>

          <div className="clean-card card-tone-cream" style={{ borderColor: 'rgba(201, 59, 107, 0.38)' }}>
            <div className="squircle-icon" style={{ background: '#F5F0E8' }}>
              02
            </div>
            <h2 className="heading-h2" style={{ marginBottom: 8 }}>
              Frame, Caption &amp; Stiker Acara
            </h2>
            <p className="text-muted" style={{ fontSize: '0.92rem' }}>
              Sesuaikan warna kertas strip, hashtag atau nama acara di bagian bawah foto, hingga
              paket stiker eksklusif berisi inisial pengantin, maskot kampus, atau logo brand.
            </p>
          </div>

          <div className="clean-card card-tone-neutral">
            <div className="squircle-icon" style={{ background: '#F5F0E8' }}>
              03
            </div>
            <h2 className="heading-h2" style={{ marginBottom: 8 }}>
              Ringan, Privat &amp; Terjadwal
            </h2>
            <p className="text-muted" style={{ fontSize: '0.92rem' }}>
              Tetap tanpa login dan tanpa galeri publik sehingga foto tamu tetap aman. Kamu bisa
              memilih mode Solo, Duo, atau Squad serta masa aktif link sesuai jadwal acara.
            </p>
          </div>
        </div>
      </section>

      {/* Pricing Tiers */}
      <section aria-labelledby="partner-pricing-heading">
        <div className="page-intro" style={{ maxWidth: 680, marginBottom: 24 }}>
          <h2 id="partner-pricing-heading" className="heading-h1" style={{ marginBottom: 10 }}>
            Estimasi paket kerja sama.
          </h2>
          <p className="text-muted" style={{ fontSize: '0.96rem' }}>
            Harga promo launch tanpa biaya langganan bulanan — bayar sekali per event dan bisa
            disesuaikan dengan kebutuhan acaramu.
          </p>
        </div>

        <div className="grid-3">
          {PRICING_TIERS.map((tier) => (
            <article
              key={tier.id}
              className={`clean-card ${tier.highlighted ? 'card-tone-cream' : 'card-tone-neutral'}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 20,
                borderColor: tier.highlighted ? 'rgba(201, 59, 107, 0.55)' : undefined,
              }}
            >
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    minHeight: 30,
                    marginBottom: 10,
                  }}
                >
                  <h3 className="heading-h2" style={{ margin: 0 }}>
                    {tier.name}
                  </h3>
                  {tier.badge && (
                    <span className="pill-tag" style={{ fontSize: '0.72rem', fontWeight: 600 }}>
                      {tier.badge}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    fontFamily: 'var(--primitive-font-heading)',
                    fontSize: '1.22rem',
                    fontWeight: 600,
                    marginBottom: 6,
                  }}
                >
                  {tier.price}
                </div>
                <p className="text-muted" style={{ fontSize: '0.88rem', marginBottom: 16 }}>
                  {tier.audience}
                </p>

                <ul className="partner-bullet-list" style={{ margin: 0, fontSize: '0.88rem' }}>
                  {tier.features.map((feat) => (
                    <li key={feat}>{feat}</li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                className={`btn ${tier.highlighted ? 'btn-primary-pop' : 'btn-lift'}`}
                style={{ width: '100%' }}
                onClick={() => handleSelectTier(tier)}
              >
                Pilih {tier.name}
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* Brief Form Section */}
      <section id="partner-brief-form">
        <div className="clean-card card-tone-neutral partner-form-shell">
          <div className="partner-form-aside">
            <h2 className="heading-h1" style={{ marginBottom: 12 }}>
              Ceritakan acaramu.
            </h2>
            <p className="text-muted" style={{ fontSize: '0.95rem', marginBottom: 22 }}>
              Isi detail singkat di samping supaya kita bisa langsung bahas konsep desain, jadwal
              aktif link, dan estimasi paket tanpa bolak-balik tanya dasar.
            </p>

            <div className="clean-card card-tone-cream" style={{ padding: '16px 18px', marginBottom: 16 }}>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 8 }}>
                Cocok untuk berbagai acara
              </div>
              <ul className="partner-bullet-list">
                <li>Wedding &amp; resepsi (QR di meja tamu atau undangan digital)</li>
                <li>Acara kampus, wisuda, konser &amp; festival komunitas</li>
                <li>Brand activation &amp; launching produk dengan stiker khusus</li>
              </ul>
            </div>

            <div style={{ fontSize: '0.84rem' }} className="text-muted">
              Ingin melihat tampilan yang diterima tamu?{' '}
              <button
                type="button"
                className="partner-inline-link"
                onClick={() => onOpenEventDemo(DEMO_EVENT_KEY)}
              >
                Buka demo event ({DEMO_EVENT_KEY}) →
              </button>
            </div>
          </div>

          <form className="partner-form-fields" onSubmit={handleOpenWhatsApp} noValidate>
            <div className="partner-field">
              <label htmlFor="partner-name">
                Nama &amp; Nama Acara / Brand <span aria-hidden="true">*</span>
              </label>
              <input
                id="partner-name"
                type="text"
                required
                placeholder="Contoh: Rina — Resepsi Rina & Dimas / BEM Teknik"
                value={nameOrEvent}
                onChange={(e) => setNameOrEvent(e.target.value)}
              />
            </div>

            <div className="partner-field-row">
              <div className="partner-field">
                <label htmlFor="partner-wa">Nomor WhatsApp</label>
                <input
                  id="partner-wa"
                  type="tel"
                  placeholder="Contoh: 0812-3456-7890"
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                />
              </div>

              <div className="partner-field">
                <label htmlFor="partner-email">Email</label>
                <input
                  id="partner-email"
                  type="email"
                  placeholder="nama@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="partner-field-row">
              <div className="partner-field">
                <label htmlFor="partner-type">Jenis Event</label>
                <select
                  id="partner-type"
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value)}
                >
                  {EVENT_TYPE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>

              <div className="partner-field">
                <label htmlFor="partner-date">Tanggal Event</label>
                <input
                  id="partner-date"
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                />
              </div>
            </div>

            <div className="partner-field">
              <label htmlFor="partner-guests">Perkiraan Jumlah Tamu / Peserta</label>
              <input
                id="partner-guests"
                type="text"
                placeholder="Contoh: 150–300 orang (opsional)"
                value={guestEstimate}
                onChange={(e) => setGuestEstimate(e.target.value)}
              />
            </div>

            <div className="partner-field">
              <label htmlFor="partner-notes">Kebutuhan Singkat (Opsional)</label>
              <textarea
                id="partner-notes"
                rows={3}
                placeholder="Misal: ingin frame warna krem-emas, 3 stiker logo acara, mode Solo & Duo."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            {formError && (
              <div role="alert" className="partner-form-alert is-error">
                {formError}
              </div>
            )}

            {feedback && (
              <div role="status" className="partner-form-alert is-info">
                {feedback}
              </div>
            )}

            <div className="partner-form-actions">
              <button type="submit" className="btn btn-primary-pop" style={{ flex: '1 1 210px' }}>
                Lanjutkan ke WhatsApp ↗
              </button>
              <button
                type="button"
                className="btn btn-lift"
                onClick={handleOpenEmail}
              >
                Kirim lewat Email
              </button>
              <button
                type="button"
                className="btn btn-lift"
                onClick={() => {
                  if (validateBrief()) void copyBriefText();
                }}
              >
                Salin Brief
              </button>
            </div>

            <p className="text-muted" style={{ fontSize: '0.78rem', margin: 0 }}>
              Tombol WhatsApp akan membuka chat dengan teks brief yang sudah tersusun rapi — tinggal
              pencet kirim. Minimal isi salah satu antara WhatsApp atau Email.
            </p>
          </form>
        </div>
      </section>

      {/* Partner FAQ */}
      <section aria-labelledby="partner-faq-heading">
        <div className="page-intro" style={{ maxWidth: 640, marginBottom: 22 }}>
          <h2 id="partner-faq-heading" className="heading-h1" style={{ marginBottom: 8 }}>
            Pertanyaan umum partner.
          </h2>
          <p className="text-muted" style={{ fontSize: '0.95rem' }}>
            Hal-hal yang paling sering ditanyakan sebelum mengaktifkan link event.
          </p>
        </div>

        <div className="faq-list">
          {PARTNER_FAQS.map((item, idx) => {
            const isOpen = openFaqIndex === idx;
            const panelId = `partner-faq-panel-${idx}`;
            return (
              <div key={item.q} className="faq-item">
                <button
                  type="button"
                  className="faq-trigger"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <span className="faq-num">{idx + 1}</span>
                    <span>{item.q}</span>
                  </span>
                  <span aria-hidden="true" style={{ fontSize: '1.15rem', flexShrink: 0 }}>
                    {isOpen ? '−' : '+'}
                  </span>
                </button>
                {isOpen && (
                  <div id={panelId} className="faq-body">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
