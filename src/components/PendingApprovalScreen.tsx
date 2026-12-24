import React from 'react';
import { Clock, Download, LogOut, RefreshCw, ShieldAlert } from 'lucide-react';
import { AppSettings, UserProfile } from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import { BrandEmblem } from './BadgeArt';
import {
  buildSafeBackupBundle,
  readLocalStorageRawDatabase,
  triggerJsonDownload,
} from '../services/backupAndMigration';

interface PendingApprovalScreenProps {
  profile: UserProfile;
  appSettings?: AppSettings;
  errorMessage?: string | null;
  onRefreshStatus: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const PendingApprovalScreen: React.FC<PendingApprovalScreenProps> = ({
  profile,
  appSettings = DEFAULT_APP_SETTINGS,
  errorMessage = null,
  onRefreshStatus,
  onSignOut,
}) => {
  const [refreshing, setRefreshing] = React.useState(false);
  const hasLocalData = React.useMemo(() => Boolean(readLocalStorageRawDatabase()), []);

  const isSuspended = profile.approvalStatus === 'suspended';

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportLocal = async () => {
    const raw = readLocalStorageRawDatabase();
    if (!raw) return;
    const bundle = await buildSafeBackupBundle(raw);
    triggerJsonDownload(bundle, 'basmat-athar-device-backup');
  };

  return (
    <div className="min-h-screen bg-[#F7F9F8] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white border border-[#E2E8E5] rounded-2xl p-8 space-y-6">
        <div className="flex items-center gap-3">
          <BrandEmblem className="w-10 h-10 shrink-0" />
          <div>
            <h1 className="text-lg font-bold text-[#0D3B2E]">{appSettings.appName}</h1>
            <p className="text-xs text-[#556B63]">
              حالة تفعيل الحساب · {appSettings.teamName}
            </p>
          </div>
        </div>

        <div className="p-5 rounded-xl bg-[#F7F9F8] border border-[#E2E8E5] space-y-3">
          <div className="flex items-center gap-2 text-[#0D3B2E]">
            {isSuspended ? (
              <ShieldAlert className="w-5 h-5 text-[#991B1B]" />
            ) : (
              <Clock className="w-5 h-5 text-[#C59B42]" />
            )}
            <h2 className="text-base font-bold">
              {isSuspended
                ? 'تم إيقاف هذا الحساب مؤقتاً'
                : 'حسابك قيد المراجعة والاعتماد'}
            </h2>
          </div>

          <p className="text-sm text-[#3D524A] leading-relaxed">
            {isSuspended
              ? `مرحباً ${profile.name}، هذا الحساب موقوف حالياً من قبل إدارة النظام. يرجى التواصل مع مدير النظام لإعادة التفعيل.`
              : `مرحباً ${profile.name}، تم إنشاء حسابك بنجاح (${profile.email}). سيقوم مدير النظام بمراجعة طلبك وتحديد مجموعتك ودورك لتفعيل صلاحياتك الكاملة.`}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs leading-relaxed"
          >
            {errorMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="flex-1 py-2.5 px-4 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث حالة الاعتماد</span>
          </button>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="py-2.5 px-4 border border-[#D4DDD9] hover:border-[#0D3B2E] text-[#11241E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>

        {hasLocalData && (
          <div className="pt-4 border-t border-[#EEF2F0] space-y-2">
            <p className="text-xs text-[#556B63]">
              توجد بيانات محلية سابقة على هذا المتصفح؛ يمكنك تنزيل نسخة احتياطية آمنة منها
              لاستيرادها إلى حسابك فور تفعيله.
            </p>
            <button
              type="button"
              onClick={() => void handleExportLocal()}
              className="w-full py-2 px-3 border border-[#D4DDD9] hover:border-[#C59B42] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>تصدير نسخة احتياطية من بيانات هذا الجهاز (JSON)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
