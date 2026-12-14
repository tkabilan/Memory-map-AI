import { Bell, CheckCheck, Trash2, X } from 'lucide-react';
import type { AppNotification } from '../types/memorymap';

interface NotificationsDrawerProps {
  open: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
}

export function NotificationsDrawer({
  open,
  notifications,
  onClose,
  onMarkAllRead,
  onClearAll,
}: NotificationsDrawerProps) {
  if (!open) return null;

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#080E1C]/60 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-full max-w-sm h-full bg-white dark:bg-[#0B1426] border-l border-slate-200 dark:border-white/10 shadow-2xl flex flex-col text-slate-900 dark:text-slate-100">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#20D9C2]" />
            <h3 className="font-display text-sm font-semibold">Activity & Alerts</h3>
            {unreadCount > 0 && (
              <span className="font-mono text-[11px] text-[#20D9C2] tabular-nums">
                ({unreadCount} new)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-white/5"
            aria-label="Close notifications"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {notifications.length > 0 && (
          <div className="px-5 py-2.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1.5 text-[#20D9C2] hover:underline font-medium"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark all read</span>
            </button>
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 text-slate-500 hover:text-rose-500 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {notifications.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <Bell className="w-8 h-8 text-slate-400 mx-auto opacity-60" />
              <div className="text-xs font-medium">No activity alerts yet</div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                Actions such as saving memories, pinning custom markers, generating journeys, and syncing your account appear here.
              </p>
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={`p-3.5 rounded-xl border text-xs space-y-1 transition-colors ${
                  n.read
                    ? 'bg-slate-50 dark:bg-[#101D32]/50 border-slate-200 dark:border-white/5'
                    : 'bg-[#20D9C2]/8 border-[#20D9C2]/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{n.title}</span>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                    {n.time}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{n.detail}</p>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
