import type { RecordItem } from '../types';

export type Status = { title: string; tone: 'ok' | 'warn' | 'quiet'; pending: boolean };
const quiet = (title: string): Status => ({ title, tone: 'quiet', pending: false });
const done = (title: string): Status => ({ title, tone: 'ok', pending: false });
const review = (title: string): Status => ({ title, tone: 'warn', pending: true });

/** One decision shared by the action badge, filter, list and detail view. */
export function recordStatus(r: RecordItem): Status {
  if (r.state === 'progress') return quiet('下载中');
  if (r.state === 'interrupted') return quiet(r.downloadError === 'USER_CANCELED' ? '已取消' : '下载中断');
  if (r.resolution === 'kept') return quiet('已核对');
  // 0.1.x only persisted a draft after a successful clipboard write.
  if (r.resolution === 'copied' || r.draft) return done('已复制');
  if (r.nameMismatch) return review('核对名称');
  if (r.proposed) return done('已命名');
  if (r.cause === 'ordinary') return quiet('保留原名');
  if (r.cause === 'metadata') return review('待补全');
  if (r.cause === 'permission') return review('待授权');
  if (r.cause === 'conflict') return review('来源冲突');
  // Keep legacy unresolved records visible rather than guessing from localized prose.
  return review('待核对');
}

export const needsReview = (r: RecordItem) => recordStatus(r).pending;
