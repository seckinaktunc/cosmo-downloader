import { app, dialog } from 'electron';
import { APP_NAME } from '../appIdentity';
import type { SettingsService } from './settingsService';

// Use the OS locale because the saved interface language may be unavailable.
const messages = {
  en: {
    title: 'Cosmo could not load your preferences.',
    detail:
      'Retry after restoring access. Continue safely leaves the settings file untouched. Automatic cleanup, history and recent-search recording, and automatic updates stay off.',
    restore:
      'Restore safe defaults saves these protections and keeps a copy of any damaged settings.',
    failed: 'Cosmo could not save safe defaults. Check file access or continue safely.',
    buttons: ['Retry', 'Continue safely', 'Restore safe defaults']
  },
  tr: {
    title: 'Cosmo tercihlerinizi yükleyemedi.',
    detail:
      'Erişim yeniden sağlandıysa tekrar deneyin. Güvenli devam ederseniz ayarlar dosyasına dokunulmaz. Otomatik temizleme, geçmiş ve son aramaları kaydetme ve otomatik güncellemeler kapalı kalır.',
    restore:
      'Güvenli varsayılanları geri yüklemek bu korumaları kaydeder ve varsa bozuk ayarların bir kopyasını saklar.',
    failed:
      'Cosmo güvenli varsayılanları kaydedemedi. Dosyaya erişimi kontrol edin veya güvenli devam edin.',
    buttons: ['Tekrar dene', 'Güvenli devam et', 'Güvenli varsayılanları geri yükle']
  },
  zh: {
    title: 'Cosmo 无法加载偏好设置。',
    detail:
      '恢复访问权限后请重试。安全继续将保留原设置文件，并关闭自动清理、历史和最近搜索记录保存以及自动更新。',
    restore: '恢复安全默认设置将保存这些保护措施，并保留损坏设置的副本。',
    failed: 'Cosmo 无法保存安全默认设置。请检查文件访问权限或选择安全继续。',
    buttons: ['重试', '安全继续', '恢复安全默认设置']
  }
};

export async function recoverSettings(service: SettingsService): Promise<void> {
  if (!service.recovery) return;
  const lang = app.getLocale().split(/[-_]/)[0];
  const labels = lang === 'tr' || lang === 'zh' ? messages[lang] : messages.en;
  let failed = false;
  while (service.recovery) {
    const denied = service.recovery === 'denied';
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      title: APP_NAME,
      noLink: true,
      message: failed ? labels.failed : labels.title,
      detail: denied ? labels.detail : labels.detail + ' ' + labels.restore,
      buttons: denied ? labels.buttons.slice(0, 2) : labels.buttons,
      defaultId: 1,
      cancelId: 1
    });
    if (response === 0) {
      failed = false;
      service.retryRecovery();
    } else if (response === 2 && !denied) {
      try {
        await service.restoreSafeDefaults();
      } catch {
        failed = true;
      }
    } else return;
  }
}
