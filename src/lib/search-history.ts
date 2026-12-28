export interface SearchHistoryItem {
  query: string;
  count: number;
  lastSearchedAt: number;
  thumbnailUrl?: string;
}

export interface WeightedSearchTopic {
  query: string;
  count: number;
  weight: number;
}

export const SEARCH_HISTORY_KEY = "santube_search_history_v1";
export const SEARCH_HISTORY_EVENT = "santube:search-history-updated";
export const TOPIC_CACHE_PREFIX = "santube_home_topic_cache_v1:";

const MAX_HISTORY_ITEMS = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function isUrlOrVideoId(raw: string): boolean {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/youtu\.be\/|youtube\.com\//i.test(trimmed)) return true;
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return true;
  return false;
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url || typeof url !== "string") return false;
  return /^https?:\/\//i.test(url.trim());
}

function emitUpdate() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SEARCH_HISTORY_EVENT));
}

function clearTopicCache(normalizedTarget?: string) {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (!key || !key.startsWith(TOPIC_CACHE_PREFIX)) continue;
      if (
        !normalizedTarget ||
        key.startsWith(`${TOPIC_CACHE_PREFIX}${normalizedTarget}:`)
      ) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getSearchHistory(): SearchHistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: SearchHistoryItem[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry.query === "string" &&
        entry.query.trim().length > 0
      ) {
        clean.push({
          query: entry.query.trim(),
          count: Math.max(1, Number(entry.count) || 1),
          lastSearchedAt: Number(entry.lastSearchedAt) || Date.now(),
          thumbnailUrl: isSafeHttpUrl(entry.thumbnailUrl)
            ? entry.thumbnailUrl.trim()
            : undefined,
        });
      }
    }
    return clean.sort((a, b) => b.lastSearchedAt - a.lastSearchedAt);
  } catch {
    return [];
  }
}

function saveSearchHistory(items: SearchHistoryItem[]) {
  if (typeof window === "undefined") return;
  try {
    const sorted = [...items]
      .sort((a, b) => b.lastSearchedAt - a.lastSearchedAt)
      .slice(0, MAX_HISTORY_ITEMS);
    window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(sorted));
  } catch {
    // Ignore storage errors
  }
  emitUpdate();
}

export function recordSearchHistory(
  rawQuery: string,
  thumbnailUrl?: string
): void {
  if (typeof window === "undefined") return;
  const cleaned = rawQuery.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2 || isUrlOrVideoId(cleaned)) return;

  const target = normalizeQuery(cleaned);
  const current = getSearchHistory();
  const existing = current.find(
    (item) => normalizeQuery(item.query) === target
  );
  const safeThumb = isSafeHttpUrl(thumbnailUrl)
    ? thumbnailUrl!.trim()
    : undefined;

  if (existing) {
    existing.query = cleaned;
    existing.count += 1;
    existing.lastSearchedAt = Date.now();
    if (safeThumb) existing.thumbnailUrl = safeThumb;
  } else {
    current.unshift({
      query: cleaned,
      count: 1,
      lastSearchedAt: Date.now(),
      thumbnailUrl: safeThumb,
    });
  }

  saveSearchHistory(current);
}

export function updateSearchHistoryThumbnail(
  rawQuery: string,
  thumbnailUrl: string
): void {
  if (typeof window === "undefined" || !isSafeHttpUrl(thumbnailUrl)) return;
  const target = normalizeQuery(rawQuery);
  const current = getSearchHistory();
  const existing = current.find(
    (item) => normalizeQuery(item.query) === target
  );
  if (!existing || existing.thumbnailUrl === thumbnailUrl.trim()) return;

  existing.thumbnailUrl = thumbnailUrl.trim();
  saveSearchHistory(current);
}

export function removeSearchHistoryItem(rawQuery: string): void {
  if (typeof window === "undefined") return;
  const target = normalizeQuery(rawQuery);
  const next = getSearchHistory().filter(
    (item) => normalizeQuery(item.query) !== target
  );
  clearTopicCache(target);
  saveSearchHistory(next);
}

export function clearSearchHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SEARCH_HISTORY_KEY);
  } catch {
    // Ignore storage errors
  }
  clearTopicCache();
  emitUpdate();
}

/**
 * Returns top search topics weighted by search count + recency.
 */
export function getWeightedSearchTopics(limit = 2): WeightedSearchTopic[] {
  const items = getSearchHistory();
  if (items.length === 0) return [];

  const now = Date.now();
  const scored = items.map((item) => {
    const ageDays = Math.max(0, (now - item.lastSearchedAt) / DAY_MS);
    const recencyFactor = Math.max(0.25, 1 - ageDays / 30);
    const score = item.count * (0.5 + 0.5 * recencyFactor);
    return {
      query: item.query,
      count: item.count,
      score,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, Math.max(1, limit));
  const totalScore = top.reduce((sum, entry) => sum + entry.score, 0) || 1;

  return top.map((entry) => ({
    query: entry.query,
    count: entry.count,
    weight: entry.score / totalScore,
  }));
}
