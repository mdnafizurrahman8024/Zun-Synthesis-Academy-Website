(function (global) {
  'use strict';

  var YT_API_PROMISE = null;
  var COMPLETION_THRESHOLD = 0.90;
  var SAVE_INTERVAL_MS = 5000;

  var state = {
    open: false,
    program: null,
    enrollment: null,
    previewOnly: false,
    modules: [],
    progressByModule: {},
    activeModule: null,
    accessInfo: null,
    player: null,
    playerReady: false,
    trackTimer: null,
    lastSamplePos: null,
    lastSaveAt: 0,
    watchedRanges: [],
    videoDuration: 0,
    currentPos: 0,
    isCompleted: false,
    resumePendingPos: 0,
    skipNoticeTimer: null,
    toastTimer: null,
    saving: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function extractYouTubeVideoId(input) {
    var raw = String(input || '').trim();
    if (!raw) return '';
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
    try {
      var u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
      var host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
      var candidate = '';
      if (host === 'youtu.be') {
        candidate = u.pathname.split('/').filter(Boolean)[0] || '';
      } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/watch') {
          candidate = u.searchParams.get('v') || '';
        } else {
          var m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
          if (m) candidate = m[1];
        }
      }
      return /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : '';
    } catch (_) {
      return '';
    }
  }

  function getThumbnailUrl(urlOrId) {
    var id = extractYouTubeVideoId(urlOrId);
    return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : '';
  }

  function isSafeHttpsUrl(url) {
    var raw = String(url || '').trim();
    return /^https?:\/\//i.test(raw) ? raw : '';
  }

  function formatTime(sec) {
    var total = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return h > 0 ? h + ':' + pad(m) + ':' + pad(s) : pad(m) + ':' + pad(s);
  }

  function formatDateShort(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function normalizeRanges(ranges) {
    if (!Array.isArray(ranges)) return [];
    var clean = [];
    for (var i = 0; i < ranges.length; i++) {
      var pair = ranges[i];
      if (!Array.isArray(pair) || pair.length < 2) continue;
      var a = Math.max(0, Math.floor(Number(pair[0]) || 0));
      var b = Math.max(0, Math.floor(Number(pair[1]) || 0));
      if (b > a) clean.push([a, b]);
    }
    if (!clean.length) return [];
    clean.sort(function (x, y) { return x[0] - y[0] || x[1] - y[1]; });
    var merged = [clean[0]];
    for (var j = 1; j < clean.length; j++) {
      var last = merged[merged.length - 1];
      if (clean[j][0] <= last[1] + 1) {
        if (clean[j][1] > last[1]) last[1] = clean[j][1];
      } else {
        merged.push(clean[j]);
      }
    }
    return merged;
  }

  function addWatchedSegment(ranges, startSec, endSec) {
    var a = Math.max(0, Math.floor(startSec));
    var b = Math.max(0, Math.ceil(endSec));
    if (b <= a) return ranges;
    var next = ranges.slice();
    next.push([a, b]);
    return normalizeRanges(next);
  }

  function sumRangesSeconds(ranges) {
    var total = 0;
    for (var i = 0; i < ranges.length; i++) {
      total += Math.max(0, ranges[i][1] - ranges[i][0]);
    }
    return total;
  }

  function computePercent(watchedSec, durationSec) {
    var dur = Number(durationSec) || 0;
    if (dur <= 0) return 0;
    return Math.min(100, Math.round((Math.max(0, Number(watchedSec) || 0) / dur) * 1000) / 10);
  }

  function computeAccessInfo(program, enrollment) {
    if (!enrollment) {
      return { expired: false, expiresAt: null, label: 'Preview Mode', remainingDays: null };
    }
    var expiresAt = null;
    if (enrollment.access_expires_at) {
      expiresAt = new Date(enrollment.access_expires_at);
    } else if (program && Number(program.access_duration_days) > 0) {
      var baseIso = enrollment.reviewed_at || enrollment.created_at;
      var base = baseIso ? new Date(baseIso) : new Date();
      if (!isNaN(base.getTime())) {
        expiresAt = new Date(base.getTime() + Number(program.access_duration_days) * 86400000);
      }
    }
    if (!expiresAt || isNaN(expiresAt.getTime())) {
      return { expired: false, expiresAt: null, label: 'Lifetime Access', remainingDays: null };
    }
    var diffMs = expiresAt.getTime() - Date.now();
    if (diffMs <= 0) {
      return {
        expired: true,
        expiresAt: expiresAt.toISOString(),
        label: 'Access Expired (' + formatDateShort(expiresAt.toISOString()) + ')',
        remainingDays: 0,
      };
    }
    var days = Math.ceil(diffMs / 86400000);
    return {
      expired: false,
      expiresAt: expiresAt.toISOString(),
      label: days + ' day' + (days === 1 ? '' : 's') + ' left · until ' + formatDateShort(expiresAt.toISOString()),
      remainingDays: days,
    };
  }

  function computeCourseSummary(modules, progressByModule) {
    var total = Array.isArray(modules) ? modules.length : 0;
    if (total === 0) return { total: 0, completed: 0, percent: 0 };
    var completed = 0;
    for (var i = 0; i < total; i++) {
      var p = progressByModule[modules[i].id];
      if (p && p.is_completed) completed += 1;
    }
    return {
      total: total,
      completed: completed,
      percent: Math.round((completed / total) * 100),
    };
  }

  function localStorageKey(userId, moduleId) {
    return 'zsa-cp:' + (userId || 'guest') + ':' + moduleId;
  }

  function readLocalBackup(userId, moduleId) {
    try {
      var raw = localStorage.getItem(localStorageKey(userId, moduleId));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function writeLocalBackup(userId, moduleId, data) {
    try {
      localStorage.setItem(localStorageKey(userId, moduleId), JSON.stringify(data));
    } catch (_) {}
  }

  function loadYouTubeApi() {
    if (global.YT && global.YT.Player) return Promise.resolve(global.YT);
    if (YT_API_PROMISE) return YT_API_PROMISE;
    YT_API_PROMISE = new Promise(function (resolve, reject) {
      var prev = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = function () {
        if (typeof prev === 'function') prev();
        resolve(global.YT);
      };
      var script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = function () {
        YT_API_PROMISE = null;
        reject(new Error('Could not load YouTube IFrame Player API.'));
      };
      document.head.appendChild(script);
    });
    return YT_API_PROMISE;
  }

  function getAuthClientAndSession() {
    if (!global.ZSA || !global.ZSA.auth || typeof global.ZSA.auth.getClient !== 'function') {
      return Promise.reject(new Error('Authentication client unavailable.'));
    }
    return global.ZSA.auth.getClient().then(function (client) {
      var session = global.ZSA.auth.getSession ? global.ZSA.auth.getSession() : null;
      return { client: client, session: session };
    });
  }

  function showToast(text) {
    var el = $('zsaPlayerToast');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.classList.add('hidden'); }, 4000);
  }

  function showSkipNotice(text) {
    var el = $('zsaPlayerSkipNotice');
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(state.skipNoticeTimer);
    state.skipNoticeTimer = setTimeout(function () { el.classList.add('hidden'); }, 3500);
  }

  function ensureModal() {
    if ($('zsaCoursePlayerModal')) return $('zsaCoursePlayerModal');
    var modal = document.createElement('div');
    modal.id = 'zsaCoursePlayerModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'zsaPlayerCourseTitle');
    modal.className = 'fixed inset-0 z-[150] hidden items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto';

    modal.innerHTML =
      '<div class="relative w-full max-w-6xl my-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden max-h-[95vh] flex flex-col">' +
      // Top bar
      '<div class="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-slate-900 shrink-0">' +
      '<div class="min-w-0">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<span id="zsaPlayerModeBadge" class="inline-flex items-center px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-bold uppercase tracking-wider">Recorded Course</span>' +
      '<span id="zsaPlayerAccessBadge" class="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">Lifetime Access</span>' +
      '</div>' +
      '<h3 id="zsaPlayerCourseTitle" class="text-base sm:text-xl font-heading font-bold text-slate-900 dark:text-white truncate mt-0.5">Course</h3>' +
      '</div>' +
      '<div class="flex items-center gap-2.5 shrink-0">' +
      '<div class="hidden sm:block text-right">' +
      '<p id="zsaPlayerOverallText" class="text-xs font-semibold text-slate-700 dark:text-slate-200">0 / 0 lessons · 0%</p>' +
      '<div class="w-36 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden mt-1"><div id="zsaPlayerOverallBar" class="h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300" style="width:0%"></div></div>' +
      '</div>' +
      '<button id="zsaPlayerCloseBtn" type="button" aria-label="Close course player" class="w-9 h-9 rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:text-red-500 transition-colors"><i class="fas fa-times"></i></button>' +
      '</div></div>' +

      // Mobile overall progress bar
      '<div class="sm:hidden px-4 py-2 border-b border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 shrink-0">' +
      '<div class="flex justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1"><span>Course Progress</span><span id="zsaPlayerOverallTextMob">0 / 0 · 0%</span></div>' +
      '<div class="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div id="zsaPlayerOverallBarMob" class="h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300" style="width:0%"></div></div>' +
      '</div>' +

      // Main 2-column body
      '<div class="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px]">' +
      // Left: Video Stage
      '<div class="p-4 sm:p-6 space-y-4 min-w-0">' +
      '<div id="zsaPlayerStageWrap" class="relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-200/80 dark:border-white/10">' +
      '<div id="zsaYtMount" class="w-full h-full"></div>' +
      '<div id="zsaPlayerOverlayMsg" class="hidden absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-slate-950/92 text-white gap-3"></div>' +
      '<div id="zsaPlayerToast" class="hidden absolute bottom-3 left-3 px-3 py-1.5 rounded-full bg-black/80 text-white text-xs font-semibold shadow-lg pointer-events-none"></div>' +
      '</div>' +

      // Live Anti-Skip / Watch Progress Line
      '<div id="zsaPlayerTrackBar" class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2">' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
      '<div class="min-w-0">' +
      '<p id="zsaPlayerWatchStatus" class="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100">Watched: 0% · 90% required to complete</p>' +
      '<p id="zsaPlayerSkipNotice" class="hidden text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5"></p>' +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<button id="zsaPlayerRewatchBtn" type="button" class="px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-primary transition-colors"><i class="fas fa-rotate-left mr-1"></i>Rewatch from Start</button>' +
      '<a id="zsaPlayerResourceBtn" href="#" target="_blank" rel="noopener noreferrer" class="hidden px-3 py-1.5 rounded-full border border-teal-400/60 text-teal-700 dark:text-teal-300 text-xs font-semibold hover:bg-teal-50 dark:hover:bg-teal-500/10"><i class="fas fa-file-arrow-down mr-1"></i>Lesson Notes</a>' +
      '</div></div>' +
      '<div class="relative w-full h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">' +
      '<div id="zsaPlayerLessonBar" class="h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300" style="width:0%"></div>' +
      '<span title="90% completion mark" class="absolute top-0 bottom-0 w-0.5 bg-slate-900/50 dark:bg-white/60" style="left:90%"></span>' +
      '</div>' +
      '</div>' +

      // Lesson Info
      '<div class="space-y-2">' +
      '<h4 id="zsaPlayerLessonTitle" class="text-lg font-bold text-slate-900 dark:text-white leading-snug">Select a lesson</h4>' +
      '<p id="zsaPlayerLessonDesc" class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line"></p>' +
      '</div>' +

      // 100% Certificate Banner
      '<div id="zsaPlayerCertBanner" class="hidden rounded-2xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50/90 dark:bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">' +
      '<div>' +
      '<p class="text-sm font-bold text-emerald-800 dark:text-emerald-200"><i class="fas fa-award mr-1.5"></i>Course Completed (100%)</p>' +
      '<p class="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">All lessons are complete. You can keep rewatching anytime and claim your certificate below.</p>' +
      '</div>' +
      '<button id="zsaPlayerClaimCertBtn" type="button" class="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold transition-colors disabled:opacity-60">Claim / View Certificate</button>' +
      '</div>' +
      '</div>' +

      // Right: Lessons List
      '<aside class="border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-900/60 p-4 sm:p-5 space-y-3">' +
      '<div class="flex items-center justify-between gap-2">' +
      '<h4 class="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Course Lessons</h4>' +
      '<span id="zsaPlayerLessonCount" class="text-xs text-slate-500">0 lessons</span>' +
      '</div>' +
      '<div id="zsaPlayerLessonList" class="space-y-2 max-h-[420px] lg:max-h-[560px] overflow-y-auto pr-1"></div>' +
      '</aside>' +
      '</div></div>';

    document.body.appendChild(modal);

    $('zsaPlayerCloseBtn').addEventListener('click', closePlayer);
    modal.addEventListener('click', function (e) { if (e.target === modal) closePlayer(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) closePlayer();
    });
    $('zsaPlayerRewatchBtn').addEventListener('click', rewatchFromStart);
    $('zsaPlayerClaimCertBtn').addEventListener('click', function () {
      claimCertificateForProgram(state.program, $('zsaPlayerClaimCertBtn'));
    });

    return modal;
  }

  function stopTrackingTimer() {
    if (state.trackTimer) {
      clearInterval(state.trackTimer);
      state.trackTimer = null;
    }
  }

  function destroyPlayer() {
    stopTrackingTimer();
    if (state.player && typeof state.player.destroy === 'function') {
      try { state.player.destroy(); } catch (_) {}
    }
    state.player = null;
    state.playerReady = false;
    var stage = $('zsaPlayerStageWrap');
    if (stage && !$('zsaYtMount')) {
      var div = document.createElement('div');
      div.id = 'zsaYtMount';
      div.className = 'w-full h-full';
      stage.insertBefore(div, stage.firstChild);
    }
  }

  function closePlayer() {
    if (state.activeModule && !state.previewOnly) {
      persistProgress(true);
    }
    destroyPlayer();
    state.open = false;
    var modal = $('zsaCoursePlayerModal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    document.body.classList.remove('overflow-hidden');
  }

  function setOverlay(html) {
    var ov = $('zsaPlayerOverlayMsg');
    if (!ov) return;
    if (!html) {
      ov.classList.add('hidden');
      ov.innerHTML = '';
      return;
    }
    ov.innerHTML = html;
    ov.classList.remove('hidden');
  }

  function updateProgressUI() {
    var summary = computeCourseSummary(state.modules, state.progressByModule);
    var overallTxt = summary.completed + ' / ' + summary.total + ' lessons · ' + summary.percent + '%';
    var t1 = $('zsaPlayerOverallText');
    var t2 = $('zsaPlayerOverallTextMob');
    var b1 = $('zsaPlayerOverallBar');
    var b2 = $('zsaPlayerOverallBarMob');
    if (t1) t1.textContent = overallTxt;
    if (t2) t2.textContent = summary.completed + ' / ' + summary.total + ' · ' + summary.percent + '%';
    if (b1) b1.style.width = summary.percent + '%';
    if (b2) b2.style.width = summary.percent + '%';

    var watchedSec = sumRangesSeconds(state.watchedRanges);
    var dur = state.videoDuration || (state.activeModule ? Number(state.activeModule.duration_seconds || state.activeModule.duration_minutes * 60 || 0) : 0);
    var pct = state.isCompleted ? 100 : computePercent(watchedSec, dur);
    var bar = $('zsaPlayerLessonBar');
    var status = $('zsaPlayerWatchStatus');
    if (bar) bar.style.width = Math.min(100, pct) + '%';
    if (status) {
      if (state.previewOnly) {
        status.textContent = 'Free preview lesson · Enroll to track completion & earn a certificate';
      } else if (state.isCompleted) {
        status.innerHTML = '<span class="text-emerald-600 dark:text-emerald-400 font-bold"><i class="fas fa-circle-check mr-1"></i>Completed</span> · Unlimited rewatch unlocked';
      } else {
        status.textContent = 'Watched: ' + Math.round(pct) + '% · 90% required to complete';
      }
    }

    var certBanner = $('zsaPlayerCertBanner');
    if (certBanner) {
      var showCert = !state.previewOnly && summary.total > 0 && summary.completed === summary.total && state.program && state.program.auto_unlock_certificate !== false;
      certBanner.classList.toggle('hidden', !showCert);
    }
  }

  function isModuleUnlocked(index) {
    var mod = state.modules[index];
    if (!mod) return false;
    if (mod.unlock_at && new Date(mod.unlock_at).getTime() > Date.now()) {
      return false;
    }
    if (state.previewOnly) return Boolean(mod.is_preview);
    if (state.accessInfo && state.accessInfo.expired) return false;
    if (index === 0 || mod.is_preview) return true;
    var prevMod = state.modules[index - 1];
    var prevProg = prevMod ? state.progressByModule[prevMod.id] : null;
    return Boolean(prevProg && prevProg.is_completed);
  }

  function renderLessonList() {
    var wrap = $('zsaPlayerLessonList');
    var countEl = $('zsaPlayerLessonCount');
    if (!wrap) return;
    if (countEl) countEl.textContent = state.modules.length + ' lesson' + (state.modules.length === 1 ? '' : 's');
    wrap.innerHTML = '';

    if (!state.modules.length) {
      wrap.innerHTML = '<div class="rounded-2xl border border-dashed border-slate-300 dark:border-white/15 p-5 text-center text-xs text-slate-500">No lessons published yet.</div>';
      return;
    }

    state.modules.forEach(function (mod, idx) {
      var prog = state.progressByModule[mod.id];
      var completed = Boolean(prog && prog.is_completed);
      var futureDrip = Boolean(mod.unlock_at && new Date(mod.unlock_at).getTime() > Date.now());
      var unlocked = isModuleUnlocked(idx);
      var active = Boolean(state.activeModule && state.activeModule.id === mod.id);
      var pct = completed ? 100 : Math.round(Number((prog && prog.unique_watched_percent) || 0));

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'w-full text-left rounded-2xl p-3 border transition-colors flex items-start gap-2.5 ' +
        (active
          ? 'bg-primary/10 border-primary text-slate-900 dark:text-white'
          : unlocked
            ? 'bg-white dark:bg-slate-800/70 border-slate-200 dark:border-white/10 hover:border-primary/60 text-slate-800 dark:text-slate-200'
            : 'bg-slate-100/80 dark:bg-slate-800/30 border-slate-200/70 dark:border-white/5 text-slate-400 dark:text-slate-500 cursor-not-allowed');

      var iconHtml = completed
        ? '<i class="fas fa-circle-check text-emerald-500 mt-0.5 shrink-0"></i>'
        : unlocked
          ? '<i class="fas fa-play-circle text-primary mt-0.5 shrink-0"></i>'
          : '<i class="fas fa-lock text-slate-400 mt-0.5 shrink-0"></i>';

      var metaParts = [];
      if (Number(mod.duration_minutes) > 0) metaParts.push(mod.duration_minutes + ' min');
      if (mod.is_preview) metaParts.push('Preview');
      if (futureDrip) metaParts.push('Unlocks ' + formatDateShort(mod.unlock_at));
      else if (completed) metaParts.push('Completed');
      else if (pct > 0) metaParts.push(pct + '% watched');
      else if (!unlocked && !state.previewOnly && !(state.accessInfo && state.accessInfo.expired)) metaParts.push('Finish previous lesson');

      btn.innerHTML =
        iconHtml +
        '<div class="min-w-0 flex-1">' +
        '<p class="text-xs font-bold leading-snug line-clamp-2">' + (idx + 1) + '. ' + esc(mod.title) + '</p>' +
        '<p class="text-[11px] opacity-80 mt-0.5">' + esc(metaParts.join(' · ') || 'Lesson') + '</p>' +
        '</div>';

      btn.addEventListener('click', function () {
        if (!unlocked) {
          if (futureDrip) showToast('This lesson unlocks on ' + formatDateShort(mod.unlock_at) + '.');
          else if (state.accessInfo && state.accessInfo.expired) showToast('Access window expired.');
          else if (state.previewOnly) showToast('Enroll in this course to unlock full lessons.');
          else showToast('Complete the previous lesson (90%+) to unlock this lesson.');
          return;
        }
        selectModule(mod);
      });

      wrap.appendChild(btn);
    });
  }

  async function persistProgress(force) {
    if (state.previewOnly || !state.activeModule || !state.program) return;
    var ctx;
    try {
      ctx = await getAuthClientAndSession();
    } catch (_) {
      return;
    }
    if (!ctx.session || !ctx.session.user) return;
    if (state.saving && !force) return;

    var mod = state.activeModule;
    var existing = state.progressByModule[mod.id] || {};
    var watchedSec = sumRangesSeconds(state.watchedRanges);
    var dur = Math.max(0, Math.floor(state.videoDuration || Number(mod.duration_seconds || mod.duration_minutes * 60 || 0)));
    var pct = existing.is_completed || state.isCompleted
      ? Math.max(Number(existing.unique_watched_percent || 0), computePercent(watchedSec, dur))
      : computePercent(watchedSec, dur);
    var completed = Boolean(existing.is_completed || state.isCompleted || (dur > 0 && pct >= COMPLETION_THRESHOLD * 100));
    var pos = Math.max(0, Math.floor(state.currentPos || 0));

    var record = {
      user_id: ctx.session.user.id,
      program_id: state.program.id,
      module_id: mod.id,
      watched_seconds: Math.max(Number(existing.watched_seconds || 0), Math.floor(watchedSec)),
      last_position_seconds: pos,
      video_duration_seconds: dur,
      watched_ranges: state.watchedRanges,
      unique_watched_percent: Math.min(100, pct),
      is_completed: completed,
      completed_at: completed ? (existing.completed_at || new Date().toISOString()) : null,
      last_watched_at: new Date().toISOString(),
    };

    writeLocalBackup(ctx.session.user.id, mod.id, record);
    state.progressByModule[mod.id] = Object.assign({}, existing, record);
    state.isCompleted = completed;

    state.saving = true;
    try {
      var res = await ctx.client
        .from('course_progress')
        .upsert(record, { onConflict: 'user_id,module_id' });
      if (res.error) throw res.error;
      state.lastSaveAt = Date.now();
    } catch (_) {
      // localStorage backup remains intact and syncs on next save
    } finally {
      state.saving = false;
    }
  }

  function handlePlaybackTick() {
    if (!state.player || !state.playerReady || !state.activeModule) return;
    var pState;
    try { pState = state.player.getPlayerState(); } catch (_) { return; }
    if (pState !== 1) { // not PLAYING
      state.lastSamplePos = null;
      return;
    }

    var nowPos = 0;
    var dur = 0;
    try {
      nowPos = Number(state.player.getCurrentTime()) || 0;
      dur = Number(state.player.getDuration()) || 0;
    } catch (_) {
      return;
    }

    if (dur > 0) state.videoDuration = dur;
    state.currentPos = nowPos;

    if (state.lastSamplePos !== null) {
      var delta = nowPos - state.lastSamplePos;
      if (delta > 0 && delta <= 2.6) {
        state.watchedRanges = addWatchedSegment(state.watchedRanges, state.lastSamplePos, nowPos);
      } else if (delta > 2.6 && !state.isCompleted && !state.previewOnly) {
        showSkipNotice('Fast-forwarding does not count toward the 90% completion requirement.');
      }
    }
    state.lastSamplePos = nowPos;

    if (!state.previewOnly && state.videoDuration > 0 && !state.isCompleted) {
      var watchedSec = sumRangesSeconds(state.watchedRanges);
      var pct = computePercent(watchedSec, state.videoDuration);
      if (pct >= COMPLETION_THRESHOLD * 100) {
        state.isCompleted = true;
        showToast('Lesson complete! Next lesson unlocked.');
        persistProgress(true).then(function () {
          renderLessonList();
          updateProgressUI();
        });
      }
    }

    updateProgressUI();
    if (!state.previewOnly && Date.now() - state.lastSaveAt >= SAVE_INTERVAL_MS) {
      persistProgress(false);
    }
  }

  function rewatchFromStart() {
    if (!state.player || !state.playerReady) return;
    try {
      state.lastSamplePos = 0;
      state.currentPos = 0;
      state.player.seekTo(0, true);
      state.player.playVideo();
      showToast('Replaying from 00:00');
    } catch (_) {}
  }

  async function selectModule(mod) {
    if (state.activeModule && state.activeModule.id !== mod.id && !state.previewOnly) {
      await persistProgress(true);
    }
    stopTrackingTimer();
    state.activeModule = mod;

    var session = global.ZSA && global.ZSA.auth && global.ZSA.auth.getSession ? global.ZSA.auth.getSession() : null;
    var userId = session && session.user ? session.user.id : null;
    var dbProg = state.progressByModule[mod.id] || null;
    var localProg = (!state.previewOnly && userId) ? readLocalBackup(userId, mod.id) : null;

    var merged = dbProg || {};
    if (localProg) {
      merged = Object.assign({}, localProg, dbProg || {});
      merged.is_completed = Boolean((dbProg && dbProg.is_completed) || localProg.is_completed);
      merged.last_position_seconds = Math.max(Number((dbProg && dbProg.last_position_seconds) || 0), Number(localProg.last_position_seconds || 0));
      merged.watched_ranges = normalizeRanges([].concat((dbProg && dbProg.watched_ranges) || [], localProg.watched_ranges || []));
    }

    state.watchedRanges = normalizeRanges(merged.watched_ranges || []);
    state.videoDuration = Number(merged.video_duration_seconds || mod.duration_seconds || (mod.duration_minutes * 60) || 0);
    state.currentPos = Number(merged.last_position_seconds || 0);
    state.isCompleted = Boolean(merged.is_completed);
    state.lastSamplePos = null;
    state.resumePendingPos = state.currentPos;

    $('zsaPlayerLessonTitle').textContent = mod.title || 'Lesson';
    $('zsaPlayerLessonDesc').textContent = mod.description || '';
    var resBtn = $('zsaPlayerResourceBtn');
    var safeRes = isSafeHttpsUrl(mod.resource_url);
    if (resBtn) {
      if (safeRes) {
        resBtn.href = safeRes;
        resBtn.classList.remove('hidden');
      } else {
        resBtn.classList.add('hidden');
      }
    }

    renderLessonList();
    updateProgressUI();

    if (state.accessInfo && state.accessInfo.expired) {
      destroyPlayer();
      setOverlay(
        '<i class="fas fa-clock text-3xl text-amber-400"></i>' +
        '<p class="font-bold text-lg">Access Expired</p>' +
        '<p class="text-sm text-slate-300 max-w-md">Your course access window ended on ' + esc(formatDateShort(state.accessInfo.expiresAt)) + '. Already-issued certificates remain safely available in <strong>My Certificates</strong>.</p>'
      );
      return;
    }

    var videoId = extractYouTubeVideoId(mod.youtube_video_id || mod.video_url);
    if (!videoId) {
      destroyPlayer();
      setOverlay(
        '<i class="fas fa-video-slash text-3xl text-slate-400"></i>' +
        '<p class="font-bold">Video unavailable</p>' +
        '<p class="text-xs text-slate-300 max-w-sm">This lesson does not have a valid YouTube Unlisted video link yet.</p>'
      );
      return;
    }

    setOverlay('');
    try {
      var YT = await loadYouTubeApi();
      if (state.player && state.playerReady && typeof state.player.loadVideoById === 'function') {
        state.player.loadVideoById({ videoId: videoId, startSeconds: 0 });
        maybeResumePosition();
      } else {
        destroyPlayer();
        state.player = new YT.Player('zsaYtMount', {
          videoId: videoId,
          host: 'https://www.youtube-nocookie.com',
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: function () {
              state.playerReady = true;
              try {
                var d = Number(state.player.getDuration()) || 0;
                if (d > 0) state.videoDuration = d;
              } catch (_) {}
              maybeResumePosition();
              updateProgressUI();
            },
            onStateChange: function (ev) {
              if (ev.data === 1) { // PLAYING
                try {
                  var d = Number(state.player.getDuration()) || 0;
                  if (d > 0) state.videoDuration = d;
                  state.lastSamplePos = Number(state.player.getCurrentTime()) || 0;
                } catch (_) {}
                stopTrackingTimer();
                state.trackTimer = setInterval(handlePlaybackTick, 1000);
              } else if (ev.data === 2) { // PAUSED
                stopTrackingTimer();
                state.lastSamplePos = null;
                try { state.currentPos = Number(state.player.getCurrentTime()) || state.currentPos; } catch (_) {}
                persistProgress(true);
              } else if (ev.data === 0) { // ENDED
                stopTrackingTimer();
                state.lastSamplePos = null;
                var watchedSec = sumRangesSeconds(state.watchedRanges);
                var pct = computePercent(watchedSec, state.videoDuration);
                if (!state.previewOnly && !state.isCompleted && pct >= (COMPLETION_THRESHOLD * 100 - 0.5)) {
                  state.isCompleted = true;
                  showToast('Lesson complete! Next lesson unlocked.');
                }
                state.currentPos = state.videoDuration;
                persistProgress(true).then(function () {
                  renderLessonList();
                  updateProgressUI();
                });
              }
            },
            onError: function () {
              setOverlay(
                '<i class="fas fa-triangle-exclamation text-3xl text-amber-400"></i>' +
                '<p class="font-bold">Could not play video</p>' +
                '<p class="text-xs text-slate-300 max-w-sm">Make sure the YouTube video is set to <strong>Unlisted</strong> (not Private) and allows embedding.</p>'
              );
            },
          },
        });
      }
    } catch (err) {
      setOverlay('<p class="text-sm text-red-300">' + esc(err.message || 'Player failed to load.') + '</p>');
    }
  }

  function maybeResumePosition() {
    if (!state.player || !state.playerReady) return;
    var resumeAt = Math.floor(state.resumePendingPos || 0);
    var dur = Number(state.videoDuration) || 0;
    state.resumePendingPos = 0;
    if (resumeAt >= 5 && (dur === 0 || resumeAt < dur - 5)) {
      try {
        state.player.seekTo(resumeAt, true);
        state.lastSamplePos = resumeAt;
        state.currentPos = resumeAt;
        showToast('Resumed from ' + formatTime(resumeAt));
      } catch (_) {}
    }
  }

  async function claimCertificateForProgram(program, btn) {
    if (!program || !program.id) return;
    var orig = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    try {
      var ctx = await getAuthClientAndSession();
      var res = await ctx.client.rpc('claim_course_certificate', { p_program_id: program.id });
      if (res.error) throw res.error;
      var data = res.data || {};
      if (data.verify_code) {
        global.open('/verify.html?id=' + encodeURIComponent(data.verify_code), '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      alert((err && err.message) || 'Certificate could not be claimed yet.');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = orig; }
    }
  }

  async function openCourse(programRef, enrollment) {
    ensureModal();
    setOverlay('');
    state.open = true;
    state.program = null;
    state.enrollment = enrollment || null;
    state.previewOnly = !enrollment;
    state.modules = [];
    state.progressByModule = {};
    state.activeModule = null;

    var modal = $('zsaCoursePlayerModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.classList.add('overflow-hidden');

    $('zsaPlayerCourseTitle').textContent = (programRef && programRef.title) || 'Loading course…';
    $('zsaPlayerLessonTitle').textContent = 'Loading lessons…';
    $('zsaPlayerLessonDesc').textContent = '';

    try {
      var ctx = await getAuthClientAndSession();
      var slugOrId = typeof programRef === 'string' ? programRef : (programRef.id || programRef.slug);
      var prog = (typeof programRef === 'object' && programRef && programRef.id) ? programRef : null;
      if (!prog) {
        var isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(slugOrId));
        var pRes = await ctx.client
          .from('programs')
          .select('*')
          .eq(isUuid ? 'id' : 'slug', slugOrId)
          .limit(1)
          .single();
        if (pRes.error) throw pRes.error;
        prog = pRes.data;
      }
      state.program = prog;
      state.accessInfo = computeAccessInfo(prog, enrollment || null);

      $('zsaPlayerCourseTitle').textContent = prog.title || 'Recorded Course';
      var modeLabel = prog.course_mode === 'hybrid' ? 'Hybrid Course' : 'Recorded Course';
      $('zsaPlayerModeBadge').textContent = state.previewOnly ? 'Free Preview' : modeLabel;

      var accBadge = $('zsaPlayerAccessBadge');
      accBadge.textContent = state.accessInfo.label;
      accBadge.className = state.accessInfo.expired
        ? 'inline-flex items-center px-2 py-0.5 rounded-full bg-red-500/15 text-red-700 dark:text-red-300 text-[10px] font-bold'
        : 'inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold';

      var modRes = await ctx.client
        .from('course_modules')
        .select('*')
        .eq('program_id', prog.id)
        .eq('is_active', true)
        .order('module_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (modRes.error) throw modRes.error;
      state.modules = modRes.data || [];

      if (!state.previewOnly && ctx.session && ctx.session.user && state.modules.length) {
        var prRes = await ctx.client
          .from('course_progress')
          .select('*')
          .eq('user_id', ctx.session.user.id)
          .eq('program_id', prog.id);
        if (!prRes.error && Array.isArray(prRes.data)) {
          prRes.data.forEach(function (row) { state.progressByModule[row.module_id] = row; });
        }
      }

      renderLessonList();
      updateProgressUI();

      if (state.accessInfo.expired) {
        destroyPlayer();
        setOverlay(
          '<i class="fas fa-clock text-3xl text-amber-400"></i>' +
          '<p class="font-bold text-lg">Access Expired</p>' +
          '<p class="text-sm text-slate-300 max-w-md">Your course access window ended on ' + esc(formatDateShort(state.accessInfo.expiresAt)) + '. Already-issued certificates remain safely available in <strong>My Certificates</strong>.</p>'
        );
        return;
      }

      if (!state.modules.length) {
        destroyPlayer();
        $('zsaPlayerLessonTitle').textContent = 'No lessons published yet';
        setOverlay(
          '<i class="fas fa-hourglass-half text-3xl text-slate-400"></i>' +
          '<p class="font-bold">Coming soon</p>' +
          '<p class="text-xs text-slate-300 max-w-sm">Lessons for this course have not been added yet. Please check back soon.</p>'
        );
        return;
      }

      // Open the first incomplete unlocked lesson (or lesson 0)
      var target = state.modules[0];
      for (var i = 0; i < state.modules.length; i++) {
        var p = state.progressByModule[state.modules[i].id];
        if (isModuleUnlocked(i) && !(p && p.is_completed)) {
          target = state.modules[i];
          break;
        }
      }
      selectModule(target);
    } catch (err) {
      setOverlay('<p class="text-sm text-red-300">' + esc(err.message || 'Could not load course player.') + '</p>');
    }
  }

  async function getEnrolledProgressSummary(programRows) {
    if (!Array.isArray(programRows) || !programRows.length) return {};
    try {
      var ctx = await getAuthClientAndSession();
      if (!ctx.session || !ctx.session.user) return {};
      var progIds = programRows.map(function (p) { return p.id; }).filter(Boolean);
      if (!progIds.length) return {};
      var [mRes, pRes] = await Promise.all([
        ctx.client.from('course_modules').select('id, program_id').in('program_id', progIds).eq('is_active', true),
        ctx.client.from('course_progress').select('program_id, module_id, is_completed').eq('user_id', ctx.session.user.id).in('program_id', progIds),
      ]);
      var totals = {};
      var done = {};
      ((mRes && mRes.data) || []).forEach(function (m) {
        totals[m.program_id] = (totals[m.program_id] || 0) + 1;
      });
      ((pRes && pRes.data) || []).forEach(function (r) {
        if (r.is_completed) done[r.program_id] = (done[r.program_id] || 0) + 1;
      });
      var out = {};
      progIds.forEach(function (id) {
        var t = totals[id] || 0;
        var d = done[id] || 0;
        out[id] = { total: t, completed: d, percent: t > 0 ? Math.round((d / t) * 100) : 0 };
      });
      return out;
    } catch (_) {
      return {};
    }
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.youtube = {
    extractYouTubeVideoId: extractYouTubeVideoId,
    getThumbnailUrl: getThumbnailUrl,
    formatTime: formatTime,
  };
  global.ZSA.coursePlayer = {
    openCourse: openCourse,
    closePlayer: closePlayer,
    computeAccessInfo: computeAccessInfo,
    computeCourseSummary: computeCourseSummary,
    claimCertificateForProgram: claimCertificateForProgram,
    getEnrolledProgressSummary: getEnrolledProgressSummary,
  };
})(typeof window !== 'undefined' ? window : globalThis);
