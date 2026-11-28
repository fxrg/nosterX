import {
  SimplePool,
  nip19,
  generateSecretKey,
  getPublicKey,
  finalizeEvent
} from 'https://esm.sh/nostr-tools@2.10.4';

export const DEFAULT_MAIN_RELAYS = [
  'wss://relay.primal.net',
  'wss://nos.lol',
  'wss://relay.snort.social',
  'wss://offchain.pub'
];

export const SEARCH_RELAYS = [
  'wss://search.nos.today'
];

export const PROFILE_RELAYS = [
  'wss://purplepag.es',
  'wss://relay.primal.net',
  'wss://nos.lol'
];

export let MAIN_RELAYS = [...DEFAULT_MAIN_RELAYS];

// Pre-curated starter tech/dev Follow Packs
export const STARTER_FOLLOW_PACKS = [
  {
    id: 'starter-nostr-rust-core',
    title: 'Nostr & Rust Systems Builders',
    description: 'Protocol engineers, Rust developers, and open-source Nostr client authors.',
    topics: ['Rust', 'Nostr', 'Open Source', 'Tech'],
    pubkeys: [
      '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d', // fiatjaf
      '32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245', // jb55
      '460c25e682fda7832b52d1f22d3d22b3176d972f60dcdc3212ed8c92ef85065c', // vitorpamplona
      'fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52', // pablof7z
      '04c915daefee38317fa734444acee390a8269fe5810b2241e5e6dd343dfbecc9'  // ODELL
    ],
    source: 'curated'
  },
  {
    id: 'starter-ai-ml-opensource',
    title: 'AI, ML & Open-Source Builders',
    description: 'Developers and researchers sharing open-weight AI, Python, Linux, and decentralized tech.',
    topics: ['AI', 'Machine Learning', 'Python', 'Linux', 'Open Source'],
    pubkeys: [
      '82341f882b6eabcd2ba7f1ef90aad961cf074af15b9ef44a09f9d2a8fbfbe6a2', // jack
      '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d', // fiatjaf
      '32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245', // jb55
      '7fa56f5d6962ab1e3cd424e758c3002b8665f7b0d8dcee9fe9e288d7751ac194', // verbiricha
      '6e468422dfb74a5738702a8823b9b28168abab8655faacb6853cd0ee15deee93'  // gigi
    ],
    source: 'curated'
  }
];

export const STARTER_COMMUNITIES = [
  {
    aTag: '34550:3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d:nostr-dev',
    dTag: 'nostr-dev',
    pubkey: '3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d',
    name: 'Nostr Dev & Protocol',
    description: 'NIPs, relay engineering, client architecture, and open-source Nostr development.',
    image: '',
    rules: 'Stay on topic around Nostr protocol & clients. No spam.',
    moderators: ['3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d']
  },
  {
    aTag: '34550:32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245:rust-systems',
    dTag: 'rust-systems',
    pubkey: '32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245',
    name: 'Rust & Systems Programming',
    description: 'Memory safety, high-performance networking, WebAssembly, and Linux systems.',
    image: '',
    rules: 'Share code, benchmarks, and constructive engineering discussion.',
    moderators: ['32e1827635450ebb3c5a7d12c1f8e7b2b514439ac10a67eef3d9fd9c5c68e245']
  },
  {
    aTag: '34550:fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52:open-ai-ml',
    dTag: 'open-ai-ml',
    pubkey: 'fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52',
    name: 'Open AI & Data Science',
    description: 'Local LLMs, Machine Learning, Python, Data Science, and open weights.',
    image: '',
    rules: 'Open-source AI, papers, datasets, and tooling only.',
    moderators: ['fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52']
  }
];

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

export class NostrClient {
  constructor() {
    this.pool = new SimplePool();
    this.eventsById = new Map();
    this.profiles = new Map();
    this.reactionCounts = new Map(); // eventId -> Set<pubkey>
    this.userLikeEventIds = new Map(); // targetEventId -> user's kind:7 reaction eventId
    this.repostCounts = new Map();   // eventId -> Set<pubkey>
    this.replyCounts = new Map();    // eventId -> Set<replyEventId>
    this.deletedEventIds = new Set(); // locally deleted event IDs
    this.following = new Set();      // 1st-degree pubkeys
    this.wotSet = new Set();         // 2nd-degree pubkeys
    this.customRelays = this._loadRelays();
    MAIN_RELAYS = [...this.customRelays];
    this.relayStatus = new Map(this.getAllRelays().map((r) => [r, 'connecting']));

    this.pendingProfilePubkeys = new Set();
    this.profileBatchTimer = null;
    this.onProfileUpdate = null;
    this.onRelayStatusChange = null;

    this.auth = this._loadAuth();
  }

  _loadRelays() {
    try {
      const saved = JSON.parse(localStorage.getItem('nostrx_relays') || 'null');
      if (Array.isArray(saved) && saved.length) return saved;
    } catch { /* ignore */ }
    return [...DEFAULT_MAIN_RELAYS];
  }

  _saveRelays() {
    localStorage.setItem('nostrx_relays', JSON.stringify(this.customRelays));
    MAIN_RELAYS = [...this.customRelays];
  }

  getAllRelays() {
    return [...new Set([...this.customRelays, ...SEARCH_RELAYS, ...PROFILE_RELAYS])];
  }

  addRelay(url) {
    const clean = url.trim().replace(/\/+$/, '');
    if (!/^wss?:\/\/.+/i.test(clean)) throw new Error('Relay URL must start with wss://');
    if (!this.customRelays.includes(clean)) {
      this.customRelays.push(clean);
      this._saveRelays();
      this.relayStatus.set(clean, 'connecting');
      this.probeRelays();
    }
  }

  removeRelay(url) {
    if (this.customRelays.length <= 1) throw new Error('Keep at least one active relay.');
    this.customRelays = this.customRelays.filter((r) => r !== url);
    this._saveRelays();
    this.relayStatus.delete(url);
    this.onRelayStatusChange?.(this.relayStatus);
  }

  resetRelays() {
    this.customRelays = [...DEFAULT_MAIN_RELAYS];
    this._saveRelays();
    this.relayStatus = new Map(this.getAllRelays().map((r) => [r, 'connecting']));
    this.probeRelays();
  }

  _loadAuth() {
    try {
      const saved = JSON.parse(localStorage.getItem('nostrx_auth') || 'null');
      if (saved && saved.pubkey) return saved;
    } catch { /* ignore */ }
    return { mode: 'guest', pubkey: null, skHex: null };
  }

  _saveAuth() {
    localStorage.setItem('nostrx_auth', JSON.stringify(this.auth));
  }

  canSign() {
    return this.auth.mode === 'nip07' || (this.auth.mode === 'nsec' && !!this.auth.skHex);
  }

  async connectNip07() {
    if (!window.nostr) {
      throw new Error('No NIP-07 extension (Alby / nos2x) detected in this browser.');
    }
    const pubkey = await window.nostr.getPublicKey();
    this.auth = { mode: 'nip07', pubkey, skHex: null };
    this._saveAuth();
    await this.loadUserGraph();
    return this.auth;
  }

  async loginReadOnly(input) {
    const pubkey = this.parsePubkey(input);
    if (!pubkey) throw new Error('Invalid npub or 64-char hex pubkey.');
    this.auth = { mode: 'readonly', pubkey, skHex: null };
    this._saveAuth();
    await this.loadUserGraph();
    return this.auth;
  }

  async loginNsec(nsecInput) {
    const trimmed = nsecInput.trim();
    let skBytes;
    if (trimmed.startsWith('nsec1')) {
      const decoded = nip19.decode(trimmed);
      if (decoded.type !== 'nsec') throw new Error('Invalid nsec key.');
      skBytes = decoded.data;
    } else if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
      skBytes = hexToBytes(trimmed);
    } else {
      throw new Error('Provide a valid nsec1... or 64-char hex secret key.');
    }
    const pubkey = getPublicKey(skBytes);
    this.auth = { mode: 'nsec', pubkey, skHex: bytesToHex(skBytes) };
    this._saveAuth();
    await this.loadUserGraph();
    return this.auth;
  }

  async generateLocalKeypair() {
    const skBytes = generateSecretKey();
    const pubkey = getPublicKey(skBytes);
    const nsec = nip19.nsecEncode(skBytes);
    this.auth = { mode: 'nsec', pubkey, skHex: bytesToHex(skBytes) };
    this._saveAuth();
    return { ...this.auth, nsec, npub: nip19.npubEncode(pubkey) };
  }

  logout() {
    this.auth = { mode: 'guest', pubkey: null, skHex: null };
    this.following.clear();
    this.wotSet.clear();
    localStorage.removeItem('nostrx_auth');
  }

  parsePubkey(input) {
    if (!input) return null;
    const s = input.trim().replace(/^nostr:/i, '');
    if (/^[0-9a-fA-F]{64}$/.test(s)) return s.toLowerCase();
    if (s.startsWith('npub1') || s.startsWith('nprofile1')) {
      try {
        const decoded = nip19.decode(s);
        if (decoded.type === 'npub') return decoded.data;
        if (decoded.type === 'nprofile') return decoded.data.pubkey;
      } catch {
        return null;
      }
    }
    return null;
  }

  toNpub(pubkey) {
    try {
      return nip19.npubEncode(pubkey);
    } catch {
      return pubkey?.slice(0, 12) || '';
    }
  }

  shortNpub(pubkey) {
    const npub = this.toNpub(pubkey);
    return npub.length > 16 ? `${npub.slice(0, 10)}…${npub.slice(-6)}` : npub;
  }

  async probeRelays() {
    const all = this.getAllRelays();
    await Promise.allSettled(
      all.map(async (url) => {
        try {
          const relay = await this.pool.ensureRelay(url, { connectionTimeout: 4500 });
          this.relayStatus.set(url, relay.connected ? 'online' : 'offline');
        } catch {
          this.relayStatus.set(url, 'offline');
        }
        this.onRelayStatusChange?.(this.relayStatus);
      })
    );
  }

  async loadUserGraph() {
    if (!this.auth.pubkey) return;
    this.requestProfiles([this.auth.pubkey]);
    try {
      const events = await this.querySync(this.customRelays, [{ kinds: [3], authors: [this.auth.pubkey], limit: 1 }], 4500);
      if (events.length) {
        events.sort((a, b) => b.created_at - a.created_at);
        const latest = events[0];
        this.following = new Set(latest.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]));
        const sample = [...this.following].slice(0, 25);
        if (sample.length) {
          this.querySync(this.customRelays, [{ kinds: [3], authors: sample, limit: 25 }], 4500)
            .then((fofEvents) => {
              for (const ev of fofEvents) {
                for (const t of ev.tags) {
                  if (t[0] === 'p' && t[1]) this.wotSet.add(t[1]);
                }
              }
            })
            .catch(() => {});
        }
      }
    } catch { /* ignore */ }
  }

  async querySync(relays, filters, timeoutMs = 5000) {
    const targetRelays = relays && relays.length ? relays : this.customRelays;
    const results = new Map();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        try { sub?.close(); } catch { /* ignore */ }
        resolve([...results.values()]);
      };
      const timer = setTimeout(done, timeoutMs);
      let sub;
      try {
        sub = this.pool.subscribeMany(targetRelays, filters, {
          onevent: (ev) => {
            if (!results.has(ev.id)) {
              results.set(ev.id, ev);
              if (ev.kind === 1 || ev.kind === 34235 || ev.kind === 1063) {
                this.eventsById.set(ev.id, ev);
              }
            }
          },
          oneose: () => {
            clearTimeout(timer);
            setTimeout(done, 250);
          }
        });
      } catch {
        clearTimeout(timer);
        done();
      }
    });
  }

  requestProfiles(pubkeys) {
    let added = false;
    for (const pk of pubkeys) {
      if (pk && !this.profiles.has(pk)) {
        this.pendingProfilePubkeys.add(pk);
        added = true;
      }
    }
    if (!added) return;
    if (this.profileBatchTimer) return;
    this.profileBatchTimer = setTimeout(async () => {
      const batch = [...this.pendingProfilePubkeys].slice(0, 80);
      batch.forEach((pk) => this.pendingProfilePubkeys.delete(pk));
      this.profileBatchTimer = null;
      if (!batch.length) return;
      try {
        const events = await this.querySync(PROFILE_RELAYS, [{ kinds: [0], authors: batch }], 4000);
        const latestByPubkey = new Map();
        for (const ev of events) {
          const prev = latestByPubkey.get(ev.pubkey);
          if (!prev || ev.created_at > prev.created_at) latestByPubkey.set(ev.pubkey, ev);
        }
        for (const [pk, ev] of latestByPubkey.entries()) {
          try {
            const meta = JSON.parse(ev.content);
            this.profiles.set(pk, { ...meta, _updatedAt: ev.created_at });
          } catch { /* ignore */ }
        }
        this.onProfileUpdate?.([...latestByPubkey.keys()]);
      } catch { /* ignore */ }
    }, 160);
  }

  async fetchProfileFresh(pubkey) {
    const events = await this.querySync(PROFILE_RELAYS, [{ kinds: [0], authors: [pubkey], limit: 2 }], 4000);
    if (events.length) {
      events.sort((a, b) => b.created_at - a.created_at);
      try {
        const meta = JSON.parse(events[0].content);
        const ghTag = (events[0].tags || []).find((t) => t[0] === 'i' && typeof t[1] === 'string' && t[1].startsWith('github:'));
        if (ghTag) meta._github = ghTag[1].slice(7);
        this.profiles.set(pubkey, { ...meta, _updatedAt: events[0].created_at });
      } catch { /* ignore */ }
    }
    return this.profiles.get(pubkey) || {};
  }

  async publishProfileMetadata({ display_name, name, about, picture, banner, website, nip05, github }) {
    const current = this.profiles.get(this.auth.pubkey) || {};
    const payload = { ...current };
    delete payload._updatedAt;
    delete payload._github;

    payload.display_name = (display_name || '').trim();
    payload.name = (name || display_name || '').trim();
    payload.about = (about || '').trim();
    payload.picture = (picture || '').trim();
    payload.banner = (banner || '').trim();
    payload.website = (website || '').trim();
    payload.nip05 = (nip05 || '').trim();

    const tags = [];
    const ghClean = (github || '').trim().replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').replace(/\/.*$/, '');
    if (ghClean) {
      tags.push(['i', `github:${ghClean}`, '']);
    }

    const signed = await this.signAndPublish(
      { kind: 0, content: JSON.stringify(payload), tags },
      [...new Set([...this.customRelays, ...PROFILE_RELAYS])]
    );
    this.profiles.set(signed.pubkey, { ...payload, _github: ghClean || '', _updatedAt: signed.created_at });
    this.onProfileUpdate?.([signed.pubkey]);
    return signed;
  }

  async fetchUserProfileStats(pubkey) {
    const [followingEvs, followerEvs] = await Promise.all([
      this.querySync(this.customRelays, [{ kinds: [3], authors: [pubkey], limit: 1 }], 3800),
      this.querySync(this.customRelays, [{ kinds: [3], '#p': [pubkey], limit: 200 }], 3800)
    ]);
    let followingCount = 0;
    if (followingEvs.length) {
      followingEvs.sort((a, b) => b.created_at - a.created_at);
      followingCount = new Set(followingEvs[0].tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1])).size;
    }
    const followerAuthors = new Set(followerEvs.map((e) => e.pubkey));
    return { followingCount, followersCount: followerAuthors.size };
  }

  async fetchUserPostsAndLikes(pubkey) {
    const [notes, likes, deletions] = await Promise.all([
      this.querySync(this.customRelays, [{ kinds: [1, 34235, 1063], authors: [pubkey], limit: 80 }], 4500),
      this.querySync(this.customRelays, [{ kinds: [7], authors: [pubkey], limit: 50 }], 4000),
      this.querySync(this.customRelays, [{ kinds: [5], authors: [pubkey], limit: 80 }], 3500)
    ]);

    const deletedSet = new Set(this.deletedEventIds);
    for (const del of deletions) {
      for (const t of del.tags || []) {
        if (t[0] === 'e' && t[1]) deletedSet.add(t[1]);
      }
    }

    const activeNotes = notes.filter((n) => !deletedSet.has(n.id)).sort((a, b) => b.created_at - a.created_at);
    const activeLikes = likes.filter((l) => !deletedSet.has(l.id));

    const likedIdToReactionId = new Map();
    for (const r of activeLikes) {
      const targetId = [...r.tags].reverse().find((t) => t[0] === 'e')?.[1];
      if (!targetId) continue;
      if (!likedIdToReactionId.has(targetId)) likedIdToReactionId.set(targetId, r.id);
      if (this.auth.pubkey && pubkey === this.auth.pubkey) {
        this.userLikeEventIds.set(targetId, r.id);
        if (!this.reactionCounts.has(targetId)) this.reactionCounts.set(targetId, new Set());
        this.reactionCounts.get(targetId).add(pubkey);
      }
    }

    const likedIds = [...likedIdToReactionId.keys()].slice(0, 35);
    let likedEvents = [];
    if (likedIds.length) {
      likedEvents = await this.querySync(this.customRelays, [{ kinds: [1], ids: likedIds }], 4000);
      likedEvents = likedEvents.filter((e) => !deletedSet.has(e.id)).sort((a, b) => b.created_at - a.created_at);
      this.requestProfiles(likedEvents.map((e) => e.pubkey));
    }
    return { notes: activeNotes, likedEvents };
  }

  async fetchReactionsForEvents(eventIds) {
    if (!eventIds.length) return;
    const ids = eventIds.slice(0, 60);
    try {
      const [reactions, reposts] = await Promise.all([
        this.querySync(this.customRelays, [{ kinds: [7], '#e': ids, limit: 300 }], 3500),
        this.querySync(this.customRelays, [{ kinds: [6], '#e': ids, limit: 150 }], 3000)
      ]);
      for (const r of reactions) {
        if (this.deletedEventIds.has(r.id)) continue;
        const eTag = [...r.tags].reverse().find((t) => t[0] === 'e');
        if (!eTag || !eTag[1]) continue;
        if (!this.reactionCounts.has(eTag[1])) this.reactionCounts.set(eTag[1], new Set());
        this.reactionCounts.get(eTag[1]).add(r.pubkey);
        if (this.auth.pubkey && r.pubkey === this.auth.pubkey) {
          this.userLikeEventIds.set(eTag[1], r.id);
        }
      }
      for (const rp of reposts) {
        const eTag = rp.tags.find((t) => t[0] === 'e');
        if (!eTag || !eTag[1]) continue;
        if (!this.repostCounts.has(eTag[1])) this.repostCounts.set(eTag[1], new Set());
        this.repostCounts.get(eTag[1]).add(rp.pubkey);
      }
    } catch { /* ignore */ }
  }

  getReactionCount(eventId) {
    return this.reactionCounts.get(eventId)?.size || 0;
  }

  getRepostCount(eventId) {
    return this.repostCounts.get(eventId)?.size || 0;
  }

  getReplyCount(eventId) {
    return this.replyCounts.get(eventId)?.size || 0;
  }

  hasUserLiked(eventId) {
    if (!this.auth.pubkey) return false;
    return this.reactionCounts.get(eventId)?.has(this.auth.pubkey) || false;
  }

  async signAndPublish(eventTemplate, relays = this.customRelays) {
    if (!this.canSign()) {
      throw new Error('Sign in with NIP-07 extension or local keypair to publish.');
    }
    const base = {
      ...eventTemplate,
      created_at: eventTemplate.created_at || Math.floor(Date.now() / 1000)
    };
    let signed;
    if (this.auth.mode === 'nip07') {
      signed = await window.nostr.signEvent(base);
    } else {
      signed = finalizeEvent(base, hexToBytes(this.auth.skHex));
    }
    const pubs = this.pool.publish(relays, signed);
    await Promise.any(pubs).catch(() => {});
    if (signed.kind === 1) this.eventsById.set(signed.id, signed);
    return signed;
  }

  async publishNote(content, extraTags = []) {
    return this.signAndPublish({
      kind: 1,
      content,
      tags: [...extraTags, ['client', 'NostrX']]
    });
  }

  async publishReply(targetEvent, content) {
    const rootTag = targetEvent.tags.find((t) => t[0] === 'e' && t[3] === 'root');
    const tags = [];
    if (rootTag) {
      tags.push(['e', rootTag[1], '', 'root']);
      tags.push(['e', targetEvent.id, '', 'reply']);
    } else {
      tags.push(['e', targetEvent.id, '', 'root']);
    }
    tags.push(['p', targetEvent.pubkey]);
    tags.push(['client', 'NostrX']);
    const signed = await this.signAndPublish({ kind: 1, content, tags });
    if (!this.replyCounts.has(targetEvent.id)) this.replyCounts.set(targetEvent.id, new Set());
    this.replyCounts.get(targetEvent.id).add(signed.id);
    return signed;
  }

  async publishLike(targetEvent) {
    const signed = await this.signAndPublish({
      kind: 7,
      content: '+',
      tags: [
        ['e', targetEvent.id],
        ['p', targetEvent.pubkey]
      ]
    });
    if (!this.reactionCounts.has(targetEvent.id)) {
      this.reactionCounts.set(targetEvent.id, new Set());
    }
    this.reactionCounts.get(targetEvent.id).add(signed.pubkey);
    this.userLikeEventIds.set(targetEvent.id, signed.id);
    return signed;
  }

  async deleteEvent(eventId, kindNumber = 1, reason = '') {
    const signed = await this.signAndPublish({
      kind: 5,
      content: reason,
      tags: [
        ['e', eventId],
        ['k', String(kindNumber)]
      ]
    });
    this.deletedEventIds.add(eventId);
    this.eventsById.delete(eventId);
    return signed;
  }

  async unlikeEvent(targetEventId) {
    if (!this.canSign()) {
      throw new Error('Sign in with NIP-07 extension or local keypair to unlike.');
    }
    let reactionId = this.userLikeEventIds.get(targetEventId);
    if (!reactionId && this.auth.pubkey) {
      const found = await this.querySync(
        this.customRelays,
        [{ kinds: [7], authors: [this.auth.pubkey], '#e': [targetEventId], limit: 5 }],
        3000
      );
      if (found.length) {
        found.sort((a, b) => b.created_at - a.created_at);
        reactionId = found[0].id;
      }
    }
    if (reactionId) {
      await this.deleteEvent(reactionId, 7, 'unlike');
    }
    this.userLikeEventIds.delete(targetEventId);
    if (this.auth.pubkey && this.reactionCounts.has(targetEventId)) {
      this.reactionCounts.get(targetEventId).delete(this.auth.pubkey);
    }
    return { reactionId };
  }

  async fetchUserProjects(pubkey) {
    if (!pubkey) return [];
    const events = await this.querySync(
      this.customRelays,
      [{ kinds: [30078], authors: [pubkey], '#d': ['nostrx-github-projects'], limit: 2 }],
      4000
    );
    if (!events.length) return [];
    events.sort((a, b) => b.created_at - a.created_at);
    try {
      const parsed = JSON.parse(events[0].content);
      return Array.isArray(parsed) ? parsed : (Array.isArray(parsed.projects) ? parsed.projects : []);
    } catch {
      return [];
    }
  }

  async publishUserProjects(projects) {
    return this.signAndPublish({
      kind: 30078,
      content: JSON.stringify({ updatedAt: Date.now(), projects }),
      tags: [
        ['d', 'nostrx-github-projects'],
        ['client', 'NostrX']
      ]
    });
  }

  async _signEventOnly(eventTemplate) {
    if (!this.canSign()) {
      throw new Error('Sign in with NIP-07 extension or local keypair to upload media.');
    }
    const base = {
      ...eventTemplate,
      created_at: Math.floor(Date.now() / 1000)
    };
    if (this.auth.mode === 'nip07') {
      return window.nostr.signEvent(base);
    }
    return finalizeEvent(base, hexToBytes(this.auth.skHex));
  }

  /**
   * Upload image or video file directly from device/gallery using Nostr Blossom (BUD-02) & NIP-96
   */
  async uploadMediaFile(file) {
    if (!file) throw new Error('No file selected.');
    if (!this.canSign()) {
      throw new Error('Please sign in (NIP-07 or local keypair) to upload files to Nostr media servers.');
    }

    const buf = await file.arrayBuffer();
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const sha256 = bytesToHex(new Uint8Array(hashBuf));
    const now = Math.floor(Date.now() / 1000);

    // 1. Try Blossom (blossom.primal.net) — fast, supports images & videos
    try {
      const blossomAuth = await this._signEventOnly({
        kind: 24242,
        content: `Upload ${file.name}`,
        tags: [
          ['t', 'upload'],
          ['x', sha256],
          ['expiration', String(now + 300)]
        ]
      });
      const authHeader = 'Nostr ' + btoa(unescape(encodeURIComponent(JSON.stringify(blossomAuth))));
      const res = await fetch('https://blossom.primal.net/upload', {
        method: 'PUT',
        headers: {
          Authorization: authHeader,
          'Content-Type': file.type || 'application/octet-stream'
        },
        body: file
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.url) return { url: data.url, mime: file.type, sha256 };
      }
    } catch { /* fallback to NIP-96 */ }

    // 2. Try NIP-96 (nostr.build)
    try {
      const nip96Url = 'https://nostr.build/api/v2/nip96/upload';
      const nip98Auth = await this._signEventOnly({
        kind: 27235,
        content: '',
        tags: [
          ['u', nip96Url],
          ['method', 'POST'],
          ['payload', sha256]
        ]
      });
      const authHeader = 'Nostr ' + btoa(unescape(encodeURIComponent(JSON.stringify(nip98Auth))));
      const form = new FormData();
      form.append('file', file);
      const res = await fetch(nip96Url, {
        method: 'POST',
        headers: { Authorization: authHeader },
        body: form
      });
      if (res.ok) {
        const data = await res.json();
        const urlTag = data?.nip94_event?.tags?.find((t) => t[0] === 'url')?.[1];
        const url = urlTag || data?.url || data?.data?.[0]?.url;
        if (url) return { url, mime: file.type, sha256 };
      }
    } catch { /* fallback to nostrcheck */ }

    // 3. Fallback NIP-96 (nostrcheck.me)
    const fallbackUrl = 'https://nostrcheck.me/api/v2/media';
    const nip98Fallback = await this._signEventOnly({
      kind: 27235,
      content: '',
      tags: [
        ['u', fallbackUrl],
        ['method', 'POST']
      ]
    });
    const authHeader = 'Nostr ' + btoa(unescape(encodeURIComponent(JSON.stringify(nip98Fallback))));
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(fallbackUrl, {
      method: 'POST',
      headers: { Authorization: authHeader },
      body: form
    });
    if (!res.ok) {
      throw new Error(`Media upload failed (${res.status}). Try a smaller file or paste a direct URL.`);
    }
    const data = await res.json();
    const urlTag = data?.nip94_event?.tags?.find((t) => t[0] === 'url')?.[1];
    const url = urlTag || data?.url;
    if (!url) throw new Error('Media server did not return a file URL.');
    return { url, mime: file.type, sha256 };
  }

  async publishRepost(targetEvent) {
    const signed = await this.signAndPublish({
      kind: 6,
      content: JSON.stringify(targetEvent),
      tags: [
        ['e', targetEvent.id, this.customRelays[0] || ''],
        ['p', targetEvent.pubkey]
      ]
    });
    if (!this.repostCounts.has(targetEvent.id)) {
      this.repostCounts.set(targetEvent.id, new Set());
    }
    this.repostCounts.get(targetEvent.id).add(signed.pubkey);
    return signed;
  }

  async followMany(pubkeysToAdd) {
    const merged = new Set([...this.following, ...pubkeysToAdd.filter(Boolean)]);
    const tags = [...merged].map((pk) => ['p', pk]);
    const signed = await this.signAndPublish({ kind: 3, content: '', tags });
    this.following = merged;
    return signed;
  }

  async unfollowPubkey(pubkeyToRemove) {
    const next = new Set(this.following);
    next.delete(pubkeyToRemove);
    const tags = [...next].map((pk) => ['p', pk]);
    const signed = await this.signAndPublish({ kind: 3, content: '', tags });
    this.following = next;
    return signed;
  }

  async fetchThread(targetEvent) {
    const rootTag = targetEvent.tags.find((t) => t[0] === 'e' && t[3] === 'root');
    const rootId = rootTag ? rootTag[1] : targetEvent.id;
    const idsToQuery = [...new Set([rootId, targetEvent.id])];
    const [events, reactions, reposts] = await Promise.all([
      this.querySync(
        this.customRelays,
        [
          { kinds: [1], ids: idsToQuery },
          { kinds: [1], '#e': idsToQuery, limit: 150 }
        ],
        4500
      ),
      this.querySync(this.customRelays, [{ kinds: [7], '#e': [targetEvent.id], limit: 200 }], 3500),
      this.querySync(this.customRelays, [{ kinds: [6], '#e': [targetEvent.id], limit: 100 }], 3000)
    ]);

    for (const r of reactions) {
      if (this.deletedEventIds.has(r.id)) continue;
      if (!this.reactionCounts.has(targetEvent.id)) this.reactionCounts.set(targetEvent.id, new Set());
      this.reactionCounts.get(targetEvent.id).add(r.pubkey);
      if (this.auth.pubkey && r.pubkey === this.auth.pubkey) {
        this.userLikeEventIds.set(targetEvent.id, r.id);
      }
    }
    for (const rp of reposts) {
      if (!this.repostCounts.has(targetEvent.id)) this.repostCounts.set(targetEvent.id, new Set());
      this.repostCounts.get(targetEvent.id).add(rp.pubkey);
    }

    const map = new Map();
    map.set(targetEvent.id, targetEvent);
    for (const ev of events) map.set(ev.id, ev);
    const all = [...map.values()].sort((a, b) => a.created_at - b.created_at);

    // Record reply count
    const replyIds = all.filter((e) => e.id !== targetEvent.id && e.tags.some((t) => t[0] === 'e' && t[1] === targetEvent.id));
    if (!this.replyCounts.has(targetEvent.id)) this.replyCounts.set(targetEvent.id, new Set());
    replyIds.forEach((r) => this.replyCounts.get(targetEvent.id).add(r.id));

    this.requestProfiles(all.map((e) => e.pubkey));
    return { rootId, events: all };
  }

  async fetchVideoFeed() {
    const [nip71Videos, fileVideos, mediaNotes] = await Promise.all([
      this.querySync(this.customRelays, [{ kinds: [34235, 34236], limit: 40 }], 4500).catch(() => []),
      this.querySync(this.customRelays, [{ kinds: [1063], limit: 40 }], 4200).catch(() => []),
      this.querySync([...SEARCH_RELAYS, ...this.customRelays], [
        { kinds: [1], search: 'mp4', limit: 35 },
        { kinds: [1], limit: 80 }
      ], 4500).catch(() => [])
    ]);

    const deduped = new Map();
    for (const batch of [nip71Videos, fileVideos, mediaNotes]) {
      for (const ev of batch) deduped.set(ev.id, ev);
    }
    const all = [...deduped.values()].sort((a, b) => b.created_at - a.created_at);
    this.requestProfiles(all.slice(0, 60).map((e) => e.pubkey));
    return all;
  }

  async fetchFollowPacks(topicQuery = '') {
    const filters = topicQuery
      ? [{ kinds: [30000, 39089], search: topicQuery, limit: 25 }]
      : [{ kinds: [39089, 30000], limit: 30 }];
    const relays = topicQuery ? [...SEARCH_RELAYS, ...this.customRelays] : this.customRelays;
    const raw = await this.querySync(relays, filters, 4500);
    const parsed = [];
    for (const ev of raw) {
      const pTags = ev.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]);
      if (pTags.length < 2) continue;
      const title =
        ev.tags.find((t) => t[0] === 'title')?.[1] ||
        ev.tags.find((t) => t[0] === 'd')?.[1] ||
        'Untitled Follow Pack';
      const description =
        ev.tags.find((t) => t[0] === 'description')?.[1] ||
        ev.content?.slice(0, 140) ||
        '';
      parsed.push({
        id: ev.id,
        pubkey: ev.pubkey,
        title,
        description,
        pubkeys: [...new Set(pTags)],
        topics: ev.tags.filter((t) => t[0] === 't').map((t) => t[1]),
        source: 'relay',
        created_at: ev.created_at
      });
    }
    return parsed;
  }

  async publishFollowPack({ title, description, pubkeys }) {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || `pack-${Date.now()}`;
    const tags = [
      ['d', slug],
      ['title', title],
      ['description', description],
      ...pubkeys.map((pk) => ['p', pk])
    ];
    return this.signAndPublish({ kind: 39089, content: '', tags });
  }

  async fetchCommunities() {
    const raw = await this.querySync(this.customRelays, [{ kinds: [34550], limit: 50 }], 4500);
    const byATag = new Map(STARTER_COMMUNITIES.map((c) => [c.aTag, c]));
    for (const ev of raw) {
      const dTag = ev.tags.find((t) => t[0] === 'd')?.[1];
      if (!dTag) continue;
      const aTag = `34550:${ev.pubkey}:${dTag}`;
      const name = ev.tags.find((t) => t[0] === 'name')?.[1] || dTag;
      const description = ev.tags.find((t) => t[0] === 'description')?.[1] || ev.content || '';
      const image = ev.tags.find((t) => t[0] === 'image')?.[1] || '';
      const rules = ev.tags.find((t) => t[0] === 'rules')?.[1] || '';
      const moderators = ev.tags.filter((t) => t[0] === 'p').map((t) => t[1]);
      byATag.set(aTag, { aTag, dTag, pubkey: ev.pubkey, name, description, image, rules, moderators });
    }
    return [...byATag.values()];
  }

  async publishCommunity({ dTag, name, description, image, rules, moderators }) {
    const slug = dTag.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
    if (!slug) throw new Error('Community ID (slug) is required.');
    const tags = [
      ['d', slug],
      ['name', name.trim() || slug],
      ['description', description.trim()]
    ];
    if (image?.trim()) tags.push(['image', image.trim()]);
    if (rules?.trim()) tags.push(['rules', rules.trim()]);
    const modSet = new Set([this.auth.pubkey, ...(moderators || [])].filter(Boolean));
    for (const modPk of modSet) {
      tags.push(['p', modPk, '', 'moderator']);
    }
    const signed = await this.signAndPublish({ kind: 34550, content: '', tags });
    return {
      aTag: `34550:${signed.pubkey}:${slug}`,
      dTag: slug,
      pubkey: signed.pubkey,
      name: name.trim() || slug,
      description: description.trim(),
      image: image?.trim() || '',
      rules: rules?.trim() || '',
      moderators: [...modSet]
    };
  }

  async fetchCommunityPosts(community) {
    const [directPosts, approvals] = await Promise.all([
      this.querySync(this.customRelays, [{ kinds: [1], '#a': [community.aTag], limit: 60 }], 4500),
      this.querySync(this.customRelays, [{ kinds: [4550], '#a': [community.aTag], limit: 40 }], 4000)
    ]);
    const map = new Map();
    for (const ev of directPosts) map.set(ev.id, ev);
    for (const ap of approvals) {
      try {
        const embedded = JSON.parse(ap.content);
        if (embedded && embedded.id && embedded.kind === 1) {
          map.set(embedded.id, embedded);
        }
      } catch { /* ignore */ }
    }
    if (map.size < 3) {
      const tagFallback = await this.querySync(
        [...SEARCH_RELAYS, ...this.customRelays],
        [{ kinds: [1], '#t': [community.dTag.split('-')[0]], limit: 25 }],
        3500
      );
      for (const ev of tagFallback) map.set(ev.id, ev);
    }
    const posts = [...map.values()].sort((a, b) => b.created_at - a.created_at);
    this.requestProfiles(posts.map((p) => p.pubkey));
    return posts;
  }

  async publishCommunityPost(community, content) {
    return this.signAndPublish({
      kind: 1,
      content,
      tags: [
        ['a', community.aTag, this.customRelays[0] || ''],
        ['t', community.dTag],
        ['client', 'NostrX']
      ]
    });
  }
}
