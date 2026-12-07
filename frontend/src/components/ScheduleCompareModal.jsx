import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal } from './UI';
import { formatTimeDisplay } from '../context/AppContext';

export function getEarliestUpgradingMs(upgradingSchedules = []) {
  const stamps = (upgradingSchedules || [])
    .map((u) => (u?.createdAt ? Date.parse(u.createdAt) : NaN))
    .filter(Number.isFinite);
  return stamps.length > 0 ? Math.min(...stamps) : NaN;
}

export function isModifiedAfterUpgrading(app, earliestUpgradingMs) {
  if (!Number.isFinite(earliestUpgradingMs) || !app?.jadwalUpdatedAt) return false;
  const ms = Date.parse(app.jadwalUpdatedAt);
  return Number.isFinite(ms) && ms > earliestUpgradingMs;
}

export default function ScheduleCompareModal({
  applicant,
  onClose,
  modifiedAfterUpgrading = false,
}) {
  return (
    <Modal
      open={Boolean(applicant)}
      onClose={onClose}
      title={`Jadwal Kuliah · ${applicant?.nama || ''}`}
      size="xl"
    >
      {applicant && (
        <div className="space-y-4 text-xs">
          {modifiedAfterUpgrading && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3.5 py-2.5 font-semibold text-[var(--status-warn-fg)]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p>Jadwal kuliah diubah setelah jadwal upgrading diterbitkan.</p>
                {applicant.jadwalChangeReason && (
                  <p className="mt-0.5 font-normal">
                    Alasan pendaftar: {applicant.jadwalChangeReason}
                  </p>
                )}
              </div>
            </div>
          )}
          {applicant.jadwalUpdatedAt && !modifiedAfterUpgrading && (
            <p className="text-[11px] text-[var(--ink-secondary)]">
              Terakhir diubah:{' '}
              {new Date(applicant.jadwalUpdatedAt).toLocaleString('id-ID', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })}
              {applicant.jadwalChangeReason ? ` — "${applicant.jadwalChangeReason}"` : ''}
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Jadwal Awal
              </p>
              <ul className="mt-2.5 space-y-1.5">
                {(applicant.jadwalAwal || []).length === 0 ? (
                  <li className="text-[var(--ink-muted)]">Belum ada data.</li>
                ) : (
                  applicant.jadwalAwal.map((j, i) => (
                    <li
                      key={i}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                    >
                      <span className="truncate font-semibold text-[var(--ink-primary)]">
                        {j.mataKuliah}
                      </span>
                      <span className="tabular shrink-0 text-[11px] text-[var(--ink-secondary)]">
                        {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </div>
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-muted)]">
                Jadwal Aktif
              </p>
              <ul className="mt-2.5 space-y-1.5">
                {(applicant.jadwalKuliah || []).length === 0 ? (
                  <li className="text-[var(--ink-muted)]">Belum ada jadwal aktif.</li>
                ) : (
                  applicant.jadwalKuliah.map((j, i) => (
                    <li
                      key={j.id || i}
                      className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                    >
                      <span className="truncate font-semibold text-[var(--ink-primary)]">
                        {j.mataKuliah}
                      </span>
                      <span className="tabular shrink-0 text-[11px] text-[var(--ink-secondary)]">
                        {j.hari}, {formatTimeDisplay(j.jamMulai, j.jamSelesai)}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" onClick={onClose} className="btn-outline w-full sm:w-auto">
              Tutup
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
