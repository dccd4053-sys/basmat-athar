import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { AppDatabase, AppSettings, TeamOption } from '../types/domain';
import { DEFAULT_APP_SETTINGS } from '../config/defaults';
import { hashPassword } from '../utils/crypto';
import { BrandEmblem } from './BadgeArt';
import {
  SupabaseConnectionCheckResult,
  checkSupabaseConnection,
  hasSupabaseConfigError,
  isSupabaseConfigured,
  supabase,
  supabaseConfigStatus,
} from '../lib/supabase';
import {
  buildSafeBackupBundle,
  readLocalStorageRawDatabase,
  triggerJsonDownload,
} from '../services/backupAndMigration';

interface AuthScreenProps {
  db: AppDatabase | null;
  teamOptions: TeamOption[];
  appSettings?: AppSettings;
  connectionError?: string | null;
  isPasswordRecoveryMode: boolean;
  isLocalBootstrapAdmin?: boolean;
  onClearPasswordRecovery: () => void;
  onLocalLoginSuccess: (userId: string) => void;
  onLocalRegisterMember: (payload: {
    name: string;
    email: string;
    password: string;
    teamId: string;
    phone: string;
  }) => Promise<{ ok: boolean; error?: string; userId?: string }>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  db,
  teamOptions,
  appSettings = DEFAULT_APP_SETTINGS,
  connectionError = null,
  isPasswordRecoveryMode,
  isLocalBootstrapAdmin = false,
  onClearPasswordRecovery,
  onLocalLoginSuccess,
  onLocalRegisterMember,
}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>(
    isPasswordRecoveryMode ? 'reset' : isLocalBootstrapAdmin ? 'register' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Registration state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regTeamId, setRegTeamId] = useState(teamOptions[0]?.id || '');

  useEffect(() => {
    if (!regTeamId && teamOptions[0]?.id) {
      setRegTeamId(teamOptions[0].id);
    }
  }, [teamOptions, regTeamId]);

  // Password Reset / Update state
  const [resetEmail, setResetEmail] = useState('');
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');

  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [heroImageError, setHeroImageError] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [connectionCheckResult, setConnectionCheckResult] =
    useState<SupabaseConnectionCheckResult | null>(null);

  const handleCheckConnection = async () => {
    setCheckingConnection(true);
    try {
      const result = await checkSupabaseConnection();
      setConnectionCheckResult(result);
    } finally {
      setCheckingConnection(false);
    }
  };

  const localDeviceHasData = useMemo(() => Boolean(readLocalStorageRawDatabase()), []);
  const [brandTitle, brandSubtitle] = useMemo(() => {
    const parts = appSettings.appName.split('|').map((s) => s.trim());
    return [parts[0] || appSettings.appName, parts[1] || 'رفيق الإنجاز اليومي'];
  }, [appSettings.appName]);

  const handleExportLocalDeviceBackup = async () => {
    const raw = readLocalStorageRawDatabase();
    if (!raw) return;
    const bundle = await buildSafeBackupBundle(raw);
    triggerJsonDownload(bundle, 'basmat-athar-local-backup');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (hasSupabaseConfigError) {
      setError(supabaseConfigStatus.message);
      return;
    }

    if (!email.trim() || !password.trim()) {
      setError('يرجى إدخال البريد الإلكتروني وكلمة المرور.');
      return;
    }

    setSubmitting(true);
    try {
      if (isSupabaseConfigured && supabase) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (signInError) {
          setError('تعذر تسجيل الدخول: تأكد من صحة البريد الإلكتروني وكلمة المرور.');
          return;
        }
        return;
      }

      // Local fallback mode when Supabase env vars are not connected yet
      if (!db) return;
      const target = db.users.find(
        (u) => u.email.toLowerCase() === email.trim().toLowerCase()
      );
      if (!target) {
        setError('لم يتم العثور على حساب بهذا البريد الإلكتروني.');
        return;
      }
      if (!target.active) {
        setError('هذا الحساب موقوف حالياً. تواصل مع مدير النظام.');
        return;
      }
      const hashed = await hashPassword(password);
      if (hashed !== target.passwordHash) {
        setError('كلمة المرور غير صحيحة.');
        return;
      }
      onLocalLoginSuccess(target.id);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (hasSupabaseConfigError) {
      setError(supabaseConfigStatus.message);
      return;
    }

    if (!regName.trim() || !regEmail.trim() || regPassword.trim().length < 8) {
      setError('يرجى إدخال الاسم، البريد الإلكتروني، وكلمة مرور قوية لا تقل عن 8 أحرف.');
      return;
    }

    setSubmitting(true);
    try {
      if (isSupabaseConfigured && supabase) {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: regEmail.trim().toLowerCase(),
          password: regPassword,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              name: regName.trim(),
              phone: regPhone.trim(),
              requested_team_id: regTeamId || null,
              timezone: appSettings.timezone,
            },
          },
        });
        if (signUpError) {
          setError(signUpError.message || 'تعذر إنشاء الحساب.');
          return;
        }
        if (data.session) {
          setInfoMessage('تم التسجيل بنجاح! حسابك الآن بانتظار مراجعة واعتماد مدير النظام.');
        } else {
          setInfoMessage(
            'تم إرسال طلب التسجيل. يرجى تأكيد بريدك الإلكتروني إن طُلب منك، ثم انتظار اعتماد مدير النظام.'
          );
          setMode('login');
        }
        return;
      }

      const res = await onLocalRegisterMember({
        name: regName,
        email: regEmail,
        password: regPassword,
        teamId: regTeamId,
        phone: regPhone,
      });
      if (!res.ok) {
        setError(res.error || 'تعذر إنشاء الحساب.');
      } else if (res.userId) {
        onLocalLoginSuccess(res.userId);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!isSupabaseConfigured || !supabase) {
      setError('إعادة تعيين كلمة المرور عبر البريد متاحة عند ربط Supabase.');
      return;
    }

    setSubmitting(true);
    try {
      if (isPasswordRecoveryMode) {
        if (newRecoveryPassword.trim().length < 8) {
          setError('كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف.');
          return;
        }
        const { error: updErr } = await supabase.auth.updateUser({
          password: newRecoveryPassword,
        });
        if (updErr) {
          setError(updErr.message || 'تعذر تحديث كلمة المرور.');
          return;
        }
        onClearPasswordRecovery();
        setInfoMessage('تم تحديث كلمة المرور بنجاح. يمكنك الآن الدخول بحسابك.');
        setMode('login');
        return;
      }

      if (!resetEmail.trim()) {
        setError('يرجى إدخال بريدك الإلكتروني.');
        return;
      }
      const { error: rstErr } = await supabase.auth.resetPasswordForEmail(
        resetEmail.trim().toLowerCase(),
        { redirectTo: window.location.origin }
      );
      if (rstErr) {
        setError(rstErr.message || 'تعذر إرسال رابط إعادة التعيين.');
        return;
      }
      setInfoMessage('تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني.');
    } finally {
      setSubmitting(false);
    }
  };


  return (
    <div className="min-h-screen bg-[#F7F9F8] flex items-center justify-center p-4 lg:p-8">
      <div className="w-full max-w-6xl bg-white border border-[#E2E8E5] rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Form Column */}
        <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 mb-6">
              <div className="flex items-center gap-3">
                <BrandEmblem className="w-10 h-10 shrink-0" />
                <div>
                  <h1 className="text-xl font-bold text-[#0D3B2E] leading-tight whitespace-nowrap">
                    {brandTitle}
                  </h1>
                  <p className="text-xs text-[#556B63] whitespace-nowrap">{brandSubtitle}</p>
                </div>
              </div>
              {hasSupabaseConfigError ? (
                <span className="text-[11px] font-semibold text-[#991B1B]">
                  خطأ في إعداد Supabase
                </span>
              ) : !isSupabaseConfigured ? (
                <span className="text-[11px] font-medium text-[#9E7826]">
                  وضع المعاينة المحلية (بانتظار ربط Supabase)
                </span>
              ) : (
                <span className="text-[11px] font-medium text-[#0D3B2E]">
                  متصل بإعداد Supabase العام
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F1F5F3] rounded-lg mb-6 w-fit">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setInfoMessage('');
                }}
                className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError('');
                  setInfoMessage('');
                }}
                className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                    : 'text-[#556B63] hover:text-[#0D3B2E]'
                }`}
              >
                تسجيل عضو جديد
              </button>
              {isSupabaseConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('reset');
                    setError('');
                    setInfoMessage('');
                  }}
                  className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    mode === 'reset'
                      ? 'bg-white text-[#0D3B2E] border border-[#E2E8E5]'
                      : 'text-[#556B63] hover:text-[#0D3B2E]'
                  }`}
                >
                  استعادة كلمة المرور
                </button>
              )}
            </div>

            {connectionError && (
              <div
                role="alert"
                className="mb-4 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs leading-relaxed flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{connectionError}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-4 px-4 py-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-sm"
              >
                {error}
              </div>
            )}

            {infoMessage && (
              <div
                role="status"
                className="mb-4 px-4 py-3 rounded-lg bg-[#F3F8F6] border border-[#B9C7C1] text-[#0D3B2E] text-sm"
              >
                {infoMessage}
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="login-email"
                    className="block text-sm font-medium text-[#11241E] mb-1.5"
                  >
                    البريد الإلكتروني
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-[#11241E] mb-1.5"
                  >
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-3 flex items-center text-[#556B63] hover:text-[#0D3B2E]"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || hasSupabaseConfigError}
                  className="w-full py-2.5 px-5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{submitting ? 'جارٍ التحقق...' : 'دخول إلى المنصة'}</span>
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="reg-name"
                    className="block text-sm font-medium text-[#11241E] mb-1"
                  >
                    الاسم الكامل
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="الاسم الكامل كما سيظهر للفريق"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-sm font-medium text-[#11241E] mb-1"
                    >
                      البريد الإلكتروني
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      dir="ltr"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      placeholder="member@example.com"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                      required
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="reg-phone"
                      className="block text-sm font-medium text-[#11241E] mb-1"
                    >
                      رقم الجوال (اختياري)
                    </label>
                    <input
                      id="reg-phone"
                      type="tel"
                      dir="ltr"
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value)}
                      placeholder="77XXXXXXX"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="reg-team"
                      className="block text-sm font-medium text-[#11241E] mb-1"
                    >
                      المجموعة المطلوبة (يعتمدها المدير)
                    </label>
                    <select
                      id="reg-team"
                      value={regTeamId}
                      onChange={(e) => setRegTeamId(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#D4DDD9] rounded-lg focus:outline-none focus:border-[#0D3B2E]"
                    >
                      <option value="">-- لم يحدد بعد --</option>
                      {teamOptions.map((team) => (
                        <option key={team.id} value={team.id}>
                          {team.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="reg-pass"
                      className="block text-sm font-medium text-[#11241E] mb-1"
                    >
                      كلمة مرور جديدة
                    </label>
                    <input
                      id="reg-pass"
                      type="password"
                      dir="ltr"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="8 أحرف على الأقل"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                      required
                    />
                  </div>
                </div>

                {isSupabaseConfigured ? (
                  <p className="text-xs text-[#556B63]">
                    يُنشأ الحساب بانتظار مراجعة مدير النظام وتعيين المجموعة والصلاحية.
                  </p>
                ) : (
                  isLocalBootstrapAdmin && (
                    <p className="text-xs text-[#9E7826] bg-[#FBF8EE] border border-[#E7D5A7] rounded-lg px-3 py-2">
                      تهيئة المعاينة المحلية: أول حساب تنشئه الآن على هذا المتصفح سيكون
                      بصلاحية مدير النظام للمعاينة فقط؛ وعند ربط Supabase تُفرض التهيئة
                      الإدارية عبر محرر SQL الآمن.
                    </p>
                  )
                )}

                <button
                  type="submit"
                  disabled={submitting || hasSupabaseConfigError}
                  className="w-full py-2.5 px-5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'جارٍ التسجيل...' : 'إنشاء الحساب'}</span>
                </button>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={handleResetRequest} className="space-y-4">
                {isPasswordRecoveryMode ? (
                  <div>
                    <label
                      htmlFor="new-rec-pass"
                      className="block text-sm font-medium text-[#11241E] mb-1.5"
                    >
                      تعيين كلمة المرور الجديدة
                    </label>
                    <input
                      id="new-rec-pass"
                      type="password"
                      dir="ltr"
                      value={newRecoveryPassword}
                      onChange={(e) => setNewRecoveryPassword(e.target.value)}
                      placeholder="8 أحرف على الأقل"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                      required
                    />
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="reset-email"
                      className="block text-sm font-medium text-[#11241E] mb-1.5"
                    >
                      البريد الإلكتروني المسجل
                    </label>
                    <input
                      id="reset-email"
                      type="email"
                      dir="ltr"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DDD9] rounded-lg text-left focus:outline-none focus:border-[#0D3B2E]"
                      required
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-5 bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <MailCheck className="w-4 h-4" />
                  <span>
                    {isPasswordRecoveryMode
                      ? 'حفظ كلمة المرور الجديدة'
                      : 'إرسال رابط إعادة تعيين كلمة المرور'}
                  </span>
                </button>
              </form>
            )}
          </div>

          <div className="mt-8 pt-5 border-t border-[#E2E8E5] space-y-3">
            {/* Secret-free Supabase Connection Status */}
            <div className="p-3.5 rounded-xl bg-[#F7F9F8] border border-[#E2E8E5] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#0D3B2E] flex items-center gap-1.5">
                  {hasSupabaseConfigError ? (
                    <AlertTriangle className="w-4 h-4 text-[#991B1B] shrink-0" />
                  ) : isSupabaseConfigured ? (
                    <CheckCircle2 className="w-4 h-4 text-[#0D3B2E] shrink-0" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-[#9E7826] shrink-0" />
                  )}
                  <span>حالة اتصال Supabase</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCheckConnection()}
                  disabled={checkingConnection}
                  className="px-2.5 py-1 text-[11px] font-semibold border border-[#D4DDD9] bg-white hover:border-[#0D3B2E] text-[#0D3B2E] rounded-md inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3 h-3 ${checkingConnection ? 'animate-spin' : ''}`} />
                  <span>{checkingConnection ? 'جارٍ الفحص...' : 'فحص الاتصال'}</span>
                </button>
              </div>
              <p className="text-[11px] text-[#3D524A] leading-relaxed">
                {supabaseConfigStatus.message}
              </p>
              {(supabaseConfigStatus.keySource !== 'none' || supabaseConfigStatus.projectRef) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#556B63]">
                  {supabaseConfigStatus.keySource !== 'none' && (
                    <span>
                      مصدر المفتاح العام:{' '}
                      <span className="font-mono text-[#0D3B2E]" dir="ltr">
                        {supabaseConfigStatus.keySource === 'publishable'
                          ? 'VITE_SUPABASE_PUBLISHABLE_KEY'
                          : 'VITE_SUPABASE_ANON_KEY'}
                      </span>
                    </span>
                  )}
                  {supabaseConfigStatus.projectRef && (
                    <span>
                      مرجع المشروع:{' '}
                      <span className="font-mono text-[#0D3B2E]" dir="ltr">
                        {supabaseConfigStatus.projectRef}
                      </span>
                    </span>
                  )}
                </div>
              )}
              {connectionCheckResult && (
                <p
                  role={connectionCheckResult.ok ? 'status' : 'alert'}
                  className={`text-[11px] px-2.5 py-2 rounded-lg border leading-relaxed ${
                    connectionCheckResult.ok
                      ? 'bg-[#F3F8F6] border-[#B9C7C1] text-[#0D3B2E]'
                      : connectionCheckResult.state === 'unconfigured'
                      ? 'bg-[#FBF8EE] border-[#E7D5A7] text-[#73551A]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  {connectionCheckResult.message}
                </p>
              )}
            </div>

            {localDeviceHasData && (
              <button
                type="button"
                onClick={() => void handleExportLocalDeviceBackup()}
                className="w-full py-2 px-3 border border-[#D4DDD9] hover:border-[#C59B42] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تصدير نسخة احتياطية من بيانات هذا المتصفح (JSON)</span>
              </button>
            )}
            <a
              href="/Basmat_Athar_Final_Reviewed.zip"
              download="Basmat_Athar_Final_Reviewed.zip"
              className="w-full py-2.5 px-3 border border-[#0D3B2E] bg-[#0D3B2E] hover:bg-[#134E3D] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>تنزيل النسخة النهائية المراجَعة (Basmat_Athar_Final_Reviewed.zip)</span>
            </a>
            <a
              href="/Basmat_Athar_Verified_Updated.zip"
              download="Basmat_Athar_Verified_Updated.zip"
              className="w-full py-2.5 px-3 border border-[#0D3B2E]/50 bg-[#EBF2EE] hover:bg-[#DFE9E4] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>تنزيل النسخة المراجَعة السابقة (Basmat_Athar_Verified_Updated.zip)</span>
            </a>
            <a
              href="/Basmat_Athar_Complete_Updated.zip"
              download="Basmat_Athar_Complete_Updated.zip"
              className="w-full py-2.5 px-3 border border-[#0D3B2E]/35 bg-[#F4F8F6] hover:bg-[#EBF2EE] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>تنزيل النسخة المحدّثة الكاملة (Basmat_Athar_Complete_Updated.zip)</span>
            </a>
            <a
              href="/Basmat_Athar_Full_App.zip"
              download="Basmat_Athar_Full_App.zip"
              className="w-full py-2.5 px-3 border border-[#C59B42]/50 bg-[#FBF8EE] hover:bg-[#F5EED6] hover:border-[#C59B42] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>تنزيل المشروع الأصلي كاملاً (Basmat_Athar_Full_App.zip)</span>
            </a>
            <a
              href="/Basmat_Athar_SQL_Files.zip"
              download="Basmat_Athar_SQL_Files.zip"
              className="w-full py-2.5 px-3 border border-[#0D3B2E]/25 bg-[#F4F8F6] hover:bg-[#EBF2EE] hover:border-[#0D3B2E] text-[#0D3B2E] text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>تنزيل حزمة ملفات SQL والربط (Basmat_Athar_SQL_Files.zip)</span>
            </a>
            {!isSupabaseConfigured && (
              <p className="text-[11px] text-[#556B63] leading-relaxed">
                لا توجد حسابات افتراضية أو كلمات مرور مسبقة؛ يمكنك إنشاء حسابك الخاص
                أو استكمال ربط Supabase لإدارة الفريق مركزياً.
              </p>
            )}
          </div>
        </div>

        {/* Visual Editorial Column */}
        <div className="lg:col-span-6 relative bg-[#0D3B2E] min-h-[340px] lg:min-h-[600px] flex flex-col justify-end overflow-hidden">
          {!heroImageError ? (
            <img
              src="/src/assets/images/hero_basmat_athar_1797411357100.jpg"
              alt="بصمة أثر — درجات ذهبية صاعدة على خلفية خضراء داكنة"
              referrerPolicy="no-referrer"
              onError={() => setHeroImageError(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-[#07221A] via-[#0D3B2E] to-[#1A6550]" />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-[#07221A]/95 via-[#07221A]/45 to-transparent" />

          <div className="relative z-10 p-8 sm:p-10 text-white space-y-5">
            <p className="text-xs font-medium text-[#D8B460] tracking-wide">
              {appSettings.teamName} · بقيادة {appSettings.teamLeaderName} ·{' '}
              {appSettings.countryName}
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold leading-snug text-white">
              كل يوم خطوة.. وكل خطوة تصنع أثراً.
            </h2>
            <p className="text-sm text-[#D7E4DF] leading-relaxed max-w-md">
              نظام عملي يجمع توحيد المهام اليومية، قياس الإنجازات، الشارات التحفيزية،
              والتقارير الدورية مع عزل كامل لبيانات كل عضو وكل مجموعة.
            </p>

            <div className="pt-4 border-t border-white/15 grid grid-cols-3 gap-4 text-xs text-[#E7F0EC]">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#D8B460] shrink-0 mt-0.5" />
                <span>صلاحيات محمية بـ RLS في قاعدة البيانات</span>
              </div>
              <div className="flex items-start gap-2">
                <Users className="w-4 h-4 text-[#D8B460] shrink-0 mt-0.5" />
                <span>تحويل الأعضاء الملتزمين إلى قادة</span>
              </div>
              <div className="flex items-start gap-2">
                <Lock className="w-4 h-4 text-[#D8B460] shrink-0 mt-0.5" />
                <span>تشغيل مجاني بالكامل دون رسوم</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
