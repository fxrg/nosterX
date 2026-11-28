import { MAIN_RELAYS, SEARCH_RELAYS } from './nostr.js';

export const DEFAULT_WEIGHTS = {
  'AI': 30,
  'Machine Learning': 25,
  'Data Science': 25,
  'Rust': 20,
  'Python': 20,
  'Open Source': 20,
  'Linux': 15,
  'Nostr': 15,
  'Politics': -50,
  'news': -40,
  'embassy': -40,
  'election': -40,
  'minister': -40,
  'president': -40,
  'diplomatic': -40
};

export const DEFAULT_MUTED_WORDS = [
  'bitcoin',
  'btc',
  'sats',
  'zap',
  'lightning',
  'airdrop',
  'crypto',
  'eth',
  'free eth',
  'wallet score',
  'claim your spot',
  'lnbc',
  'gm'
];

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'your', 'have', 'are', 'was', 'were',
  'will', 'would', 'could', 'should', 'about', 'there', 'their', 'what', 'when', 'where',
  'which', 'while', 'into', 'just', 'like', 'more', 'some', 'than', 'then', 'them', 'they',
  'been', 'being', 'over', 'such', 'only', 'also', 'very', 'much', 'even', 'most', 'make',
  'made', 'know', 'think', 'good', 'great', 'time', 'today', 'here', 'still', 'after',
  'before', 'because', 'through', 'really', 'going', 'people', 'every', 'other', 'about',
  'https', 'http', 'nostr', 'npub', 'note', 'nevent'
]);

const URL_REGEX = /https?:\/\/[^\s<>"'`]+/gi;
const IMAGE_REGEX = /https?:\/\/[^\s<>"']+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s<>"']*)?/gi;
const VIDEO_REGEX = /https?:\/\/[^\s<>"']+\.(?:mp4|webm|mov|m3u8)(?:\?[^\s<>"']*)?/gi;
const CODE_BLOCK_REGEX = /```[\s\S]*?```/;
const HASHTAG_REGEX = /(^|\s)#[a-zA-Z0-9_\u0600-\u06FF]+/g;

export function stripUrls(text = '') {
  return text.replace(URL_REGEX, ' ');
}

export function extractUrls(text = '') {
  return text.match(URL_REGEX) || [];
}

export function extractMediaFromEvent(event) {
  const text = event?.content || '';
  const images = new Set();
  const videos = new Set();

  // Regex from content
  for (const m of text.matchAll(IMAGE_REGEX)) images.add(m[0].replace(/[.,);]+$/, ''));
  for (const m of text.matchAll(VIDEO_REGEX)) videos.add(m[0].replace(/[.,);]+$/, ''));

  // Parse NIP-92 imeta tags & NIP-94 (kind: 1063) / NIP-71 (kind: 34235) tags
  for (const tag of event?.tags || []) {
    if (tag[0] === 'imeta') {
      let url = '';
      let mime = '';
      for (const part of tag.slice(1)) {
        if (part.startsWith('url ')) url = part.slice(4).trim();
        if (part.startsWith('m ')) mime = part.slice(2).trim().toLowerCase();
      }
      if (url) {
        if (mime.startsWith('video/') || /\.(?:mp4|webm|mov|m3u8)(\?|$)/i.test(url)) {
          videos.add(url);
        } else if (mime.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)(\?|$)/i.test(url)) {
          images.add(url);
        }
      }
    } else if (tag[0] === 'url' && tag[1]) {
      const url = tag[1].trim();
      const mimeTag = (event.tags || []).find((t) => t[0] === 'm')?.[1]?.toLowerCase() || '';
      if (mimeTag.startsWith('video/') || /\.(?:mp4|webm|mov|m3u8)(\?|$)/i.test(url)) {
        videos.add(url);
      } else if (mimeTag.startsWith('image/') || /\.(?:png|jpe?g|gif|webp|avif)(\?|$)/i.test(url)) {
        images.add(url);
      }
    }
  }

  return { images: [...images], videos: [...videos] };
}

export function hasMedia(eventOrText) {
  if (typeof eventOrText === 'string') {
    IMAGE_REGEX.lastIndex = 0;
    VIDEO_REGEX.lastIndex = 0;
    return IMAGE_REGEX.test(eventOrText) || VIDEO_REGEX.test(eventOrText);
  }
  const { images, videos } = extractMediaFromEvent(eventOrText);
  return images.length > 0 || videos.length > 0;
}

export function hasVideo(eventOrText) {
  if (typeof eventOrText === 'string') {
    VIDEO_REGEX.lastIndex = 0;
    return VIDEO_REGEX.test(eventOrText);
  }
  return extractMediaFromEvent(eventOrText).videos.length > 0;
}

export function hasCodeBlock(text = '') {
  return CODE_BLOCK_REGEX.test(text);
}

export function extractKeywordsFromPost(event, maxKeywords = 5) {
  const found = [];
  const seen = new Set();

  // 1. Prioritize hashtags from content and 't' tags
  for (const tag of event.tags || []) {
    if (tag[0] === 't' && tag[1]) {
      const kw = tag[1].toLowerCase().trim();
      if (kw.length >= 3 && !STOPWORDS.has(kw) && !seen.has(kw)) {
        seen.add(kw);
        found.push(kw);
      }
    }
  }
  const cleanText = stripUrls(event.content || '');
  const hashMatches = cleanText.match(/#([a-zA-Z0-9_\u0600-\u06FF]{3,})/g) || [];
  for (const h of hashMatches) {
    const kw = h.slice(1).toLowerCase();
    if (!STOPWORDS.has(kw) && !seen.has(kw)) {
      seen.add(kw);
      found.push(kw);
    }
  }

  // 2. Extract frequent / salient non-stopword tokens
  const words = cleanText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[^\w\u0600-\u06FF\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.toLowerCase().trim())
    .filter((w) => w.length >= 4 && !/^\d+$/.test(w) && !STOPWORDS.has(w));

  const freq = new Map();
  for (const w of words) freq.set(w, (freq.get(w) || 0) + 1);
  const sortedWords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([w]) => w);

  for (const w of sortedWords) {
    if (found.length >= maxKeywords) break;
    if (!seen.has(w)) {
      seen.add(w);
      found.push(w);
    }
  }

  return found.slice(0, maxKeywords);
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    return { full: `${host}${u.pathname}`.replace(/\/+$/, ''), domain: host };
  } catch {
    return null;
  }
}

function simpleTextHash(text) {
  const norm = stripUrls(text).toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 180);
  if (norm.length < 24) return null;
  let h = 0;
  for (let i = 0; i < norm.length; i++) {
    h = (Math.imul(31, h) + norm.charCodeAt(i)) | 0;
  }
  return String(h);
}

export class AlgorithmEngine {
  constructor() {
    this.weights = this._loadWeights();
    this.mutedWords = this._loadJSON('nostrx_muted_words', DEFAULT_MUTED_WORDS);
    this.mutedPubkeys = new Set(this._loadJSON('nostrx_muted_pubkeys', []));
    this.blockedPubkeys = new Set(this._loadJSON('nostrx_blocked_pubkeys', []));
    this.hiddenEventIds = new Set(this._loadJSON('nostrx_hidden_events', []));
    this.pinnedSearches = this._loadJSON('nostrx_pinned_searches', []);
    this.includeUnscoredGlobal = this._loadJSON('nostrx_include_unscored_global', false);

    this.urlSightings = new Map();
    this.hashSightings = new Map();
    this.blockedUrls = new Set();
    this.spamBlockedCount = 0;
    this.onCloneLinkDetected = null;
  }

  _loadWeights() {
    const saved = this._loadJSON('nostrx_algo_weights', null);
    if (!saved) return structuredClone(DEFAULT_WEIGHTS);
    // Ensure new default negative news/politics terms are seeded if not explicitly configured
    const merged = { ...saved };
    for (const negTerm of ['news', 'embassy', 'election', 'minister', 'president', 'diplomatic']) {
      if (!(negTerm in merged)) merged[negTerm] = -40;
    }
    return merged;
  }

  _loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw);
    } catch { /* ignore */ }
    return structuredClone(fallback);
  }

  _save(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  setIncludeUnscoredGlobal(flag) {
    this.includeUnscoredGlobal = !!flag;
    this._save('nostrx_include_unscored_global', this.includeUnscoredGlobal);
  }

  setWeight(topic, weight) {
    const clean = topic.trim();
    if (!clean) return;
    this.weights[clean] = Math.max(-100, Math.min(100, Number(weight) || 0));
    this._save('nostrx_algo_weights', this.weights);
  }

  deleteWeight(topic) {
    delete this.weights[topic];
    this._save('nostrx_algo_weights', this.weights);
  }

  resetWeights() {
    this.weights = structuredClone(DEFAULT_WEIGHTS);
    this._save('nostrx_algo_weights', this.weights);
  }

  addMutedWord(term) {
    const clean = term.trim().toLowerCase();
    if (!clean || this.mutedWords.includes(clean)) return false;
    this.mutedWords.push(clean);
    this._save('nostrx_muted_words', this.mutedWords);
    return true;
  }

  removeMutedWord(term) {
    this.mutedWords = this.mutedWords.filter((w) => w !== term);
    this._save('nostrx_muted_words', this.mutedWords);
  }

  mutePubkey(pubkey) {
    if (!pubkey) return;
    this.mutedPubkeys.add(pubkey);
    this._save('nostrx_muted_pubkeys', [...this.mutedPubkeys]);
  }

  unmutePubkey(pubkey) {
    this.mutedPubkeys.delete(pubkey);
    this._save('nostrx_muted_pubkeys', [...this.mutedPubkeys]);
  }

  blockPubkey(pubkey) {
    if (!pubkey) return;
    this.blockedPubkeys.add(pubkey);
    this.mutedPubkeys.add(pubkey);
    this._save('nostrx_blocked_pubkeys', [...this.blockedPubkeys]);
    this._save('nostrx_muted_pubkeys', [...this.mutedPubkeys]);
  }

  unblockPubkey(pubkey) {
    this.blockedPubkeys.delete(pubkey);
    this.mutedPubkeys.delete(pubkey);
    this._save('nostrx_blocked_pubkeys', [...this.blockedPubkeys]);
    this._save('nostrx_muted_pubkeys', [...this.mutedPubkeys]);
  }

  /**
   * Not Interested (✕) negative feedback:
   * Hides event, extracts non-stopword keywords/hashtags, and subtracts -15 from each (creating negative entries if new).
   * Returns array of affected keywords.
   */
  markNotInterested(event) {
    this.hiddenEventIds.add(event.id);
    this._save('nostrx_hidden_events', [...this.hiddenEventIds].slice(-600));

    const extracted = extractKeywordsFromPost(event, 5);
    const affected = [];

    // Also penalize any existing tracked keywords that matched
    const cleanText = stripUrls(event.content || '').toLowerCase();
    for (const topic of Object.keys(this.weights)) {
      if (this._keywordMatches(cleanText, topic) && !extracted.includes(topic.toLowerCase())) {
        this.weights[topic] = Math.max(-100, (this.weights[topic] || 0) - 15);
        affected.push(topic);
      }
    }

    for (const kw of extracted) {
      const existingKey = Object.keys(this.weights).find((k) => k.toLowerCase() === kw);
      const key = existingKey || kw;
      this.weights[key] = Math.max(-100, (this.weights[key] || 0) - 15);
      if (!affected.includes(key)) affected.push(key);
    }

    this._save('nostrx_algo_weights', this.weights);
    return affected.slice(0, 5);
  }

  adjustWeightsForEvent(event, delta) {
    const cleanText = stripUrls(event.content || '').toLowerCase();
    let changed = false;
    for (const topic of Object.keys(this.weights)) {
      if (this._keywordMatches(cleanText, topic)) {
        this.weights[topic] = Math.max(-100, Math.min(100, this.weights[topic] + delta));
        changed = true;
      }
    }
    if (changed) this._save('nostrx_algo_weights', this.weights);
  }

  getTopKeywords(limit = 6) {
    return Object.entries(this.weights)
      .filter(([, w]) => w > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([k]) => k);
  }

  pinSearch(query) {
    const q = query.trim();
    if (!q || this.pinnedSearches.includes(q)) return false;
    this.pinnedSearches.push(q);
    this._save('nostrx_pinned_searches', this.pinnedSearches);
    return true;
  }

  unpinSearch(query) {
    this.pinnedSearches = this.pinnedSearches.filter((q) => q !== query);
    this._save('nostrx_pinned_searches', this.pinnedSearches);
  }

  _keywordMatches(cleanLowerText, keyword) {
    const kw = keyword.toLowerCase().trim();
    if (!kw) return false;
    if (kw.length <= 3) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, 'i').test(cleanLowerText);
    }
    return cleanLowerText.includes(kw);
  }

  checkSpam(event) {
    if (!event) return { blocked: true, reason: 'empty' };
    if (!event.content && !hasMedia(event)) return { blocked: true, reason: 'empty' };
    if (this.hiddenEventIds.has(event.id)) return { blocked: true, reason: 'hidden' };
    if (this.blockedPubkeys.has(event.pubkey) || this.mutedPubkeys.has(event.pubkey)) {
      return { blocked: true, reason: 'muted_pubkey' };
    }

    const rawText = event.content || '';
    const lowerRaw = rawText.toLowerCase();

    for (const pattern of this.mutedWords) {
      if (pattern.startsWith('/') && pattern.lastIndexOf('/') > 0) {
        try {
          const lastSlash = pattern.lastIndexOf('/');
          const re = new RegExp(pattern.slice(1, lastSlash), pattern.slice(lastSlash + 1) || 'i');
          if (re.test(rawText)) {
            this.spamBlockedCount++;
            return { blocked: true, reason: `regex:${pattern}` };
          }
        } catch { /* ignore */ }
      } else if (pattern.length <= 3) {
        const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(^|[^a-z0-9_])${escaped}([^a-z0-9_]|$)`, 'i').test(lowerRaw)) {
          this.spamBlockedCount++;
          return { blocked: true, reason: `muted:${pattern}` };
        }
      } else if (lowerRaw.includes(pattern)) {
        this.spamBlockedCount++;
        return { blocked: true, reason: `muted:${pattern}` };
      }
    }

    const hashtags = rawText.match(HASHTAG_REGEX) || [];
    const tTags = (event.tags || []).filter((t) => t[0] === 't');
    if (hashtags.length > 4 || tTags.length > 5) {
      this.spamBlockedCount++;
      return { blocked: true, reason: 'hashtag_spam' };
    }

    const now = Date.now();
    const WINDOW_MS = 10 * 60 * 1000;
    const urls = extractUrls(rawText);
    for (const rawUrl of urls) {
      const norm = normalizeUrl(rawUrl);
      if (!norm) continue;
      if (/(github\.com|nostr\.build|image\.nostr\.build|void\.cat|youtube\.com|youtu\.be|primal\.b-cdn\.net|i\.imgur\.com|blossom\.)/.test(norm.domain)) {
        continue;
      }
      if (this.blockedUrls.has(norm.full) || this.blockedUrls.has(norm.domain)) {
        this.spamBlockedCount++;
        return { blocked: true, reason: `blocked_url:${norm.domain}` };
      }
      const rec = this.urlSightings.get(norm.full);
      if (!rec || now - rec.firstSeen > WINDOW_MS) {
        this.urlSightings.set(norm.full, { domain: norm.domain, pubkeys: new Set([event.pubkey]), firstSeen: now });
      } else {
        rec.pubkeys.add(event.pubkey);
        if (rec.pubkeys.size >= 2) {
          this.blockedUrls.add(norm.full);
          this.blockedUrls.add(norm.domain);
          for (const pk of rec.pubkeys) this.mutePubkey(pk);
          this.onCloneLinkDetected?.({ domain: norm.domain, url: norm.full, pubkeys: [...rec.pubkeys] });
          this.spamBlockedCount++;
          return { blocked: true, reason: `clone_link:${norm.domain}` };
        }
      }
    }

    const hash = simpleTextHash(rawText);
    if (hash) {
      const hRec = this.hashSightings.get(hash);
      if (!hRec || now - hRec.firstSeen > WINDOW_MS) {
        this.hashSightings.set(hash, { pubkeys: new Set([event.pubkey]), firstSeen: now });
      } else {
        hRec.pubkeys.add(event.pubkey);
        if (hRec.pubkeys.size >= 2) {
          for (const pk of hRec.pubkeys) this.mutePubkey(pk);
          this.spamBlockedCount++;
          return { blocked: true, reason: 'clone_text' };
        }
      }
    }

    return { blocked: false };
  }

  /**
   * Transparent Ranking Formula:
   * Score = KeywordWeightSum + WoTBonus + EngagementSignal - TimeDecay
   */
  scoreEvent(event, nostr) {
    const cleanLower = stripUrls(event.content || '').toLowerCase();
    let keywordWeightSum = 0;
    let hasPositiveKeyword = false;
    const matchedKeywords = [];

    for (const [topic, weight] of Object.entries(this.weights)) {
      if (this._keywordMatches(cleanLower, topic)) {
        keywordWeightSum += weight;
        if (weight > 0) hasPositiveKeyword = true;
        matchedKeywords.push(topic);
      }
    }

    let wotBonus = 0;
    const isWot = nostr.following.has(event.pubkey) || nostr.wotSet.has(event.pubkey);
    if (nostr.following.has(event.pubkey)) {
      wotBonus = 18;
    } else if (nostr.wotSet.has(event.pubkey)) {
      wotBonus = 14;
    }

    const reactions = nostr.getReactionCount(event.id);
    let engagementSignal = Math.min(25, reactions * 3);
    if (hasCodeBlock(event.content)) engagementSignal += 10;
    if (/github\.com\//i.test(event.content)) engagementSignal += 8;
    if (hasMedia(event)) engagementSignal += 4;

    const ageHours = Math.max(0, (Date.now() / 1000 - event.created_at) / 3600);
    const timeDecay = Math.round(ageHours * 1.8 * 10) / 10;

    const score = Math.round((keywordWeightSum + wotBonus + engagementSignal - timeDecay) * 10) / 10;
    const hasRelevanceSignal = hasPositiveKeyword || isWot;
    return {
      score,
      hasRelevanceSignal,
      matchedKeywords,
      breakdown: { keywordWeightSum, wotBonus, engagementSignal, timeDecay }
    };
  }

  /**
   * For You Discovery Fetcher with Strict Minimum Relevance Threshold
   */
  async fetchForYouFeed(nostr) {
    const topKeywords = this.getTopKeywords(6);
    const searchPromises = topKeywords.map((kw) =>
      nostr.querySync(SEARCH_RELAYS, [{ kinds: [1], search: kw, limit: 25 }], 4500).catch(() => [])
    );
    const globalPromise = nostr.querySync(nostr.customRelays, [{ kinds: [1], limit: 60 }], 4200).catch(() => []);

    const batches = await Promise.all([globalPromise, ...searchPromises]);
    const deduped = new Map();
    for (const batch of batches) {
      for (const ev of batch) {
        const isReply = ev.tags.some((t) => t[0] === 'e');
        if (isReply) continue;
        if (!deduped.has(ev.id)) deduped.set(ev.id, ev);
      }
    }

    const kept = [];
    for (const ev of deduped.values()) {
      if (this.checkSpam(ev).blocked) continue;
      kept.push(ev);
    }

    await nostr.fetchReactionsForEvents(kept.map((e) => e.id));
    let scored = kept.map((ev) => ({
      event: ev,
      meta: this.scoreEvent(ev, nostr)
    }));

    // Strict Minimum Relevance Threshold: only score > 0 with positive keyword or 2nd-degree WoT
    if (!this.includeUnscoredGlobal) {
      scored = scored.filter((item) => item.meta.score > 0 && item.meta.hasRelevanceSignal);
    }

    scored.sort((a, b) => b.meta.score - a.meta.score);
    nostr.requestProfiles(scored.slice(0, 60).map((s) => s.event.pubkey));
    return scored;
  }

  async hybridSearch(rawQuery, filters, nostr) {
    const query = rawQuery.trim();
    if (!query) return [];

    const orGroups = query
      .split(/\s+OR\s+/i)
      .map((part) => part.trim().replace(/^"|"$/g, ''))
      .filter(Boolean);

    const searchKind = filters.kind || 'notes';

    if (searchKind === 'profiles') {
      const remote = await nostr.querySync(SEARCH_RELAYS, [{ kinds: [0], search: query, limit: 30 }], 4500);
      const localMatches = [];
      for (const [pk, meta] of nostr.profiles.entries()) {
        const hay = `${meta.name || ''} ${meta.display_name || ''} ${meta.nip05 || ''} ${meta.about || ''}`.toLowerCase();
        if (orGroups.some((g) => hay.includes(g.toLowerCase()))) {
          localMatches.push({ pubkey: pk, meta });
        }
      }
      const byPk = new Map(localMatches.map((m) => [m.pubkey, m]));
      for (const ev of remote) {
        try {
          const meta = JSON.parse(ev.content);
          nostr.profiles.set(ev.pubkey, meta);
          byPk.set(ev.pubkey, { pubkey: ev.pubkey, meta });
        } catch { /* ignore */ }
      }
      return [...byPk.values()];
    }

    if (searchKind === 'packs') {
      return nostr.fetchFollowPacks(query);
    }

    const remoteBatches = await Promise.all(
      orGroups.slice(0, 4).map((term) =>
        nostr.querySync(SEARCH_RELAYS, [{ kinds: [1], search: term, limit: 35 }], 4500).catch(() => [])
      )
    );

    const deduped = new Map();
    for (const batch of remoteBatches) {
      for (const ev of batch) deduped.set(ev.id, ev);
    }
    for (const ev of nostr.eventsById.values()) {
      if (ev.kind === 1) deduped.set(ev.id, ev);
    }

    const results = [];
    for (const ev of deduped.values()) {
      if (this.checkSpam(ev).blocked) continue;

      const cleanLower = stripUrls(ev.content || '').toLowerCase();
      const matchesAnyGroup = orGroups.some((term) => this._keywordMatches(cleanLower, term));
      if (!matchesAnyGroup) continue;

      if (filters.hasMedia && !hasMedia(ev)) continue;
      if (filters.hasCode && !hasCodeBlock(ev.content)) continue;
      if (filters.wotOnly && !nostr.following.has(ev.pubkey) && !nostr.wotSet.has(ev.pubkey)) continue;

      results.push({ event: ev, meta: this.scoreEvent(ev, nostr) });
    }

    results.sort((a, b) => b.event.created_at - a.event.created_at);
    nostr.requestProfiles(results.slice(0, 50).map((r) => r.event.pubkey));
    return results;
  }
}
