"use client";

import type { ReactNode } from "react";

type SettingsSection = "appearance" | "backup" | "mistakes";

type Props = {
  open: boolean;
  onClose: () => void;
  appearance: ReactNode;
  profile: ReactNode;
  mistakes: ReactNode;
  backup: ReactNode;
  settingsSections: Record<SettingsSection, boolean>;
  onSettingsSectionChange: (section: SettingsSection, open: boolean) => void;
};

export function SettingsPanel({ open, onClose, appearance, profile, mistakes, backup, settingsSections, onSettingsSectionChange }: Props) {
  if (!open) return null;
  return (
    <div className="ai-settings-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="ai-settings-panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <header>
          <div><span>SlovoKrok</span><h2 id="settings-title">Настройки</h2></div>
          <button type="button" className="ai-settings-close" onClick={onClose} aria-label="Закрыть настройки">×</button>
        </header>

        {profile}

        <details className="settings-section settings-appearance" open={settingsSections.appearance} onToggle={(event) => onSettingsSectionChange("appearance", event.currentTarget.open)}>
          <summary>Оформление</summary>
          {appearance}
        </details>

        <section className="settings-section settings-backup">
          {backup}
        </section>

        <details className="settings-section" open={settingsSections.mistakes} onToggle={(event) => onSettingsSectionChange("mistakes", event.currentTarget.open)}>
          <summary>Ошибки и повторения</summary>
          {mistakes}
        </details>

        <footer className="settings-footer"><button type="button" onClick={onClose}>Закрыть</button></footer>
      </section>
    </div>
  );
}
