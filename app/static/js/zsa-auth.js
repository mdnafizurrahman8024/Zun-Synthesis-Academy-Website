(function (global) {
  'use strict';

  var AUTH_STORAGE_KEY = 'zsa-supabase-auth';
  var RESEND_COOLDOWN_SEC = 60;
  var authClient = null;
  var loadingPromise = null;
  var resendTimer = null;
  var resendRemaining = 0;
  var pendingVerifyEmail = '';
  var otpFlow = 'signup'; // 'signup' | 'recovery'
  var recoveryVerified = false;
  var currentSession = null;
  var currentProfile = null;
  var currentMode = 'signup'; // 'signup' | 'login' | 'verify' | 'forgot' | 'recovery-otp' | 'reset-password'
  var activeTab = 'profile'; // 'profile' | 'enrollments' | 'certificates'

  function $(id) {
    return document.getElementById(id);
  }

  function digitsOnly(value) {
    return String(value || '').replace(/\D+/g, '');
  }

  function escapeLike(value) {
    return String(value || '').replace(/[\\%_]/g, '\\$&');
  }

  // "Md Nafizur Rahman" is known as Nafizur, not as Md: titles and first parts that many people share are passed over.
  var COMMON_FIRST = /^(md|mohd|mohammad|mohammed|muhammad|mst|most|mosa|mosammat|musammat|mr|mrs|ms|miss|dr|prof|engr|মো|মোঃ|মোহাম্মদ|মুহাম্মদ|মোছা|মোছাঃ|মোসা|মোসাঃ|মোসাম্মৎ|ডা|ডাঃ|ড|প্রফেসর)[.:]*$/i;
  function nameWords(name) {
    var words = String(name || '').replace(/(\.)(?=\S)/g, '. ').trim().split(/\s+/).filter(Boolean);
    while (words.length > 1 && COMMON_FIRST.test(words[0])) words.shift();
    return words;
  }

  function initialsFrom(name, email) {
    var words = nameWords(name);
    if (!words.length) return String(email || 'ZS').slice(0, 2).toUpperCase();
    var first = Array.from(words[0])[0];
    return (first + (words.length > 1 ? Array.from(words[words.length - 1])[0] : '')).toUpperCase();
  }

  function shortDisplayName(name, email) {
    return nameWords(name)[0] || String(email || 'Account').split('@')[0];
  }

  function evaluatePasswordStrength(pw) {
    var s = String(pw || '');
    var score = 0;
    if (s.length >= 8) score += 1;
    if (s.length >= 12) score += 1;
    if (/[A-Z]/.test(s) && /[a-z]/.test(s)) score += 1;
    if (/\d/.test(s)) score += 1;
    if (/[^A-Za-z0-9]/.test(s)) score += 1;

    if (!s) return { label: '', pct: 0, color: 'bg-slate-300' };
    if (score <= 1) return { label: 'Weak', pct: 25, color: 'bg-red-500' };
    if (score === 2) return { label: 'Fair', pct: 50, color: 'bg-amber-500' };
    if (score === 3 || score === 4) return { label: 'Good', pct: 75, color: 'bg-sky-500' };
    return { label: 'Strong', pct: 100, color: 'bg-emerald-500' };
  }

  function loadSupabaseLibrary() {
    if (global.supabase && typeof global.supabase.createClient === 'function') {
      return Promise.resolve(global.supabase);
    }
    if (loadingPromise) return loadingPromise;
    var config = global.ZSA_SUPABASE_CONFIG;
    if (!config) return Promise.reject(new Error('Supabase config is not loaded.'));
    loadingPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = config.supabaseJsCdn;
      if (config.supabaseJsIntegrity) { script.integrity = config.supabaseJsIntegrity; script.crossOrigin = 'anonymous'; }
      script.async = true;
      script.onload = function () {
        if (global.supabase && typeof global.supabase.createClient === 'function') {
          resolve(global.supabase);
        } else {
          reject(new Error('Supabase library failed to initialize.'));
        }
      };
      script.onerror = function () {
        reject(new Error('Could not load Supabase Auth library. Check your connection.'));
      };
      document.head.appendChild(script);
    });
    return loadingPromise;
  }

  function getAuthRedirectUrl(path) {
    var fallback = 'https://www.zunsynthesisacademy.me';
    var origin = (global.location && global.location.origin && global.location.origin !== 'null')
      ? global.location.origin
      : fallback;
    return origin.replace(/\/+$/, '') + (path || '/');
  }

  function clearAuthParamsFromUrl() {
    try {
      var url = new URL(global.location.href);
      var changed = false;
      var hashRaw = (url.hash || '').replace(/^#/, '');
      if (hashRaw && /(?:^|&)(?:access_token|refresh_token|expires_in|expires_at|token_type|provider_token|provider_refresh_token|error_description)=/i.test(hashRaw)) {
        url.hash = '';
        changed = true;
      }
      if (url.searchParams.has('code')) {
        url.searchParams.delete('code');
        changed = true;
      }
      if (changed && global.history && typeof global.history.replaceState === 'function') {
        global.history.replaceState(null, document.title, url.pathname + url.search + url.hash);
      }
    } catch (_) {}
  }

  async function getAuthClient() {
    if (authClient) return authClient;
    var config = global.ZSA_SUPABASE_CONFIG;
    if (!config) throw new Error('Supabase configuration is missing.');
    var lib = await loadSupabaseLibrary();
    authClient = lib.createClient(config.url, config.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: AUTH_STORAGE_KEY,
      },
    });
    return authClient;
  }

  function friendlyError(err) {
    var msg = (err && err.message) || String(err || 'Something went wrong.');
    if (/invalid login credentials/i.test(msg)) return 'Incorrect email or password. Please try again.';
    if (/email not confirmed/i.test(msg)) return 'Please verify your email with the 6-digit code we sent you.';
    if (/user already registered/i.test(msg)) return 'An account with this email already exists. Try logging in.';
    if (/token has expired|invalid.*otp|invalid.*token/i.test(msg)) return 'That verification code is invalid or expired. Request a new code.';
    if (/rate limit|too many requests|for security purposes/i.test(msg)) return 'Too many attempts. Please wait a moment and try again.';
    if (/relation "public\.profiles" does not exist/i.test(msg)) return 'Profile storage is not initialized yet. Run supabase/profiles_schema.sql in Supabase SQL Editor.';
    if (/provider is not enabled|unsupported provider/i.test(msg)) return 'Google sign-in is not enabled yet. Please use your email and password, or enable Google in Supabase Authentication settings.';
    if (/same password|different from the old/i.test(msg)) return 'Please choose a new password different from your current password.';
    return msg;
  }

  function isGoogleOnlyAccount(user) {
    if (!user) return false;
    var identities = Array.isArray(user.identities) ? user.identities : [];
    if (identities.length > 0) {
      var hasEmail = identities.some(function (id) { return id && id.provider === 'email'; });
      var hasGoogle = identities.some(function (id) { return id && id.provider === 'google'; });
      return hasGoogle && !hasEmail;
    }
    var provider = (user.app_metadata && user.app_metadata.provider) || '';
    var providers = (user.app_metadata && Array.isArray(user.app_metadata.providers)) ? user.app_metadata.providers : [];
    return provider === 'google' && providers.indexOf('email') === -1;
  }

  function updateStrengthUI(input, bar, label) {
    if (!input || !bar || !label) return;
    var res = evaluatePasswordStrength(input.value);
    bar.style.width = res.pct + '%';
    bar.className = 'h-full rounded-full transition-all duration-200 ' + res.color;
    label.textContent = res.label ? 'Strength: ' + res.label : '';
  }

  function bindPasswordToggleButtons(root) {
    (root || document).querySelectorAll('[data-toggle-pw]').forEach(function (btn) {
      if (btn.dataset.pwBound) return;
      btn.dataset.pwBound = '1';
      btn.addEventListener('click', function () {
        var target = $(btn.dataset.togglePw);
        if (!target) return;
        var nextType = target.type === 'password' ? 'text' : 'password';
        target.type = nextType;
        var icon = btn.querySelector('i');
        if (icon) icon.className = nextType === 'password' ? 'fas fa-eye text-sm' : 'fas fa-eye-slash text-sm';
      });
    });
  }

  function setAuthMessage(text, isError) {
    var el = $('studentAuthMessage');
    if (!el) return;
    if (!text) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.className = 'text-sm rounded-lg px-3 py-2 ' + (isError
      ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20'
      : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20');
  }

  function startResendCooldown() {
    var btn = $('otpResendBtn');
    if (!btn) return;
    clearInterval(resendTimer);
    resendRemaining = RESEND_COOLDOWN_SEC;
    btn.disabled = true;
    btn.textContent = 'Resend code (' + resendRemaining + 's)';
    resendTimer = setInterval(function () {
      resendRemaining -= 1;
      if (resendRemaining <= 0) {
        clearInterval(resendTimer);
        btn.disabled = false;
        btn.textContent = 'Resend Verification Code';
      } else {
        btn.textContent = 'Resend code (' + resendRemaining + 's)';
      }
    }, 1000);
  }

  function setAuthMode(mode, messageText, messageIsError) {
    currentMode = mode;
    var isSignup = mode === 'signup';
    var isLogin = mode === 'login';
    var isVerify = mode === 'verify';
    var isRecoveryOtp = mode === 'recovery-otp';
    var isAnyOtp = isVerify || isRecoveryOtp;
    var isForgot = mode === 'forgot';
    var isReset = mode === 'reset-password';

    if (isVerify) otpFlow = 'signup';
    if (isRecoveryOtp) otpFlow = 'recovery';

    var title = $('joinModalTitle');
    var subtitle = $('joinModalSubtitle');
    var googleSection = $('googleAuthSection');
    var authForm = $('studentAuthForm');
    var verifyForm = $('otpVerifyForm');
    var resetForm = $('resetPasswordForm');
    var nameField = $('studentNameField');
    var nameInput = $('studentFullName');
    var passwordField = $('studentPasswordField');
    var passwordInput = $('studentPassword');
    var strengthWrap = $('passwordStrengthWrap');
    var forgotLinkWrap = $('forgotPasswordLinkWrap');
    var submitBtn = $('studentAuthSubmit');
    var verifySubmitBtn = $('otpVerifySubmit');
    var promptText = $('studentAuthPrompt');
    var toggleBtn = $('studentAuthModeToggle');
    var verifyEmailLabel = $('otpEmailLabel');

    if (googleSection) googleSection.classList.toggle('hidden', !(isSignup || isLogin));
    if (authForm) authForm.classList.toggle('hidden', isAnyOtp || isReset);
    if (verifyForm) verifyForm.classList.toggle('hidden', !isAnyOtp);
    if (resetForm) resetForm.classList.toggle('hidden', !isReset);
    if (nameField) nameField.classList.toggle('hidden', !isSignup);
    if (nameInput) nameInput.required = isSignup;
    if (passwordField) passwordField.classList.toggle('hidden', isForgot);
    if (passwordInput) {
      passwordInput.required = !isForgot;
      passwordInput.minLength = isSignup ? 8 : 1;
      passwordInput.autocomplete = isSignup ? 'new-password' : 'current-password';
    }
    if (strengthWrap) strengthWrap.classList.toggle('hidden', !isSignup);
    if (forgotLinkWrap) forgotLinkWrap.classList.toggle('hidden', !isLogin);

    if (isSignup) {
      if (title) title.textContent = 'Create an Account';
      if (subtitle) subtitle.textContent = 'Join Zun Synthesis Academy to manage your profile and certificates.';
      if (submitBtn) submitBtn.textContent = 'Create Account';
      if (promptText) promptText.textContent = 'Already have an account?';
      if (toggleBtn) toggleBtn.textContent = 'Log in';
    } else if (isLogin) {
      if (title) title.textContent = 'Welcome Back';
      if (subtitle) subtitle.textContent = 'Log in to access your ZSA profile and verified certificates.';
      if (submitBtn) submitBtn.textContent = 'Log In';
      if (promptText) promptText.textContent = 'New to the academy?';
      if (toggleBtn) toggleBtn.textContent = 'Create an account';
    } else if (isVerify) {
      if (title) title.textContent = 'Verify Your Email';
      if (subtitle) subtitle.textContent = 'Enter the 6-digit verification code sent to your email.';
      if (verifyEmailLabel) verifyEmailLabel.textContent = pendingVerifyEmail || 'your email';
      if (verifySubmitBtn) verifySubmitBtn.textContent = 'Verify & Continue';
      if (promptText) promptText.textContent = 'Wrong email?';
      if (toggleBtn) toggleBtn.textContent = 'Back to sign up';
    } else if (isRecoveryOtp) {
      if (title) title.textContent = 'Verify Reset Code';
      if (subtitle) subtitle.textContent = 'Enter the 6-digit recovery code from your email, or click the reset link we sent.';
      if (verifyEmailLabel) verifyEmailLabel.textContent = pendingVerifyEmail || 'your email';
      if (verifySubmitBtn) verifySubmitBtn.textContent = 'Verify Code';
      if (promptText) promptText.textContent = 'Need to try another email?';
      if (toggleBtn) toggleBtn.textContent = 'Back to log in';
    } else if (isForgot) {
      if (title) title.textContent = 'Reset Password';
      if (subtitle) subtitle.textContent = 'Step 1 of 3 — Enter your registered email to receive a verification code or reset link.';
      if (submitBtn) submitBtn.textContent = 'Send Verification Code';
      if (promptText) promptText.textContent = 'Remembered your password?';
      if (toggleBtn) toggleBtn.textContent = 'Log in';
    } else if (isReset) {
      if (title) title.textContent = 'Set New Password';
      if (subtitle) subtitle.textContent = 'Identity verified. Choose a strong new password (at least 8 characters).';
      if (promptText) promptText.textContent = 'Cancel reset?';
      if (toggleBtn) toggleBtn.textContent = 'Back to log in';
    }

    setAuthMessage(messageText || '', Boolean(messageIsError));
  }

  function closeJoinModal() {
    var modal = $('joinModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function openJoinModal(mode) {
    var modal = $('joinModal');
    if (!modal) return;
    setAuthMode(mode || 'login');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  global.toggleJoinModal = function () {
    var modal = $('joinModal');
    if (!modal) return;
    if (modal.classList.contains('hidden')) {
      openJoinModal('signup');
    } else {
      closeJoinModal();
    }
  };

  function toggleProfileMenu(forceOpen) {
    var menu = $('navProfileMenu');
    var trigger = $('studentDashboardNav');
    if (!menu) return;
    var nextOpen = typeof forceOpen === 'boolean' ? forceOpen : menu.hidden;
    menu.hidden = !nextOpen;
    if (trigger) trigger.setAttribute('aria-expanded', String(nextOpen));
  }

  function updateNavbar() {
    var signedIn = Boolean(currentSession && currentSession.user);
    var user = signedIn ? currentSession.user : null;
    var fullName = (currentProfile && currentProfile.full_name) || (user && user.user_metadata && user.user_metadata.full_name) || '';
    var email = (user && user.email) || '';
    var initials = initialsFrom(fullName, email);
    var firstName = shortDisplayName(fullName, email);

    var joinBtn = $('joinNavButton');
    var dashBtn = $('studentDashboardNav');
    var avatar = $('studentAvatar');
    var navLabel = $('studentNavLabel');
    var menuEmail = $('navProfileEmail');
    var mobileJoinBtn = $('mobileJoinNavButton');
    var mobileDashBtn = $('mobileStudentDashboardNav');
    var mobileCertBtn = $('mobileMyCertsNav');
    var mobileLogoutBtn = $('mobileLogoutNav');
    var avatarUrl = (currentProfile && currentProfile.avatar_url) || '';

    function applyAvatar(el) {
      if (!el) return;
      if (avatarUrl && /^https:\/\//i.test(avatarUrl)) {
        el.innerHTML = '<img src="' + avatarUrl.replace(/"/g, '&quot;') + '" alt="" class="w-full h-full object-cover rounded-full">';
      } else {
        el.textContent = initials;
      }
    }

    if (joinBtn) joinBtn.classList.toggle('hidden', signedIn);
    if (dashBtn) {
      dashBtn.classList.toggle('hidden', !signedIn);
      dashBtn.classList.toggle('flex', signedIn);
    }
    applyAvatar(avatar);
    if (navLabel) navLabel.textContent = firstName;
    if (menuEmail) menuEmail.textContent = email;

    if (mobileJoinBtn) mobileJoinBtn.classList.toggle('hidden', signedIn);
    if (mobileDashBtn) {
      mobileDashBtn.classList.toggle('hidden', !signedIn);
      mobileDashBtn.classList.toggle('flex', signedIn);
      var mobileSpan = mobileDashBtn.querySelector('span');
      if (mobileSpan) mobileSpan.textContent = signedIn ? firstName + ' — Dashboard' : 'My Dashboard';
    }
    if (mobileCertBtn) mobileCertBtn.classList.toggle('hidden', !signedIn);
    if (mobileLogoutBtn) mobileLogoutBtn.classList.toggle('hidden', !signedIn);

    if (!signedIn) toggleProfileMenu(false);

    var dashAvatar = $('dashboardAvatar');
    var dashWelcome = $('dashboardWelcome');
    var dashEmail = $('dashboardEmail');
    applyAvatar(dashAvatar);
    if (dashWelcome) dashWelcome.textContent = signedIn ? 'Welcome back, ' + firstName : 'Learner Dashboard';
    if (dashEmail) dashEmail.textContent = email;

    try {
      window.dispatchEvent(new CustomEvent('zsa-auth-changed', { detail: { session: currentSession, profile: currentProfile } }));
    } catch (_) {}
  }

  var PROFILE_SELECT = 'id, full_name, email, phone, institution, role, avatar_url, receive_launch_emails, bio, show_email_publicly, public_email, researchgate_url, scholar_url, linkedin_url, github_url, portfolio_url, custom_links, is_public_community, updated_at';

  function showSiteToast(text, isError) {
    var existing = $('zsaGlobalToast');
    if (existing) existing.remove();
    var el = document.createElement('div');
    el.id = 'zsaGlobalToast';
    el.setAttribute('role', 'status');
    el.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[200] max-w-md px-5 py-3 rounded-2xl shadow-xl text-sm font-semibold ' +
      (isError ? 'bg-red-600 text-white' : 'bg-slate-900 dark:bg-white text-white dark:text-slate-900');
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.remove(); }, 5000);
  }

  function ensureDeleteAccountModal() {
    if ($('zsaDeleteAccountModal')) return $('zsaDeleteAccountModal');
    var modal = document.createElement('div');
    modal.id = 'zsaDeleteAccountModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'zsaDelModalTitle');
    modal.className = 'fixed inset-0 z-[180] hidden items-center justify-center bg-black/70 backdrop-blur-sm p-4';
    modal.innerHTML =
      '<div class="relative w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-500/30 p-6 shadow-2xl space-y-4">' +
      '<button id="zsaDelCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-red-500"><i class="fas fa-times"></i></button>' +
      '<div class="flex items-start gap-3">' +
      '<span class="w-10 h-10 shrink-0 rounded-full bg-red-100 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center"><i class="fas fa-triangle-exclamation"></i></span>' +
      '<div><h3 id="zsaDelModalTitle" class="text-lg font-bold text-slate-900 dark:text-white">Delete Account Permanently?</h3>' +
      '<p class="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">This will permanently delete your profile, course progress, and community listing. This action cannot be undone.</p></div>' +
      '</div>' +
      '<div id="zsaDelAdminGuard" class="hidden rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-3.5 py-2.5 text-xs font-semibold text-amber-800 dark:text-amber-200">Admin accounts cannot be deleted here. Please reassign the admin role in Supabase first.</div>' +
      '<div id="zsaDelConfirmWrap" class="space-y-2">' +
      '<label for="zsaDelConfirmInput" class="block text-xs font-semibold text-slate-700 dark:text-slate-300">Type <code class="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-300 font-bold">DELETE</code> to confirm:</label>' +
      '<input id="zsaDelConfirmInput" type="text" autocomplete="off" placeholder="DELETE" class="w-full rounded-xl px-3.5 py-2.5 text-sm font-mono bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-400">' +
      '</div>' +
      '<p id="zsaDelError" class="hidden text-xs font-medium text-red-600 dark:text-red-400" role="alert"></p>' +
      '<div class="flex flex-wrap justify-end gap-2 pt-1">' +
      '<button id="zsaDelCancelBtn" type="button" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Cancel</button>' +
      '<button id="zsaDelConfirmBtn" type="button" disabled class="px-4 py-2 rounded-full bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed">Delete Permanently</button>' +
      '</div></div>';
    document.body.appendChild(modal);

    function close() {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    $('zsaDelCloseBtn').addEventListener('click', close);
    $('zsaDelCancelBtn').addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    $('zsaDelConfirmInput').addEventListener('input', function () {
      var role = String((currentProfile && currentProfile.role) || 'student').trim().toLowerCase();
      var isAdmin = role === 'admin' || role === 'super_admin';
      $('zsaDelConfirmBtn').disabled = isAdmin || this.value.trim() !== 'DELETE';
    });
    $('zsaDelConfirmBtn').addEventListener('click', async function () {
      var btn = this;
      var errEl = $('zsaDelError');
      errEl.classList.add('hidden');
      if ($('zsaDelConfirmInput').value.trim() !== 'DELETE') return;
      btn.disabled = true;
      btn.textContent = 'Deleting…';
      try {
        var client = await getAuthClient();
        var uid = currentSession && currentSession.user ? currentSession.user.id : '';
        var res = await client.rpc('delete_my_account');
        if (res.error) throw res.error;
        try { await client.auth.signOut(); } catch (_) {}
        try {
          Object.keys(localStorage).forEach(function (k) {
            if (k === 'zsa-supabase-auth' || (uid && k.indexOf('zsa-cp:' + uid + ':') === 0)) {
              localStorage.removeItem(k);
            }
          });
        } catch (_) {}
        currentSession = null;
        currentProfile = null;
        close();
        global.closeStudentDashboard();
        updateNavbar();
        showSiteToast('Your account has been permanently deleted.', false);
      } catch (err) {
        errEl.textContent = friendlyError(err);
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Delete Permanently';
      }
    });
    return modal;
  }

  function openDeleteAccountModal() {
    var modal = ensureDeleteAccountModal();
    var role = String((currentProfile && currentProfile.role) || 'student').trim().toLowerCase();
    var isAdmin = role === 'admin' || role === 'super_admin';
    $('zsaDelAdminGuard').classList.toggle('hidden', !isAdmin);
    $('zsaDelConfirmWrap').classList.toggle('hidden', isAdmin);
    $('zsaDelConfirmInput').value = '';
    $('zsaDelConfirmBtn').disabled = true;
    $('zsaDelConfirmBtn').textContent = 'Delete Permanently';
    $('zsaDelError').classList.add('hidden');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function fetchProfile() {
    if (!currentSession || !currentSession.user) return null;
    var client = await getAuthClient();
    var user = currentSession.user;
    var res = await client
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('id', user.id)
      .maybeSingle();

    if (res.error) throw res.error;
    currentProfile = res.data || {
      id: user.id,
      full_name: (user.user_metadata && user.user_metadata.full_name) || '',
      email: user.email || '',
      phone: '',
      institution: '',
      role: 'student',
      avatar_url: '',
      receive_launch_emails: true,
      bio: '',
      show_email_publicly: false,
      public_email: '',
      researchgate_url: '',
      scholar_url: '',
      linkedin_url: '',
      github_url: '',
      portfolio_url: '',
      custom_links: [],
      is_public_community: false,
    };
    return currentProfile;
  }

  async function fetchMyCertificates() {
    if (!currentSession || !currentSession.user) return [];
    var client = await getAuthClient();
    var config = global.ZSA_SUPABASE_CONFIG;
    var table = (config && config.certificatesTable) || 'certificates';
    var uid = String(currentSession.user.id || '').trim();
    var email = String(currentSession.user.email || '').trim();
    var byCode = {};

    // Strictly match ONLY the authenticated user's id OR verified JWT email
    // (never editable profile phone, to prevent spoofing).
    if (uid) {
      var uidRes = await client
        .from(table)
        .select('verify_code, student_name, course_title, course_description, issue_date, program_tier, certificate_type, status')
        .eq('user_id', uid)
        .order('issue_date', { ascending: false });
      if (!uidRes.error && Array.isArray(uidRes.data)) {
        uidRes.data.forEach(function (row) { byCode[row.verify_code] = row; });
      }
    }

    if (email) {
      var emailRes = await client
        .from(table)
        .select('verify_code, student_name, course_title, course_description, issue_date, program_tier, certificate_type, status')
        .ilike('student_email', escapeLike(email))
        .order('issue_date', { ascending: false });
      if (emailRes.error) throw emailRes.error;
      (emailRes.data || []).forEach(function (row) {
        byCode[row.verify_code] = row;
      });
    }

    return Object.keys(byCode)
      .map(function (k) { return byCode[k]; })
      .sort(function (a, b) {
        return String(b.issue_date || '').localeCompare(String(a.issue_date || ''));
      });
  }

  function formatDateShort(value) {
    if (!value) return '';
    var d = new Date(String(value).length <= 10 ? value + 'T00:00:00' : value);
    if (isNaN(d.getTime())) return String(value);
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function setDashboardError(text) {
    var el = $('dashboardError');
    if (!el) return;
    if (!text) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = text;
      el.classList.remove('hidden');
    }
  }

  function renderProfileTab(panel) {
    var profile = currentProfile || {};
    var card = document.createElement('div');
    card.className = 'lg:col-span-2 bg-white/85 dark:bg-slate-800/80 backdrop-blur-xl rounded-3xl border border-slate-200 dark:border-white/10 p-6 sm:p-8 shadow-sm';

    card.innerHTML =
      '<div class="flex flex-wrap items-start justify-between gap-4 mb-6">' +
      '<div>' +
      '<h3 class="text-xl font-heading font-bold text-slate-900 dark:text-white">My Profile</h3>' +
      '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Keep your details updated so certificates issued to your email or phone appear automatically.</p>' +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-2">' +
      ((function (r) { return r === 'admin' || r === 'super_admin'; })(String(profile.role || '').trim().toLowerCase())
        ? '<a href="/admin" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-semibold shadow-sm hover:opacity-95 transition-opacity">Open Admin Panel &rarr;</a>'
        : '') +
      '<span class="inline-flex items-center px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-semibold uppercase tracking-wide">' +
      (profile.role || 'student') +
      '</span>' +
      '</div>' +
      '</div>' +
      '<div class="mb-6 pb-5 border-b border-slate-200/80 dark:border-white/10 flex flex-wrap items-center gap-4">' +
      '<div id="profileAvatarPreview" class="w-16 h-16 shrink-0 rounded-full bg-gradient-to-br from-primary to-secondary text-white font-bold text-lg flex items-center justify-center overflow-hidden border-2 border-white dark:border-slate-700 shadow-sm"></div>' +
      '<div class="min-w-0 flex-1 space-y-1.5">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<label for="profileAvatarInput" class="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary transition-colors"><i class="fas fa-camera text-primary"></i><span>Upload Profile Photo</span></label>' +
      '<button id="profileAvatarRemove" type="button" class="' + (profile.avatar_url ? '' : 'hidden ') + 'px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-red-400">Remove Photo</button>' +
      '<input id="profileAvatarInput" type="file" accept="image/jpeg,image/png,image/webp" class="hidden">' +
      '<span class="text-[11px] text-slate-500">JPEG, PNG or WebP &middot; Max 1 MB (auto-optimized to WebP)</span>' +
      '</div>' +
      '<p class="text-[11px] text-slate-500">Your photo, or the first letters of your name, appears beside your reviews and in the community.</p>' +
      '<p id="profileAvatarStatus" class="hidden text-xs font-medium" role="status"></p>' +
      '</div></div>' +
      '<form id="zsaProfileForm" class="grid grid-cols-1 md:grid-cols-2 gap-4">' +
      '<div>' +
      '<label for="profileFullName" class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Full Name</label>' +
      '<input id="profileFullName" name="full_name" type="text" required minlength="2" maxlength="120" class="w-full rounded-xl px-4 py-2.5 bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/40">' +
      '</div>' +
      '<div>' +
      '<label for="profileEmail" class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Verified Account Email</label>' +
      '<input id="profileEmail" type="email" disabled class="w-full rounded-xl px-4 py-2.5 bg-slate-100 dark:bg-dark-900/30 border border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400 cursor-not-allowed">' +
      '</div>' +
      '<div class="md:col-span-2">' +
      '<label for="profileInstitution" class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Institution / Organization</label>' +
      '<input id="profileInstitution" name="institution" type="text" maxlength="160" placeholder="e.g. University of Rajshahi" class="w-full rounded-xl px-4 py-2.5 bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/40">' +
      '</div>' +
      '<div class="md:col-span-2">' +
      '<div class="flex items-center justify-between mb-1"><label for="profileBio" class="block text-sm font-medium text-slate-700 dark:text-slate-300">Short Bio / Research Interests</label><span id="profileBioCounter" class="text-[11px] text-slate-500">0 / 500</span></div>' +
      '<textarea id="profileBio" rows="3" maxlength="500" placeholder="e.g. One Health, Bioinformatics &amp; Computational Biology" class="w-full rounded-xl px-4 py-2.5 bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/40"></textarea>' +
      '</div>' +

      // Selective Public Community & Academic Links section
      '<div class="md:col-span-2 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/40 p-4 sm:p-5 space-y-4">' +
      '<div class="flex flex-wrap items-start justify-between gap-3">' +
      '<div><h4 class="text-sm font-bold text-slate-900 dark:text-white">ZSA Community &amp; Professional Links</h4>' +
      '<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">You are in full control: only the links and email you explicitly enable will appear in ZSA Community. Phone numbers and private account data are never shown publicly.</p></div>' +
      '<a href="/community.html" class="text-xs font-semibold text-primary hover:underline shrink-0">View Community &rarr;</a>' +
      '</div>' +

      '<label class="flex items-start gap-2.5 cursor-pointer rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-white/10 p-3">' +
      '<input id="profilePublishCommunity" type="checkbox" class="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary">' +
      '<span><span class="block text-xs sm:text-sm font-bold text-slate-900 dark:text-white">Publish my profile in ZSA Community</span>' +
      '<span class="block text-[11px] text-slate-500 dark:text-slate-400">Off by default. Turn on when you want peers and researchers to find you.</span></span>' +
      '</label>' +

      '<div class="grid grid-cols-1 md:grid-cols-2 gap-3">' +
      '<div class="md:col-span-2 space-y-2">' +
      '<label for="profilePublicEmail" class="block text-xs font-semibold text-slate-700 dark:text-slate-300">Public Contact Email (optional)</label>' +
      '<input id="profilePublicEmail" type="email" maxlength="200" placeholder="Leave blank to use verified email if enabled" class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"><input id="profileShowEmail" type="checkbox" class="rounded border-slate-300 text-primary focus:ring-primary"><span>Show my email publicly in ZSA Community</span></label>' +
      '</div>' +
      '<div><label for="profileResearchGate" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">ResearchGate URL</label><input id="profileResearchGate" type="url" placeholder="https://www.researchgate.net/profile/..." class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="profileScholar" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Google Scholar URL</label><input id="profileScholar" type="url" placeholder="https://scholar.google.com/citations?user=..." class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="profileLinkedIn" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">LinkedIn URL</label><input id="profileLinkedIn" type="url" placeholder="https://linkedin.com/in/..." class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="profileGitHub" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">GitHub URL</label><input id="profileGitHub" type="url" placeholder="https://github.com/..." class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div class="md:col-span-2"><label for="profilePortfolio" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Portfolio / Website URL</label><input id="profilePortfolio" type="url" placeholder="https://your-site.com" class="w-full rounded-xl px-3.5 py-2 text-sm bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '</div>' +

      '<div class="space-y-2 pt-1">' +
      '<div class="flex items-center justify-between gap-2"><span class="text-xs font-semibold text-slate-700 dark:text-slate-300">Custom / Extra Links (ORCID, X, YouTube, Kaggle, etc.)</span>' +
      '<button id="profileAddCustomLinkBtn" type="button" class="px-3 py-1 rounded-full border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-800 text-[11px] font-semibold hover:border-primary"><i class="fas fa-plus mr-1"></i>Add Custom Link</button></div>' +
      '<div id="profileCustomLinksWrap" class="space-y-2"></div>' +
      '</div></div>' +

      '<div class="md:col-span-2 pt-2 border-t border-slate-200/80 dark:border-white/10">' +
      '<label class="flex items-start gap-3 cursor-pointer">' +
      '<input id="profileLaunchEmails" type="checkbox" class="mt-1 rounded border-slate-300 text-primary focus:ring-primary">' +
      '<span><span class="block text-sm font-medium text-slate-800 dark:text-slate-100">Receive new program &amp; workshop launch emails</span>' +
      '<span class="block text-xs text-slate-500 dark:text-slate-400">Get notified when Zun Synthesis Academy opens new free workshops, courses, or scholarship cohorts.</span></span>' +
      '</label>' +
      '</div>' +
      '<div class="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2">' +
      '<div class="flex items-center gap-3">' +
      '<button id="profileSaveBtn" type="submit" class="px-6 py-2.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-sm font-semibold shadow-sm hover:opacity-95 transition-opacity">Save Changes</button>' +
      '<span id="profileSaveStatus" class="hidden text-sm font-medium" role="status"></span>' +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-4">' +
      '<button id="dashboardLogoutBtn" type="button" class="text-sm font-semibold text-slate-700 dark:text-slate-300 hover:underline">Log Out</button>' +
      '<button id="dashboardDeleteAccountBtn" type="button" class="text-sm font-semibold text-red-600 dark:text-red-400 hover:underline">Delete Account Permanently</button>' +
      '</div>' +
      '</div>' +
      '</form>';

    panel.appendChild(card);
    $('profileFullName').value = profile.full_name || '';
    $('profileEmail').value = (currentSession && currentSession.user && currentSession.user.email) || profile.email || '';
    $('profileInstitution').value = profile.institution || '';
    $('profileBio').value = profile.bio || '';
    $('profileBioCounter').textContent = ($('profileBio').value.length) + ' / 500';
    $('profileBio').addEventListener('input', function () {
      $('profileBioCounter').textContent = this.value.length + ' / 500';
    });
    $('profilePublishCommunity').checked = Boolean(profile.is_public_community);
    $('profilePublicEmail').value = profile.public_email || '';
    $('profileShowEmail').checked = Boolean(profile.show_email_publicly);
    $('profileResearchGate').value = profile.researchgate_url || '';
    $('profileScholar').value = profile.scholar_url || '';
    $('profileLinkedIn').value = profile.linkedin_url || '';
    $('profileGitHub').value = profile.github_url || '';
    $('profilePortfolio').value = profile.portfolio_url || '';
    $('profileLaunchEmails').checked = profile.receive_launch_emails !== false;

    var customWrap = $('profileCustomLinksWrap');
    function addCustomLinkRow(label, url) {
      var row = document.createElement('div');
      row.className = 'grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_auto] gap-2 items-center';
      row.innerHTML =
        '<input type="text" data-cl-label maxlength="40" placeholder="Label (e.g. ORCID)" class="rounded-xl px-3 py-2 text-xs bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
        '<input type="url" data-cl-url placeholder="https://..." class="rounded-xl px-3 py-2 text-xs bg-white dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
        '<button type="button" data-cl-remove aria-label="Remove link" class="px-2.5 py-2 rounded-xl text-xs font-semibold text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10"><i class="fas fa-trash"></i></button>';
      row.querySelector('[data-cl-label]').value = label || '';
      row.querySelector('[data-cl-url]').value = url || '';
      row.querySelector('[data-cl-remove]').addEventListener('click', function () { row.remove(); });
      customWrap.appendChild(row);
    }
    (Array.isArray(profile.custom_links) ? profile.custom_links : []).forEach(function (item) {
      if (item && item.url) addCustomLinkRow(item.label || '', item.url);
    });
    $('profileAddCustomLinkBtn').addEventListener('click', function () {
      if (customWrap.children.length >= 8) return;
      addCustomLinkRow('', '');
    });

    var previewBox = $('profileAvatarPreview');
    if (previewBox) {
      if (profile.avatar_url && /^https:\/\//i.test(profile.avatar_url)) {
        previewBox.innerHTML = '<img src="' + profile.avatar_url.replace(/"/g, '&quot;') + '" alt="Profile photo" class="w-full h-full object-cover">';
      } else {
        previewBox.textContent = initialsFrom(profile.full_name, profile.email);
      }
    }
    var avatarInput = $('profileAvatarInput');
    if (avatarInput) {
      avatarInput.addEventListener('change', async function () {
        var file = avatarInput.files && avatarInput.files[0];
        var st = $('profileAvatarStatus');
        if (!file || !st) return;
        st.classList.remove('hidden');
        try {
          if (!global.ZSA || !global.ZSA.imageUpload) {
            throw new Error('Image uploader is unavailable right now.');
          }
          st.textContent = 'Compressing image…';
          st.className = 'text-xs font-medium text-slate-500';
          var compressed = await global.ZSA.imageUpload.compressImage(file, 'avatar');
          if (previewBox) {
            previewBox.innerHTML = '<img src="' + compressed.previewUrl + '" alt="Preview" class="w-full h-full object-cover">';
          }
          st.textContent = compressed.summary + ' · Uploading…';
          var client = await getAuthClient();
          var path = 'avatars/' + currentSession.user.id + '/avatar.' + compressed.ext;
          var publicUrl = await global.ZSA.imageUpload.uploadToStorage(client, path, compressed);
          var bustUrl = publicUrl + '?v=' + Date.now();
          var upRes = await client
            .from('profiles')
            .update({ avatar_url: bustUrl })
            .eq('id', currentSession.user.id)
            .select(PROFILE_SELECT)
            .single();
          if (upRes.error) throw upRes.error;
          currentProfile = upRes.data;
          $('profileAvatarRemove').classList.remove('hidden');
          updateNavbar();
          if (global.ZSA.reviews) global.ZSA.reviews.loadApprovedReviews();
          st.textContent = compressed.summary + ' · Photo updated!';
          st.className = 'text-xs font-medium text-emerald-600 dark:text-emerald-400';
        } catch (err) {
          st.textContent = friendlyError(err);
          st.className = 'text-xs font-medium text-red-600 dark:text-red-400';
        } finally {
          avatarInput.value = '';
        }
      });
      $('profileAvatarRemove').addEventListener('click', async function () {
        var btn = this;
        var st = $('profileAvatarStatus');
        btn.disabled = true;
        try {
          var client = await getAuthClient();
          var res = await client.from('profiles').update({ avatar_url: '' }).eq('id', currentSession.user.id).select(PROFILE_SELECT).single();
          if (res.error) throw res.error;
          currentProfile = res.data;
          previewBox.textContent = initialsFrom(currentProfile.full_name, currentProfile.email);
          btn.classList.add('hidden');
          updateNavbar();
          if (global.ZSA.reviews) global.ZSA.reviews.loadApprovedReviews();
          st.textContent = 'Photo removed. The first letters of your name are shown instead.';
          st.className = 'text-xs font-medium text-emerald-600 dark:text-emerald-400';
        } catch (err) {
          st.textContent = friendlyError(err);
          st.className = 'text-xs font-medium text-red-600 dark:text-red-400';
        } finally {
          btn.disabled = false;
        }
      });
    }

    $('dashboardLogoutBtn').addEventListener('click', handleSignOut);
    $('dashboardDeleteAccountBtn').addEventListener('click', openDeleteAccountModal);
    $('zsaProfileForm').addEventListener('submit', async function (event) {
      event.preventDefault();
      var saveBtn = $('profileSaveBtn');
      var status = $('profileSaveStatus');
      var customLinks = [];
      Array.prototype.forEach.call(customWrap.children, function (row) {
        var lbl = row.querySelector('[data-cl-label]').value.trim();
        var url = row.querySelector('[data-cl-url]').value.trim();
        if (url) customLinks.push({ label: lbl, url: url });
      });
      var updates = {
        full_name: $('profileFullName').value.trim(),
        institution: $('profileInstitution').value.trim(),
        bio: $('profileBio').value.trim().slice(0, 500),
        is_public_community: $('profilePublishCommunity').checked,
        public_email: $('profilePublicEmail').value.trim(),
        show_email_publicly: $('profileShowEmail').checked,
        researchgate_url: $('profileResearchGate').value.trim(),
        scholar_url: $('profileScholar').value.trim(),
        linkedin_url: $('profileLinkedIn').value.trim(),
        github_url: $('profileGitHub').value.trim(),
        portfolio_url: $('profilePortfolio').value.trim(),
        custom_links: customLinks,
        receive_launch_emails: $('profileLaunchEmails').checked,
      };
      if (updates.full_name.length < 2) {
        status.textContent = 'Full name must be at least 2 characters.';
        status.className = 'text-sm font-medium text-red-600 dark:text-red-400';
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      status.classList.add('hidden');
      try {
        var client = await getAuthClient();
        var res = await client
          .from('profiles')
          .update(updates)
          .eq('id', currentSession.user.id)
          .select(PROFILE_SELECT)
          .single();
        if (res.error) throw res.error;
        currentProfile = res.data;
        updateNavbar();
        status.textContent = 'Profile saved.';
        status.className = 'text-sm font-medium text-emerald-600 dark:text-emerald-400';
      } catch (err) {
        status.textContent = friendlyError(err);
        status.className = 'text-sm font-medium text-red-600 dark:text-red-400';
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Changes';
      }
    });

    // Security / Change Password card inside Dashboard Profile tab.
    var secCard = document.createElement('div');
    secCard.className = 'lg:col-span-2 bg-white/85 dark:bg-slate-800/80 backdrop-blur-xl rounded-3xl border border-slate-200 dark:border-white/10 p-6 sm:p-8 shadow-sm';
    var user = currentSession && currentSession.user;
    if (isGoogleOnlyAccount(user)) {
      secCard.innerHTML =
        '<div class="flex items-start gap-3">' +
        '<div class="w-10 h-10 shrink-0 rounded-full bg-slate-100 dark:bg-slate-700/70 flex items-center justify-center text-slate-700 dark:text-slate-200"><i class="fab fa-google"></i></div>' +
        '<div>' +
        '<h3 class="text-lg font-heading font-bold text-slate-900 dark:text-white">Account Security</h3>' +
        '<p class="text-sm text-slate-600 dark:text-slate-400 mt-1">Your account signs in with Google. To change your password or 2-step verification, manage your security settings directly in your Google Account.</p>' +
        '</div></div>';
    } else {
      secCard.innerHTML =
        '<div class="mb-4">' +
        '<h3 class="text-lg font-heading font-bold text-slate-900 dark:text-white">Change Password</h3>' +
        '<p class="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Update the password used to sign in to your ZSA account.</p>' +
        '</div>' +
        '<form id="dashChangePasswordForm" class="grid grid-cols-1 md:grid-cols-2 gap-4">' +
        '<div>' +
        '<label for="dashNewPassword" class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">New Password</label>' +
        '<div class="relative">' +
        '<input id="dashNewPassword" type="password" minlength="8" required autocomplete="new-password" placeholder="At least 8 characters" class="w-full rounded-xl pl-4 pr-10 py-2.5 bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/40">' +
        '<button type="button" data-toggle-pw="dashNewPassword" aria-label="Toggle password visibility" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"><i class="fas fa-eye text-sm"></i></button>' +
        '</div>' +
        '<div class="mt-2"><div class="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div id="dashPwStrengthBar" class="h-full rounded-full transition-all duration-200" style="width:0%"></div></div><p id="dashPwStrengthLabel" class="text-[11px] text-slate-500 dark:text-slate-400 mt-1 h-4"></p></div>' +
        '</div>' +
        '<div>' +
        '<label for="dashConfirmPassword" class="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Confirm New Password</label>' +
        '<div class="relative">' +
        '<input id="dashConfirmPassword" type="password" minlength="8" required autocomplete="new-password" placeholder="Re-enter new password" class="w-full rounded-xl pl-4 pr-10 py-2.5 bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/40">' +
        '<button type="button" data-toggle-pw="dashConfirmPassword" aria-label="Toggle password visibility" class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"><i class="fas fa-eye text-sm"></i></button>' +
        '</div>' +
        '</div>' +
        '<div class="md:col-span-2 flex flex-wrap items-center gap-3">' +
        '<button id="dashPwSaveBtn" type="submit" class="px-5 py-2.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-dark-900 text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-60">Update Password</button>' +
        '<span id="dashPwStatus" class="hidden text-sm font-medium" role="status"></span>' +
        '</div></form>';
    }
    panel.appendChild(secCard);
    bindPasswordToggleButtons(secCard);

    var dashNewPw = $('dashNewPassword');
    if (dashNewPw) {
      dashNewPw.addEventListener('input', function () {
        updateStrengthUI(dashNewPw, $('dashPwStrengthBar'), $('dashPwStrengthLabel'));
      });
    }
    var dashPwForm = $('dashChangePasswordForm');
    if (dashPwForm) {
      dashPwForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        var pw1 = $('dashNewPassword').value;
        var pw2 = $('dashConfirmPassword').value;
        var statusEl = $('dashPwStatus');
        var btn = $('dashPwSaveBtn');
        statusEl.classList.add('hidden');
        if (pw1.length < 8) {
          statusEl.textContent = 'Password must be at least 8 characters.';
          statusEl.className = 'text-sm font-medium text-red-600 dark:text-red-400';
          return;
        }
        if (pw1 !== pw2) {
          statusEl.textContent = 'Passwords do not match.';
          statusEl.className = 'text-sm font-medium text-red-600 dark:text-red-400';
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Updating…';
        try {
          var client = await getAuthClient();
          var res = await client.auth.updateUser({ password: pw1 });
          if (res.error) throw res.error;
          dashPwForm.reset();
          updateStrengthUI($('dashNewPassword'), $('dashPwStrengthBar'), $('dashPwStrengthLabel'));
          statusEl.textContent = 'Password updated successfully.';
          statusEl.className = 'text-sm font-medium text-emerald-600 dark:text-emerald-400';
        } catch (err) {
          statusEl.textContent = friendlyError(err);
          statusEl.className = 'text-sm font-medium text-red-600 dark:text-red-400';
        } finally {
          btn.disabled = false;
          btn.textContent = 'Update Password';
        }
      });
    }
  }

  async function renderCertificatesTab(panel) {
    panel.innerHTML = '<div class="lg:col-span-2 bg-white/80 dark:bg-slate-800/70 rounded-3xl border border-slate-200 dark:border-white/10 p-8 text-center text-slate-500">Loading your certificates…</div>';
    try {
      var certs = await fetchMyCertificates();
      panel.innerHTML = '';
      if (!certs.length) {
        panel.innerHTML =
          '<div class="lg:col-span-2 bg-white/80 dark:bg-slate-800/70 backdrop-blur-xl rounded-3xl border border-dashed border-slate-300 dark:border-white/15 p-8 text-center">' +
          '<p class="text-slate-700 dark:text-slate-200 font-semibold">No certificates linked to your account yet.</p>' +
          '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Certificates issued to your verified email or phone number will appear here automatically.</p>' +
          '<a href="/verify.html" class="inline-flex mt-4 px-5 py-2.5 rounded-full border border-slate-300 dark:border-white/15 text-sm font-semibold hover:border-primary transition-colors">Search Certificate Registry</a>' +
          '</div>';
        return;
      }

      certs.forEach(function (cert) {
        var card = document.createElement('article');
        card.className = 'bg-white/85 dark:bg-slate-800/80 backdrop-blur-xl rounded-3xl border border-slate-200 dark:border-white/10 p-6 shadow-sm flex flex-col justify-between gap-5';
        var verifyUrl = '/verify.html?id=' + encodeURIComponent(cert.verify_code);

        var tier = String(cert.program_tier || 'free').toLowerCase() === 'paid' ? 'paid' : 'free';
        var typeLabel = String(cert.certificate_type || (tier === 'paid' ? 'completion' : 'participation')).replace(/_/g, ' ');
        var tierBadgeClass = tier === 'paid'
          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
          : 'bg-teal-500/15 text-teal-800 dark:text-teal-300';

        card.innerHTML =
          '<div>' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
          '<div class="flex flex-wrap items-center gap-1.5">' +
          '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide ' + tierBadgeClass + '">' + tier + '</span>' +
          '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-[11px] font-semibold capitalize"></span>' +
          '</div>' +
          '<span class="text-xs font-mono text-slate-500 dark:text-slate-400"></span>' +
          '</div>' +
          '<h3 class="text-lg font-bold text-slate-900 dark:text-white leading-snug"></h3>' +
          '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1"></p>' +
          '</div>' +
          '<div class="flex flex-wrap gap-2.5">' +
          '<a href="' + verifyUrl + '" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-sm font-semibold hover:opacity-95 transition-opacity">View Certificate</a>' +
          '<a href="' + verifyUrl + '" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/15 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-primary transition-colors">Download PDF</a>' +
          '<a href="' + verifyUrl + '" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/15 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-primary transition-colors">Download PNG</a>' +
          '</div>';

        card.querySelector('.capitalize').textContent = typeLabel;
        card.querySelector('.font-mono').textContent = cert.verify_code;
        card.querySelector('h3').textContent = cert.course_title;
        card.querySelector('p').textContent = 'Issued ' + formatDateShort(cert.issue_date);
        panel.appendChild(card);
      });
    } catch (err) {
      panel.innerHTML = '';
      setDashboardError(friendlyError(err));
    }
  }

  async function renderEnrollmentsTab(panel) {
    panel.innerHTML = '<div class="lg:col-span-2 bg-white/80 dark:bg-slate-800/70 rounded-3xl border border-slate-200 dark:border-white/10 p-8 text-center text-slate-500">Loading your enrollments…</div>';
    try {
      var list = global.ZSA && global.ZSA.checkout ? await global.ZSA.checkout.getMyEnrollments() : [];
      var programs = (global.ZSA && global.ZSA.checkout && global.ZSA.checkout.loadPrograms)
        ? await global.ZSA.checkout.loadPrograms().catch(function () { return []; })
        : [];
      var progByKey = {};
      programs.forEach(function (p) {
        if (p.id) progByKey[p.id] = p;
        if (p.slug) progByKey[p.slug] = p;
      });
      var matchedProgs = [];
      list.forEach(function (row) {
        var mp = progByKey[row.program_id];
        if (mp && row.status === 'approved' && matchedProgs.indexOf(mp) === -1) matchedProgs.push(mp);
      });
      var progressMap = (global.ZSA && global.ZSA.coursePlayer && matchedProgs.length)
        ? await global.ZSA.coursePlayer.getEnrolledProgressSummary(matchedProgs)
        : {};

      panel.innerHTML = '';
      if (!list.length) {
        panel.innerHTML =
          '<div class="lg:col-span-2 bg-white/80 dark:bg-slate-800/70 backdrop-blur-xl rounded-3xl border border-dashed border-slate-300 dark:border-white/15 p-8 text-center">' +
          '<p class="text-slate-700 dark:text-slate-200 font-semibold">No program enrollments yet.</p>' +
          '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Enroll in any free or paid program from the Programs section to track your status here.</p>' +
          '<a href="#services" onclick="closeStudentDashboard()" class="inline-flex mt-4 px-5 py-2.5 rounded-full border border-slate-300 dark:border-white/15 text-sm font-semibold hover:border-primary transition-colors">Explore Programs</a>' +
          '</div>';
        return;
      }

      list.forEach(function (row) {
        var isWaiver = row.payment_method === 'waiver';
        var isFree = row.payment_method === 'free';
        var methodBadge = isFree ? 'Free' : isWaiver ? 'Scholarship / Waiver' : 'Paid · ' + String(row.payment_method || '').toUpperCase();
        var methodCls = isFree
          ? 'bg-teal-500/15 text-teal-800 dark:text-teal-300'
          : isWaiver
            ? 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300'
            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300';

        var statusLabel = 'Pending Verification';
        var statusCls = 'bg-amber-500/15 text-amber-800 dark:text-amber-300';
        if (row.status === 'approved') {
          statusLabel = isWaiver ? 'Scholarship Approved' : 'Approved / Enrolled';
          statusCls = 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300';
        } else if (row.status === 'rejected') {
          statusLabel = 'Rejected';
          statusCls = 'bg-red-500/15 text-red-700 dark:text-red-300';
        } else if (isWaiver) {
          statusLabel = 'Under Review';
        }

        var card = document.createElement('article');
        card.className = 'bg-white/85 dark:bg-slate-800/80 backdrop-blur-xl rounded-3xl border border-slate-200 dark:border-white/10 p-6 shadow-sm space-y-3';

        var top = document.createElement('div');
        top.className = 'flex flex-wrap items-center justify-between gap-2';
        var leftBadges = document.createElement('div');
        leftBadges.className = 'flex flex-wrap gap-1.5';
        var mb = document.createElement('span');
        mb.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide ' + methodCls;
        mb.textContent = methodBadge;
        var sb = document.createElement('span');
        sb.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ' + statusCls;
        sb.textContent = statusLabel;
        leftBadges.append(mb, sb);
        var dateEl = document.createElement('span');
        dateEl.className = 'text-xs text-slate-500 dark:text-slate-400';
        dateEl.textContent = formatDateShort(row.created_at);
        top.append(leftBadges, dateEl);

        var title = document.createElement('h3');
        title.className = 'text-lg font-bold text-slate-900 dark:text-white leading-snug';
        title.textContent = row.program_title;

        var meta = document.createElement('div');
        meta.className = 'grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300';
        [
          ['Ref Code', row.reference_code || '—'],
          ['TrxID', row.trx_id || '—'],
          ['Program Fee', 'BDT ' + Number(row.program_fee_bdt || 0).toLocaleString('en-US')],
          ['Amount Sent', 'BDT ' + Number(row.amount_bdt || 0).toLocaleString('en-US')],
        ].forEach(function (pair) {
          var box = document.createElement('div');
          var lbl = document.createElement('span');
          lbl.className = 'block text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400';
          lbl.textContent = pair[0];
          var val = document.createElement('span');
          val.className = 'font-mono font-semibold text-slate-800 dark:text-slate-100';
          val.textContent = pair[1];
          box.append(lbl, val);
          meta.appendChild(box);
        });

        card.append(top, title, meta);

        var linkedProg = progByKey[row.program_id] || null;
        var summary = linkedProg ? (progressMap[linkedProg.id] || { total: 0, completed: 0, percent: 0 }) : null;
        var isLmsCourse = Boolean(
          row.status === 'approved' &&
          linkedProg &&
          (linkedProg.course_mode === 'recorded' || linkedProg.course_mode === 'hybrid' || (summary && summary.total > 0))
        );
        if (isLmsCourse && global.ZSA && global.ZSA.coursePlayer) {
          var accessInfo = global.ZSA.coursePlayer.computeAccessInfo(linkedProg, row);
          var lmsBox = document.createElement('div');
          lmsBox.className = 'rounded-2xl border border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-dark-900/50 p-3.5 space-y-2.5';

          var lmsHead = document.createElement('div');
          lmsHead.className = 'flex flex-wrap items-center justify-between gap-2 text-xs';
          var progTxt = document.createElement('span');
          progTxt.className = 'font-semibold text-slate-700 dark:text-slate-200';
          progTxt.textContent = summary.total > 0
            ? 'Progress: ' + summary.completed + ' / ' + summary.total + ' lessons (' + summary.percent + '%)'
            : '0 lessons published yet';
          var accBadge = document.createElement('span');
          accBadge.className = accessInfo.expired
            ? 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/15 text-red-700 dark:text-red-300'
            : 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
          accBadge.textContent = accessInfo.label;
          lmsHead.append(progTxt, accBadge);

          var track = document.createElement('div');
          track.className = 'w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden';
          var fill = document.createElement('div');
          fill.className = 'h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300';
          fill.style.width = summary.percent + '%';
          track.appendChild(fill);

          var btnRow = document.createElement('div');
          btnRow.className = 'flex flex-wrap gap-2 pt-0.5';
          var watchBtn = document.createElement('button');
          watchBtn.type = 'button';
          if (accessInfo.expired) {
            watchBtn.disabled = true;
            watchBtn.className = 'px-4 py-1.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 dark:text-slate-400 text-xs font-semibold cursor-not-allowed';
            watchBtn.textContent = 'Access Expired';
          } else {
            watchBtn.className = 'px-4 py-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-bold hover:opacity-95 transition-opacity';
            watchBtn.textContent = summary.completed > 0 && summary.completed < summary.total
              ? 'Continue Course'
              : summary.completed === summary.total && summary.total > 0
                ? 'Rewatch Course'
                : 'Start Course';
            watchBtn.addEventListener('click', function () {
              global.ZSA.coursePlayer.openCourse(linkedProg, row);
            });
          }
          btnRow.appendChild(watchBtn);

          if (summary.total > 0 && summary.completed === summary.total && linkedProg.auto_unlock_certificate !== false) {
            var certBtn = document.createElement('button');
            certBtn.type = 'button';
            certBtn.className = 'px-4 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors';
            certBtn.textContent = 'Claim / View Certificate';
            certBtn.addEventListener('click', function () {
              global.ZSA.coursePlayer.claimCertificateForProgram(linkedProg, certBtn);
            });
            btnRow.appendChild(certBtn);
          }

          lmsBox.append(lmsHead, track, btnRow);
          card.appendChild(lmsBox);
        }

        if (row.admin_note) {
          var note = document.createElement('p');
          note.className = 'text-xs rounded-xl bg-slate-100 dark:bg-dark-900/50 border border-slate-200 dark:border-white/10 px-3 py-2 text-slate-700 dark:text-slate-300';
          note.textContent = 'Admin note: ' + row.admin_note;
          card.appendChild(note);
        }

        if (isWaiver) {
          var details = document.createElement('details');
          details.className = 'text-xs text-slate-600 dark:text-slate-300 pt-1';
          var summaryEl = document.createElement('summary');
          summaryEl.className = 'cursor-pointer font-semibold text-primary';
          summaryEl.textContent = 'View submitted waiver application';
          var body = document.createElement('div');
          body.className = 'mt-2 space-y-1.5 rounded-xl bg-slate-50 dark:bg-dark-900/40 border border-slate-200 dark:border-white/10 p-3';
          [
            ['Requested', row.waiver_type ? row.waiver_type.toUpperCase() : '—'],
            ['Institution', row.institution || '—'],
            ['Status', row.academic_status || '—'],
            ['Reason', row.waiver_reason || '—'],
            ['Motivation', row.waiver_motivation || '—'],
          ].forEach(function (pair) {
            var line = document.createElement('p');
            var strong = document.createElement('strong');
            strong.textContent = pair[0] + ': ';
            line.append(strong, document.createTextNode(pair[1]));
            body.appendChild(line);
          });
          details.append(summaryEl, body);
          card.appendChild(details);
        }

        panel.appendChild(card);
      });
    } catch (err) {
      panel.innerHTML = '';
      setDashboardError(friendlyError(err));
    }
  }

  function renderDashboardTab(tab) {
    activeTab = tab || activeTab;
    document.querySelectorAll('[data-dashboard-tab]').forEach(function (button) {
      var isActive = button.dataset.dashboardTab === activeTab;
      button.className = isActive
        ? 'dashboard-tab px-5 py-2.5 rounded-full bg-primary text-white font-semibold whitespace-nowrap text-sm'
        : 'dashboard-tab px-5 py-2.5 rounded-full bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-white/10 font-semibold whitespace-nowrap text-sm';
    });
    var panel = $('studentDashboardPanel');
    if (!panel) return;
    setDashboardError('');
    panel.innerHTML = '';
    if (activeTab === 'certificates') {
      renderCertificatesTab(panel);
    } else if (activeTab === 'enrollments') {
      renderEnrollmentsTab(panel);
    } else {
      renderProfileTab(panel);
    }
  }

  global.openStudentDashboard = async function (tab) {
    toggleProfileMenu(false);
    if (!currentSession || !currentSession.user) {
      openJoinModal('login');
      setAuthMessage('Please log in to access your dashboard.', true);
      return;
    }
    var modal = $('studentDashboard');
    if (!modal) return;
    modal.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
    setDashboardError('');
    try {
      await fetchProfile();
    } catch (err) {
      setDashboardError(friendlyError(err));
    }
    updateNavbar();
    renderDashboardTab(tab || 'profile');
  };

  global.closeStudentDashboard = function () {
    var modal = $('studentDashboard');
    if (modal) modal.classList.add('hidden');
    document.body.classList.remove('overflow-hidden');
  };

  async function handleSignOut() {
    try {
      var client = await getAuthClient();
      await client.auth.signOut();
    } catch (_) {}
    currentSession = null;
    currentProfile = null;
    toggleProfileMenu(false);
    global.closeStudentDashboard();
    updateNavbar();
  }

  function wireEvents() {
    var toggleBtn = $('studentAuthModeToggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        if (currentMode === 'signup') setAuthMode('login');
        else if (currentMode === 'login') setAuthMode('signup');
        else if (currentMode === 'verify') setAuthMode('signup');
        else {
          recoveryVerified = false;
          setAuthMode('login');
        }
      });
    }

    var googleBtn = $('googleAuthBtn');
    if (googleBtn) {
      googleBtn.addEventListener('click', async function () {
        setAuthMessage('');
        googleBtn.disabled = true;
        var span = googleBtn.querySelector('span');
        var origLabel = span ? span.textContent : 'Continue with Google';
        if (span) span.textContent = 'Redirecting to Google…';
        try {
          var client = await getAuthClient();
          var res = await client.auth.signInWithOAuth({
            provider: 'google',
            options: {
              redirectTo: getAuthRedirectUrl('/'),
            },
          });
          if (res.error) throw res.error;
        } catch (err) {
          setAuthMessage(friendlyError(err), true);
          googleBtn.disabled = false;
          if (span) span.textContent = origLabel;
        }
      });
    }

    var forgotBtn = $('forgotPasswordBtn');
    if (forgotBtn) {
      forgotBtn.addEventListener('click', function () {
        recoveryVerified = false;
        setAuthMode('forgot');
      });
    }

    var pwInput = $('studentPassword');
    if (pwInput) {
      pwInput.addEventListener('input', function () {
        updateStrengthUI(pwInput, $('passwordStrengthBar'), $('passwordStrengthLabel'));
      });
    }

    var resetNewPw = $('resetNewPassword');
    if (resetNewPw) {
      resetNewPw.addEventListener('input', function () {
        updateStrengthUI(resetNewPw, $('resetStrengthBar'), $('resetStrengthLabel'));
      });
    }

    bindPasswordToggleButtons(document);

    var authForm = $('studentAuthForm');
    if (authForm) {
      authForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        var submitBtn = $('studentAuthSubmit');
        var email = $('studentEmail').value.trim();
        var password = $('studentPassword').value;
        var fullName = $('studentFullName').value.trim();

        setAuthMessage('');
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setAuthMessage('Please enter a valid email address.', true);
          return;
        }
        if (currentMode === 'signup' && fullName.length < 2) {
          setAuthMessage('Please enter your full name.', true);
          return;
        }
        if (currentMode === 'signup' && password.length < 8) {
          setAuthMessage('Password must be at least 8 characters.', true);
          return;
        }

        var origText = submitBtn.textContent;
        submitBtn.disabled = true;
        submitBtn.textContent = 'Please wait…';

        try {
          var client = await getAuthClient();
          if (currentMode === 'signup') {
            var signUpRes = await client.auth.signUp({
              email: email,
              password: password,
              options: { data: { full_name: fullName } },
            });
            if (signUpRes.error) throw signUpRes.error;
            pendingVerifyEmail = email;
            if (signUpRes.data && signUpRes.data.session) {
              currentSession = signUpRes.data.session;
              await fetchProfile().catch(function () {});
              updateNavbar();
              closeJoinModal();
              global.openStudentDashboard('profile');
              return;
            }
            setAuthMode('verify', 'We sent a 6-digit verification code to ' + email + '.', false);
            startResendCooldown();
          } else if (currentMode === 'login') {
            var signInRes = await client.auth.signInWithPassword({ email: email, password: password });
            if (signInRes.error) {
              if (/email not confirmed/i.test(signInRes.error.message || '')) {
                pendingVerifyEmail = email;
                setAuthMode('verify', 'Your email is not verified yet. Enter the 6-digit code or resend it.', true);
                return;
              }
              throw signInRes.error;
            }
            currentSession = signInRes.data.session;
            await fetchProfile().catch(function () {});
            updateNavbar();
            closeJoinModal();
            global.openStudentDashboard('profile');
          } else if (currentMode === 'forgot') {
            pendingVerifyEmail = email;
            recoveryVerified = false;
            var resetRes = await client.auth.resetPasswordForEmail(email, {
              redirectTo: getAuthRedirectUrl('/#home'),
            });
            if (resetRes.error && /rate limit|too many requests|for security purposes/i.test(resetRes.error.message || '')) {
              throw resetRes.error;
            }
            setAuthMode(
              'recovery-otp',
              'If an account exists for that email, we have sent a verification code / reset link.',
              false
            );
            startResendCooldown();
          }
        } catch (err) {
          setAuthMessage(friendlyError(err), true);
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = origText;
        }
      });
    }

    var otpForm = $('otpVerifyForm');
    if (otpForm) {
      otpForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        var code = digitsOnly($('otpCodeInput').value).slice(0, 6);
        var btn = $('otpVerifySubmit');
        var origBtnText = btn.textContent;
        if (code.length !== 6) {
          setAuthMessage('Please enter the 6-digit verification code.', true);
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Verifying…';
        setAuthMessage('');
        try {
          var client = await getAuthClient();
          var verifyType = otpFlow === 'recovery' ? 'recovery' : 'signup';
          var res = await client.auth.verifyOtp({
            email: pendingVerifyEmail,
            token: code,
            type: verifyType,
          });
          if (res.error) throw res.error;
          currentSession = res.data.session;
          $('otpCodeInput').value = '';
          if (otpFlow === 'recovery') {
            recoveryVerified = true;
            setAuthMode('reset-password', 'Verification successful. Please set your new password.', false);
            return;
          }
          await fetchProfile().catch(function () {});
          updateNavbar();
          closeJoinModal();
          global.openStudentDashboard('profile');
        } catch (err) {
          setAuthMessage(friendlyError(err), true);
        } finally {
          btn.disabled = false;
          btn.textContent = origBtnText;
        }
      });
    }

    var resetForm = $('resetPasswordForm');
    if (resetForm) {
      resetForm.addEventListener('submit', async function (event) {
        event.preventDefault();
        if (!recoveryVerified || !currentSession) {
          setAuthMode('forgot', 'Please verify your email first before resetting your password.', true);
          return;
        }
        var pw1 = $('resetNewPassword').value;
        var pw2 = $('resetConfirmPassword').value;
        var btn = $('resetPasswordSubmit');
        if (pw1.length < 8) {
          setAuthMessage('Password must be at least 8 characters.', true);
          return;
        }
        if (pw1 !== pw2) {
          setAuthMessage('Passwords do not match. Please re-enter them.', true);
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Updating password…';
        setAuthMessage('');
        try {
          var client = await getAuthClient();
          var res = await client.auth.updateUser({ password: pw1 });
          if (res.error) throw res.error;
          recoveryVerified = false;
          resetForm.reset();
          updateStrengthUI($('resetNewPassword'), $('resetStrengthBar'), $('resetStrengthLabel'));
          await fetchProfile().catch(function () {});
          updateNavbar();
          closeJoinModal();
          global.openStudentDashboard('profile');
          var statusEl = $('dashPwStatus');
          if (statusEl) {
            statusEl.textContent = 'Your password has been updated successfully.';
            statusEl.className = 'text-sm font-medium text-emerald-600 dark:text-emerald-400';
          }
        } catch (err) {
          setAuthMessage(friendlyError(err), true);
        } finally {
          btn.disabled = false;
          btn.textContent = 'Update Password & Log In';
        }
      });
    }

    var resendBtn = $('otpResendBtn');
    if (resendBtn) {
      resendBtn.addEventListener('click', async function () {
        if (!pendingVerifyEmail || resendRemaining > 0) return;
        try {
          var client = await getAuthClient();
          if (otpFlow === 'recovery') {
            var recRes = await client.auth.resetPasswordForEmail(pendingVerifyEmail, {
              redirectTo: getAuthRedirectUrl('/#home'),
            });
            if (recRes.error && /rate limit|too many requests|for security purposes/i.test(recRes.error.message || '')) {
              throw recRes.error;
            }
            setAuthMessage('If an account exists for that email, we have sent a new verification code / reset link.', false);
          } else {
            var res = await client.auth.resend({ type: 'signup', email: pendingVerifyEmail });
            if (res.error) throw res.error;
            setAuthMessage('A new 6-digit code has been sent to ' + pendingVerifyEmail + '.', false);
          }
          startResendCooldown();
        } catch (err) {
          setAuthMessage(friendlyError(err), true);
        }
      });
    }

    var dashTrigger = $('studentDashboardNav');
    if (dashTrigger) {
      dashTrigger.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleProfileMenu();
      });
    }
    var menuDashboard = $('navMenuDashboard');
    if (menuDashboard) menuDashboard.addEventListener('click', function () { global.openStudentDashboard('profile'); });
    var menuEnroll = $('navMenuEnrollments');
    if (menuEnroll) menuEnroll.addEventListener('click', function () { global.openStudentDashboard('enrollments'); });
    var menuCerts = $('navMenuCertificates');
    if (menuCerts) menuCerts.addEventListener('click', function () { global.openStudentDashboard('certificates'); });
    var menuLogout = $('navMenuLogout');
    if (menuLogout) menuLogout.addEventListener('click', handleSignOut);

    var mobileCerts = $('mobileMyCertsNav');
    if (mobileCerts) mobileCerts.addEventListener('click', function () { global.openStudentDashboard('certificates'); });
    var mobileLogout = $('mobileLogoutNav');
    if (mobileLogout) mobileLogout.addEventListener('click', handleSignOut);

    document.addEventListener('click', function (event) {
      var wrap = $('navProfileWrap');
      if (wrap && !wrap.contains(event.target)) toggleProfileMenu(false);
    });

    document.querySelectorAll('[data-dashboard-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        renderDashboardTab(btn.dataset.dashboardTab);
      });
    });
  }

  async function init() {
    wireEvents();
    updateNavbar();
    try {
      var client = await getAuthClient();
      var hadAuthCallback = /(?:access_token|refresh_token|error_description)=/i.test(window.location.hash || '')
        || /[?&]code=/.test(window.location.search || '');
      var sessionRes = await client.auth.getSession();
      currentSession = sessionRes.data && sessionRes.data.session;
      if (currentSession && currentSession.user) {
        await fetchProfile().catch(function () {});
        if (hadAuthCallback) clearAuthParamsFromUrl();
      }
      updateNavbar();

      // Support deep link /?dashboard=profile from ZSA Community page
      try {
        var params = new URLSearchParams(window.location.search || '');
        if (params.get('dashboard') === 'profile') {
          if (currentSession && currentSession.user) {
            global.openStudentDashboard('profile');
          } else {
            openJoinModal('login');
          }
        }
      } catch (_) {}

      client.auth.onAuthStateChange(function (event, session) {
        currentSession = session;
        if (event === 'PASSWORD_RECOVERY' && session) {
          recoveryVerified = true;
          clearAuthParamsFromUrl();
          openJoinModal('reset-password');
          setAuthMessage('Recovery link verified. Please set your new password.', false);
          return;
        }
        if (session && session.user) {
          if (event === 'SIGNED_IN') clearAuthParamsFromUrl();
          fetchProfile().then(updateNavbar).catch(updateNavbar);
        } else {
          currentProfile = null;
          updateNavbar();
        }
      });
    } catch (err) {
      console.warn('[ZSA auth init]', err);
    }
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.auth = {
    getClient: getAuthClient,
    getSession: function () { return currentSession; },
    getProfile: function () { return currentProfile; },
    initials: initialsFrom,
    openDashboard: global.openStudentDashboard,
    openAuthModal: openJoinModal,
    signOut: handleSignOut,
    evaluatePasswordStrength: evaluatePasswordStrength,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
