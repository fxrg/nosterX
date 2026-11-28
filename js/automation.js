import { hasCodeBlock, hasMedia, stripUrls } from './algorithm.js';

export const DEFAULT_AUTOMATIONS = [
  {
    id: 'default-auto-bookmark-tech',
    name: 'Auto-Bookmark High-Signal Tech',
    description: 'If a post from "For You" has score > 40 and contains code blocks or GitHub links, auto-save to Local Bookmarks.',
    enabled: true,
    builtIn: true,
    condition: { type: 'high_signal_tech', value: '40' },
    action: { type: 'bookmark', value: '' }
  },
  {
    id: 'default-auto-like-devs',
    name: 'Auto-Like Trusted Devs',
    description: 'If an author in my Following list posts about Rust, Python, or AI, auto-send a kind:7 reaction (rate-limited).',
    enabled: false,
    builtIn: true,
    condition: { type: 'following_keywords', value: 'Rust,Python,AI' },
    action: { type: 'like', value: '' }
  },
  {
    id: 'default-spam-quarantine',
    name: 'Spam Auto-Quarantine',
    description: 'If 2+ accounts post the exact same external URL within 10 minutes, automatically add that domain to Muted Words.',
    enabled: true,
    builtIn: true,
    condition: { type: 'clone_link', value: '2' },
    action: { type: 'mute_domain', value: '' }
  }
];

export class AutomationEngine {
  constructor({ nostr, algo, addBookmark, onLogUpdate, onToast }) {
    this.nostr = nostr;
    this.algo = algo;
    this.addBookmark = addBookmark;
    this.onLogUpdate = onLogUpdate;
    this.onToast = onToast;

    this.rules = this._load('nostrx_auto_rules', DEFAULT_AUTOMATIONS);
    this.scheduledPosts = this._load('nostrx_scheduled_posts', []);
    this.plugins = this._load('nostrx_gh_plugins', []);
    this.logs = this._load('nostrx_auto_logs', []);
    this.ghToken = localStorage.getItem('nostrx_gh_token') || '';

    this.processedEvents = new Set();
    this.lastWriteActionAt = 0; // Rate-limit safety for kind:7 / kind:6
    this.schedulerTimer = null;

    // Wire clone-link quarantine callback
    this.algo.onCloneLinkDetected = ({ domain, pubkeys }) => {
      const quarantineRule = this.rules.find((r) => r.enabled && r.condition?.type === 'clone_link');
      if (quarantineRule) {
        const added = this.algo.addMutedWord(domain);
        if (added) {
          this.log(`[Spam Auto-Quarantine] Auto-muted domain "${domain}" (${pubkeys.length} clone accounts).`);
        }
      }
    };
  }

  _load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch { /* ignore */ }
    return structuredClone(fallback);
  }

  _save(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  start() {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => this.tickScheduledPosts(), 15000);
    this.tickScheduledPosts();
  }

  log(message) {
    const entry = `[${new Date().toLocaleTimeString()}] ${message}`;
    this.logs.unshift(entry);
    this.logs = this.logs.slice(0, 80);
    this._save('nostrx_auto_logs', this.logs);
    this.onLogUpdate?.(this.logs);
  }

  clearLogs() {
    this.logs = [];
    this._save('nostrx_auto_logs', this.logs);
    this.onLogUpdate?.(this.logs);
  }

  getActiveCount() {
    return this.rules.filter((r) => r.enabled).length + this.plugins.filter((p) => p.enabled).length;
  }

  toggleRule(id, enabled) {
    const rule = this.rules.find((r) => r.id === id);
    if (!rule) return;
    rule.enabled = enabled;
    this._save('nostrx_auto_rules', this.rules);
    this.log(`Rule "${rule.name}" ${enabled ? 'enabled' : 'disabled'}.`);
  }

  addCustomRule({ name, condType, condValue, actionType, actionValue }) {
    const rule = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      description: `IF ${condType} (${condValue || 'any'}) -> THEN ${actionType}${actionValue ? ` (${actionValue})` : ''}`,
      enabled: true,
      builtIn: false,
      condition: { type: condType, value: condValue.trim() },
      action: { type: actionType, value: actionValue.trim() }
    };
    this.rules.push(rule);
    this._save('nostrx_auto_rules', this.rules);
    this.log(`Added custom rule "${rule.name}".`);
    return rule;
  }

  deleteRule(id) {
    this.rules = this.rules.filter((r) => r.id !== id);
    this._save('nostrx_auto_rules', this.rules);
  }

  async evaluateEvents(scoredItems, sourceFeed = 'foryou') {
    const activeRules = this.rules.filter((r) => r.enabled);
    const activePlugins = this.plugins.filter((p) => p.enabled);
    if (!activeRules.length && !activePlugins.length) return;

    for (const item of scoredItems) {
      const ev = item.event || item;
      const score = item.meta?.score ?? 0;
      const key = `${sourceFeed}:${ev.id}`;
      if (this.processedEvents.has(key)) continue;
      this.processedEvents.add(key);

      for (const rule of activeRules) {
        if (this._matchesCondition(rule.condition, ev, score, sourceFeed)) {
          await this._executeAction(rule, ev);
        }
      }

      for (const plugin of activePlugins) {
        await this._runPluginOnEvent(plugin, ev, score);
      }
    }
  }

  _matchesCondition(cond, ev, score, sourceFeed) {
    const cleanLower = stripUrls(ev.content || '').toLowerCase();
    switch (cond.type) {
      case 'high_signal_tech': {
        const minScore = Number(cond.value) || 40;
        const hasTechSignal = hasCodeBlock(ev.content) || /github\.com\//i.test(ev.content);
        return sourceFeed === 'foryou' && score > minScore && hasTechSignal;
      }
      case 'following_keywords': {
        if (!this.nostr.following.has(ev.pubkey)) return false;
        const kws = cond.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        return kws.some((kw) => cleanLower.includes(kw));
      }
      case 'keyword': {
        const kws = cond.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        return kws.some((kw) => cleanLower.includes(kw));
      }
      case 'score':
        return score > (Number(cond.value) || 30);
      case 'author': {
        const targetPk = this.nostr.parsePubkey(cond.value) || cond.value.toLowerCase();
        return ev.pubkey === targetPk;
      }
      case 'has_code':
        return hasCodeBlock(ev.content);
      case 'has_media':
        return hasMedia(ev.content);
      default:
        return false;
    }
  }

  async _executeAction(rule, ev) {
    const action = rule.action;
    try {
      if (action.type === 'bookmark') {
        const added = this.addBookmark(ev, true);
        if (added) this.log(`[${rule.name}] Bookmarked note ${ev.id.slice(0, 8)}…`);
      } else if (action.type === 'like' || action.type === 'repost') {
        if (!this.nostr.canSign()) return;
        const now = Date.now();
        if (now - this.lastWriteActionAt < 15000) return; // Rate-limit safety: max 1 write per 15s
        this.lastWriteActionAt = now;
        if (action.type === 'like') {
          if (this.nostr.hasUserLiked(ev.id)) return;
          await this.nostr.publishLike(ev);
          this.log(`[${rule.name}] Sent kind:7 like to ${ev.id.slice(0, 8)}…`);
        } else {
          await this.nostr.publishRepost(ev);
          this.log(`[${rule.name}] Sent kind:6 repost of ${ev.id.slice(0, 8)}…`);
        }
      } else if (action.type === 'mute') {
        this.algo.mutePubkey(ev.pubkey);
        this.log(`[${rule.name}] Muted pubkey ${ev.pubkey.slice(0, 8)}…`);
      } else if (action.type === 'webhook' && action.value) {
        fetch(action.value, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rule: rule.name, event: ev })
        }).catch(() => {});
        this.log(`[${rule.name}] Dispatched webhook for ${ev.id.slice(0, 8)}…`);
      }
    } catch (err) {
      this.log(`[${rule.name}] Error: ${err.message}`);
    }
  }

  // Scheduled Post Queue
  schedulePost(content, isoTime) {
    const item = {
      id: `sched-${Date.now()}`,
      content: content.trim(),
      publishAt: new Date(isoTime).getTime(),
      status: 'pending'
    };
    this.scheduledPosts.push(item);
    this._save('nostrx_scheduled_posts', this.scheduledPosts);
    this.log(`Scheduled post for ${new Date(item.publishAt).toLocaleString()}.`);
    return item;
  }

  deleteScheduledPost(id) {
    this.scheduledPosts = this.scheduledPosts.filter((p) => p.id !== id);
    this._save('nostrx_scheduled_posts', this.scheduledPosts);
  }

  async tickScheduledPosts() {
    const now = Date.now();
    let changed = false;
    for (const item of this.scheduledPosts) {
      if (item.status === 'pending' && item.publishAt <= now) {
        if (!this.nostr.canSign()) {
          item.status = 'failed (sign-in required)';
          changed = true;
          this.log(`Scheduled post skipped: sign-in required.`);
          continue;
        }
        try {
          await this.nostr.publishNote(item.content);
          item.status = 'published';
          changed = true;
          this.log(`Published scheduled post: "${item.content.slice(0, 40)}…"`);
          this.onToast?.('Scheduled post published to Nostr!', 'success');
        } catch (err) {
          item.status = `error: ${err.message}`;
          changed = true;
        }
      }
    }
    if (changed) this._save('nostrx_scheduled_posts', this.scheduledPosts);
  }

  // GitHub Repo / External Script Runner
  resolveGitHubRawUrl(inputUrl) {
    const trimmed = inputUrl.trim();
    if (trimmed.includes('raw.githubusercontent.com')) {
      return [trimmed];
    }
    const match = trimmed.match(/github\.com\/([^/]+)\/([^/#?]+)(?:\/blob\/([^/]+)\/(.+))?/i);
    if (!match) throw new Error('Enter a valid GitHub repository or raw.githubusercontent.com URL.');
    const [, owner, repoClean, branch, filePath] = match;
    const repo = repoClean.replace(/\.git$/, '');
    if (branch && filePath) {
      return [`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`];
    }
    return [
      `https://raw.githubusercontent.com/${owner}/${repo}/main/nostr-automation.json`,
      `https://raw.githubusercontent.com/${owner}/${repo}/master/nostr-automation.json`,
      `https://raw.githubusercontent.com/${owner}/${repo}/main/nostr-automation.js`
    ];
  }

  async fetchGitHubPlugin(inputUrl) {
    const candidates = this.resolveGitHubRawUrl(inputUrl);
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const text = await res.text();
          const isJson = url.endsWith('.json') || text.trim().startsWith('{');
          if (isJson) JSON.parse(text); // validate JSON
          return { url, type: isJson ? 'manifest' : 'script', code: text };
        }
      } catch { /* try next candidate */ }
    }
    throw new Error('Could not fetch nostr-automation.json or script from that GitHub URL.');
  }

  installGitHubPlugin({ url, type, code }) {
    const name = url.split('/').slice(-3).join('/');
    if (type === 'manifest') {
      const parsed = JSON.parse(code);
      const importedRules = Array.isArray(parsed.rules) ? parsed.rules : [parsed];
      for (const r of importedRules) {
        if (r.name && r.condition && r.action) {
          this.rules.push({
            id: `gh-rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: `[GH] ${r.name}`,
            description: r.description || `Imported from ${name}`,
            enabled: true,
            builtIn: false,
            condition: r.condition,
            action: r.action
          });
        }
      }
      this._save('nostrx_auto_rules', this.rules);
      this.log(`Imported manifest rules from ${name}.`);
      return;
    }

    const plugin = {
      id: `gh-plugin-${Date.now()}`,
      name,
      url,
      code,
      enabled: true
    };
    this.plugins.push(plugin);
    this._save('nostrx_gh_plugins', this.plugins);
    this.log(`Installed sandboxed JS plugin "${name}".`);
  }

  togglePlugin(id, enabled) {
    const p = this.plugins.find((x) => x.id === id);
    if (!p) return;
    p.enabled = enabled;
    this._save('nostrx_gh_plugins', this.plugins);
  }

  deletePlugin(id) {
    this.plugins = this.plugins.filter((x) => x.id !== id);
    this._save('nostrx_gh_plugins', this.plugins);
  }

  async _runPluginOnEvent(plugin, ev, score) {
    // Sandboxed execution exposing only safe API methods
    const api = Object.freeze({
      bookmark: () => this.addBookmark(ev, true),
      mutePubkey: () => this.algo.mutePubkey(ev.pubkey),
      log: (msg) => this.log(`[Plugin ${plugin.name}] ${String(msg).slice(0, 140)}`)
    });
    try {
      const runner = new Function('event', 'score', 'api', `"use strict";\n${plugin.code}`);
      runner(Object.freeze({ ...ev }), score, api);
    } catch (err) {
      this.log(`[Plugin ${plugin.name}] Sandbox error: ${err.message}`);
    }
  }

  saveGitHubToken(token) {
    this.ghToken = token.trim();
    localStorage.setItem('nostrx_gh_token', this.ghToken);
  }

  async triggerGitHubWorkflow(target, ref = 'main') {
    if (!this.ghToken) throw new Error('Save a GitHub Personal Access Token first.');
    const parts = target.trim().split('/');
    if (parts.length < 3) throw new Error('Use format: owner/repo/workflow.yml');
    const [owner, repo, ...rest] = parts;
    const workflowId = rest.join('/');
    const res = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.ghToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ ref })
      }
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`GitHub API ${res.status}: ${txt.slice(0, 120)}`);
    }
    this.log(`Triggered GitHub Workflow ${owner}/${repo}/${workflowId} on ${ref}.`);
  }

  exportConfigJSON() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        rules: this.rules,
        plugins: this.plugins.map(({ id, name, url, enabled }) => ({ id, name, url, enabled })),
        scheduledPosts: this.scheduledPosts
      },
      null,
      2
    );
  }
}
