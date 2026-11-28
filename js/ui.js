import {
  NostrClient,
  STARTER_FOLLOW_PACKS,
  STARTER_COMMUNITIES
} from './nostr.js';
import {
  AlgorithmEngine,
  extractMediaFromEvent,
  hasMedia,
  hasVideo
} from './algorithm.js';
import { AutomationEngine } from './automation.js';

const DEFAULT_AVATAR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40'%3E%3Crect width='40' height='40' fill='%23202327'/%3E%3Ccircle cx='20' cy='15' r='7' fill='%2371767b'/%3E%3Cpath d='M8 35c2-7 8-10 12-10s10 3 12 10' fill='%2371767b'/%3E%3C/svg%3E";

const nostr = new NostrClient();
const algo = new AlgorithmEngine();

const state = {
  activeView: 'home',
  activeFeed: 'foryou',
  reelsOnly: false,
  currentFeedItems: [],
  bookmarks: loadJSON('nostrx_bookmarks', []),
  pinnedCommunities: loadJSON('nostrx_pinned_communities', []),
  packs: [...STARTER_FOLLOW_PACKS],
  communities: [...STARTER_COMMUNITIES],
  activeCommunity: null,
  activePreviewPack: null,
  composeContext: null,
  pendingGhPlugin: null,
  lastSearchQuery: '',
  navStack: [],
  activeDetailEvent: null,
  activeProfilePubkey: null,
  activeProfileTab: 'posts',
  profileDataCache: { notes: [], likedEvents: [], projects: [] },
  myProjects: loadJSON('nostrx_github_projects', []),
  fetchedGhRepos: [],
  inlineAttachments: [], // [{ url, type: 'image' | 'video' | 'link' }]
  modalAttachments: []
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) return JSON.parse(raw);
  } catch { /* ignore */ }
  return fallback;
}

function saveJSON(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timeAgo(unixSec) {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function toast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function addBookmark(event, silent = false) {
  if (state.bookmarks.some((b) => b.id === event.id)) return false;
  state.bookmarks.unshift(event);
  saveJSON('nostrx_bookmarks', state.bookmarks);
  algo.adjustWeightsForEvent(event, 2);
  if (!silent) toast('Saved to Local Bookmarks', 'success');
  if (state.activeView === 'bookmarks') renderBookmarks();
  return true;
}

function removeBookmark(eventId) {
  state.bookmarks = state.bookmarks.filter((b) => b.id !== eventId);
  saveJSON('nostrx_bookmarks', state.bookmarks);
  if (state.activeView === 'bookmarks') renderBookmarks();
}

const automation = new AutomationEngine({
  nostr,
  algo,
  addBookmark,
  onLogUpdate: () => renderAutomationLog(),
  onToast: toast
});

// ========================
// Image Lightbox
// ========================
function openLightbox(src) {
  const modal = document.getElementById('modal-lightbox');
  const img = document.getElementById('lightbox-img');
  const link = document.getElementById('lightbox-open-original');
  img.src = src;
  img.classList.remove('zoomed');
  document.getElementById('btn-lightbox-zoom').textContent = 'Zoom';
  link.href = src;
  modal.classList.remove('hidden');
}

function closeLightbox() {
  document.getElementById('modal-lightbox').classList.add('hidden');
}

// ========================
// Content Formatter (Code Blocks, Media/Videos/imeta, Mentions, Hashtags)
// ========================
function renderPostContent(event) {
  const rawText = event?.content || '';
  const { images, videos } = extractMediaFromEvent(event);

  const codeBlocks = [];
  const placeholderPrefix = '__NOSTRX_CODE_BLOCK_';
  const textWithPlaceholders = rawText.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({ lang: lang || 'code', code: code.trimEnd() });
    return `${placeholderPrefix}${idx}__`;
  });

  let html = escapeHtml(textWithPlaceholders);

  const youtubeIds = [];

  const extractYtId = (url) => {
    const m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : null;
  };

  // Replace media URLs already rendered below, linkify other URLs
  const mediaSet = new Set([...images, ...videos]);
  html = html.replace(/https?:\/\/[^\s<>"']+/g, (url) => {
    const cleanUrl = url.replace(/[.,);]+$/, '');
    if (mediaSet.has(cleanUrl)) return '';
    const ytId = extractYtId(cleanUrl);
    if (ytId) {
      if (!youtubeIds.includes(ytId)) youtubeIds.push(ytId);
    }
    const label = cleanUrl.length > 48 ? `${cleanUrl.slice(0, 45)}…` : cleanUrl;
    return `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Clickable npub / nostr:npub mentions -> open profile
  html = html.replace(/(?:nostr:)?(npub1[0-9a-z]{20,})/gi, (full, npub) => {
    const short = `${npub.slice(0, 10)}…${npub.slice(-6)}`;
    return `<span class="post-mention" data-mention-npub="${npub}">@${short}</span>`;
  });

  // Clickable hashtags
  html = html.replace(/(^|\s)(#[a-zA-Z0-9_\u0600-\u06FF]+)/g, '$1<span class="post-hashtag" data-hashtag="$2">$2</span>');

  // Re-inject styled code blocks
  codeBlocks.forEach((blk, idx) => {
    const blockHtml = `
      <div class="code-block-wrap">
        <div class="code-block-header">
          <span>${escapeHtml(blk.lang)}</span>
          <button type="button" class="btn-copy-code" data-copy-code="${encodeURIComponent(blk.code)}">Copy</button>
        </div>
        <pre class="code-block-pre"><code>${escapeHtml(blk.code)}</code></pre>
      </div>`;
    html = html.replace(`${placeholderPrefix}${idx}__`, blockHtml);
  });

  let mediaHtml = '';
  if (images.length) {
    mediaHtml += `<div class="post-media-grid">${images
      .slice(0, 4)
      .map((src) => `<img class="post-media-img" src="${escapeHtml(src)}" loading="lazy" alt="Attached image" />`)
      .join('')}</div>`;
  }
  if (videos.length) {
    mediaHtml += videos
      .slice(0, 2)
      .map(
        (src) => `
      <div class="video-player-wrap">
        <video class="post-video" controls playsinline preload="metadata" src="${escapeHtml(src)}"></video>
      </div>`
      )
      .join('');
  }
  if (youtubeIds.length) {
    mediaHtml += youtubeIds
      .slice(0, 2)
      .map(
        (id) => `
      <div class="youtube-embed-wrap">
        <iframe src="https://www.youtube-nocookie.com/embed/${escapeHtml(id)}" title="YouTube video" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>
      </div>`
      )
      .join('');
  }

  return `<div class="post-content" dir="auto">${html.trim()}</div>${mediaHtml}`;
}

function createPostCard(event, meta = null, options = {}) {
  const profile = nostr.profiles.get(event.pubkey) || {};
  const displayName = profile.display_name || profile.name || nostr.shortNpub(event.pubkey);
  const avatar = profile.picture || DEFAULT_AVATAR;
  const nip05 = profile.nip05 ? `<span class="nip05-badge" title="NIP-05">✓ ${escapeHtml(profile.nip05)}</span>` : '';
  const isWot = nostr.following.has(event.pubkey) || nostr.wotSet.has(event.pubkey);
  const wotBadge = isWot ? `<span class="wot-badge" title="Trusted Network (WoT)">WoT</span>` : '';
  const scoreBadge =
    meta && typeof meta.score === 'number'
      ? `<span class="score-badge" title="Keywords: ${meta.breakdown.keywordWeightSum} | WoT: +${meta.breakdown.wotBonus} | Eng: +${meta.breakdown.engagementSignal} | Decay: -${meta.breakdown.timeDecay}">⚡ ${meta.score}</span>`
      : '';

  const liked = nostr.hasUserLiked(event.id) || (options.forceLiked === true);
  const likeCount = nostr.getReactionCount(event.id);
  const repostCount = nostr.getRepostCount(event.id);
  const replyCount = nostr.getReplyCount(event.id);
  const bookmarked = state.bookmarks.some((b) => b.id === event.id);
  const isOwnPost = !!(nostr.auth.pubkey && event.pubkey === nostr.auth.pubkey && nostr.canSign());

  const overflowHtml = isOwnPost
    ? `<div class="post-more-wrap">
        <button class="post-more-btn" data-toggle-more title="More options" aria-label="More options">&bull;&bull;&bull;</button>
        <div class="post-more-menu hidden">
          <button class="post-more-item post-more-danger" data-action="delete-post">🗑 Delete Post</button>
        </div>
      </div>`
    : '';

  const article = document.createElement('article');
  article.className = 'post-card';
  article.dataset.eventId = event.id;
  article.dataset.pubkey = event.pubkey;

  article.innerHTML = `
    <img class="avatar-md author-link" data-open-profile="${event.pubkey}" src="${escapeHtml(avatar)}" alt="${escapeHtml(displayName)}" onerror="this.src='${DEFAULT_AVATAR}'" />
    <div class="post-main">
      <div class="post-header">
        <span class="author-link" data-open-profile="${event.pubkey}">
          <span class="post-author-name">${escapeHtml(displayName)}</span>
        </span>
        ${nip05}
        ${wotBadge}
        <span class="post-time">· ${timeAgo(event.created_at)}</span>
        ${scoreBadge}
        ${overflowHtml}
      </div>
      ${renderPostContent(event)}
      <div class="post-actions">
        <button class="action-btn" data-action="reply" title="Reply">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z" fill="currentColor"/></svg>
          <span>${replyCount || ''}</span>
        </button>
        <button class="action-btn" data-action="repost" title="Repost (Kind 6)">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" fill="currentColor"/></svg>
          <span class="repost-count">${repostCount || ''}</span>
        </button>
        <button class="action-btn ${liked ? 'liked' : ''}" data-action="like" title="Like (Kind 7)">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="currentColor"/></svg>
          <span class="like-count">${likeCount || ''}</span>
        </button>
        <button class="action-btn ${bookmarked ? 'bookmarked' : ''}" data-action="bookmark" title="Local Bookmark">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" fill="currentColor"/></svg>
        </button>
        <button class="action-btn hide-btn" data-action="not-interested" title="Not interested / Lower topic weights">
          <svg viewBox="0 0 24 24" width="16" height="16"><path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" fill="currentColor"/></svg>
        </button>
      </div>
    </div>
  `;

  article.addEventListener('click', async (e) => {
    // 1. Copy code button
    const copyBtn = e.target.closest('.btn-copy-code');
    if (copyBtn) {
      e.stopPropagation();
      const code = decodeURIComponent(copyBtn.dataset.copyCode);
      await navigator.clipboard.writeText(code).catch(() => {});
      copyBtn.textContent = 'Copied!';
      setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
      return;
    }

    // 2. Image lightbox
    const imgEl = e.target.closest('.post-media-img');
    if (imgEl) {
      e.stopPropagation();
      openLightbox(imgEl.src);
      return;
    }

    // 3. Video / Link / YouTube clicks stay interactive
    if (e.target.closest('video, iframe, a, .code-block-wrap, .youtube-embed-wrap')) return;

    // 4. Author avatar/name -> User Profile View
    const profTrigger = e.target.closest('[data-open-profile]');
    if (profTrigger) {
      e.stopPropagation();
      openProfileView(profTrigger.dataset.openProfile);
      return;
    }

    // 5. npub mention -> User Profile View
    const mentionEl = e.target.closest('[data-mention-npub]');
    if (mentionEl) {
      e.stopPropagation();
      const pk = nostr.parsePubkey(mentionEl.dataset.mentionNpub);
      if (pk) openProfileView(pk);
      return;
    }

    // 6. Hashtag -> Hybrid Search
    const hashtagEl = e.target.closest('.post-hashtag');
    if (hashtagEl) {
      e.stopPropagation();
      const tag = hashtagEl.dataset.hashtag.replace(/^#/, '');
      switchView('search');
      document.getElementById('search-input').value = tag;
      runSearch();
      return;
    }

    // 6.5 Overflow menu toggle (•••)
    const moreBtn = e.target.closest('[data-toggle-more]');
    if (moreBtn) {
      e.stopPropagation();
      const menu = moreBtn.nextElementSibling;
      document.querySelectorAll('.post-more-menu').forEach((m) => {
        if (m !== menu) m.classList.add('hidden');
      });
      menu?.classList.toggle('hidden');
      return;
    }

    // 7. Action buttons
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      e.stopPropagation();
      const action = actionBtn.dataset.action;
      if (action === 'delete-post') {
        if (!confirm('Delete this post on Nostr (publishes NIP-09 kind:5 deletion)?')) return;
        try {
          await nostr.deleteEvent(event.id, 1, 'deleted by author');
          article.remove();
          state.currentFeedItems = state.currentFeedItems.filter((it) => (it.event || it).id !== event.id);
          state.profileDataCache.notes = state.profileDataCache.notes.filter((n) => n.id !== event.id);
          toast('Post deleted (NIP-09 kind:5 published).', 'success');
        } catch (err) { toast(err.message, 'error'); }
      } else if (action === 'like') {
        if (!nostr.canSign()) { openModal('modal-auth'); return; }
        const alreadyLiked = nostr.hasUserLiked(event.id) || actionBtn.classList.contains('liked');
        try {
          if (alreadyLiked) {
            await nostr.unlikeEvent(event.id);
            actionBtn.classList.remove('liked');
            const cnt = nostr.getReactionCount(event.id);
            actionBtn.querySelector('.like-count').textContent = cnt || '';
            if (state.activeView === 'profile' && state.activeProfilePubkey === nostr.auth.pubkey && state.activeProfileTab === 'likes') {
              state.profileDataCache.likedEvents = state.profileDataCache.likedEvents.filter((le) => le.id !== event.id);
              article.remove();
            }
            toast('Like removed (NIP-09 kind:5 published).');
          } else {
            await nostr.publishLike(event);
            algo.adjustWeightsForEvent(event, 2);
            actionBtn.classList.add('liked');
            actionBtn.querySelector('.like-count').textContent = nostr.getReactionCount(event.id);
            renderTopTopicsWidget();
            toast('Liked note (Kind 7)', 'success');
          }
        } catch (err) { toast(err.message, 'error'); }
      } else if (action === 'repost') {
        if (!nostr.canSign()) { openModal('modal-auth'); return; }
        try {
          await nostr.publishRepost(event);
          actionBtn.classList.add('reposted');
          actionBtn.querySelector('.repost-count').textContent = nostr.getRepostCount(event.id);
          toast('Reposted (Kind 6)!', 'success');
        } catch (err) { toast(err.message, 'error'); }
      } else if (action === 'reply') {
        openComposeModal({ type: 'reply', targetEvent: event });
      } else if (action === 'bookmark') {
        if (state.bookmarks.some((b) => b.id === event.id)) {
          removeBookmark(event.id);
          actionBtn.classList.remove('bookmarked');
          toast('Removed from Bookmarks');
        } else {
          addBookmark(event);
          actionBtn.classList.add('bookmarked');
        }
      } else if (action === 'not-interested') {
        const affected = algo.markNotInterested(event);
        article.remove();
        updateSpamTelemetry();
        renderTopTopicsWidget();
        const kwText = affected.length ? affected.join(', ') : 'similar posts';
        toast(`Algorithm updated: lowered weight for [${kwText}]`);
      }
      return;
    }

    // 8. Clicking post body/whitespace -> Full Post Detail View
    if (!options.disableDetailClick) {
      openPostDetail(event);
    }
  });

  return article;
}

function renderSkeletons(container, count = 4) {
  container.innerHTML = Array.from({ length: count })
    .map(
      () => `
    <div class="skeleton-card">
      <div class="skel skel-avatar"></div>
      <div class="skel-lines">
        <div class="skel skel-line w-40"></div>
        <div class="skel skel-line w-90"></div>
        <div class="skel skel-line w-70"></div>
      </div>
    </div>`
    )
    .join('');
}

// ========================
// Navigation & History Stack (Scroll Restoration)
// ========================
function pushNavHistory() {
  state.navStack.push({
    view: state.activeView,
    scrollY: window.scrollY,
    detailEvent: state.activeDetailEvent,
    profilePubkey: state.activeProfilePubkey
  });
}

function popNavHistory() {
  const prev = state.navStack.pop();
  if (!prev) {
    switchView('home', { clearStack: true });
    return;
  }
  if (prev.view === 'post-detail' && prev.detailEvent) {
    openPostDetail(prev.detailEvent, { skipPush: true });
  } else if (prev.view === 'profile' && prev.profilePubkey) {
    openProfileView(prev.profilePubkey, { skipPush: true });
  } else {
    switchView(prev.view, { skipScrollTop: true });
  }
  requestAnimationFrame(() => window.scrollTo(0, prev.scrollY || 0));
}

function switchView(viewName, opts = {}) {
  if (opts.clearStack) state.navStack = [];
  closeMobileDrawer();
  state.activeView = viewName;
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  document.querySelectorAll('.nav-item, .mob-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  if (!opts.skipScrollTop) window.scrollTo(0, 0);

  if (viewName === 'algorithm') renderAlgorithmView();
  if (viewName === 'automation') renderAutomationView();
  if (viewName === 'bookmarks') renderBookmarks();
  if (viewName === 'packs') renderPacks();
  if (viewName === 'communities') renderCommunitiesDirectory();
  if (viewName === 'videos') loadVideosFeed();
  if (viewName === 'projects') renderProjectsView();
}

function openModal(id) {
  document.getElementById(id)?.classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id)?.classList.add('hidden');
}

// ========================
// 1. Full Post Detail View (Thread & Nested Replies)
// ========================
async function openPostDetail(event, opts = {}) {
  if (!opts.skipPush) pushNavHistory();
  state.activeDetailEvent = event;
  switchView('post-detail');

  const focusedEl = document.getElementById('post-detail-focused');
  const repliesEl = document.getElementById('post-detail-replies');
  renderFocusedPost(event, focusedEl);
  renderSkeletons(repliesEl, 3);

  const { rootId, events } = await nostr.fetchThread(event);
  renderFocusedPost(event, focusedEl); // Refresh counts after relay fetch

  const byId = new Map(events.map((e) => [e.id, e]));
  const children = new Map();
  for (const ev of events) {
    if (ev.id === event.id) continue;
    if (algo.checkSpam(ev).blocked) continue;
    const replyTag = ev.tags.find((t) => t[0] === 'e' && t[3] === 'reply');
    const lastETag = [...ev.tags].reverse().find((t) => t[0] === 'e');
    const parentId = (replyTag ? replyTag[1] : lastETag?.[1]) || event.id;
    const resolvedParent = byId.has(parentId) ? parentId : event.id;
    if (!children.has(resolvedParent)) children.set(resolvedParent, []);
    children.get(resolvedParent).push(ev);
  }

  repliesEl.innerHTML = '';
  const topReplies = children.get(event.id) || (rootId !== event.id ? children.get(rootId) || [] : []);
  if (!topReplies.length) {
    repliesEl.innerHTML = `<div class="empty-state"><h3>No replies yet</h3><p>Be the first to reply to this note.</p></div>`;
    return;
  }

  function buildReplyNode(ev, depth) {
    const wrap = document.createElement('div');
    wrap.className = 'thread-node';
    wrap.appendChild(createPostCard(ev));
    const kids = children.get(ev.id) || [];
    if (kids.length && depth < 5) {
      const childWrap = document.createElement('div');
      childWrap.className = 'thread-children';
      for (const kid of kids) {
        childWrap.appendChild(buildReplyNode(kid, depth + 1));
      }
      wrap.appendChild(childWrap);
    }
    return wrap;
  }

  for (const rep of topReplies) {
    repliesEl.appendChild(buildReplyNode(rep, 0));
  }
}

function renderFocusedPost(event, container) {
  const profile = nostr.profiles.get(event.pubkey) || {};
  const displayName = profile.display_name || profile.name || nostr.shortNpub(event.pubkey);
  const avatar = profile.picture || DEFAULT_AVATAR;
  const nip05 = profile.nip05 ? `<span class="nip05-badge">✓ ${escapeHtml(profile.nip05)}</span>` : '';
  const clientTag = event.tags.find((t) => t[0] === 'client')?.[1] || 'Nostr Relay';
  const fullDate = new Date(event.created_at * 1000).toLocaleString();
  const liked = nostr.hasUserLiked(event.id);
  const bookmarked = state.bookmarks.some((b) => b.id === event.id);

  container.innerHTML = `
    <div class="focused-post">
      <div class="focused-post-author" data-open-profile="${event.pubkey}">
        <img class="avatar-md" src="${escapeHtml(avatar)}" onerror="this.src='${DEFAULT_AVATAR}'" />
        <div>
          <div class="post-author-name">${escapeHtml(displayName)} ${nip05}</div>
          <div class="muted small">${escapeHtml(nostr.shortNpub(event.pubkey))}</div>
        </div>
      </div>
      <div class="focused-post-content">
        ${renderPostContent(event)}
      </div>
      <div class="focused-post-meta">
        <span>${escapeHtml(fullDate)}</span>
        <span>•</span>
        <span>Source: <strong>${escapeHtml(clientTag)}</strong></span>
      </div>
      <div class="focused-post-stats">
        <span><strong>${nostr.getReplyCount(event.id)}</strong> Replies</span>
        <span><strong>${nostr.getRepostCount(event.id)}</strong> Reposts</span>
        <span><strong>${nostr.getReactionCount(event.id)}</strong> Likes</span>
      </div>
      <div class="post-actions" style="max-width:100%">
        <button class="action-btn ${liked ? 'liked' : ''}" id="btn-focused-like">♥ ${liked ? 'Liked' : 'Like'}</button>
        <button class="action-btn" id="btn-focused-repost">↻ Repost</button>
        <button class="action-btn ${bookmarked ? 'bookmarked' : ''}" id="btn-focused-bookmark">★ Bookmark</button>
        ${
          nostr.auth.pubkey && event.pubkey === nostr.auth.pubkey && nostr.canSign()
            ? `<button class="action-btn hide-btn" id="btn-focused-delete">🗑 Delete Post</button>`
            : `<button class="action-btn hide-btn" id="btn-focused-mute">Mute Author</button>`
        }
      </div>
    </div>
  `;

  container.querySelector('[data-open-profile]').addEventListener('click', () => openProfileView(event.pubkey));
  container.querySelectorAll('.post-media-img').forEach((img) => {
    img.addEventListener('click', () => openLightbox(img.src));
  });
  container.querySelectorAll('.btn-copy-code').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(decodeURIComponent(btn.dataset.copyCode)).catch(() => {});
      btn.textContent = 'Copied!';
      setTimeout(() => (btn.textContent = 'Copy'), 1500);
    });
  });

  container.querySelector('#btn-focused-like').addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    try {
      if (nostr.hasUserLiked(event.id)) {
        await nostr.unlikeEvent(event.id);
        toast('Like removed (Kind 5).');
      } else {
        await nostr.publishLike(event);
        algo.adjustWeightsForEvent(event, 2);
        toast('Liked!', 'success');
      }
      renderFocusedPost(event, container);
    } catch (err) { toast(err.message, 'error'); }
  });
  container.querySelector('#btn-focused-repost').addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    await nostr.publishRepost(event);
    renderFocusedPost(event, container);
    toast('Reposted!', 'success');
  });
  container.querySelector('#btn-focused-bookmark').addEventListener('click', () => {
    if (state.bookmarks.some((b) => b.id === event.id)) removeBookmark(event.id);
    else addBookmark(event);
    renderFocusedPost(event, container);
  });
  container.querySelector('#btn-focused-delete')?.addEventListener('click', async () => {
    if (!confirm('Delete this post on Nostr (publishes NIP-09 kind:5 deletion)?')) return;
    try {
      await nostr.deleteEvent(event.id, 1, 'deleted by author');
      toast('Post deleted (Kind 5 published).', 'success');
      popNavHistory();
    } catch (err) { toast(err.message, 'error'); }
  });
  container.querySelector('#btn-focused-mute')?.addEventListener('click', () => {
    algo.mutePubkey(event.pubkey);
    toast('Author muted locally.');
    popNavHistory();
  });
}

// ========================
// 2. Full User Profile View
// ========================
async function openProfileView(pubkey, opts = {}) {
  if (!pubkey) return;
  if (!opts.skipPush) pushNavHistory();
  state.activeProfilePubkey = pubkey;
  state.activeProfileTab = 'posts';
  switchView('profile');

  const heroEl = document.getElementById('profile-hero');
  const feedEl = document.getElementById('profile-feed');
  renderProfileHero(pubkey, { followingCount: '…', followersCount: '…' });
  renderSkeletons(feedEl, 4);

  document.querySelectorAll('[data-profile-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.profileTab === 'posts');
  });

  const [, stats, data, remoteProjects] = await Promise.all([
    nostr.fetchProfileFresh(pubkey),
    nostr.fetchUserProfileStats(pubkey),
    nostr.fetchUserPostsAndLikes(pubkey),
    nostr.fetchUserProjects(pubkey).catch(() => [])
  ]);

  const isSelf = nostr.auth.pubkey === pubkey;
  const projects = remoteProjects.length ? remoteProjects : (isSelf ? state.myProjects : []);
  if (isSelf && remoteProjects.length && !state.myProjects.length) {
    state.myProjects = remoteProjects;
    saveJSON('nostrx_github_projects', state.myProjects);
  }

  state.profileDataCache = { ...data, projects };
  renderProfileHero(pubkey, stats);
  renderProfileTabContent();
}

function renderProfileHero(pubkey, stats) {
  const profile = nostr.profiles.get(pubkey) || {};
  const displayName = profile.display_name || profile.name || nostr.shortNpub(pubkey);
  const avatar = profile.picture || DEFAULT_AVATAR;
  const npub = nostr.toNpub(pubkey);
  const isFollowing = nostr.following.has(pubkey);
  const isMuted = algo.mutedPubkeys.has(pubkey);
  const isBlocked = algo.blockedPubkeys.has(pubkey);
  const isSelf = nostr.auth.pubkey === pubkey;

  document.getElementById('profile-header-name').textContent = displayName;
  document.getElementById('profile-header-sub').textContent = profile.nip05 || nostr.shortNpub(pubkey);

  const bannerStyle = profile.banner ? `background-image:url('${escapeHtml(profile.banner)}')` : '';
  const websiteHtml = profile.website
    ? `<div class="small" style="margin-top:6px"><a href="${escapeHtml(profile.website)}" target="_blank" rel="noopener noreferrer">🔗 ${escapeHtml(profile.website)}</a></div>`
    : '';
  const ghBadgeHtml = profile._github
    ? `<a class="github-badge" href="https://github.com/${escapeHtml(profile._github)}" target="_blank" rel="noopener noreferrer">💻 github.com/${escapeHtml(profile._github)}</a>`
    : '';

  const hero = document.getElementById('profile-hero');
  hero.innerHTML = `
    <div class="profile-banner" style="${bannerStyle}"></div>
    <div class="profile-body">
      <div class="profile-top-bar">
        <img class="avatar-lg" src="${escapeHtml(avatar)}" alt="${escapeHtml(displayName)}" onerror="this.src='${DEFAULT_AVATAR}'" />
        ${
          !isSelf
            ? `<div class="profile-action-row">
                <button id="btn-prof-follow" class="${isFollowing ? 'btn-outline' : 'btn-primary'} btn-sm">${isFollowing ? 'Following' : 'Follow'}</button>
                <button id="btn-prof-mute" class="btn-outline btn-sm">${isMuted ? 'Unmute' : 'Mute'}</button>
                <button id="btn-prof-block" class="btn-danger-outline btn-sm">${isBlocked ? 'Unblock' : 'Block'}</button>
              </div>`
            : `<div class="profile-action-row">
                <button id="btn-prof-edit" class="btn-outline btn-sm">Edit Profile</button>
              </div>`
        }
      </div>
      <h2 class="profile-display-name">
        <span>${escapeHtml(displayName)}</span>
        ${profile.nip05 ? `<span class="nip05-badge">✓ ${escapeHtml(profile.nip05)}</span>` : ''}
        ${ghBadgeHtml}
      </h2>
      <button id="btn-copy-npub" class="profile-npub-btn" title="Copy full npub">${escapeHtml(nostr.shortNpub(pubkey))} 📋</button>
      ${profile.about ? `<p class="profile-bio" dir="auto">${escapeHtml(profile.about)}</p>` : ''}
      ${websiteHtml}
      <div class="profile-counts">
        <span><strong>${stats.followingCount}</strong> <span class="muted">Following</span></span>
        <span><strong>${stats.followersCount}</strong> <span class="muted">Followers</span></span>
      </div>
    </div>
  `;

  hero.querySelector('#btn-prof-edit')?.addEventListener('click', () => openEditProfileModal());

  hero.querySelector('#btn-copy-npub').addEventListener('click', async () => {
    await navigator.clipboard.writeText(npub).catch(() => {});
    toast('Copied npub to clipboard!', 'success');
  });

  hero.querySelector('#btn-prof-follow')?.addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    try {
      if (nostr.following.has(pubkey)) {
        await nostr.unfollowPubkey(pubkey);
        toast('Unfollowed user.');
      } else {
        await nostr.followMany([pubkey]);
        toast('Followed user (Kind 3 updated)!', 'success');
      }
      renderProfileHero(pubkey, stats);
    } catch (err) { toast(err.message, 'error'); }
  });

  hero.querySelector('#btn-prof-mute')?.addEventListener('click', () => {
    if (algo.mutedPubkeys.has(pubkey)) {
      algo.unmutePubkey(pubkey);
      toast('User unmuted.');
    } else {
      algo.mutePubkey(pubkey);
      toast('User muted locally.');
    }
    renderProfileHero(pubkey, stats);
  });

  hero.querySelector('#btn-prof-block')?.addEventListener('click', () => {
    if (algo.blockedPubkeys.has(pubkey)) {
      algo.unblockPubkey(pubkey);
      toast('User unblocked.');
    } else {
      algo.blockPubkey(pubkey);
      toast('User blocked locally.');
    }
    renderProfileHero(pubkey, stats);
  });
}

function renderProfileTabContent() {
  const feedEl = document.getElementById('profile-feed');
  const { notes, likedEvents, projects } = state.profileDataCache;
  const isSelf = nostr.auth.pubkey && state.activeProfilePubkey === nostr.auth.pubkey;

  if (state.activeProfileTab === 'projects') {
    const list = isSelf ? (state.myProjects.length ? state.myProjects : projects || []) : (projects || []);
    feedEl.innerHTML = '';
    if (!list.length) {
      feedEl.innerHTML = `<div class="empty-state"><h3>No GitHub Projects pinned yet</h3><p>${
        isSelf
          ? 'Open <strong>GitHub Projects</strong> in the menu to import your repositories and publish them to Nostr (Kind 30078).'
          : 'This user has not published any pinned GitHub projects (Kind 30078) yet.'
      }</p>${isSelf ? '<button class="btn-primary btn-sm" id="btn-go-projects-empty">Add GitHub Projects</button>' : ''}</div>`;
      feedEl.querySelector('#btn-go-projects-empty')?.addEventListener('click', () => switchView('projects'));
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'panel-pad';
    const grid = document.createElement('div');
    grid.className = 'projects-grid';
    list.forEach((repo) => grid.appendChild(createProjectCard(repo, { removable: isSelf })));
    wrap.appendChild(grid);
    feedEl.appendChild(wrap);
    return;
  }

  let list = [];
  if (state.activeProfileTab === 'posts') {
    list = notes.filter((n) => !n.tags.some((t) => t[0] === 'e'));
  } else if (state.activeProfileTab === 'replies') {
    list = notes.filter((n) => n.tags.some((t) => t[0] === 'e'));
  } else if (state.activeProfileTab === 'media') {
    list = notes.filter((n) => hasMedia(n));
  } else if (state.activeProfileTab === 'likes') {
    list = likedEvents;
  }
  renderFeedItems(list, feedEl, {
    bypassReelsFilter: true,
    forceLiked: isSelf && state.activeProfileTab === 'likes'
  });
}

// ========================
// Edit Profile Modal (Kind 0 + NIP-39)
// ========================
function openEditProfileModal() {
  if (!nostr.canSign()) {
    openModal('modal-auth');
    toast('Connect NIP-07 or local keypair to edit your profile.', 'error');
    return;
  }
  const p = nostr.profiles.get(nostr.auth.pubkey) || {};
  document.getElementById('edit-prof-name').value = p.display_name || p.name || '';
  document.getElementById('edit-prof-about').value = p.about || '';
  document.getElementById('edit-prof-picture').value = p.picture || '';
  document.getElementById('edit-prof-banner').value = p.banner || '';
  document.getElementById('edit-prof-website').value = p.website || '';
  document.getElementById('edit-prof-nip05').value = p.nip05 || '';
  document.getElementById('edit-prof-github').value = p._github || '';
  updateEditProfilePreviews();
  openModal('modal-edit-profile');
}

function updateEditProfilePreviews() {
  const pic = document.getElementById('edit-prof-picture').value.trim();
  const banner = document.getElementById('edit-prof-banner').value.trim();
  document.getElementById('edit-avatar-preview').src = pic || DEFAULT_AVATAR;
  document.getElementById('edit-banner-preview').style.backgroundImage = banner ? `url('${banner}')` : '';
}

// ========================
// GitHub Projects Showcase (Kind 30078 + GitHub API)
// ========================
function normalizeGitHubRepo(raw) {
  return {
    full_name: raw.full_name,
    name: raw.name,
    html_url: raw.html_url,
    description: raw.description || '',
    language: raw.language || '',
    stars: Number(raw.stargazers_count ?? raw.stars ?? 0),
    forks: Number(raw.forks_count ?? raw.forks ?? 0),
    topics: Array.isArray(raw.topics) ? raw.topics.slice(0, 5) : []
  };
}

function createProjectCard(repo, opts = {}) {
  const card = document.createElement('div');
  card.className = 'project-card';
  const topicsHtml = (repo.topics || [])
    .slice(0, 4)
    .map((t) => `<span class="project-topic-chip">#${escapeHtml(t)}</span>`)
    .join('');

  card.innerHTML = `
    <div class="project-card-top">
      <a class="project-title" href="${escapeHtml(repo.html_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(repo.full_name || repo.name)}</a>
      ${opts.pinButton ? `<button class="btn-outline btn-xs" data-pin-repo>${opts.isPinned ? 'Pinned ✓' : '+ Pin'}</button>` : ''}
      ${opts.removable ? `<button class="btn-ghost btn-xs" data-remove-repo title="Remove">&times;</button>` : ''}
    </div>
    ${repo.description ? `<p class="project-desc">${escapeHtml(repo.description)}</p>` : ''}
    <div class="project-meta-row">
      ${repo.language ? `<span class="project-lang-badge">${escapeHtml(repo.language)}</span>` : ''}
      <span>★ ${repo.stars || 0}</span>
      <span>⑂ ${repo.forks || 0}</span>
      ${topicsHtml}
    </div>
    <div class="project-actions">
      <a class="btn-outline btn-xs" href="${escapeHtml(repo.html_url)}" target="_blank" rel="noopener noreferrer">View on GitHub ↗</a>
      <button class="btn-primary btn-xs" data-share-repo>Share on Nostr</button>
    </div>
  `;

  card.querySelector('[data-share-repo]')?.addEventListener('click', () => {
    const prefill = `🚀 Check out my open-source project: ${repo.full_name}\n\n${repo.description ? repo.description + '\n\n' : ''}${repo.html_url}${repo.language ? ` #${repo.language.replace(/\W+/g, '')}` : ''} #OpenSource`;
    openComposeModal({ type: 'note', prefillText: prefill });
  });

  card.querySelector('[data-pin-repo]')?.addEventListener('click', () => {
    pinProjectRepo(repo);
  });

  card.querySelector('[data-remove-repo]')?.addEventListener('click', () => {
    state.myProjects = state.myProjects.filter((p) => p.full_name !== repo.full_name);
    saveJSON('nostrx_github_projects', state.myProjects);
    renderProjectsView();
    if (state.activeView === 'profile' && state.activeProfileTab === 'projects') renderProfileTabContent();
    toast(`Removed ${repo.name} from pinned projects.`);
  });

  return card;
}

function pinProjectRepo(repo) {
  if (state.myProjects.some((p) => p.full_name === repo.full_name)) {
    toast(`${repo.name} is already pinned.`);
    return;
  }
  state.myProjects.unshift(normalizeGitHubRepo(repo));
  saveJSON('nostrx_github_projects', state.myProjects);
  renderProjectsView();
  toast(`Pinned ${repo.full_name}! Click "Publish to Nostr" to sync.`, 'success');
}

function renderProjectsView() {
  const pinnedEl = document.getElementById('my-pinned-projects-list');
  const countEl = document.getElementById('pinned-projects-count');
  if (!pinnedEl) return;

  countEl.textContent = `${state.myProjects.length} pinned`;
  pinnedEl.innerHTML = '';
  if (!state.myProjects.length) {
    pinnedEl.innerHTML = `<div class="muted small">No projects pinned yet. Enter your GitHub username above to fetch your public repos.</div>`;
  } else {
    state.myProjects.forEach((repo) => pinnedEl.appendChild(createProjectCard(repo, { removable: true })));
  }

  const fetchedWrap = document.getElementById('gh-fetched-repos-wrap');
  const fetchedList = document.getElementById('gh-fetched-repos-list');
  if (state.fetchedGhRepos.length) {
    fetchedWrap.classList.remove('hidden');
    fetchedList.innerHTML = '';
    state.fetchedGhRepos.forEach((repo) => {
      const isPinned = state.myProjects.some((p) => p.full_name === repo.full_name);
      fetchedList.appendChild(createProjectCard(repo, { pinButton: true, isPinned }));
    });
  }
}

// ========================
// Muted & Blocked Modal
// ========================
function renderMutedBlockedModal() {
  const usersEl = document.getElementById('modal-blocked-users-list');
  const wordsEl = document.getElementById('modal-muted-words-list');
  const allPks = [...new Set([...algo.blockedPubkeys, ...algo.mutedPubkeys])];

  usersEl.innerHTML = allPks.length ? '' : `<div class="muted small">No muted or blocked users.</div>`;
  for (const pk of allPks) {
    const p = nostr.profiles.get(pk) || {};
    const label = p.display_name || p.name || nostr.shortNpub(pk);
    const isBlocked = algo.blockedPubkeys.has(pk);
    const row = document.createElement('div');
    row.className = 'rule-item';
    row.innerHTML = `
      <div>
        <div class="rule-title">${escapeHtml(label)}</div>
        <div class="rule-desc">${isBlocked ? 'Blocked' : 'Muted'} • ${escapeHtml(nostr.shortNpub(pk))}</div>
      </div>
      <button class="btn-outline btn-xs">Unmute / Unblock</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      algo.unblockPubkey(pk);
      algo.unmutePubkey(pk);
      renderMutedBlockedModal();
      toast('User unmuted/unblocked.');
    });
    usersEl.appendChild(row);
  }

  wordsEl.innerHTML = algo.mutedWords
    .map((w) => `<span class="mute-tag">${escapeHtml(w)}<button data-modal-unmute="${escapeHtml(w)}">&times;</button></span>`)
    .join('');
  wordsEl.querySelectorAll('[data-modal-unmute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      algo.removeMutedWord(btn.dataset.modalUnmute);
      renderMutedBlockedModal();
    });
  });
}

// ========================
// 5. Dedicated Videos / Reels Feed
// ========================
async function loadVideosFeed() {
  const container = document.getElementById('videos-feed');
  renderSkeletons(container, 3);
  const raw = await nostr.fetchVideoFeed();
  const videoEvents = raw.filter((ev) => !algo.checkSpam(ev).blocked && hasVideo(ev));

  container.innerHTML = '';
  if (!videoEvents.length) {
    container.innerHTML = `<div class="empty-state"><h3>No videos found right now</h3><p>Relays returned no video events (.mp4, .webm, .mov, .m3u8, imeta, kind:34235). Try clicking Refresh.</p></div>`;
    return;
  }

  for (const ev of videoEvents.slice(0, 30)) {
    const { videos } = extractMediaFromEvent(ev);
    const src = videos[0];
    if (!src) continue;
    const profile = nostr.profiles.get(ev.pubkey) || {};
    const displayName = profile.display_name || profile.name || nostr.shortNpub(ev.pubkey);
    const avatar = profile.picture || DEFAULT_AVATAR;
    const title = ev.tags.find((t) => t[0] === 'title')?.[1] || '';

    const card = document.createElement('article');
    card.className = 'video-reel-card';
    card.innerHTML = `
      <video class="video-reel-player" controls playsinline preload="metadata" src="${escapeHtml(src)}"></video>
      <div class="video-reel-meta">
        <div class="post-header">
          <img class="avatar-xs author-link" data-open-profile="${ev.pubkey}" src="${escapeHtml(avatar)}" onerror="this.src='${DEFAULT_AVATAR}'" />
          <span class="post-author-name author-link" data-open-profile="${ev.pubkey}">${escapeHtml(displayName)}</span>
          <span class="post-time">· ${timeAgo(ev.created_at)}</span>
        </div>
        ${title ? `<div style="font-weight:700;margin-bottom:4px">${escapeHtml(title)}</div>` : ''}
        <div class="small muted" dir="auto">${escapeHtml((ev.content || '').replace(/https?:\/\/\S+/g, '').trim().slice(0, 180))}</div>
        <div class="post-actions">
          <button class="action-btn" data-vid-action="reply">💬 Reply</button>
          <button class="action-btn" data-vid-action="like">♥ Like</button>
          <button class="action-btn" data-vid-action="bookmark">★ Bookmark</button>
          <button class="action-btn hide-btn" data-vid-action="mute">✕ Mute</button>
        </div>
      </div>
    `;

    card.querySelectorAll('[data-open-profile]').forEach((el) => {
      el.addEventListener('click', () => openProfileView(ev.pubkey));
    });
    card.querySelector('[data-vid-action="reply"]').addEventListener('click', () => openComposeModal({ type: 'reply', targetEvent: ev }));
    card.querySelector('[data-vid-action="like"]').addEventListener('click', async (e) => {
      if (!nostr.canSign()) { openModal('modal-auth'); return; }
      await nostr.publishLike(ev);
      e.currentTarget.classList.add('liked');
      toast('Liked video!', 'success');
    });
    card.querySelector('[data-vid-action="bookmark"]').addEventListener('click', (e) => {
      addBookmark(ev);
      e.currentTarget.classList.add('bookmarked');
    });
    card.querySelector('[data-vid-action="mute"]').addEventListener('click', () => {
      algo.mutePubkey(ev.pubkey);
      card.remove();
      toast('Author muted.');
    });

    container.appendChild(card);
  }
}

// ========================
// Timeline Loading
// ========================
function renderTimelineTabs() {
  const bar = document.getElementById('timeline-tabs');
  const pinnedHtml = algo.pinnedSearches
    .map(
      (q) => `
      <button class="tab-btn ${state.activeFeed === `pinned:${q}` ? 'active' : ''}" data-feed="pinned:${escapeHtml(q)}" role="tab">
        <span>📌 ${escapeHtml(q)}</span>
        <span class="tab-unpin" data-unpin="${escapeHtml(q)}" title="Unpin feed">&times;</span>
      </button>`
    )
    .join('');

  bar.innerHTML = `
    <button class="tab-btn ${state.activeFeed === 'foryou' ? 'active' : ''}" data-feed="foryou" role="tab">For You</button>
    <button class="tab-btn ${state.activeFeed === 'following' ? 'active' : ''}" data-feed="following" role="tab">Following</button>
    ${pinnedHtml}
  `;

  bar.querySelectorAll('.tab-unpin').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      algo.unpinSearch(btn.dataset.unpin);
      if (state.activeFeed === `pinned:${btn.dataset.unpin}`) state.activeFeed = 'foryou';
      renderTimelineTabs();
      loadActiveTimeline();
    });
  });

  bar.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activePreviewPack = null;
      document.getElementById('pack-preview-banner').classList.add('hidden');
      state.activeFeed = btn.dataset.feed;
      renderTimelineTabs();
      loadActiveTimeline();
    });
  });
}

function updateSpamTelemetry(statusMsg = null) {
  if (statusMsg) document.getElementById('feed-status-msg').textContent = statusMsg;
  const txt = `${algo.spamBlockedCount} spam blocked`;
  document.getElementById('spam-blocked-counter').textContent = txt;
  const algoBadge = document.getElementById('spam-stats-badge');
  if (algoBadge) algoBadge.textContent = txt;
}

function renderFeedItems(items, container, opts = {}) {
  const applyReels = !opts.bypassReelsFilter && state.reelsOnly;
  const filtered = applyReels ? items.filter((it) => hasVideo(it.event || it)) : items;
  container.innerHTML = '';
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state"><h3>No posts to show</h3><p>${
      applyReels
        ? 'No video posts in this feed. Toggle Reels off or open the Videos tab.'
        : 'Only relevant posts (Score > 0) are shown in For You. Add interest keywords in Algorithm or toggle "Global" above.'
    }</p></div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  for (const item of filtered) {
    const ev = item.event || item;
    const meta = item.meta || null;
    frag.appendChild(createPostCard(ev, meta, { forceLiked: opts.forceLiked }));
  }
  container.appendChild(frag);
}

async function loadActiveTimeline() {
  const feedEl = document.getElementById('timeline-feed');
  renderSkeletons(feedEl, 5);

  if (state.activePreviewPack) {
    updateSpamTelemetry(`Previewing Follow Pack: ${state.activePreviewPack.title}`);
    const events = await nostr.querySync(
      nostr.customRelays,
      [{ kinds: [1], authors: state.activePreviewPack.pubkeys, limit: 60 }],
      4500
    );
    const clean = events
      .filter((ev) => !algo.checkSpam(ev).blocked)
      .sort((a, b) => b.created_at - a.created_at)
      .map((ev) => ({ event: ev, meta: algo.scoreEvent(ev, nostr) }));
    nostr.requestProfiles(clean.map((c) => c.event.pubkey));
    state.currentFeedItems = clean;
    renderFeedItems(clean, feedEl);
    updateSpamTelemetry(`Showing ${clean.length} notes from "${state.activePreviewPack.title}"`);
    return;
  }

  if (state.activeFeed === 'foryou') {
    updateSpamTelemetry('Ranking high-signal notes via NIP-50 + Algorithm...');
    const scored = await algo.fetchForYouFeed(nostr);
    state.currentFeedItems = scored;
    renderFeedItems(scored, feedEl);
    updateSpamTelemetry(`For You • ${scored.length} relevant notes (Score > 0)`);
    automation.evaluateEvents(scored, 'foryou');
  } else if (state.activeFeed === 'following') {
    if (!nostr.following.size) {
      feedEl.innerHTML = `<div class="empty-state"><h3>Your Following feed is empty</h3><p>Connect your Nostr account or follow a starter Follow Pack to populate this feed.</p></div>`;
      updateSpamTelemetry('Following • 0 accounts');
      return;
    }
    updateSpamTelemetry(`Fetching notes from ${nostr.following.size} followed accounts...`);
    const events = await nostr.querySync(
      nostr.customRelays,
      [{ kinds: [1], authors: [...nostr.following].slice(0, 150), limit: 80 }],
      4500
    );
    const clean = events
      .filter((ev) => !algo.checkSpam(ev).blocked)
      .sort((a, b) => b.created_at - a.created_at)
      .map((ev) => ({ event: ev, meta: null }));
    nostr.requestProfiles(clean.map((c) => c.event.pubkey));
    state.currentFeedItems = clean;
    renderFeedItems(clean, feedEl);
    updateSpamTelemetry(`Following • ${clean.length} notes`);
    automation.evaluateEvents(clean, 'following');
  } else if (state.activeFeed.startsWith('pinned:')) {
    const query = state.activeFeed.slice(7);
    updateSpamTelemetry(`Running pinned hybrid search: "${query}"...`);
    const results = await algo.hybridSearch(query, { kind: 'notes' }, nostr);
    state.currentFeedItems = results;
    renderFeedItems(results, feedEl);
    updateSpamTelemetry(`Pinned Feed "${query}" • ${results.length} notes`);
  }
}

// ========================
// Hybrid Search View
// ========================
async function runSearch() {
  const query = document.getElementById('search-input').value.trim();
  if (!query) return;
  state.lastSearchQuery = query;

  const kind = document.querySelector('input[name="searchKind"]:checked')?.value || 'notes';
  const filters = {
    kind,
    hasMedia: document.getElementById('filter-has-media').checked,
    hasCode: document.getElementById('filter-has-code').checked,
    wotOnly: document.getElementById('filter-wot-only').checked
  };

  const resultsEl = document.getElementById('search-results');
  const metaBar = document.getElementById('search-meta-bar');
  const pinBtn = document.getElementById('btn-pin-current-search');
  renderSkeletons(resultsEl, 4);
  metaBar.classList.remove('hidden');
  pinBtn.classList.toggle('hidden', kind !== 'notes');

  const results = await algo.hybridSearch(query, filters, nostr);
  document.getElementById('search-result-count').textContent = `${results.length} results for "${query}"`;

  resultsEl.innerHTML = '';
  if (!results.length) {
    resultsEl.innerHTML = `<div class="empty-state"><h3>No matches found</h3><p>Try broader keywords or relax your media/code/WoT filters.</p></div>`;
    return;
  }

  if (kind === 'profiles') {
    for (const p of results) {
      const card = document.createElement('div');
      card.className = 'post-card';
      card.innerHTML = `
        <img class="avatar-md author-link" src="${escapeHtml(p.meta.picture || DEFAULT_AVATAR)}" onerror="this.src='${DEFAULT_AVATAR}'" />
        <div class="post-main">
          <div class="post-header">
            <span class="post-author-name author-link">${escapeHtml(p.meta.display_name || p.meta.name || nostr.shortNpub(p.pubkey))}</span>
            ${p.meta.nip05 ? `<span class="nip05-badge">✓ ${escapeHtml(p.meta.nip05)}</span>` : ''}
          </div>
          <p class="muted small">${escapeHtml(p.meta.about || '')}</p>
          <button class="btn-outline btn-xs" data-follow-pk="${p.pubkey}">Follow</button>
        </div>`;
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-follow-pk]')) return;
        openProfileView(p.pubkey);
      });
      card.querySelector('[data-follow-pk]').addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await nostr.followMany([p.pubkey]);
          toast('Followed user!', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });
      resultsEl.appendChild(card);
    }
  } else if (kind === 'packs') {
    results.forEach((pack) => resultsEl.appendChild(createPackCard(pack)));
  } else {
    renderFeedItems(results, resultsEl, { bypassReelsFilter: true });
  }
}

// ========================
// Follow Packs View
// ========================
function createPackCard(pack) {
  const card = document.createElement('div');
  card.className = 'pack-card';
  card.innerHTML = `
    <div class="pack-card-header">
      <div>
        <h3 class="pack-title">${escapeHtml(pack.title)}</h3>
        <div class="muted small">${pack.pubkeys.length} accounts • ${pack.source === 'curated' ? 'Starter Pack' : 'Relay Pack'}</div>
      </div>
    </div>
    <p class="small">${escapeHtml(pack.description || '')}</p>
    <div class="pack-actions">
      <button class="btn-primary btn-xs" data-pack-follow>Follow All (${pack.pubkeys.length})</button>
      <button class="btn-outline btn-xs" data-pack-preview>Preview Pack Feed</button>
      <button class="btn-ghost btn-xs" data-pack-export>Export JSON</button>
    </div>
  `;

  card.querySelector('[data-pack-follow]').addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    try {
      await nostr.followMany(pack.pubkeys);
      toast(`Merged ${pack.pubkeys.length} accounts into your Kind 3 contact list!`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  card.querySelector('[data-pack-preview]').addEventListener('click', () => {
    state.activePreviewPack = pack;
    document.getElementById('pack-preview-title').textContent = `Previewing: ${pack.title}`;
    document.getElementById('pack-preview-count').textContent = ` (${pack.pubkeys.length} builders)`;
    document.getElementById('pack-preview-banner').classList.remove('hidden');
    switchView('home');
    loadActiveTimeline();
  });

  card.querySelector('[data-pack-export]').addEventListener('click', () => {
    downloadJsonFile(`${pack.title.toLowerCase().replace(/\W+/g, '-')}.json`, JSON.stringify(pack, null, 2));
  });

  return card;
}

function renderPacks() {
  const query = (document.getElementById('pack-search-input')?.value || '').trim().toLowerCase();
  const container = document.getElementById('packs-container');
  const filtered = state.packs.filter(
    (p) =>
      !query ||
      p.title.toLowerCase().includes(query) ||
      (p.description || '').toLowerCase().includes(query) ||
      (p.topics || []).some((t) => t.toLowerCase().includes(query))
  );
  container.innerHTML = '';
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state"><h3>No matching packs</h3><p>Click "Fetch Relays" to search public NIP-51 Follow Packs.</p></div>`;
    return;
  }
  filtered.forEach((pack) => container.appendChild(createPackCard(pack)));
}

// ========================
// 3. Communities (NIP-72) View & Create Community
// ========================
function renderPinnedCommunitiesSidebar() {
  const targets = [
    { wrap: document.getElementById('sidebar-pinned-communities'), list: document.getElementById('sidebar-pinned-communities-list') },
    { wrap: document.getElementById('drawer-pinned-communities'), list: document.getElementById('drawer-pinned-communities-list') }
  ];
  for (const { wrap, list } of targets) {
    if (!wrap || !list) continue;
    if (!state.pinnedCommunities.length) {
      wrap.classList.add('hidden');
      continue;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = state.pinnedCommunities
      .map((c) => `<button class="pinned-mini-btn" data-open-comm="${escapeHtml(c.aTag)}">⬡ ${escapeHtml(c.name)}</button>`)
      .join('');
    list.querySelectorAll('[data-open-comm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const comm = state.pinnedCommunities.find((c) => c.aTag === btn.dataset.openComm);
        if (comm) {
          switchView('communities');
          openCommunityFeed(comm);
        }
      });
    });
  }
}

function renderCommunitiesDirectory() {
  state.activeCommunity = null;
  document.getElementById('communities-header-title').textContent = 'Communities (NIP-72)';
  document.getElementById('btn-community-back').classList.add('hidden');
  document.getElementById('btn-community-new-post').classList.add('hidden');
  document.getElementById('btn-open-create-community').classList.remove('hidden');
  document.getElementById('communities-search-wrap').classList.remove('hidden');
  document.getElementById('community-feed-view').classList.add('hidden');

  const dir = document.getElementById('communities-directory');
  dir.classList.remove('hidden');
  dir.innerHTML = '';

  const q = (document.getElementById('community-search-input')?.value || '').trim().toLowerCase();
  const filtered = state.communities.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.dTag.toLowerCase().includes(q) ||
      (c.description || '').toLowerCase().includes(q)
  );

  if (!filtered.length) {
    dir.innerHTML = `<div class="empty-state"><h3>No communities match "${escapeHtml(q)}"</h3><p>Click "Discover" or "+ Create Community" to launch your own NIP-72 community.</p></div>`;
    return;
  }

  for (const comm of filtered) {
    const isPinned = state.pinnedCommunities.some((c) => c.aTag === comm.aTag);
    const card = document.createElement('div');
    card.className = 'community-card';
    card.innerHTML = `
      ${comm.image ? `<img class="community-cover" src="${escapeHtml(comm.image)}" alt="${escapeHtml(comm.name)}" />` : ''}
      <div class="pack-card-header">
        <div>
          <h3 class="pack-title">⬡ ${escapeHtml(comm.name)}</h3>
          <div class="muted small">d:${escapeHtml(comm.dTag)} • ${comm.moderators.length} moderator(s)</div>
        </div>
        <button class="btn-outline btn-xs" data-pin-comm>${isPinned ? 'Pinned ✓' : 'Join / Pin'}</button>
      </div>
      <p class="small">${escapeHtml(comm.description || '')}</p>
      <div class="pack-actions">
        <button class="btn-primary btn-xs" data-browse-comm>Browse Community Feed</button>
      </div>
    `;
    card.querySelector('[data-browse-comm]').addEventListener('click', () => openCommunityFeed(comm));
    card.querySelector('[data-pin-comm]').addEventListener('click', () => {
      if (isPinned) {
        state.pinnedCommunities = state.pinnedCommunities.filter((c) => c.aTag !== comm.aTag);
      } else {
        state.pinnedCommunities.push(comm);
      }
      saveJSON('nostrx_pinned_communities', state.pinnedCommunities);
      renderPinnedCommunitiesSidebar();
      renderCommunitiesDirectory();
    });
    dir.appendChild(card);
  }
}

async function openCommunityFeed(comm) {
  state.activeCommunity = comm;
  document.getElementById('communities-header-title').textContent = comm.name;
  document.getElementById('btn-community-back').classList.remove('hidden');
  document.getElementById('btn-community-new-post').classList.remove('hidden');
  document.getElementById('btn-open-create-community').classList.add('hidden');
  document.getElementById('communities-search-wrap').classList.add('hidden');
  document.getElementById('communities-directory').classList.add('hidden');
  document.getElementById('community-feed-view').classList.remove('hidden');

  document.getElementById('community-detail-banner').innerHTML = `
    ${comm.image ? `<img style="width:100%;max-height:150px;object-fit:cover;border-radius:10px;margin-bottom:10px" src="${escapeHtml(comm.image)}" />` : ''}
    <h3 style="margin:0 0 4px">⬡ ${escapeHtml(comm.name)}</h3>
    <p class="muted small" style="margin:0">${escapeHtml(comm.description || '')}</p>
    ${comm.rules ? `<p class="small" style="margin:8px 0 0;color:var(--text-secondary)"><strong>Rules:</strong> ${escapeHtml(comm.rules)}</p>` : ''}
  `;
  const feedEl = document.getElementById('community-feed-list');
  renderSkeletons(feedEl, 4);
  const posts = await nostr.fetchCommunityPosts(comm);
  const clean = posts.filter((p) => !algo.checkSpam(p).blocked);
  renderFeedItems(clean, feedEl, { bypassReelsFilter: true });
}

// ========================
// Algorithm Editor View
// ========================
function syncUnscoredGlobalToggles() {
  const t1 = document.getElementById('toggle-unscored-global');
  const t2 = document.getElementById('toggle-unscored-global-inline');
  if (t1) t1.checked = algo.includeUnscoredGlobal;
  if (t2) t2.checked = algo.includeUnscoredGlobal;
}

function renderAlgorithmView() {
  syncUnscoredGlobalToggles();
  const list = document.getElementById('algo-weights-list');
  list.innerHTML = '';
  const entries = Object.entries(algo.weights).sort((a, b) => b[1] - a[1]);

  for (const [topic, weight] of entries) {
    const row = document.createElement('div');
    row.className = 'weight-row';
    row.innerHTML = `
      <span class="weight-label" title="${escapeHtml(topic)}">${escapeHtml(topic)}</span>
      <input type="range" class="weight-slider" min="-100" max="100" value="${weight}" />
      <span class="weight-val ${weight >= 0 ? 'pos' : 'neg'}">${weight > 0 ? `+${weight}` : weight}</span>
      <button class="btn-ghost" title="Delete topic">&times;</button>
    `;
    const slider = row.querySelector('.weight-slider');
    const valEl = row.querySelector('.weight-val');
    slider.addEventListener('input', () => {
      const v = Number(slider.value);
      algo.setWeight(topic, v);
      valEl.textContent = v > 0 ? `+${v}` : String(v);
      valEl.className = `weight-val ${v >= 0 ? 'pos' : 'neg'}`;
      renderTopTopicsWidget();
    });
    row.querySelector('button').addEventListener('click', () => {
      algo.deleteWeight(topic);
      renderAlgorithmView();
      renderTopTopicsWidget();
    });
    list.appendChild(row);
  }

  const mutesEl = document.getElementById('muted-words-list');
  mutesEl.innerHTML = algo.mutedWords
    .map((w) => `<span class="mute-tag">${escapeHtml(w)}<button data-unmute="${escapeHtml(w)}">&times;</button></span>`)
    .join('');
  mutesEl.querySelectorAll('[data-unmute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      algo.removeMutedWord(btn.dataset.unmute);
      renderAlgorithmView();
    });
  });

  updateSpamTelemetry();
}

// ========================
// Automation Hub View
// ========================
function renderAutomationView() {
  const rulesEl = document.getElementById('automation-rules-list');
  rulesEl.innerHTML = '';
  for (const rule of automation.rules) {
    const item = document.createElement('div');
    item.className = 'rule-item';
    item.innerHTML = `
      <div>
        <div class="rule-title">${escapeHtml(rule.name)}</div>
        <div class="rule-desc">${escapeHtml(rule.description)}</div>
      </div>
      <div class="rule-controls">
        <label class="switch">
          <input type="checkbox" ${rule.enabled ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        ${!rule.builtIn ? `<button class="btn-ghost btn-xs" data-del-rule>&times;</button>` : ''}
      </div>
    `;
    item.querySelector('input').addEventListener('change', (e) => {
      automation.toggleRule(rule.id, e.target.checked);
      updateAutomationBadge();
    });
    item.querySelector('[data-del-rule]')?.addEventListener('click', () => {
      automation.deleteRule(rule.id);
      renderAutomationView();
      updateAutomationBadge();
    });
    rulesEl.appendChild(item);
  }

  const schedEl = document.getElementById('scheduled-posts-list');
  schedEl.innerHTML = automation.scheduledPosts.length ? '' : `<div class="muted small">No scheduled posts queued.</div>`;
  for (const sp of automation.scheduledPosts) {
    const row = document.createElement('div');
    row.className = 'rule-item';
    row.innerHTML = `
      <div>
        <div class="rule-title">${escapeHtml(sp.content.slice(0, 70))}</div>
        <div class="rule-desc">${new Date(sp.publishAt).toLocaleString()} • Status: <strong>${escapeHtml(sp.status)}</strong></div>
      </div>
      <button class="btn-ghost btn-xs">&times;</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      automation.deleteScheduledPost(sp.id);
      renderAutomationView();
    });
    schedEl.appendChild(row);
  }

  const plugEl = document.getElementById('gh-plugins-list');
  plugEl.innerHTML = automation.plugins.length ? '' : `<div class="muted small">No external GitHub scripts installed yet.</div>`;
  for (const p of automation.plugins) {
    const row = document.createElement('div');
    row.className = 'rule-item';
    row.innerHTML = `
      <div>
        <div class="rule-title">${escapeHtml(p.name)}</div>
        <div class="rule-desc">${escapeHtml(p.url)}</div>
      </div>
      <div class="rule-controls">
        <label class="switch">
          <input type="checkbox" ${p.enabled ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <button class="btn-ghost btn-xs" data-del-plug>&times;</button>
      </div>
    `;
    row.querySelector('input').addEventListener('change', (e) => {
      automation.togglePlugin(p.id, e.target.checked);
      updateAutomationBadge();
    });
    row.querySelector('[data-del-plug]').addEventListener('click', () => {
      automation.deletePlugin(p.id);
      renderAutomationView();
      updateAutomationBadge();
    });
    plugEl.appendChild(row);
  }

  document.getElementById('gh-token-input').value = automation.ghToken;
  renderAutomationLog();
  updateAutomationBadge();
}

function renderAutomationLog() {
  const logEl = document.getElementById('automation-log');
  if (!logEl) return;
  logEl.innerHTML = automation.logs.length
    ? automation.logs.map((l) => `<div>${escapeHtml(l)}</div>`).join('')
    : `<div class="muted">No automation events logged yet.</div>`;
}

function updateAutomationBadge() {
  const badge = document.getElementById('auto-active-badge');
  const count = automation.getActiveCount();
  badge.textContent = count;
  badge.classList.toggle('hidden', count === 0);
}

// ========================
// Bookmarks View
// ========================
function renderBookmarks() {
  const el = document.getElementById('bookmarks-feed');
  if (!state.bookmarks.length) {
    el.innerHTML = `<div class="empty-state"><h3>No bookmarks yet</h3><p>Click the bookmark icon on any post to save notes locally.</p></div>`;
    return;
  }
  nostr.requestProfiles(state.bookmarks.map((b) => b.pubkey));
  renderFeedItems(state.bookmarks, el, { bypassReelsFilter: true });
}

// ========================
// Relay Controls Modal & Health Widgets
// ========================
function renderRelayManager() {
  const list = document.getElementById('relay-manager-list');
  list.innerHTML = '';
  for (const url of nostr.customRelays) {
    const status = nostr.relayStatus.get(url) || 'connecting';
    const row = document.createElement('div');
    row.className = 'rule-item';
    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px">
        <span class="status-dot ${status}"></span>
        <div>
          <div class="rule-title">${escapeHtml(url)}</div>
          <div class="rule-desc">Status: ${status}</div>
        </div>
      </div>
      <button class="btn-ghost btn-xs" data-rm-relay="${escapeHtml(url)}">&times;</button>
    `;
    row.querySelector('[data-rm-relay]').addEventListener('click', () => {
      try {
        nostr.removeRelay(url);
        renderRelayManager();
        renderRelayHealth();
      } catch (err) { toast(err.message, 'error'); }
    });
    list.appendChild(row);
  }
}

function renderRelayHealth() {
  const dot = document.getElementById('relay-status-dot');
  const mobDot = document.getElementById('mob-relay-dot');
  const txt = document.getElementById('relay-status-text');
  const list = document.getElementById('widget-relay-list');

  let online = 0;
  list.innerHTML = '';
  for (const [url, status] of nostr.relayStatus.entries()) {
    if (status === 'online') online++;
    const row = document.createElement('div');
    row.className = 'relay-row';
    row.innerHTML = `
      <span class="muted">${escapeHtml(url.replace('wss://', ''))}</span>
      <span class="status-dot ${status}"></span>
    `;
    list.appendChild(row);
  }
  const stateCls = online > 0 ? 'online' : 'offline';
  dot.className = `status-dot ${stateCls}`;
  if (mobDot) mobDot.className = `status-dot ${stateCls}`;
  txt.textContent = `${online}/${nostr.relayStatus.size} relays online`;
  if (!document.getElementById('modal-relays').classList.contains('hidden')) {
    renderRelayManager();
  }
}

// ========================
// Widgets, Drawer & Account UI
// ========================
function renderTopTopicsWidget() {
  const el = document.getElementById('widget-top-topics');
  const top = Object.entries(algo.weights)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  el.innerHTML = top
    .map(([k, w]) => `<button class="topic-pill" data-topic-search="${escapeHtml(k)}">${escapeHtml(k)} <span class="muted">+${w}</span></button>`)
    .join('');
  el.querySelectorAll('[data-topic-search]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView('search');
      document.getElementById('search-input').value = btn.dataset.topicSearch;
      runSearch();
    });
  });
}

function renderStarterPacksWidget() {
  const el = document.getElementById('widget-starter-packs');
  el.innerHTML = STARTER_FOLLOW_PACKS.map(
    (p) => `
    <div class="mini-pack-row">
      <div>
        <strong>${escapeHtml(p.title)}</strong>
        <div class="muted small">${p.pubkeys.length} builders</div>
      </div>
      <button class="btn-outline btn-xs" data-mini-preview="${p.id}">Preview</button>
    </div>`
  ).join('');
  el.querySelectorAll('[data-mini-preview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pack = STARTER_FOLLOW_PACKS.find((p) => p.id === btn.dataset.miniPreview);
      if (!pack) return;
      state.activePreviewPack = pack;
      document.getElementById('pack-preview-title').textContent = `Previewing: ${pack.title}`;
      document.getElementById('pack-preview-count').textContent = ` (${pack.pubkeys.length} builders)`;
      document.getElementById('pack-preview-banner').classList.remove('hidden');
      switchView('home');
      loadActiveTimeline();
    });
  });
}

function renderAccountUI() {
  const nameEls = [document.getElementById('nav-user-name'), document.getElementById('drawer-user-name')];
  const handleEls = [document.getElementById('nav-user-handle'), document.getElementById('drawer-user-handle')];
  const avatarEls = [
    document.getElementById('nav-user-avatar'),
    document.getElementById('composer-avatar'),
    document.getElementById('modal-compose-avatar'),
    document.getElementById('detail-reply-avatar'),
    document.getElementById('mob-header-avatar'),
    document.getElementById('drawer-user-avatar')
  ];
  const logoutBtn = document.getElementById('btn-auth-logout');
  const drawerLogoutBtn = document.getElementById('btn-drawer-logout');
  const statusBox = document.getElementById('auth-current-status');

  if (!nostr.auth.pubkey) {
    nameEls.forEach((e) => e && (e.textContent = 'Guest (Read-Only)'));
    handleEls.forEach((e) => e && (e.textContent = 'Click to connect'));
    avatarEls.forEach((e) => e && (e.src = DEFAULT_AVATAR));
    logoutBtn.classList.add('hidden');
    drawerLogoutBtn?.classList.add('hidden');
    statusBox.classList.add('hidden');
    return;
  }

  const profile = nostr.profiles.get(nostr.auth.pubkey) || {};
  const name = profile.display_name || profile.name || nostr.shortNpub(nostr.auth.pubkey);
  const handle = `${nostr.auth.mode.toUpperCase()} • ${nostr.shortNpub(nostr.auth.pubkey)}`;
  const pic = profile.picture || DEFAULT_AVATAR;

  nameEls.forEach((e) => e && (e.textContent = name));
  handleEls.forEach((e) => e && (e.textContent = handle));
  avatarEls.forEach((e) => e && (e.src = pic));
  logoutBtn.classList.remove('hidden');
  drawerLogoutBtn?.classList.remove('hidden');
  statusBox.classList.remove('hidden');
  statusBox.innerHTML = `<strong>Signed in (${escapeHtml(nostr.auth.mode)})</strong><div class="muted small" style="word-break:break-all">${escapeHtml(nostr.toNpub(nostr.auth.pubkey))}</div>`;
}

function openMobileDrawer() {
  document.getElementById('mobile-drawer').classList.add('open');
  document.getElementById('mobile-drawer-backdrop').classList.remove('hidden');
}

function closeMobileDrawer() {
  document.getElementById('mobile-drawer')?.classList.remove('open');
  document.getElementById('mobile-drawer-backdrop')?.classList.add('hidden');
}

function initMobileAutoHideHeader() {
  let lastY = window.scrollY;
  const header = document.getElementById('mobile-top-header');
  if (!header) return;
  window.addEventListener(
    'scroll',
    () => {
      const y = window.scrollY;
      if (y > 60 && y > lastY + 8) {
        header.classList.add('header-hidden');
      } else if (y < lastY - 6 || y <= 40) {
        header.classList.remove('header-hidden');
      }
      lastY = y;
    },
    { passive: true }
  );
}

function detectMediaType(url, mime = '') {
  if (mime.startsWith('video/') || /\.(?:mp4|webm|mov|m3u8)(\?|$)/i.test(url)) return 'video';
  if (mime.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)(\?|$)/i.test(url)) return 'image';
  return 'link';
}

function renderAttachmentsGrid(attachments, previewEl, onRemove) {
  if (!attachments.length) {
    previewEl.innerHTML = '';
    previewEl.classList.add('hidden');
    return;
  }
  previewEl.classList.remove('hidden');
  previewEl.innerHTML = '';
  attachments.forEach((item, idx) => {
    const tile = document.createElement('div');
    tile.className = 'media-preview-item';
    if (item.uploading) {
      tile.innerHTML = `<div class="media-uploading-tile">⏳ Uploading<br>${escapeHtml(item.name || '')}</div>`;
    } else if (item.type === 'video') {
      tile.innerHTML = `<video src="${escapeHtml(item.url)}" muted playsinline controls></video><button type="button" class="media-remove-btn" aria-label="Remove media">&times;</button>`;
    } else if (item.type === 'image') {
      tile.innerHTML = `<img src="${escapeHtml(item.url)}" alt="Attachment" /><button type="button" class="media-remove-btn" aria-label="Remove media">&times;</button>`;
    } else {
      tile.innerHTML = `<div class="media-preview-url-card"><strong>🔗 Link</strong><span>${escapeHtml(item.url.slice(0, 60))}</span></div><button type="button" class="media-remove-btn" aria-label="Remove media">&times;</button>`;
    }
    tile.querySelector('.media-remove-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      onRemove(idx);
    });
    previewEl.appendChild(tile);
  });
}

function openComposeModal(context = { type: 'note' }) {
  if (!nostr.canSign()) {
    openModal('modal-auth');
    toast('Connect NIP-07 or local keypair to post.', 'error');
    return;
  }
  state.composeContext = context;
  state.modalAttachments = [];
  const titleEl = document.getElementById('compose-modal-title');
  const audienceEl = document.getElementById('compose-audience-pill');
  const ctxEl = document.getElementById('compose-reply-context');
  const tagEl = document.getElementById('compose-target-tag');
  const ta = document.getElementById('modal-compose-text');
  ta.value = context.prefillText || '';
  document.getElementById('modal-compose-media').value = '';
  document.getElementById('modal-media-url-bar').classList.add('hidden');
  document.getElementById('modal-char-count').textContent = ta.value.length ? `${ta.value.length}` : '';
  renderAttachmentsGrid(state.modalAttachments, document.getElementById('modal-media-preview'), () => {});

  if (context.type === 'reply') {
    titleEl.textContent = 'Reply';
    audienceEl.textContent = 'Replying ▾';
    ctxEl.classList.remove('hidden');
    ctxEl.textContent = `Replying to: "${context.targetEvent.content.slice(0, 120)}…"`;
    tagEl.textContent = 'NIP-10 threaded reply';
  } else if (context.type === 'community') {
    titleEl.textContent = context.community.name;
    audienceEl.textContent = `⬡ ${context.community.dTag}`;
    ctxEl.classList.add('hidden');
    tagEl.textContent = `Posting in ${context.community.name}`;
  } else {
    titleEl.textContent = 'New Post';
    audienceEl.textContent = 'Everyone ▾';
    ctxEl.classList.add('hidden');
    tagEl.textContent = 'Everyone can reply';
  }
  openModal('modal-compose');
  setTimeout(() => ta.focus(), 80);
}

function downloadJsonFile(filename, content) {
  const blob = new Blob([content], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ========================
// Event Listeners & Boot
// ========================
function bindEvents() {
  // Navigation
  document.querySelectorAll('[data-view]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      switchView(el.dataset.view, { clearStack: true });
    });
  });

  // Back buttons (Post Detail & Profile)
  document.getElementById('btn-post-detail-back').addEventListener('click', () => popNavHistory());
  document.getElementById('btn-profile-back').addEventListener('click', () => popNavHistory());

  // Inline reply submit in Post Detail View
  document.getElementById('btn-detail-reply-submit').addEventListener('click', async () => {
    if (!state.activeDetailEvent) return;
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    const input = document.getElementById('detail-reply-input');
    const text = input.value.trim();
    if (!text) return;
    try {
      await nostr.publishReply(state.activeDetailEvent, text);
      algo.adjustWeightsForEvent(state.activeDetailEvent, 2);
      input.value = '';
      toast('Reply posted!', 'success');
      openPostDetail(state.activeDetailEvent, { skipPush: true });
    } catch (err) { toast(err.message, 'error'); }
  });

  // Profile Tabs
  document.querySelectorAll('[data-profile-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeProfileTab = btn.dataset.profileTab;
      document.querySelectorAll('[data-profile-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      renderProfileTabContent();
    });
  });

  // Mobile Drawer, Bottom Profile Tab & FAB
  const openOwnProfileOrAuth = () => {
    closeMobileDrawer();
    if (nostr.auth.pubkey) openProfileView(nostr.auth.pubkey);
    else openModal('modal-auth');
  };
  document.getElementById('btn-mobile-drawer-open').addEventListener('click', openMobileDrawer);
  document.getElementById('btn-mobile-drawer-close').addEventListener('click', closeMobileDrawer);
  document.getElementById('mobile-drawer-backdrop').addEventListener('click', closeMobileDrawer);
  document.getElementById('btn-drawer-account').addEventListener('click', openOwnProfileOrAuth);
  document.getElementById('btn-drawer-my-profile').addEventListener('click', openOwnProfileOrAuth);
  document.getElementById('btn-mob-nav-profile').addEventListener('click', openOwnProfileOrAuth);
  document.getElementById('btn-drawer-muted').addEventListener('click', () => {
    closeMobileDrawer();
    renderMutedBlockedModal();
    openModal('modal-muted-blocked');
  });
  document.getElementById('btn-drawer-account-keys').addEventListener('click', () => {
    closeMobileDrawer();
    openModal('modal-auth');
  });
  document.getElementById('btn-drawer-logout').addEventListener('click', () => {
    closeMobileDrawer();
    nostr.logout();
    renderAccountUI();
    toast('Signed out.');
  });
  document.getElementById('mobile-fab-compose').addEventListener('click', () => openComposeModal({ type: 'note' }));

  // Close open post overflow menus on outside click
  document.addEventListener('click', () => {
    document.querySelectorAll('.post-more-menu').forEach((m) => m.classList.add('hidden'));
  });

  // Edit Profile live previews & publish (Kind 0)
  document.getElementById('edit-prof-picture').addEventListener('input', updateEditProfilePreviews);
  document.getElementById('edit-prof-banner').addEventListener('input', updateEditProfilePreviews);
  document.getElementById('form-edit-profile').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await nostr.publishProfileMetadata({
        display_name: document.getElementById('edit-prof-name').value,
        name: document.getElementById('edit-prof-name').value,
        about: document.getElementById('edit-prof-about').value,
        picture: document.getElementById('edit-prof-picture').value,
        banner: document.getElementById('edit-prof-banner').value,
        website: document.getElementById('edit-prof-website').value,
        nip05: document.getElementById('edit-prof-nip05').value,
        github: document.getElementById('edit-prof-github').value
      });
      closeModal('modal-edit-profile');
      renderAccountUI();
      if (state.activeView === 'profile' && state.activeProfilePubkey === nostr.auth.pubkey) {
        openProfileView(nostr.auth.pubkey, { skipPush: true });
      }
      toast('Profile updated & published (Kind 0)!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  // GitHub Projects Showcase (GitHub API + Kind 30078)
  document.getElementById('form-gh-fetch-user').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = document.getElementById('input-gh-username').value.trim().replace(/^@/, '');
    if (!user) return;
    try {
      const res = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}/repos?sort=updated&per_page=20`);
      if (!res.ok) throw new Error(`GitHub API ${res.status}: user not found or rate-limited.`);
      const data = await res.json();
      state.fetchedGhRepos = data.filter((r) => !r.fork).map(normalizeGitHubRepo);
      document.getElementById('gh-fetched-label').textContent = `Found ${state.fetchedGhRepos.length} public repos for @${user}`;
      renderProjectsView();
      toast(`Loaded ${state.fetchedGhRepos.length} repositories for @${user}`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  document.getElementById('form-gh-add-repo').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = document.getElementById('input-gh-repo-url').value.trim();
    const match = rawUrl.match(/github\.com\/([^/]+)\/([^/#?]+)/i);
    if (!match) { toast('Paste a valid https://github.com/owner/repo URL.', 'error'); return; }
    try {
      const res = await fetch(`https://api.github.com/repos/${match[1]}/${match[2].replace(/\.git$/, '')}`);
      if (!res.ok) throw new Error(`GitHub API ${res.status}: repository not found.`);
      const repo = normalizeGitHubRepo(await res.json());
      pinProjectRepo(repo);
      document.getElementById('input-gh-repo-url').value = '';
    } catch (err) { toast(err.message, 'error'); }
  });

  document.getElementById('btn-gh-pin-top').addEventListener('click', () => {
    const top = state.fetchedGhRepos.slice(0, 6);
    let added = 0;
    for (const r of top) {
      if (!state.myProjects.some((p) => p.full_name === r.full_name)) {
        state.myProjects.push(r);
        added++;
      }
    }
    saveJSON('nostrx_github_projects', state.myProjects);
    renderProjectsView();
    toast(`Pinned ${added} repositories!`, 'success');
  });

  document.getElementById('btn-publish-projects-nostr').addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    try {
      await nostr.publishUserProjects(state.myProjects);
      toast(`Published ${state.myProjects.length} projects to Nostr (Kind 30078)!`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  // Relay Controls Modal triggers
  const openRelays = () => {
    closeMobileDrawer();
    renderRelayManager();
    openModal('modal-relays');
  };
  document.getElementById('btn-relay-status').addEventListener('click', openRelays);
  document.getElementById('btn-mobile-relays').addEventListener('click', openRelays);
  document.getElementById('btn-drawer-relays').addEventListener('click', openRelays);
  document.getElementById('btn-widget-manage-relays').addEventListener('click', openRelays);
  document.getElementById('form-add-relay').addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      nostr.addRelay(document.getElementById('input-new-relay').value);
      document.getElementById('input-new-relay').value = '';
      renderRelayManager();
      renderRelayHealth();
      toast('Relay added!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('btn-reset-relays').addEventListener('click', () => {
    nostr.resetRelays();
    renderRelayManager();
    renderRelayHealth();
    toast('Default relays restored.');
  });
  document.getElementById('btn-reprobe-relays').addEventListener('click', () => {
    nostr.probeRelays();
    toast('Reconnecting to all relays...');
  });

  // Lightbox controls & Escape key
  document.getElementById('btn-lightbox-close').addEventListener('click', closeLightbox);
  document.getElementById('lightbox-stage').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox-stage') closeLightbox();
  });
  const toggleZoom = () => {
    const img = document.getElementById('lightbox-img');
    const zoomed = img.classList.toggle('zoomed');
    document.getElementById('btn-lightbox-zoom').textContent = zoomed ? 'Fit' : 'Zoom';
  };
  document.getElementById('btn-lightbox-zoom').addEventListener('click', toggleZoom);
  document.getElementById('lightbox-img').addEventListener('click', toggleZoom);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLightbox();
      document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      closeMobileDrawer();
    }
  });

  // Modals close
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  // Account / Auth (Bottom-left profile card opens Own Profile; Key icon opens Account & Keys modal)
  document.getElementById('btn-account-card').addEventListener('click', () => {
    if (nostr.auth.pubkey) openProfileView(nostr.auth.pubkey);
    else openModal('modal-auth');
  });
  document.getElementById('btn-open-auth-modal').addEventListener('click', () => openModal('modal-auth'));
  document.getElementById('btn-auth-nip07').addEventListener('click', async () => {
    try {
      await nostr.connectNip07();
      renderAccountUI();
      closeModal('modal-auth');
      toast('Connected via NIP-07 extension!', 'success');
      loadActiveTimeline();
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('form-auth-npub').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await nostr.loginReadOnly(document.getElementById('input-auth-npub').value);
      renderAccountUI();
      closeModal('modal-auth');
      toast('Browsing in read-only mode.', 'success');
      loadActiveTimeline();
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('form-auth-nsec').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await nostr.loginNsec(document.getElementById('input-auth-nsec').value);
      renderAccountUI();
      closeModal('modal-auth');
      toast('Signed in with local keypair!', 'success');
      loadActiveTimeline();
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('btn-auth-generate').addEventListener('click', async () => {
    const res = await nostr.generateLocalKeypair();
    renderAccountUI();
    toast('Generated new local keypair! Back up your nsec.', 'success');
    alert(`Save your secret key (nsec) safely:\n\n${res.nsec}\n\nPublic key (npub):\n${res.npub}`);
    closeModal('modal-auth');
  });
  document.getElementById('btn-auth-logout').addEventListener('click', () => {
    nostr.logout();
    renderAccountUI();
    closeModal('modal-auth');
    toast('Signed out.');
  });

  // Timeline Controls & Include Unscored Global Toggle
  document.getElementById('btn-refresh-feed').addEventListener('click', () => loadActiveTimeline());
  document.getElementById('btn-refresh-videos').addEventListener('click', () => loadVideosFeed());
  document.getElementById('btn-reels-toggle').addEventListener('click', (e) => {
    state.reelsOnly = !state.reelsOnly;
    e.currentTarget.classList.toggle('active', state.reelsOnly);
    renderFeedItems(state.currentFeedItems, document.getElementById('timeline-feed'));
  });

  const onToggleUnscored = (checked) => {
    algo.setIncludeUnscoredGlobal(checked);
    syncUnscoredGlobalToggles();
    if (state.activeFeed === 'foryou' && state.activeView === 'home') loadActiveTimeline();
  };
  document.getElementById('toggle-unscored-global').addEventListener('change', (e) => onToggleUnscored(e.target.checked));
  document.getElementById('toggle-unscored-global-inline').addEventListener('change', (e) => onToggleUnscored(e.target.checked));

  // Multi-File Upload & Multi-URL Attachments (Inline + Modal Composers)
  const refreshInlinePreview = () => {
    renderAttachmentsGrid(state.inlineAttachments, document.getElementById('inline-media-preview'), (idx) => {
      state.inlineAttachments.splice(idx, 1);
      refreshInlinePreview();
    });
  };
  const refreshModalPreview = () => {
    renderAttachmentsGrid(state.modalAttachments, document.getElementById('modal-media-preview'), (idx) => {
      state.modalAttachments.splice(idx, 1);
      refreshModalPreview();
    });
  };

  const uploadMultipleFiles = async (fileList, targetArray, refreshFn) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!nostr.canSign()) {
      openModal('modal-auth');
      toast('Sign in (NIP-07 or local keypair) to upload files.', 'error');
      return;
    }
    for (const file of files) {
      const placeholder = { uploading: true, name: file.name };
      targetArray.push(placeholder);
      refreshFn();
      try {
        const { url, mime } = await nostr.uploadMediaFile(file);
        const idx = targetArray.indexOf(placeholder);
        if (idx !== -1) {
          targetArray[idx] = { url, type: detectMediaType(url, mime) };
        }
        refreshFn();
      } catch (err) {
        const idx = targetArray.indexOf(placeholder);
        if (idx !== -1) targetArray.splice(idx, 1);
        refreshFn();
        toast(`${file.name}: ${err.message}`, 'error');
      }
    }
    toast(`Uploaded ${files.length} file(s)!`, 'success');
  };

  document.getElementById('btn-toggle-media-input').addEventListener('click', () => {
    document.getElementById('inline-media-row').classList.toggle('hidden');
  });
  document.getElementById('btn-inline-quick-upload').addEventListener('click', () => {
    document.getElementById('inline-media-row').classList.remove('hidden');
    document.getElementById('inline-media-file').click();
  });
  document.getElementById('btn-inline-add-url').addEventListener('click', () => {
    const inp = document.getElementById('inline-media-url');
    const url = inp.value.trim();
    if (!url) return;
    state.inlineAttachments.push({ url, type: detectMediaType(url) });
    inp.value = '';
    refreshInlinePreview();
  });
  document.getElementById('inline-media-file').addEventListener('change', (e) => {
    uploadMultipleFiles(e.target.files, state.inlineAttachments, refreshInlinePreview);
    e.target.value = '';
  });

  // Modal Compose Controls (Twitter/X Style)
  document.getElementById('btn-modal-toggle-url').addEventListener('click', () => {
    const bar = document.getElementById('modal-media-url-bar');
    bar.classList.toggle('hidden');
    if (!bar.classList.contains('hidden')) document.getElementById('modal-compose-media').focus();
  });
  document.getElementById('btn-modal-add-url').addEventListener('click', () => {
    const inp = document.getElementById('modal-compose-media');
    const url = inp.value.trim();
    if (!url) return;
    state.modalAttachments.push({ url, type: detectMediaType(url) });
    inp.value = '';
    refreshModalPreview();
  });
  document.getElementById('btn-modal-insert-code').addEventListener('click', () => {
    const ta = document.getElementById('modal-compose-text');
    ta.value += (ta.value ? '\n' : '') + '```rust\n// code here\n```';
    ta.focus();
  });
  document.getElementById('modal-compose-text').addEventListener('input', (e) => {
    const len = e.target.value.length;
    document.getElementById('modal-char-count').textContent = len ? `${len}` : '';
  });
  document.getElementById('modal-media-file').addEventListener('change', (e) => {
    uploadMultipleFiles(e.target.files, state.modalAttachments, refreshModalPreview);
    e.target.value = '';
  });
  document.getElementById('btn-insert-code').addEventListener('click', () => {
    const ta = document.getElementById('inline-compose-text');
    ta.value += (ta.value ? '\n' : '') + '```rust\n// code here\n```';
    ta.focus();
  });
  document.getElementById('btn-inline-publish').addEventListener('click', async () => {
    if (!nostr.canSign()) { openModal('modal-auth'); return; }
    const text = document.getElementById('inline-compose-text').value.trim();
    const typedUrl = document.getElementById('inline-media-url').value.trim();
    const urls = [...state.inlineAttachments.filter((a) => !a.uploading).map((a) => a.url)];
    if (typedUrl) urls.push(typedUrl);
    const full = [text, ...urls].filter(Boolean).join('\n');
    if (!full) return;
    try {
      const ev = await nostr.publishNote(full);
      document.getElementById('inline-compose-text').value = '';
      document.getElementById('inline-media-url').value = '';
      state.inlineAttachments = [];
      refreshInlinePreview();
      toast('Note published to Nostr relays!', 'success');
      state.currentFeedItems.unshift({ event: ev, meta: null });
      renderFeedItems(state.currentFeedItems, document.getElementById('timeline-feed'));
    } catch (err) { toast(err.message, 'error'); }
  });

  // Compose Modal
  document.getElementById('btn-open-compose').addEventListener('click', () => openComposeModal({ type: 'note' }));
  document.getElementById('btn-modal-publish').addEventListener('click', async () => {
    const text = document.getElementById('modal-compose-text').value.trim();
    const typedUrl = document.getElementById('modal-compose-media').value.trim();
    const urls = [...state.modalAttachments.filter((a) => !a.uploading).map((a) => a.url)];
    if (typedUrl) urls.push(typedUrl);
    const full = [text, ...urls].filter(Boolean).join('\n');
    if (!full) return;
    try {
      if (state.composeContext?.type === 'reply') {
        await nostr.publishReply(state.composeContext.targetEvent, full);
        algo.adjustWeightsForEvent(state.composeContext.targetEvent, 2);
        toast('Reply published!', 'success');
        if (state.activeView === 'post-detail' && state.activeDetailEvent) {
          openPostDetail(state.activeDetailEvent, { skipPush: true });
        }
      } else if (state.composeContext?.type === 'community') {
        await nostr.publishCommunityPost(state.composeContext.community, full);
        toast('Published to community!', 'success');
        openCommunityFeed(state.composeContext.community);
      } else {
        await nostr.publishNote(full);
        toast('Note published!', 'success');
      }
      state.modalAttachments = [];
      refreshModalPreview();
      closeModal('modal-compose');
    } catch (err) { toast(err.message, 'error'); }
  });

  // Pack Preview Banner
  document.getElementById('btn-pack-preview-close').addEventListener('click', () => {
    state.activePreviewPack = null;
    document.getElementById('pack-preview-banner').classList.add('hidden');
    loadActiveTimeline();
  });
  document.getElementById('btn-pack-preview-follow-all').addEventListener('click', async () => {
    if (!state.activePreviewPack) return;
    try {
      await nostr.followMany(state.activePreviewPack.pubkeys);
      toast('Followed all accounts in pack!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  // Search
  document.getElementById('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch();
  });
  document.getElementById('quick-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('quick-search-input').value.trim();
    if (!q) return;
    switchView('search');
    document.getElementById('search-input').value = q;
    runSearch();
  });
  document.getElementById('btn-pin-current-search').addEventListener('click', () => {
    if (!state.lastSearchQuery) return;
    if (algo.pinSearch(state.lastSearchQuery)) {
      renderTimelineTabs();
      toast(`Pinned "${state.lastSearchQuery}" to your Home timeline!`, 'success');
    } else {
      toast('Already pinned.');
    }
  });

  // Follow Packs
  document.getElementById('pack-search-input').addEventListener('input', () => renderPacks());
  document.getElementById('btn-fetch-relay-packs').addEventListener('click', async () => {
    const q = document.getElementById('pack-search-input').value.trim();
    toast('Fetching NIP-51 Follow Packs from relays...');
    const remote = await nostr.fetchFollowPacks(q);
    const byId = new Map(state.packs.map((p) => [p.id, p]));
    remote.forEach((p) => byId.set(p.id, p));
    state.packs = [...byId.values()];
    renderPacks();
    toast(`Loaded ${remote.length} packs from relays.`, 'success');
  });
  document.getElementById('btn-open-create-pack').addEventListener('click', () => openModal('modal-create-pack'));
  document.getElementById('btn-export-pack-json').addEventListener('click', () => {
    const title = document.getElementById('pack-title-input').value.trim() || 'custom-pack';
    const description = document.getElementById('pack-desc-input').value.trim();
    const pubkeys = document
      .getElementById('pack-pubkeys-input')
      .value.split(/[\s,]+/)
      .map((s) => nostr.parsePubkey(s))
      .filter(Boolean);
    downloadJsonFile(`${title.toLowerCase().replace(/\W+/g, '-')}.json`, JSON.stringify({ title, description, pubkeys }, null, 2));
  });
  document.getElementById('form-create-pack').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('pack-title-input').value.trim();
    const description = document.getElementById('pack-desc-input').value.trim();
    const pubkeys = document
      .getElementById('pack-pubkeys-input')
      .value.split(/[\s,]+/)
      .map((s) => nostr.parsePubkey(s))
      .filter(Boolean);
    if (!pubkeys.length) { toast('Enter at least one valid npub or hex pubkey.', 'error'); return; }
    try {
      const ev = await nostr.publishFollowPack({ title, description, pubkeys });
      state.packs.unshift({ id: ev.id, title, description, pubkeys, source: 'relay' });
      renderPacks();
      closeModal('modal-create-pack');
      toast('Follow Pack published (Kind 39089)!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  // Communities & Create NIP-72 Community
  document.getElementById('community-search-input').addEventListener('input', () => renderCommunitiesDirectory());
  document.getElementById('btn-refresh-communities').addEventListener('click', async () => {
    toast('Discovering NIP-72 Communities...');
    state.communities = await nostr.fetchCommunities();
    renderCommunitiesDirectory();
    toast(`Loaded ${state.communities.length} communities.`, 'success');
  });
  document.getElementById('btn-community-back').addEventListener('click', () => renderCommunitiesDirectory());
  document.getElementById('btn-community-new-post').addEventListener('click', () => {
    if (state.activeCommunity) openComposeModal({ type: 'community', community: state.activeCommunity });
  });
  document.getElementById('btn-open-create-community').addEventListener('click', () => {
    if (!nostr.canSign()) {
      openModal('modal-auth');
      toast('Sign in to create a NIP-72 community.', 'error');
      return;
    }
    openModal('modal-create-community');
  });
  document.getElementById('form-create-community').addEventListener('submit', async (e) => {
    e.preventDefault();
    const dTag = document.getElementById('comm-slug-input').value;
    const name = document.getElementById('comm-name-input').value;
    const description = document.getElementById('comm-desc-input').value;
    const image = document.getElementById('comm-image-input').value;
    const rules = document.getElementById('comm-rules-input').value;
    const moderators = document
      .getElementById('comm-mods-input')
      .value.split(/[\s,]+/)
      .map((s) => nostr.parsePubkey(s))
      .filter(Boolean);
    try {
      const created = await nostr.publishCommunity({ dTag, name, description, image, rules, moderators });
      state.communities.unshift(created);
      if (!state.pinnedCommunities.some((c) => c.aTag === created.aTag)) {
        state.pinnedCommunities.push(created);
        saveJSON('nostrx_pinned_communities', state.pinnedCommunities);
        renderPinnedCommunitiesSidebar();
      }
      e.target.reset();
      closeModal('modal-create-community');
      renderCommunitiesDirectory();
      toast(`Community "${created.name}" published (Kind 34550)!`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });

  // Algorithm Editor
  document.getElementById('add-topic-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const topic = document.getElementById('new-topic-input').value.trim();
    const weight = Number(document.getElementById('new-topic-weight').value);
    if (!topic) return;
    algo.setWeight(topic, weight);
    document.getElementById('new-topic-input').value = '';
    renderAlgorithmView();
    renderTopTopicsWidget();
  });
  document.getElementById('btn-reset-algo').addEventListener('click', () => {
    algo.resetWeights();
    renderAlgorithmView();
    renderTopTopicsWidget();
    toast('Algorithm weights reset to defaults.');
  });
  document.getElementById('add-mute-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const term = document.getElementById('new-mute-input').value.trim();
    if (algo.addMutedWord(term)) {
      document.getElementById('new-mute-input').value = '';
      renderAlgorithmView();
    }
  });

  // Automation Hub
  document.getElementById('custom-rule-form').addEventListener('submit', (e) => {
    e.preventDefault();
    automation.addCustomRule({
      name: document.getElementById('rule-name').value,
      condType: document.getElementById('rule-cond-type').value,
      condValue: document.getElementById('rule-cond-value').value,
      actionType: document.getElementById('rule-action-type').value,
      actionValue: document.getElementById('rule-action-value').value
    });
    e.target.reset();
    renderAutomationView();
    toast('Custom automation rule added!', 'success');
  });
  document.getElementById('schedule-post-form').addEventListener('submit', (e) => {
    e.preventDefault();
    automation.schedulePost(
      document.getElementById('schedule-post-content').value,
      document.getElementById('schedule-post-time').value
    );
    e.target.reset();
    renderAutomationView();
    toast('Post scheduled!', 'success');
  });
  document.getElementById('btn-gh-fetch').addEventListener('click', async () => {
    const url = document.getElementById('gh-repo-url').value.trim();
    if (!url) return;
    try {
      const fetched = await automation.fetchGitHubPlugin(url);
      state.pendingGhPlugin = fetched;
      document.getElementById('gh-preview-filename').textContent = `${fetched.type.toUpperCase()}: ${fetched.url}`;
      document.getElementById('gh-preview-code').textContent = fetched.code.slice(0, 4000);
      document.getElementById('gh-preview-box').classList.remove('hidden');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('btn-gh-cancel').addEventListener('click', () => {
    state.pendingGhPlugin = null;
    document.getElementById('gh-preview-box').classList.add('hidden');
  });
  document.getElementById('btn-gh-install').addEventListener('click', () => {
    if (!state.pendingGhPlugin) return;
    try {
      automation.installGitHubPlugin(state.pendingGhPlugin);
      state.pendingGhPlugin = null;
      document.getElementById('gh-preview-box').classList.add('hidden');
      renderAutomationView();
      toast('GitHub automation installed & enabled!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('btn-gh-save-token').addEventListener('click', () => {
    automation.saveGitHubToken(document.getElementById('gh-token-input').value);
    toast('GitHub token saved locally in localStorage.', 'success');
  });
  document.getElementById('btn-gh-trigger-workflow').addEventListener('click', async () => {
    try {
      await automation.triggerGitHubWorkflow(
        document.getElementById('gh-workflow-target').value,
        document.getElementById('gh-workflow-ref').value || 'main'
      );
      toast('GitHub Actions workflow triggered!', 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.getElementById('btn-export-automations').addEventListener('click', () => {
    downloadJsonFile('nostrx-automations.json', automation.exportConfigJSON());
  });
  document.getElementById('btn-clear-auto-log').addEventListener('click', () => automation.clearLogs());
}

// Live profile hydration when Kind 0 arrives from purplepag.es
nostr.onProfileUpdate = (updatedPubkeys) => {
  const set = new Set(updatedPubkeys);
  if (nostr.auth.pubkey && set.has(nostr.auth.pubkey)) renderAccountUI();
  document.querySelectorAll('.post-card').forEach((card) => {
    const pk = card.dataset.pubkey;
    if (!set.has(pk)) return;
    const p = nostr.profiles.get(pk);
    if (!p) return;
    const img = card.querySelector('.avatar-md');
    if (img && p.picture) img.src = p.picture;
    const nameEl = card.querySelector('.post-author-name');
    if (nameEl && (p.display_name || p.name)) nameEl.textContent = p.display_name || p.name;
  });
};

nostr.onRelayStatusChange = () => renderRelayHealth();

// Boot sequence
async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  bindEvents();
  initMobileAutoHideHeader();
  syncUnscoredGlobalToggles();
  renderTimelineTabs();
  renderTopTopicsWidget();
  renderStarterPacksWidget();
  renderPinnedCommunitiesSidebar();
  renderAccountUI();
  renderRelayHealth();
  updateAutomationBadge();
  automation.start();

  if (!nostr.auth.pubkey && !window.nostr && !sessionStorage.getItem('nostrx_onboarded')) {
    sessionStorage.setItem('nostrx_onboarded', '1');
    openModal('modal-auth');
  }

  nostr.probeRelays();
  if (nostr.auth.pubkey) {
    await nostr.loadUserGraph();
    renderAccountUI();
  }
  loadActiveTimeline();
}

boot();
