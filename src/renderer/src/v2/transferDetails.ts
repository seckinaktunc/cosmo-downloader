import type { TFunction } from 'i18next';
import type { DownloadStage } from '../../../shared/types';

export function transferDetails(
  stage: DownloadStage,
  speed: string | undefined,
  eta: string | undefined,
  t: TFunction
): string {
  if (stage === 'processing') return eta ? t('bottom.timeLeft', { time: eta }) : '';
  return [speed ?? '— MB/s', t('bottom.timeLeft', { time: eta ?? '--:--' })].join(' · ');
}
