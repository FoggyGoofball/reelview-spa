(function() {
  var adJails = [];
  
  function isAllowedUrl(u) {
    if (!u) return false;
    var url = u.toLowerCase();
    // Allow embed providers
    if (url.includes('vidsrc')) return true;
    if (url.includes('vidlink')) return true;
    if (url.includes('2embed')) return true;
    if (url.includes('autoembed')) return true;
    if (url.includes('vidcloud')) return true;
    if (url.includes('vidplay')) return true;
    if (url.includes('filemoon')) return true;
    if (url.includes('streamwish')) return true;
    if (url.includes('doodstream')) return true;
    if (url.includes('upstream')) return true;
    if (url.includes('mixdrop')) return true;
    if (url.includes('mp4upload')) return true;
    if (url.includes('streamsb')) return true;
    if (url.includes('streamtape')) return true;
    if (url.includes('fembed')) return true;
    if (url.includes('evoload')) return true;
    if (url.includes('godrive')) return true;
    if (url.includes('mostream')) return true;
    // Allow anchors
    if (url.includes('#')) return true;
    return false;
  }
  
  function jailAd(u) {
    var c = document.createElement('div');
    c.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;visibility:hidden;pointer-events:none;z-index:-9999;';
    var i = document.createElement('iframe');
    i.style.cssText = 'width:1px;height:1px;border:none;';
    i.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    i.src = u;
    c.appendChild(i);
    document.body.appendChild(c);
    setTimeout(function() { if (c.parentNode) c.parentNode.removeChild(c); }, 600);
  }
  
  function neutralizeOverlays() {
    var vw = window.innerWidth || document.documentElement.clientWidth || 360;
    var vh = window.innerHeight || document.documentElement.clientHeight || 640;
    var os = document.querySelectorAll('div, section, aside, dialog, [role="dialog"], [class*="modal"], [class*="popup"], [class*="overlay"], [id*="modal"], [id*="popup"], [id*="overlay"]');
    os.forEach(function(el) {
      if (!el || el.tagName === 'VIDEO' || el.tagName === 'CANVAS') return;
      if (el.querySelector && el.querySelector('video, canvas, [class*="jw-video"], .jwplayer')) return;
      if (el.closest && (el.closest('.jwplayer') || el.closest('[class*="player-wrapper"]') || el.closest('[class*="video-player"]'))) return;
      var s = window.getComputedStyle(el);
      var pos = s.position;
      var f = pos === 'fixed' || pos === 'absolute';
      if (!f) return;
      var z = parseInt(s.zIndex, 10) || 0;
      var w = el.offsetWidth || 0;
      var h = el.offsetHeight || 0;
      var isLarge = w >= vw * 0.7 && h >= vh * 0.7;
      var isSmallPopup = w >= 40 && h >= 30 && w <= vw * 0.75 && h <= vh * 0.75;
      var isTransparent = s.backgroundColor === 'transparent' || s.backgroundColor === 'rgba(0, 0, 0, 0)' || parseFloat(s.opacity) < 0.15;
      var hasModalHint = /modal|popup|backdrop|interstitial|ad[-_]?|pop[-_]?|overlay|dialog/i.test(
        (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + (el.getAttribute && (el.getAttribute('role') || '') || '')
      );
      if (((isLarge || z > 100) && isTransparent) || (isSmallPopup && (z > 10 || hasModalHint) && isTransparent)) {
        el.style.setProperty('display', 'none', 'important');
        el.style.setProperty('pointer-events', 'none', 'important');
      }
    });
  }
  
  window.open = function(u) { if (!isAllowedUrl(u)) { jailAd(u); return null; } };
  window.location.assign = function(u) { if (!isAllowedUrl(u)) { jailAd(u); } };
  window.location.replace = function(u) { if (!isAllowedUrl(u)) { jailAd(u); } };
  
  document.addEventListener('click', function(e) {
    var l = e.target.closest('a');
    if (l && l.href && !isAllowedUrl(l.href)) {
      jailAd(l.href); e.preventDefault(); e.stopPropagation();
    }
  }, true);
  
  neutralizeOverlays();
  setInterval(neutralizeOverlays, 500);
  var obs = new MutationObserver(function() { setTimeout(neutralizeOverlays, 100); });
  obs.observe(document.body, { childList: true, subtree: true });
})();
