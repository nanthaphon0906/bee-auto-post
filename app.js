(function () {
  'use strict';
  var API = window.BEE_API;
  var $ = function (id) { return document.getElementById(id); };
  var PW_KEY = 'bee_pw';
  var MUSIC = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
  var BC = 'https://www.tiktok.com/legal/page/global/bc-policy/en';
  var PRIVACY_LABEL = {
    PUBLIC_TO_EVERYONE: 'Everyone',
    MUTUAL_FOLLOW_FRIENDS: 'Friends',
    FOLLOWER_OF_CREATOR: 'Followers',
    SELF_ONLY: 'Only me'
  };
  var creator = null, file = null, duration = 0, busy = false;
  var FRIENDLY = {
    unaudited_client_can_only_post_to_private_accounts: 'Your TikTok account must be set to Private while Bee Auto Post is waiting for TikTok approval. (ตั้งบัญชี TikTok เป็นบัญชีส่วนตัวก่อน แล้วลองใหม่)',
    privacy_level_option_mismatch: 'Choose a different "Who can view this video" option. (เลือกความเป็นส่วนตัวใหม่)',
    spam_risk_too_many_posts: 'TikTok says too many posts today. Try again later. (โพสต์เยอะเกินวันนี้ ลองใหม่ทีหลัง)',
    reached_active_user_cap: 'TikTok daily user limit reached for this app. Try again tomorrow.',
    login_expired: 'TikTok login expired. Disconnect and connect the account again.',
    rate_limit_exceeded: 'Too many requests. Wait a minute and try again.'
  };

  // ---------- API ----------
  async function call(path, body, opts) {
    opts = opts || {};
    var headers = Object.assign({ 'X-App-Password': localStorage.getItem(PW_KEY) || '' }, opts.headers || {});
    if (body !== undefined && !(body instanceof Blob)) headers['Content-Type'] = 'application/json';
    var r = await fetch(API + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: headers,
      body: body === undefined ? undefined : (body instanceof Blob ? body : JSON.stringify(body))
    });
    var d = await r.json().catch(function () { return {}; });
    if (r.status === 401 && d.error === 'bad_password') { lock(); throw new Error('Wrong app password'); }
    if (!r.ok) throw new Error(FRIENDLY[d.error] || d.message || d.error || ('Error ' + r.status));
    return d;
  }

  // ---------- Gate ----------
  function lock() { localStorage.removeItem(PW_KEY); $('appBody').hidden = true; $('gate').hidden = false; }
  $('lock').onclick = function (e) { e.preventDefault(); lock(); };
  $('gateForm').onsubmit = async function (e) {
    e.preventDefault();
    localStorage.setItem(PW_KEY, $('pw').value);
    $('gateErr').textContent = '';
    try { await loadAccounts(); $('gate').hidden = true; $('appBody').hidden = false; }
    catch (err) { $('gateErr').textContent = err.message; }
  };

  // ---------- Accounts ----------
  async function loadAccounts() {
    var d = await call('/accounts');
    var box = $('accounts'), sel = $('account');
    box.innerHTML = ''; sel.innerHTML = '';
    if (!d.accounts.length) box.innerHTML = '<p class="muted">No account connected yet.</p>';
    d.accounts.forEach(function (a) {
      var row = document.createElement('div'); row.className = 'acct';
      if (a.avatar_url) { var img = document.createElement('img'); img.src = a.avatar_url; img.alt = ''; row.appendChild(img); }
      var n = document.createElement('span'); n.className = 'name'; n.textContent = a.display_name || a.open_id; row.appendChild(n);
      var rm = document.createElement('button'); rm.className = 'secondary'; rm.textContent = 'Disconnect';
      rm.onclick = async function () {
        if (!confirm('Disconnect ' + (a.display_name || 'this account') + '?')) return;
        await call('/accounts/remove', { open_id: a.open_id }); loadAccounts();
      };
      row.appendChild(rm); box.appendChild(row);
      var o = document.createElement('option'); o.value = a.open_id; o.textContent = a.display_name || a.open_id; sel.appendChild(o);
    });
    $('postCard').hidden = !d.accounts.length;
    if (d.accounts.length) loadCreator();
  }

  $('connect').onclick = async function () {
    try { var d = await call('/auth/start', {}); location.href = d.url; }
    catch (e) { alert(e.message); }
  };

  // ---------- Creator info ----------
  $('account').onchange = loadCreator;
  async function loadCreator() {
    creator = null; var box = $('creator');
    box.textContent = 'Checking account…';
    try {
      creator = await call('/creator-info', { open_id: $('account').value });
    } catch (e) { box.innerHTML = '<span class="err"></span>'; box.firstChild.textContent = e.message; update(); return; }
    box.innerHTML = '';
    if (creator.creator_avatar_url) { var img = document.createElement('img'); img.src = creator.creator_avatar_url; img.alt = ''; box.appendChild(img); }
    var t = document.createElement('span');
    t.textContent = 'Posting as ' + (creator.creator_nickname || '') + (creator.creator_username ? ' (@' + creator.creator_username + ')' : '');
    box.appendChild(t);

    var sel = $('privacy');
    sel.innerHTML = '<option value="" selected disabled>Select privacy</option>';
    (creator.privacy_level_options || []).forEach(function (p) {
      var o = document.createElement('option'); o.value = p; o.textContent = PRIVACY_LABEL[p] || p; sel.appendChild(o);
    });
    [['allowComment', 'comment_disabled'], ['allowDuet', 'duet_disabled'], ['allowStitch', 'stitch_disabled']].forEach(function (x) {
      var cb = $(x[0]); cb.checked = false; cb.disabled = !!creator[x[1]];
      cb.parentNode.classList.toggle('disabled', cb.disabled);
    });
    checkDuration(); update();
  }

  // ---------- Video ----------
  $('video').onchange = function () {
    file = this.files[0] || null; duration = 0;
    var v = $('preview');
    if (!file) { v.hidden = true; $('videoInfo').textContent = ''; update(); return; }
    v.src = URL.createObjectURL(file); v.hidden = false;
    v.onloadedmetadata = function () { duration = v.duration; checkDuration(); update(); };
    $('videoInfo').textContent = (file.size / 1048576).toFixed(1) + ' MB';
    update();
  };
  function checkDuration() {
    var max = creator && creator.max_video_post_duration_sec;
    var info = file ? (file.size / 1048576).toFixed(1) + ' MB' : '';
    if (duration) info += ' · ' + Math.round(duration) + ' s';
    if (file && max && duration > max) info += ' — too long, this account can post up to ' + max + ' s';
    $('videoInfo').textContent = info;
  }

  // ---------- Caption helper ----------
  var TEMPLATES = [
    '{p} ของมันต้องมี ✨',
    'รีวิว {p} ใช้จริง บอกเลยว่าคุ้ม 💛',
    'ใครกำลังหา {p} อยู่ ดูคลิปนี้ก่อน 👀',
    '{p} ตัวนี้ปังมาก ลองแล้วติดใจ 🐝',
    'ป้ายยา {p} 🛒 กดดูได้เลย',
    'ของดีบอกต่อ {p} 💯'
  ];
  var NO_PRODUCT = ['วันนี้มีอะไรมาฝาก ✨', 'ดูให้จบ แล้วจะรู้ 👀', 'คลิปใหม่มาแล้ว 🐝'];
  function hashtags() {
    return $('tags').value.split(/[\s,]+/).filter(Boolean)
      .map(function (t) { return '#' + t.replace(/^#+/, ''); }).join(' ');
  }
  $('gen').onclick = function () {
    var p = $('product').value.trim();
    var list = p ? TEMPLATES : NO_PRODUCT;
    var line = list[Math.floor(Math.random() * list.length)].replace('{p}', p);
    $('title').value = (line + ' ' + hashtags()).trim().slice(0, 2200);
    update();
  };

  // ---------- Form state ----------
  ['title', 'privacy', 'disclose', 'yourBrand', 'branded'].forEach(function (id) {
    $(id).addEventListener('input', update); $(id).addEventListener('change', update);
  });
  function update() {
    $('count').textContent = $('title').value.length;
    var disclose = $('disclose').checked, yb = $('yourBrand').checked, bc = $('branded').checked;
    $('discloseBox').hidden = !disclose;
    if (!disclose) { $('yourBrand').checked = yb = false; $('branded').checked = bc = false; }

    // Branded content cannot be private.
    var selfOpt = $('privacy').querySelector('option[value="SELF_ONLY"]');
    if (selfOpt) {
      selfOpt.disabled = bc;
      if (bc && $('privacy').value === 'SELF_ONLY') $('privacy').value = '';
    }
    $('privacyHint').textContent = bc ? 'Branded content visibility cannot be set to private.' :
      'While Bee Auto Post is not yet approved by TikTok, choose "Only me" and keep your account private.';

    var label = '';
    if (disclose && !yb && !bc) label = 'You need to indicate if your content promotes yourself, a third party, or both.';
    else if (bc) label = 'Your video will be labeled as "Paid partnership".';
    else if (yb) label = 'Your video will be labeled as "Promotional content".';
    $('discloseLabel').textContent = label;

    var c = $('consent');
    c.innerHTML = bc
      ? 'By posting, you agree to TikTok\'s <a target="_blank" rel="noopener" href="' + BC + '">Branded Content Policy</a> and <a target="_blank" rel="noopener" href="' + MUSIC + '">Music Usage Confirmation</a>.'
      : 'By posting, you agree to TikTok\'s <a target="_blank" rel="noopener" href="' + MUSIC + '">Music Usage Confirmation</a>.';

    var max = creator && creator.max_video_post_duration_sec;
    var ready = creator && file && $('privacy').value && !(disclose && !yb && !bc) &&
      !(max && duration > max) && !busy;
    $('post').disabled = !ready;
  }

  // ---------- Post ----------
  var MB = 1048576, CHUNK = 10 * MB;
  function setStatus(text, cls) { var s = $('status'); s.className = cls || ''; s.textContent = text; }
  function bar(f) { $('progress').hidden = false; $('bar').style.width = Math.round(f * 100) + '%'; }

  $('post').onclick = async function () {
    busy = true; update();
    var openId = $('account').value;
    try {
      // Re-check the account right before posting, as TikTok requires.
      creator = await call('/creator-info', { open_id: openId });
      var size = file.size;
      var chunk = size < 5 * MB ? size : CHUNK;
      var count = Math.floor(size / chunk);
      var post_info = {
        title: $('title').value,
        privacy_level: $('privacy').value,
        disable_comment: !$('allowComment').checked,
        disable_duet: !$('allowDuet').checked,
        disable_stitch: !$('allowStitch').checked,
        brand_organic_toggle: $('yourBrand').checked,
        brand_content_toggle: $('branded').checked
      };
      setStatus('Starting upload…');
      var init = await call('/publish/init', {
        open_id: openId, post_info: post_info, video_size: size, chunk_size: chunk, total_chunk_count: count
      });
      var type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4');
      for (var i = 0; i < count; i++) {
        var start = i * chunk;
        var end = i === count - 1 ? size - 1 : start + chunk - 1;
        setStatus('Uploading ' + (i + 1) + ' / ' + count + '…');
        await call('/publish/chunk', file.slice(start, end + 1), {
          headers: {
            'X-Publish-Id': init.publish_id,
            'X-Content-Range': 'bytes ' + start + '-' + end + '/' + size,
            'X-Video-Type': type
          }
        });
        bar((end + 1) / size);
      }
      setStatus('Uploaded. TikTok is processing your video — this can take a few minutes…');
      for (var t = 0; t < 60; t++) {
        await new Promise(function (r) { setTimeout(r, 5000); });
        var st = await call('/publish/status', { open_id: openId, publish_id: init.publish_id });
        if (st.status === 'PUBLISH_COMPLETE') { setStatus('Posted! ✅ Open TikTok to see it.', 'ok'); break; }
        if (st.status === 'FAILED') { setStatus('TikTok could not post it: ' + (st.fail_reason || 'unknown reason'), 'err'); break; }
        if (t === 59) setStatus('Still processing. Check your TikTok profile in a few minutes.');
      }
    } catch (e) {
      setStatus(e.message, 'err');
    } finally {
      busy = false; update();
    }
  };

  // ---------- Start ----------
  if (!API) { $('gate').hidden = false; $('gateErr').textContent = 'The app backend is not set up yet.'; $('gateForm').hidden = true; return; }
  if (localStorage.getItem(PW_KEY)) {
    loadAccounts().then(function () { $('appBody').hidden = false; }).catch(function () { lock(); });
  } else { $('gate').hidden = false; }
  update();
})();
