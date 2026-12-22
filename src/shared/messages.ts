// Server side messages for command replies (DESIGN 9.1 `locale`: en | tr). Pure.
export type Locale = 'en' | 'tr';

const EN = {
  'report.sent': 'Your report was sent to the staff. Thank you.',
  'report.failed': 'Your report could not be saved ({err}). Please try again later.',
  'report.cooldown': 'Please wait {s} more seconds before sending another report.',
  'report.empty': 'Usage: /{cmd} <what happened>',
  'report.disabled': 'Reports are turned off on this server.',
  'verify.ok': 'OK: {id} is unchanged since the server stored it (sha256 {sha}).',
  'verify.fail': 'NOT VERIFIED: {id}: {reason}',
  'verify.notfound': 'No capture found for "{q}".',
  'verify.usage': 'usage: /{cmd} <capture id or file name>',
  'replay.off': 'the replay buffer is not enabled (config.json: replay.enabled)',
  'live.notice': 'An admin is watching your game view.',
  'panel.denied': 'You do not have permission to open the panel (ACE fxshot.panel).',
} as const;

const TR: Record<keyof typeof EN, string> = {
  'report.sent': 'Raporun yetkililere iletildi. Teşekkürler.',
  'report.failed': 'Raporun kaydedilemedi ({err}). Lütfen biraz sonra tekrar dene.',
  'report.cooldown': 'Yeni bir rapor göndermeden önce {s} saniye daha bekle.',
  'report.empty': 'Kullanım: /{cmd} <olanı yaz>',
  'report.disabled': 'Bu sunucuda rapor sistemi kapalı.',
  'verify.ok': 'TAMAM: {id} sunucu kaydettiğinden beri değişmedi (sha256 {sha}).',
  'verify.fail': 'DOĞRULANAMADI: {id}: {reason}',
  'verify.notfound': '"{q}" için kayıt bulunamadı.',
  'verify.usage': 'kullanım: /{cmd} <kayıt id veya dosya adı>',
  'replay.off': 'tekrar tamponu kapalı (config.json: replay.enabled)',
  'live.notice': 'Bir admin oyun görüntünü izliyor.',
  'panel.denied': 'Paneli açma iznin yok (ACE fxshot.panel).',
};

export type MessageKey = keyof typeof EN;

export function t(locale: Locale | string, key: MessageKey, vars: Record<string, string | number> = {}): string {
  const table: Record<MessageKey, string> = locale === 'tr' ? TR : EN;
  return table[key].replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
