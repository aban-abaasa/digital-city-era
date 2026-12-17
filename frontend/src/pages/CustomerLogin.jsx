import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import { 
  FiUser, 
  FiLock, 
  FiEye, 
  FiEyeOff, 
  FiMail, 
  FiPhone,
  FiShoppingBag,
  FiStar,
  FiTruck,
  FiShield,
  FiHeart,
  FiMoon,
  FiSun
} from 'react-icons/fi';
import { SiGoogle } from 'react-icons/si';
import { useAuth } from '../contexts/AuthContext';
import { checkSupabaseAuthAvailability, supabase } from '../services/supabase';
import { signInWithIcanera } from '../services/icaneraSignIn';
import { useTheme } from '../contexts/ThemeContext';
import '../styles/supermartkera-auth.css';
import CanweFields from '../components/security/CanweFields';
import { checkCanweFields } from '../utils/canweGuard';

const themeStyles = {
  dark: {
    shell: 'bg-[#0b1a13] text-[#f3ead4]',
    leftPanel: 'bg-[#10241a] border-r-[3px] border-double border-[#c9a24a]/40',
    rightCard: 'bg-[#10241a] border-[#c9a24a]/40 text-[#f8f0dc]',
    cardBg: 'bg-[#10241a]',
    heading: 'text-[#f8f0dc]',
    label: 'text-[#e3c474]',
    muted: 'text-[#d9cfb4]/75',
    helper: 'text-[#efe5cb]/80',
    input: 'border-[#c9a24a]/40 bg-[#0b1a13] text-[#f8f0dc] placeholder:text-[#8f8566]',
    button: 'bg-[#c9a24a] text-[#0b1a13] hover:bg-[#d8b45f]',
    altButton: 'border-[#c9a24a]/60 bg-[#0b1a13] text-[#f3ead4] hover:bg-[#c9a24a]/15',
    toggleWrap: 'border-[#c9a24a]/40',
    toggleOn: 'bg-[#c9a24a] text-[#0b1a13]',
    toggleOff: 'text-[#d9cfb4]/80 hover:bg-[#c9a24a]/15',
    themeButton: 'border-[#c9a24a]/45 bg-transparent text-[#f3ead4] hover:bg-[#c9a24a]/15',
    themeBorder: 'border-[#c9a24a]/25'
  },
  light: {
    shell: 'bg-[#f6f1e4] text-[#1f1a12]',
    leftPanel: 'bg-[#14532d] border-r-[3px] border-double border-[#1f1a12]/50',
    rightCard: 'bg-[#fffdf6] border-[#1f1a12]/60 text-[#1f1a12]',
    cardBg: 'bg-[#fffdf6]',
    heading: 'text-[#1f1a12]',
    label: 'text-[#4a4132]',
    muted: 'text-[#6b5f49]',
    helper: 'text-[#4a4132]',
    input: 'border-[#1f1a12]/40 bg-[#fffdf6] text-[#1f1a12] placeholder:text-[#9a8f77]',
    button: 'bg-[#14532d] text-[#f6f1e4] hover:bg-[#166534]',
    altButton: 'border-[#1f1a12]/60 bg-[#fffdf6] text-[#1f1a12] hover:bg-[#1f1a12] hover:text-[#f6f1e4]',
    toggleWrap: 'border-[#1f1a12]/40',
    toggleOn: 'bg-[#14532d] text-[#f6f1e4]',
    toggleOff: 'text-[#4a4132] hover:bg-[#1f1a12]/10',
    themeButton: 'border-[#1f1a12]/60 bg-transparent text-[#1f1a12] hover:bg-[#1f1a12] hover:text-[#f6f1e4]',
    themeBorder: 'border-[#1f1a12]/25'
  }
};

// A page that asks someone to sign in can bring them straight back to it: /login?redirect=/mobile-pay/IMC-...
// (a customer at home paying a store's request from their wallet). Only a plain path on this site is honoured -
// never another address.
const requestedRedirect = () => {
  const value = new URLSearchParams(window.location.search).get('redirect');
  return value && /^\/(?![/\\])/.test(value) ? value : null;
};

const CustomerLogin = () => {
  const navigate = useNavigate();
  const safeRedirect = requestedRedirect();
  const { login, user, loading: authLoading } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const palette = themeStyles[theme];
  const [loginData, setLoginData] = useState({
    email: '',
    phone: '',
    password: ''
  });
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loginMethod, setLoginMethod] = useState('email'); // 'email' or 'phone'
  const [showRegistrationInfo, setShowRegistrationInfo] = useState(false);
  const [showIcaneraLogin, setShowIcaneraLogin] = useState(false);
  const [icaneraEmail, setIcaneraEmail] = useState('');
  const [icaneraPassword, setIcaneraPassword] = useState('');
  const [icaneraCode, setIcaneraCode] = useState('');
  const [icaneraStep, setIcaneraStep] = useState(null);
  const [icaneraLoading, setIcaneraLoading] = useState(false);
  const [icaneraError, setIcaneraError] = useState('');

  // Checks dev_operators (is_dev_operator()) before the normal role routing
  // below — role is unrelated to dev-panel access (see DevPanel.jsx), so a
  // dev operator with role='customer' would otherwise land on
  // /customer-dashboard with no way to discover /dev-panel exists.
  // Race against a timeout, not just try/catch: a REJECTED rpc() call is
  // caught below, but a HUNG one (e.g. a slow/recursive RLS check) is a
  // pending promise forever, not a rejection — without the timeout this
  // would never fall through to the normal role routing at all.
  const getSignedInRoute = async (signedInUser) => {
    try {
      const isDevCheck = supabase.rpc('is_dev_operator');
      const timeout = new Promise((resolve) => setTimeout(() => resolve({ data: false }), 3000));
      const { data: isDev } = await Promise.race([isDevCheck, timeout]);
      if (isDev) return '/dev-panel';
    } catch {
      // RPC missing/failed — fall through to normal role routing
    }

    const role = signedInUser?.role?.toLowerCase?.() || signedInUser?.role || 'guest';

    if (role === 'admin') return '/admin-portal';
    if (role === 'manager') return '/manager-portal';
    if (role === 'supplier') return '/supplier-portal';
    if (role === 'employee' || role === 'cashier') return '/cashier-portal';

    return '/customer-dashboard';
  };

  // `user` here comes from AuthContext, which trusts a localStorage cache
  // (mockData.jsx) that can go stale and disagree with the real Supabase
  // session — see RoleProtectedRoute.jsx's circuit-breaker comment. If we
  // navigate away based on a stale `user` with no real session behind it,
  // whatever protected route we land on bounces straight back to /login,
  // which remounts this component and does it again — forever (this is
  // what caused the "blinking nonstop" bug). Verifying a real session
  // exists first stops the loop at its source instead of just guarding
  // against firing navigate() twice within one mount.
  const hasCheckedRef = useRef(false);
  useEffect(() => {
    if (authLoading || !user || hasCheckedRef.current) return;
    hasCheckedRef.current = true;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) return;
      navigate(safeRedirect || await getSignedInRoute(user), { replace: true });
    })();
  }, [authLoading, navigate, safeRedirect, user]);

  useEffect(() => {
    const handleOAuthCallback = async () => {
      const hasOAuthCallback = window.location.hash.includes('access_token=');

      if (!hasOAuthCallback) {
        return;
      }

      try {
        setIsLoading(true);

        const { data, error } = await supabase.auth.getSession();

        if (error) {
          throw error;
        }

        let session = data?.session;

        if (!session) {
          const hashParams = new URLSearchParams(window.location.hash.substring(1));
          const accessToken = hashParams.get('access_token');
          const refreshToken = hashParams.get('refresh_token');

          if (accessToken && refreshToken) {
            const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
              access_token: accessToken,
              refresh_token: refreshToken
            });

            if (sessionError) {
              throw sessionError;
            }

            session = sessionData?.session;
          }
        }

        if (session?.user) {
          window.history.replaceState(null, '', window.location.pathname);

          const displayName = session.user.user_metadata?.full_name || session.user.email || 'guest';
          const signedInUser = await login(session.user.email || 'guest');
          toast.success(`Welcome, ${displayName}.`);
          navigate(safeRedirect || await getSignedInRoute(signedInUser), { replace: true });
          return;
        }

        setIsLoading(false);
      } catch (error) {
        console.error('Google callback error:', error);
        toast.error('Google sign-in could not be completed.');
        setIsLoading(false);
      }
    };

    handleOAuthCallback();
  }, [login, navigate, safeRedirect]);

  const handleInputChange = (e) => {
    setLoginData({
      ...loginData,
      [e.target.name]: e.target.value
    });
  };

  const handleGoogleSignIn = async () => {
    try {
      setIsLoading(true);
      const authHealth = await checkSupabaseAuthAvailability();
      if (!authHealth.available) {
        toast.error('Google sign-in is temporarily unavailable. Supabase Auth is not responding; please try again shortly.');
        setIsLoading(false);
        return;
      }
      const redirectTo = `${window.location.origin}/auth/callback${safeRedirect ? `?redirect=${encodeURIComponent(safeRedirect)}` : ''}`;

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          queryParams: {
            prompt: 'select_account'
          }
        }
      });

      if (error) {
        throw error;
      }
    } catch (error) {
      console.error('Google sign-in error:', error);
      toast.error('Unable to connect with Google right now.');
      setIsLoading(false);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();

    if (checkCanweFields(e.target, 'customer-login')) {
      setIsLoading(true);
      setTimeout(() => {
        setIsLoading(false);
        toast.error('Invalid email/phone or password.', { position: 'top-right', autoClose: 5000 });
      }, 900 + Math.random() * 400);
      return;
    }

    setIsLoading(true);

    try {
      const loginIdentifier = loginMethod === 'email' ? loginData.email : loginData.phone;

      if (!loginIdentifier) {
        toast.info('Enter your email or phone number to sign in.', {
          position: "top-right",
          autoClose: 5000
        });
        setIsLoading(false);
        return;
      }

      if (!loginData.password) {
        toast.info('Enter your password to sign in.', {
          position: "top-right",
          autoClose: 5000
        });
        setIsLoading(false);
        return;
      }

      // This never actually verified the password before — it went
      // straight to login(loginIdentifier), which only reuses whatever
      // Supabase session already happens to exist (or silently falls back
      // to fake mock data if none does — see mockData.jsx's login()).
      // Typing a password did nothing; only a pre-existing session (e.g.
      // from signup or Google) let sign-in "work" at all.
      const { error: signInError } = await supabase.auth.signInWithPassword(
        loginMethod === 'email'
          ? { email: loginIdentifier, password: loginData.password }
          : { phone: loginIdentifier, password: loginData.password }
      );
      if (signInError) throw signInError;

      const signedInUser = await login(loginIdentifier);

      toast.success('🎉 Welcome back!', {
        position: "top-right",
        autoClose: 2000
      });

      navigate(safeRedirect || await getSignedInRoute(signedInUser), { replace: true });

    } catch (error) {
      console.error('Login error:', error);
      toast.error(error.message || 'Could not sign in. Check your email and password.', {
        position: "top-center",
        autoClose: 5000
      });
    } finally {
      setIsLoading(false);
    }
  };

  const resetIcaneraLogin = () => {
    if (icaneraStep?.status === 'mfa_required') icaneraStep.cancel();
    setIcaneraStep(null);
    setIcaneraPassword('');
    setIcaneraCode('');
    setIcaneraError('');
  };

  // Sign in with ICANera credentials (email + password of the shared ICANera
  // account, plus its authenticator-app code when two-step is on) — see
  // services/icaneraSignIn.js. mockData.jsx's login() auto-creates the
  // `users` row (role 'customer') on first use.
  const handleIcaneraLogin = async (e) => {
    e.preventDefault();
    setIcaneraError('');

    if (checkCanweFields(e.currentTarget, 'customer-login-icanera')) {
      setIcaneraLoading(true);
      setTimeout(() => {
        setIcaneraLoading(false);
        setIcaneraError('Invalid ICANera email or password.');
      }, 900 + Math.random() * 400);
      return;
    }

    setIcaneraLoading(true);
    try {
      let enteredEmail = icaneraEmail.trim().toLowerCase();

      if (icaneraStep?.status === 'mfa_required') {
        const digits = icaneraCode.replace(/\D/g, '');
        if (digits.length !== 6) {
          setIcaneraError('Enter the 6-digit code from your authenticator app');
          return;
        }
        await icaneraStep.verify(digits);
      } else {
        if (!enteredEmail || !icaneraPassword) {
          setIcaneraError('Enter your ICANera email and password');
          return;
        }

        const result = await signInWithIcanera(enteredEmail, icaneraPassword);
        if (result.status === 'mfa_required') {
          setIcaneraStep(result);
          setIcaneraPassword('');
          return;
        }
      }

      const signedInUser = await login(enteredEmail);
      toast.success('🎉 Welcome back!', { position: 'top-right', autoClose: 2000 });
      navigate(safeRedirect || await getSignedInRoute(signedInUser), { replace: true });
    } catch (error) {
      console.error('ICANera login error:', error);
      const message = String(error?.message || '');
      if (icaneraStep?.status === 'mfa_required') {
        setIcaneraCode('');
        setIcaneraError(
          /rate|too many|limit/i.test(message)
            ? 'Too many attempts. Wait a minute and try again.'
            : 'That code is not right, or it has expired. Check the latest code in your authenticator app.'
        );
      } else {
        setIcaneraError(
          /invalid login credentials/i.test(message)
            ? 'Invalid ICANera email or password.'
            : message || 'ICANera sign-in failed'
        );
      }
    } finally {
      setIcaneraLoading(false);
    }
  };

  const features = [
    {
      icon: FiShoppingBag,
      title: 'Fast access',
      description: 'Jump straight into the space that fits your role'
    },
    {
      icon: FiStar,
      title: 'Smart updates',
      description: 'See useful actions and notifications right away'
    },
    {
      icon: FiTruck,
      title: 'Connected flow',
      description: 'Keep shopping, stock, and operations in sync'
    },
    {
      icon: FiShield,
      title: 'Secure access',
      description: 'Your sign-in stays safe and simple'
    }
  ];

  return (
    <div className={`sk-auth-page ${theme === 'dark' ? 'sk-auth-dark' : 'sk-auth-light'} min-h-screen flex ${palette.shell}`}>
      <style dangerouslySetInnerHTML={{
        __html: `
          @keyframes fadeInUp {
            from {
              opacity: 0;
              transform: translateY(30px);
            }
            to {
              opacity: 1;
              transform: translateY(0);
            }
          }
          @keyframes slideInFromLeft {
            from {
              opacity: 0;
              transform: translateX(-50px);
            }
            to {
              opacity: 1;
              transform: translateX(0);
            }
          }
          @keyframes slideInFromRight {
            from {
              opacity: 0;
              transform: translateX(50px);
            }
            to {
              opacity: 1;
              transform: translateX(0);
            }
          }
          @keyframes float {
            0%, 100% {
              transform: translateY(0px);
            }
            50% {
              transform: translateY(-10px);
            }
          }
          @keyframes pulse {
            0%, 100% {
              transform: scale(1);
            }
            50% {
              transform: scale(1.05);
            }
          }
          @keyframes bounce {
            0%, 20%, 53%, 80%, 100% {
              transform: translate3d(0,0,0);
            }
            40%, 43% {
              transform: translate3d(0, -8px, 0);
            }
            70% {
              transform: translate3d(0, -4px, 0);
            }
            90% {
              transform: translate3d(0, -2px, 0);
            }
          }
          @keyframes wiggle {
            0%, 7% { transform: rotateZ(0); }
            15% { transform: rotateZ(-15deg); }
            20% { transform: rotateZ(10deg); }
            25% { transform: rotateZ(-10deg); }
            30% { transform: rotateZ(6deg); }
            35% { transform: rotateZ(-4deg); }
            40%, 100% { transform: rotateZ(0); }
          }
          @keyframes shimmer {
            0% {
              background-position: -200px 0;
            }
            100% {
              background-position: calc(200px + 100%) 0;
            }
          }
          .animate-fadeInUp {
            animation: fadeInUp 0.8s ease-out;
          }
          .animate-slideInFromLeft {
            animation: slideInFromLeft 0.8s ease-out;
          }
          .animate-slideInFromRight {
            animation: slideInFromRight 0.8s ease-out;
          }
          .animate-float {
            animation: float 3s ease-in-out infinite;
          }
          .animate-pulse-custom {
            animation: pulse 2s infinite;
          }
          .animate-bounce-custom {
            animation: bounce 1s infinite;
          }
          .animate-wiggle {
            animation: wiggle 1s ease-in-out;
          }
          .animate-wiggle:hover {
            animation: wiggle 0.5s ease-in-out;
          }
          .animate-shimmer {
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent);
            background-size: 200px 100%;
            animation: shimmer 2s infinite;
          }
          .glass-effect {
            background: rgba(255, 255, 255, 0.1);
            border: 1px solid rgba(255, 255, 255, 0.2);
          }
          @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
            .glass-effect {
              -webkit-backdrop-filter: blur(10px);
              backdrop-filter: blur(10px);
            }
          }
        `
      }} />
      {/* Left Side - Features */}
      <div className={`hidden lg:flex lg:w-1/2 p-12 flex-col justify-center relative overflow-hidden ${palette.leftPanel}`}>
        {/* Background decoration */}
        
        <div className="relative z-10">
          <div className="mb-8">
            <p className="mb-4 border-y-2 border-double border-current py-1.5 text-xs font-semibold uppercase tracking-[0.25em] text-[#e3c474]">Vol. I &middot; Secure sign in</p>
            <h1 className="mb-4 text-5xl font-bold text-[#f8f0dc]">
              Welcome to{' '}
              <span className="sk-auth-masthead italic text-[#e3c474]">Supermartkera</span>
            </h1>
            <p className="text-xl text-[#efe5cb]/85 leading-relaxed animate-fadeInUp" style={{animationDelay: '0.3s'}}>
              Your Supermartkera workspace awaits. Sign in to access the right tools,
              move faster, and keep your day beautifully organized.
            </p>
          </div>

          <div className="space-y-6">
            {features.map((feature, index) => (
              <div 
                key={index} 
                className="flex items-center space-x-4 p-4 glass-effect rounded-xl hover:bg-white/20 transition-all duration-300 hover:shadow-lg animate-fadeInUp"
                style={{animationDelay: `${0.5 + index * 0.2}s`}}
              >
                <div className="p-3 bg-white/20 rounded-full transform hover:rotate-12 transition-all duration-300">
                  <feature.icon className="h-6 w-6 text-white" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-white transition-all duration-300">{feature.title}</h3>
                  <p className="text-[#efe5cb]/85 text-sm">{feature.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right Side - Login Form */}
      <div className="flex w-full min-w-0 items-center justify-center px-4 py-8 sm:p-8 lg:w-1/2">
        <div className="w-full max-w-md">
          {/* Mobile Logo */}
          <div className="lg:hidden text-center mb-8 animate-fadeInUp">
            <h1 className={`sk-auth-masthead text-4xl font-bold italic tracking-tight ${palette.heading}`}>Supermartkera</h1>
            <p className={`mx-auto mt-2 w-fit border-t pt-1.5 text-[11px] font-semibold uppercase tracking-[0.22em] ${palette.muted} ${palette.themeBorder}`}>Secure sign in</p>
          </div>

          <div className={`sk-auth-card border-2 p-5 sm:p-8 animate-fadeInUp ${palette.rightCard} ${palette.themeBorder}`}>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={toggleTheme}
                className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-[0.25em] transition ${palette.themeButton}`}
              >
                {theme === 'dark' ? <FiSun className="h-3.5 w-3.5" /> : <FiMoon className="h-3.5 w-3.5" />}
                {theme === 'dark' ? 'Light' : 'Dark'}
              </button>
            </div>

            <div className="text-center mb-8">
              <div className="sk-seal mx-auto mb-4 flex h-16 w-16 items-center justify-center border-2 border-[#c9a24a] bg-[#14532d]">
                <FiUser className="h-8 w-8 text-[#f6f1e4]" />
              </div>
              <h2 className={`text-3xl font-bold italic ${palette.heading}`}>Welcome back</h2>
              <p className={`mt-2 animate-fadeInUp ${palette.muted}`} style={{animationDelay: '0.2s'}}>Sign in to continue to your workspace</p>
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={isLoading}
              className={`mb-6 flex w-full items-center justify-center gap-3 sk-btn-classic min-h-[3rem] border-2 px-4 py-3 text-center font-semibold transition disabled:cursor-not-allowed disabled:opacity-70 ${palette.altButton}`}
            >
              <SiGoogle className="h-5 w-5 shrink-0 text-red-500" />
              {isLoading ? 'Connecting to Google...' : 'Continue with Google'}
            </button>

            <button
              type="button"
              onClick={() => {
                if (showIcaneraLogin) resetIcaneraLogin();
                setShowIcaneraLogin((prev) => !prev);
                setIcaneraError('');
              }}
              aria-expanded={showIcaneraLogin}
              disabled={icaneraLoading}
              className={`mb-6 flex w-full items-center justify-center gap-3 sk-btn-classic min-h-[3rem] border-2 px-4 py-3 text-center font-semibold transition disabled:cursor-not-allowed disabled:opacity-70 ${palette.altButton}`}
            >
              <span className="text-xl">💎</span>
              Sign in with ICANera
            </button>

            {showIcaneraLogin && (
              <form id="icanera-access-form" onSubmit={handleIcaneraLogin} className="mb-6 space-y-3">
                <CanweFields />
                {icaneraStep?.status === 'mfa_required' ? (
                  <>
                    <p className={`text-sm ${palette.helper}`}>
                      Open your authenticator app and enter the 6-digit code for your ICANera account.
                    </p>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={icaneraCode}
                      onChange={(e) => { setIcaneraCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 7)); setIcaneraError(''); }}
                      placeholder="123 456"
                      maxLength={7}
                      autoComplete="one-time-code"
                      autoFocus
                      className={`block w-full px-3 py-3 text-center text-lg tracking-[0.4em] transition ${palette.input}`}
                    />
                  </>
                ) : (
                  <>
                    <input
                      type="email"
                      value={icaneraEmail}
                      onChange={(e) => { setIcaneraEmail(e.target.value); setIcaneraError(''); }}
                      placeholder="ICANera email"
                      autoComplete="email"
                      className={`block w-full px-3 py-3 transition ${palette.input}`}
                    />
                    <input
                      type="password"
                      value={icaneraPassword}
                      onChange={(e) => { setIcaneraPassword(e.target.value); setIcaneraError(''); }}
                      placeholder="ICANera password"
                      autoComplete="current-password"
                      className={`block w-full px-3 py-3 transition ${palette.input}`}
                    />
                  </>
                )}
                {icaneraError && <p className="text-sm text-red-600" role="alert">{icaneraError}</p>}
                <button
                  type="submit"
                  disabled={icaneraLoading}
                  className={`sk-btn-classic min-h-[3rem] w-full border-2 border-[#1f1a12] px-4 py-3 font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${palette.button}`}
                >
                  {icaneraLoading ? 'Verifying...' : icaneraStep ? 'Verify and continue' : 'Sign In'}
                </button>
                {icaneraStep && (
                  <button
                    type="button"
                    onClick={resetIcaneraLogin}
                    className={`w-full text-sm ${palette.muted}`}
                  >
                    Use a different account
                  </button>
                )}
              </form>
            )}

            <div className="relative mb-6">
              <div className="absolute inset-0 flex items-center">
                <div className={`w-full border-t ${palette.themeBorder}`} />
              </div>
              <div className={`relative flex justify-center text-xs uppercase tracking-[0.2em] ${palette.muted}`}>
                <span className={`${palette.cardBg} px-3`}>or use email</span>
              </div>
            </div>

            {/* Login Method Toggle */}
            <div className={`mb-6 flex border-2 p-1 animate-fadeInUp ${palette.toggleWrap}`} style={{animationDelay: '0.3s'}}>
              <button
                type="button"
                onClick={() => setLoginMethod('email')}
                className={`min-h-[2.75rem] flex-1 px-4 py-2 text-sm font-semibold transition ${
                  loginMethod === 'email' ? palette.toggleOn : palette.toggleOff
                }`}
              >
                <FiMail className="h-4 w-4 inline mr-2" />
                Email
              </button>
              <button
                type="button"
                onClick={() => setLoginMethod('phone')}
                className={`min-h-[2.75rem] flex-1 px-4 py-2 text-sm font-semibold transition ${
                  loginMethod === 'phone' ? palette.toggleOn : palette.toggleOff
                }`}
              >
                <FiPhone className="h-4 w-4 inline mr-2" />
                Phone
              </button>
            </div>

            <form onSubmit={handleLogin} className="space-y-6">
              <CanweFields />
              <div className="animate-fadeInUp" style={{animationDelay: '0.4s'}}>
                <label className={`mb-2 block text-sm font-semibold ${palette.label}`}>
                  {loginMethod === 'email' ? 'Email Address' : 'Phone Number'}
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    {loginMethod === 'email' ? (
                      <FiMail className="h-5 w-5 text-gray-400" />
                    ) : (
                      <FiPhone className="h-5 w-5 text-gray-400" />
                    )}
                  </div>
                  <input
                    type={loginMethod === 'email' ? 'email' : 'tel'}
                    name={loginMethod}
                    value={loginData[loginMethod]}
                    onChange={handleInputChange}
                    required
                    className={`block w-full pl-10 pr-3 py-3 transition ${palette.input}`}
                    placeholder={loginMethod === 'email' ? 'Enter your email' : 'Enter your phone number'}
                  />
                </div>
              </div>

              <div className="animate-fadeInUp" style={{animationDelay: '0.5s'}}>
                <label className={`mb-2 block text-sm font-semibold ${palette.label}`}>
                  Password
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <FiLock className="h-5 w-5 text-gray-400" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    value={loginData.password}
                    onChange={handleInputChange}
                    required
                    className={`block w-full pl-10 pr-12 py-3 transition ${palette.input}`}
                    placeholder="Enter your password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center transform transition-all duration-300"
                  >
                    {showPassword ? (
                      <FiEyeOff className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                    ) : (
                      <FiEye className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between animate-fadeInUp" style={{animationDelay: '0.6s'}}>
                <label className="flex items-center transition-all duration-300">
                  <input
                    type="checkbox"
                    className="h-4 w-4 text-blue-600 focus:ring-blue-500 border-gray-300 rounded transform transition-all duration-300"
                  />
                  <span className={`ml-2 text-sm ${palette.muted}`}>Remember me</span>
                </label>
                <button
                  type="button"
                  onClick={() => navigate('/forgot-password')}
                  className="sk-auth-link text-sm font-semibold transition-all duration-300"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className={`sk-btn-classic min-h-[3rem] w-full border-2 border-[#1f1a12] px-4 py-3 font-semibold tracking-wide transition disabled:cursor-not-allowed disabled:opacity-50 animate-fadeInUp ${palette.button}`}
                style={{animationDelay: '0.7s'}}
              >
                {isLoading ? (
                  <div className="flex items-center justify-center">
                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"></div>
                    <span className="animate-pulse">Signing in...</span>
                  </div>
                ) : (
                  <span className="flex items-center justify-center">
                    <span>Sign in to continue</span>
                  </span>
                )}
              </button>
            </form>

            <div className="mt-6 text-center animate-fadeInUp" style={{animationDelay: '0.8s'}}>
              <p className={`text-sm ${palette.muted}`}>
                New to Supermartkera?{' '}
                <button
                  type="button"
                  onClick={() => setShowRegistrationInfo((open) => !open)}
                  aria-expanded={showRegistrationInfo}
                  className="sk-auth-link font-semibold transition-all duration-300"
                >
                  {showRegistrationInfo ? 'Hide account guide' : 'See how to join'}
                </button>
              </p>
            </div>

            {showRegistrationInfo && (
              <section
                className={`mt-4 border-2 p-4 text-left animate-fadeInUp ${palette.themeBorder} ${palette.cardBg}`}
                aria-label="Supermartkera account guide"
              >
                <h3 className={`text-base font-bold ${palette.heading}`}>One account, several ways to use the app</h3>
                <p className={`mt-2 text-sm leading-6 ${palette.helper}`}>
                  Supermartkera connects shopping, deliveries, rides, rewards, IcanEra Wallet payments, and supplier tools in one workspace.
                </p>
                <div className={`mt-3 space-y-2 text-sm leading-5 ${palette.muted}`}>
                  <p><strong className={palette.heading}>Customer:</strong> shop, pay, track deliveries, book rides, and earn rewards.</p>
                  <p><strong className={palette.heading}>Supplier:</strong> sign in as a customer first, then choose Become a Supplier from the customer dashboard.</p>
                  <p><strong className={palette.heading}>Business and staff:</strong> store admins, managers, cashiers, and employees use the same sign-in and receive access through their assigned role.</p>
                </div>
                <p className={`mt-3 text-sm leading-5 ${palette.helper}`}>
                  Google creates or opens your account. IcanEra signs you in with your existing IcanEra credentials and verification code when required. After sign-in, you are sent to the workspace your account can access.
                </p>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => { setShowRegistrationInfo(false); handleGoogleSignIn(); }}
                    disabled={isLoading}
                    className={`flex min-h-[3rem] items-center justify-center gap-2 border-2 px-3 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${palette.altButton}`}
                  >
                    <SiGoogle className="h-4 w-4 shrink-0 text-red-500" />
                    Continue with Google
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetIcaneraLogin();
                      setShowRegistrationInfo(false);
                      setShowIcaneraLogin(true);
                      window.setTimeout(() => document.getElementById('icanera-access-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
                    }}
                    disabled={icaneraLoading}
                    className={`flex min-h-[3rem] items-center justify-center gap-2 border-2 px-3 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${palette.altButton}`}
                  >
                    <FiShield className="h-4 w-4 shrink-0" />
                    Continue with IcanEra
                  </button>
                </div>
              </section>
            )}

            <div className={`mt-6 pt-6 border-t animate-fadeInUp ${palette.themeBorder}`} style={{animationDelay: '0.9s'}}>
              <div className="flex items-center justify-center space-x-4">
              <button
                  onClick={() => navigate('/customer-dashboard')}
                  className={`text-sm flex items-center transition-all duration-300 ${palette.muted}`}
                >
                  <FiHeart className="h-4 w-4 mr-1" />
                  Back to home
                </button>
                <span className={theme === 'dark' ? 'text-gray-300' : 'text-gray-400'}>|</span>
                <button
                  onClick={() => navigate('/admin-login')}
                  className={`text-sm transition-all duration-300 ${palette.muted}`}
                >
                  Business setup
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CustomerLogin;
