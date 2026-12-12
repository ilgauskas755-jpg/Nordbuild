import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  MonitorSmartphone,
  Moon,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {COMPANY_INFO} from '../data/seedData';
import type {UserRole} from '../types/accounting';
import {
  forgotPasswordCloudflare,
  loginCloudflare,
  verifyTotpCloudflare,
} from '../utils/cloudflareApi';
import {resetMobileViewportZoom} from '../utils/mobileViewport';
import {
  authenticateWithPasskey,
  fetchPasskeyStatus,
  getCachedPasskeyStatus,
  type PasskeyStatus,
} from '../utils/passkeyAuth';

interface AuthScreenProps {
  initialShowIntro: boolean;
  darkMode: boolean;
  hasCloudflareAuth: boolean;
  onToggleTheme: () => void;
  onCloudflareAuthenticated: () => Promise<void>;
  onLocalLogin: (email: string, role: UserRole) => void;
}

type AuthMode = 'login' | 'totp' | 'recover';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialShowIntro,
  darkMode,
  hasCloudflareAuth,
  onToggleTheme,
  onCloudflareAuthenticated,
  onLocalLogin,
}) => {
  const [showIntro, setShowIntro] = useState<boolean>(initialShowIntro);
  const [showLoginHelp, setShowLoginHelp] = useState<boolean>(false);
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [totpCode, setTotpCode] = useState<string>('');
  const [totpChallenge, setTotpChallenge] = useState<string>('');
  const [recoverEmail, setRecoverEmail] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [passkeyBusy, setPasskeyBusy] = useState<boolean>(false);
  const [passkeyStatus, setPasskeyStatus] = useState<PasskeyStatus | null>(() =>
    getCachedPasskeyStatus()
  );
  const [passkeyLoaded, setPasskeyLoaded] = useState<boolean>(
    () => getCachedPasskeyStatus() !== null
  );
  const [forcePasswordForm, setForcePasswordForm] = useState<boolean>(false);
  const [emailFocused, setEmailFocused] = useState<boolean>(false);
  const [passwordFocused, setPasswordFocused] = useState<boolean>(false);
  const [recoverFocused, setRecoverFocused] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [infoMsg, setInfoMsg] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    fetchPasskeyStatus()
      .then((status) => {
        if (!cancelled) {
          setPasskeyStatus(status);
          if (status.registered && status.passwordHidden) {
            setForcePasswordForm(false);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPasskeyLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hasCloudflareAuth]);

  useEffect(() => {
    resetMobileViewportZoom({scrollToTop: true});
  }, [showIntro, mode]);

  useEffect(() => {
    if (!showIntro) return;
    const timer = window.setTimeout(() => {
      setShowIntro(false);
    }, 1100);
    return () => window.clearTimeout(timer);
  }, [showIntro]);

  const resolveLocalRole = (targetEmail: string): UserRole => {
    const clean = targetEmail.trim().toLowerCase();
    return clean === COMPANY_INFO.adminEmail.toLowerCase() ? 'admin' : 'viewer';
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Įveskite galiojantį el. pašto adresą.');
      return;
    }
    if (!password || password.length < 4) {
      setErrorMsg('Įveskite slaptažodį (bent 4 simbolius).');
      return;
    }

    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      const result = await loginCloudflare(cleanEmail, password);
      if (result.status === 'totp_required') {
        setTotpChallenge(result.challenge);
        setMode('totp');
        return;
      }
      if (result.status === 'ok') {
        await onCloudflareAuthenticated();
        return;
      }
      const host = window.location.hostname;
      const isPreviewHost =
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host.endsWith('.run.app');
      if (!isPreviewHost) {
        setErrorMsg(
          'Nepavyko prisijungti prie duomenų bazės serverio. Patikrinkite Cloudflare Pages _worker.js ir D1 duomenų bazės (DB) nustatymus.'
        );
        return;
      }
      // Standalone / preview mode without Cloudflare Auth Worker
      onLocalLogin(cleanEmail, resolveLocalRole(cleanEmail));
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Prisijungti nepavyko. Patikrinkite duomenis.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleTotpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !totpChallenge) return;
    const code = totpCode.trim();
    if (!code) {
      setErrorMsg('Įveskite patvirtinimo kodą.');
      return;
    }
    setErrorMsg('');
    setBusy(true);
    try {
      await verifyTotpCloudflare(totpChallenge, code);
      await onCloudflareAuthenticated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Neteisingas arba pasibaigęs kodas.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const clean = recoverEmail.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setErrorMsg('Įveskite el. pašto adresą.');
      return;
    }
    setErrorMsg('');
    setInfoMsg('');
    setBusy(true);
    try {
      const res = await forgotPasswordCloudflare(clean);
      setInfoMsg(res.message);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Nepavyko išsiųsti slaptažodžio atkūrimo nuorodos.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-slate-50 text-slate-900 dark:bg-[#070D17] dark:text-slate-100">
      {showIntro ? (
        <section
          key="intro"
          role="status"
          aria-label="Sveiki atvykę į NORDBUILD apskaitą"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#070D17] px-6 text-center text-white"
        >
          {/* Architectural Blueprint Hairlines */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-35"
            style={{
              backgroundImage:
                'linear-gradient(90deg, transparent calc(50% - 0.5px), rgba(197, 162, 103, 0.14) 50%, transparent calc(50% + 0.5px)), linear-gradient(0deg, transparent calc(50% - 0.5px), rgba(15, 118, 110, 0.12) 50%, transparent calc(50% + 0.5px))',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute h-[420px] w-[420px] rounded-full bg-teal-600/10 blur-3xl"
          />

          <div className="nb-intro-card relative z-10 flex w-full max-w-sm flex-col items-center">
            <div className="mb-6 overflow-hidden rounded-2xl border border-white/10 bg-[#0B1422] p-2 shadow-2xl">
              <img
                src="/assets/aistudio/logo_69f86500_69f86500.jpg"
                alt="NORDBUILD logotipas"
                decoding="async"
                className="h-36 w-56 rounded-xl object-cover"
              />
            </div>

            <div className="nb-intro-line mb-5 h-px w-20 bg-gradient-to-r from-transparent via-[#C5A267] to-transparent" />

            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Sveiki atvykę!
            </h1>

            {/* Progress hairline */}
            <div className="mt-8 h-0.5 w-44 overflow-hidden rounded-full bg-white/10">
              <div className="nb-intro-progress h-full w-full bg-gradient-to-r from-teal-500 to-[#C5A267]" />
            </div>

            <button
              type="button"
              onClick={() => setShowIntro(false)}
              className="mt-6 inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
            >
              <span>Praleisti įvadą</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      ) : (
        <main
          key="login"
          className="nb-fade-up relative flex min-h-[100dvh] flex-col items-center justify-center px-4 pt-[calc(2rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))] sm:px-6"
        >
            {/* Top-right Controls */}
            <div className="fixed top-[calc(1rem+env(safe-area-inset-top))] right-4 z-20 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowLoginHelp(true)}
                aria-label="Informacija kaip prisijungti"
                title="Kaip prisijungti"
                className="inline-flex h-[38px] w-[38px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white/90 text-xs font-medium text-slate-700 backdrop-blur-xs transition-colors hover:bg-white hover:text-slate-900 sm:w-auto sm:px-3 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-200 dark:hover:text-white"
              >
                <HelpCircle className="h-4 w-4 text-teal-700 sm:h-3.5 sm:w-3.5 dark:text-teal-400" aria-hidden="true" />
                <span className="hidden sm:inline">Kaip prisijungti</span>
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={
                  darkMode
                    ? 'Perjungti į šviesią temą'
                    : 'Perjungti į tamsią temą'
                }
                className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg border border-slate-200 bg-white/90 text-slate-600 backdrop-blur-xs transition-colors hover:bg-white hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/90 dark:text-slate-300 dark:hover:text-white"
              >
                {darkMode ? (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Split Architectural Authentication Card */}
            <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/5 dark:border-slate-800 dark:bg-slate-900 dark:shadow-black/40 lg:grid-cols-12">
              {/* Left Brand Column */}
              <aside className="flex flex-col justify-between bg-[#0A192B] p-6 text-white sm:p-8 lg:col-span-5">
                <div>
                  <div className="flex items-center gap-3">
                    <img
                      src="/assets/aistudio/logo_69f86500_69f86500.jpg"
                      alt="NORDBUILD"
                      decoding="async"
                      className="h-11 w-11 rounded-lg border border-white/15 object-cover"
                    />
                    <div>
                      <div className="font-display text-base font-bold tracking-tight text-white">
                        NORDBUILD
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">
                        {COMPANY_INFO.name}
                      </div>
                    </div>
                  </div>

                  <h1 className="mt-3 font-display text-xl font-bold tracking-tight text-white sm:text-2xl">
                    Finansų ir dokumentų valdymo sistema
                  </h1>
                </div>

                <ul className="mt-8 hidden space-y-3 border-t border-white/10 pt-6 text-xs text-slate-300 lg:block">
                  <li className="flex items-center gap-2.5">
                    <ShieldCheck
                      className="h-4 w-4 shrink-0 text-teal-400"
                      aria-hidden="true"
                    />
                    <span>Šifruota prieiga ir dokumentų seifas</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <FileSpreadsheet
                      className="h-4 w-4 shrink-0 text-teal-400"
                      aria-hidden="true"
                    />
                    <span>NBP sąskaitų ir ADA darbų aktų apskaita</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <MonitorSmartphone
                      className="h-4 w-4 shrink-0 text-teal-400"
                      aria-hidden="true"
                    />
                    <span>Pritaikyta žiniatinkliui ir darbalaukio PWA</span>
                  </li>
                </ul>
              </aside>

              {/* Right Auth Form Column */}
              <section className="flex flex-col justify-center p-6 sm:p-9 lg:col-span-7">
                {mode === 'login' && (() => {
                  const passwordLoginHidden = Boolean(
                    passkeyStatus?.registered &&
                      passkeyStatus?.deviceHasPasskey &&
                      passkeyStatus?.passwordHidden &&
                      !forcePasswordForm
                  );
                  const waitingStatus = hasCloudflareAuth && !passkeyLoaded;

                  return (
                  <div>
                    <div className="mb-6">
                      <span className="font-mono text-[11px] font-semibold tracking-wider text-teal-700 uppercase dark:text-teal-400">
                        Saugus prisijungimas
                      </span>
                      <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                        Prisijungti prie paskyros
                      </h2>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {passwordLoginHidden
                          ? 'Slaptažodžio įvedimas paslėptas — prisijunkite su Face ID / Passkey (vadovas arba darbuotojas) arba pasirinkite prisijungimą el. paštu.'
                          : 'Įveskite savo darbo el. paštą ir slaptažodį arba prisijunkite su Face ID / Passkey.'}
                      </p>
                    </div>

                    {waitingStatus ? (
                      <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        Tikrinami prisijungimo būdai…
                      </div>
                    ) : !passwordLoginHidden ? (
                    <form onSubmit={handleLoginSubmit} className="space-y-4">
                      <div>
                        <label
                          htmlFor="auth-email"
                          className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          El. paštas
                        </label>
                        <div className="relative">
                          <Mail
                            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-email"
                            type="email"
                            name="username"
                            autoComplete="username"
                            autoCapitalize="none"
                            spellCheck={false}
                            required
                            value={email}
                            onFocus={() => setEmailFocused(true)}
                            onBlur={() => setEmailFocused(false)}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder={emailFocused ? '' : 'Įveskite el. paštą'}
                            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3.5 pl-10 text-base text-slate-900 transition-colors focus:border-teal-700 focus:bg-white focus:placeholder-transparent focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-teal-500 dark:focus:bg-slate-800"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <label
                            htmlFor="auth-password"
                            className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                          >
                            Slaptažodis
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setErrorMsg('');
                              setInfoMsg('');
                              setRecoverEmail(email);
                              setMode('recover');
                            }}
                            className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400"
                          >
                            Pamiršote slaptažodį?
                          </button>
                        </div>
                        <div className="relative">
                          <Lock
                            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            name="password"
                            autoComplete="current-password"
                            required
                            value={password}
                            onFocus={() => setPasswordFocused(true)}
                            onBlur={() => setPasswordFocused(false)}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={passwordFocused ? '' : 'Įveskite slaptažodį'}
                            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-11 pl-10 text-base text-slate-900 transition-colors focus:border-teal-700 focus:bg-white focus:placeholder-transparent focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-teal-500 dark:focus:bg-slate-800"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={
                              showPassword
                                ? 'Slėpti slaptažodį'
                                : 'Rodyti slaptažodį'
                            }
                            className="absolute top-1/2 right-2.5 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Eye className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {errorMsg && (
                        <p
                          role="alert"
                          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                        >
                          {errorMsg}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0A192B] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#132C4A] disabled:opacity-60 dark:bg-teal-700 dark:hover:bg-teal-800"
                      >
                        <span>{busy ? 'Jungiamasi…' : 'Prisijungti'}</span>
                        {!busy && (
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </form>
                    ) : (
                      errorMsg && (
                        <p
                          role="alert"
                          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                        >
                          {errorMsg}
                        </p>
                      )
                    )}

                    <div
                      className={
                        passwordLoginHidden
                          ? 'space-y-2.5'
                          : 'mt-5 space-y-2 border-t border-slate-100 pt-4 dark:border-slate-800'
                      }
                    >
                      <button
                        type="button"
                        disabled={busy || passkeyBusy}
                        onClick={async () => {
                          if (busy || passkeyBusy) return;
                          setPasskeyBusy(true);
                          setErrorMsg('');
                          setInfoMsg('');
                          try {
                            const result = await authenticateWithPasskey();
                            if (result.mode === 'cloudflare') {
                              await onCloudflareAuthenticated();
                            } else {
                              const host = window.location.hostname;
                              const isPreviewHost =
                                host === 'localhost' ||
                                host === '127.0.0.1' ||
                                host.endsWith('.run.app');
                              if (!isPreviewHost) {
                                setErrorMsg(
                                  'Nepavyko prisijungti prie duomenų bazės serverio. Patikrinkite Cloudflare Pages _worker.js ir D1 duomenų bazės (DB) nustatymus.'
                                );
                                return;
                              }
                              onLocalLogin(result.email, result.role);
                            }
                          } catch (err) {
                            setErrorMsg(
                              err instanceof Error
                                ? err.message
                                : 'Face ID / Passkey patikra nepavyko. Prieiga nesuteikta.'
                            );
                          } finally {
                            setPasskeyBusy(false);
                          }
                        }}
                        className={
                          passwordLoginHidden
                            ? 'inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#0A192B] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#132C4A] disabled:opacity-60 dark:bg-teal-700 dark:hover:bg-teal-800'
                            : 'inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-teal-700/40 bg-teal-50 px-4 text-xs font-semibold text-teal-900 transition-colors hover:bg-teal-100 disabled:opacity-60 dark:border-teal-600/50 dark:bg-teal-950/40 dark:text-teal-200 dark:hover:bg-teal-900/50'
                        }
                      >
                        <ShieldCheck
                          className={
                            passwordLoginHidden
                              ? 'h-4 w-4 text-teal-400 dark:text-white'
                              : 'h-4 w-4 text-teal-700 dark:text-teal-400'
                          }
                          aria-hidden="true"
                        />
                        <span>
                          {passkeyBusy
                            ? 'Tikrinama su Face ID / Passkey…'
                            : 'Prisijungti su Face ID / Passkey'}
                        </span>
                      </button>

                      {passwordLoginHidden && (
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg('');
                            setForcePasswordForm(true);
                          }}
                          className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-slate-400 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-500 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-400 dark:hover:text-white"
                        >
                          Prisijungti el. paštu ir slaptažodžiu
                        </button>
                      )}

                      {!passwordLoginHidden &&
                        passkeyStatus?.registered &&
                        passkeyStatus?.deviceHasPasskey &&
                        passkeyStatus?.passwordHidden && (
                          <button
                            type="button"
                            onClick={() => {
                              setErrorMsg('');
                              setForcePasswordForm(false);
                            }}
                            className="inline-flex min-h-[36px] w-full items-center justify-center rounded-xl text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                          >
                            Slėpti slaptažodžio lauką
                          </button>
                        )}

                      {passkeyStatus &&
                        (!passkeyStatus.registered ||
                          !passkeyStatus.deviceHasPasskey) && (
                          <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
                            {!passkeyStatus.registered
                              ? 'Face ID / Passkey raktas šioje svetainėje dar nesukurtas. Prisijungę jį galėsite sukurti savo kabinete.'
                              : 'Šiame įrenginyje Face ID / Passkey raktas dar nesukurtas — prisijunkite el. paštu ir slaptažodžiu arba naudokite sinchronizuotą raktą.'}
                          </p>
                        )}

                    </div>
                  </div>
                  );
                })()}

                {mode === 'totp' && (
                  <div>
                    <div className="mb-6">
                      <span className="font-mono text-[11px] font-semibold tracking-wider text-teal-700 uppercase dark:text-teal-400">
                        Dviejų veiksnių patikra
                      </span>
                      <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                        Google Authenticator kodas
                      </h2>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Įveskite 6 skaitmenų kodą iš autentifikatoriaus programėlės
                        arba atsarginį atkūrimo kodą.
                      </p>
                    </div>

                    <form onSubmit={handleTotpSubmit} className="space-y-4">
                      <div>
                        <label
                          htmlFor="auth-totp"
                          className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          Patvirtinimo kodas
                        </label>
                        <div className="relative">
                          <KeyRound
                            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-totp"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            required
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value)}
                            placeholder="000000"
                            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3.5 pl-10 font-mono text-base tracking-widest text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-teal-500"
                          />
                        </div>
                      </div>

                      {errorMsg && (
                        <p
                          role="alert"
                          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                        >
                          {errorMsg}
                        </p>
                      )}

                      <div className="flex flex-col gap-2">
                        <button
                          type="submit"
                          disabled={busy}
                          className="min-h-[44px] w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
                        >
                          {busy ? 'Tikrinama…' : 'Patvirtinti'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg('');
                            setTotpChallenge('');
                            setTotpCode('');
                            setMode('login');
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Atgal į prisijungimą
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                {mode === 'recover' && (
                  <div>
                    <div className="mb-6">
                      <span className="font-mono text-[11px] font-semibold tracking-wider text-teal-700 uppercase dark:text-teal-400">
                        Prieigos atkūrimas
                      </span>
                      <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                        Atkurti slaptažodį
                      </h2>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Įveskite savo el. paštą — atsiųsime nuorodą naujam
                        slaptažodžiui susikurti.
                      </p>
                    </div>

                    <form onSubmit={handleRecoverSubmit} className="space-y-4">
                      <div>
                        <label
                          htmlFor="recover-email"
                          className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
                        >
                          El. paštas
                        </label>
                        <div className="relative">
                          <Mail
                            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
                            aria-hidden="true"
                          />
                          <input
                            id="recover-email"
                            type="email"
                            autoComplete="email"
                            required
                            value={recoverEmail}
                            onFocus={() => setRecoverFocused(true)}
                            onBlur={() => setRecoverFocused(false)}
                            onChange={(e) => setRecoverEmail(e.target.value)}
                            placeholder={recoverFocused ? '' : 'Įveskite el. paštą'}
                            className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pr-3.5 pl-10 text-base text-slate-900 focus:border-teal-700 focus:bg-white focus:placeholder-transparent focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-teal-500"
                          />
                        </div>
                      </div>

                      {errorMsg && (
                        <p
                          role="alert"
                          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
                        >
                          {errorMsg}
                        </p>
                      )}

                      {infoMsg && (
                        <div
                          role="status"
                          className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{infoMsg}</span>
                        </div>
                      )}

                      <div className="flex flex-col gap-2">
                        <button
                          type="submit"
                          disabled={busy}
                          className="min-h-[44px] w-full rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
                        >
                          {busy ? 'Siunčiama…' : 'Siųsti atkūrimo nuorodą'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg('');
                            setInfoMsg('');
                            setMode('login');
                          }}
                          className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          Grįžti į prisijungimą
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </section>
            </div>

            {showLoginHelp && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="login-help-title"
                className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
                onClick={(e) => {
                  if (e.target === e.currentTarget) setShowLoginHelp(false);
                }}
              >
                <div className="nb-fade-up w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
                    <div>
                      <span className="font-mono text-[11px] font-semibold tracking-wider text-teal-700 uppercase dark:text-teal-400">
                        Prisijungimo informacija
                      </span>
                      <h2
                        id="login-help-title"
                        className="mt-0.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white"
                      >
                        Kaip prisijungti prie sistemos
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowLoginHelp(false)}
                      aria-label="Uždaryti informaciją"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <ol className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    <li className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        1. El. paštu ir slaptažodžiu
                      </div>
                      <p className="mt-1">
                        Įveskite savo registruotą darbo el. pašto adresą ir
                        slaptažodį. Jei slaptažodį pamiršote, paspauskite
                        „Pamiršote slaptažodį?“.
                      </p>
                    </li>
                    <li className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        2. Face ID / Passkey (biometrinis prisijungimas)
                      </div>
                      <p className="mt-1">
                        Jei šiame įrenginyje jau sukūrėte Face ID arba Passkey
                        raktą (Kabinete), galite prisijungti vienu paspaudimu.
                        Naujame įrenginyje pirmą kartą prisijunkite el. paštu ir
                        slaptažodžiu.
                      </p>
                    </li>
                    <li className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        3. Kyla klausimų arba neturite prieigos?
                      </div>
                      <p className="mt-1">
                        Jei neturite paskyros arba kyla prisijungimo nesklandumų,
                        paspauskite žemiau esantį mygtuką ir parašykite
                        sistemos administratoriui.
                      </p>
                    </li>
                  </ol>

                  <div className="mt-5 flex flex-col gap-2">
                    <a
                      href={`mailto:${COMPANY_INFO.adminEmail}?subject=${encodeURIComponent(
                        'NORDBUILD apskaita – klausimas dėl prisijungimo'
                      )}`}
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#0A192B] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#132C4A] dark:bg-teal-700 dark:hover:bg-teal-800"
                    >
                      <Mail className="h-4 w-4" aria-hidden="true" />
                      <span>Siųsti klausimą administratoriui</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => setShowLoginHelp(false)}
                      className="inline-flex min-h-[38px] w-full items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Uždaryti
                    </button>
                  </div>
                </div>
              </div>
            )}
        </main>
      )}
    </div>
  );
};
