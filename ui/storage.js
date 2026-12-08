/**
 * Dual-mode storage & AI client adapter.
 * Automatically uses local Python server (/api/*) when available,
 * and falls back seamlessly to static JSON + browser localStorage on GitHub Pages.
 */

const LS_BOOKS = 'novel_recommender_books_v1';
const LS_PROFILE = 'novel_recommender_profile_v1';
const LS_SETTINGS = 'novel_recommender_settings_v1';

const DEFAULT_SETTINGS = {
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: ''
};

let backendMode = 'static'; // 'server' | 'static'

export function getBackendMode() {
  return backendMode;
}

export function extractJsonArray(text = '') {
  const cleaned = String(text).trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;

  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) {
      return parsed.filter((item) => item && typeof item === 'object');
    }
  } catch {
    // Fall through to bracket extraction.
  }

  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start !== -1 && end > start) {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    if (Array.isArray(parsed)) {
      return parsed.filter((item) => item && typeof item === 'object');
    }
  }
  throw new Error('AI 返回格式不是有效的 JSON 数组');
}

function maskApiKey(key = '') {
  if (!key) return '';
  if (key.length <= 8) return '*'.repeat(key.length);
  return `${key.slice(0, 4)}...${key.slice(-4)}`;
}

function readLocal(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key, val) {
  localStorage.setItem(key, JSON.stringify(val));
}

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('NON_JSON_RESPONSE');
  }
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload.error || `请求失败 (${res.status})`);
  }
  return payload;
}

async function loadSeedData() {
  const [booksRes, profileRes] = await Promise.all([
    fetch('./data/seed_books.json'),
    fetch('./data/seed_profile.json')
  ]);
  if (!booksRes.ok || !profileRes.ok) {
    throw new Error('无法加载初始书库数据');
  }
  return {
    books: await booksRes.json(),
    profile: await profileRes.json()
  };
}

function getStaticSettingsView() {
  const s = readLocal(LS_SETTINGS, DEFAULT_SETTINGS);
  return {
    baseUrl: s.baseUrl || DEFAULT_SETTINGS.baseUrl,
    model: s.model || DEFAULT_SETTINGS.model,
    hasApiKey: Boolean(s.apiKey),
    maskedApiKey: maskApiKey(s.apiKey || '')
  };
}

async function callBrowserOpenAi(baseUrl, apiKey, model, prompt) {
  let endpoint = String(baseUrl || '').replace(/\/+$/, '');
  if (!endpoint.endsWith('/chat/completions')) {
    endpoint = `${endpoint}/chat/completions`;
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: '你是一个严谨的中文网文推荐顾问，严格输出合法 JSON。' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.4
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || JSON.stringify(body).slice(0, 220);
    throw new Error(`模型接口返回错误 (${res.status}): ${msg}`);
  }
  const content = body?.choices?.[0]?.message?.content;
  if (!content) throw new Error('模型接口未返回有效内容');
  return content;
}

export async function loadInitialState() {
  try {
    const serverState = await fetchJson('./api/state');
    backendMode = 'server';
    return serverState;
  } catch {
    backendMode = 'static';
    let books = readLocal(LS_BOOKS, null);
    let profile = readLocal(LS_PROFILE, null);
    if (!Array.isArray(books) || !profile || typeof profile !== 'object') {
      const seed = await loadSeedData();
      if (!Array.isArray(books)) {
        books = seed.books;
        writeLocal(LS_BOOKS, books);
      }
      if (!profile || typeof profile !== 'object') {
        profile = seed.profile;
        writeLocal(LS_PROFILE, profile);
      }
    }
    return {
      books,
      profile,
      settings: getStaticSettingsView()
    };
  }
}

export async function saveBook(bookData) {
  if (backendMode === 'server') {
    return fetchJson('./api/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bookData)
    });
  }
  const books = readLocal(LS_BOOKS, []);
  const id =
    bookData.id ||
    String(bookData.title || '')
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, '-')
      .replace(/^-|-$/g, '');
  const saved = { ...bookData, id };
  const idx = books.findIndex((b) => b.id === id);
  if (idx >= 0) books[idx] = { ...books[idx], ...saved };
  else books.unshift(saved);
  writeLocal(LS_BOOKS, books);
  return { books, saved };
}

export async function rateBook(id, userRating, userNote) {
  if (backendMode === 'server') {
    return fetchJson('./api/books/rate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, userRating, userNote })
    });
  }
  const books = readLocal(LS_BOOKS, []);
  const target = books.find((b) => b.id === id);
  if (!target) throw new Error('未找到对应书籍');
  target.userRating = userRating;
  if (userNote !== undefined) target.userNote = userNote;
  writeLocal(LS_BOOKS, books);
  return { book: target, books };
}

export async function deleteBook(id) {
  if (backendMode === 'server') {
    return fetchJson('./api/books/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
  }
  const books = readLocal(LS_BOOKS, []).filter((b) => b.id !== id);
  writeLocal(LS_BOOKS, books);
  return { books };
}

export async function saveProfile(profilePatch) {
  if (backendMode === 'server') {
    return fetchJson('./api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profilePatch)
    });
  }
  const nextProfile = { ...readLocal(LS_PROFILE, {}), ...profilePatch };
  writeLocal(LS_PROFILE, nextProfile);
  return { profile: nextProfile };
}

export async function saveSettings(patch) {
  if (backendMode === 'server') {
    return fetchJson('./api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch)
    });
  }
  const current = readLocal(LS_SETTINGS, { ...DEFAULT_SETTINGS });
  if ('baseUrl' in patch) current.baseUrl = String(patch.baseUrl || '').trim();
  if ('model' in patch) current.model = String(patch.model || '').trim();
  if (patch.apiKey) current.apiKey = String(patch.apiKey).trim();
  if (patch.clearApiKey) current.apiKey = '';
  writeLocal(LS_SETTINGS, current);
  return { settings: getStaticSettingsView() };
}

export async function testAiConnection(override = {}) {
  if (backendMode === 'server') {
    return fetchJson('./api/test-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(override)
    });
  }
  const current = readLocal(LS_SETTINGS, DEFAULT_SETTINGS);
  const baseUrl = String(override.baseUrl || current.baseUrl || '').trim();
  const model = String(override.model || current.model || '').trim();
  const apiKey = String(override.apiKey || current.apiKey || '').trim();
  if (!baseUrl || !model || !apiKey) {
    throw new Error('请先填写 Base URL、模型名称和 API Key');
  }
  const reply = await callBrowserOpenAi(baseUrl, apiKey, model, '请只回复 JSON 数组：[{"status":"ok"}]');
  return { ok: true, reply: reply.slice(0, 200) };
}

export async function runAiRecommend(prompt) {
  if (backendMode === 'server') {
    return fetchJson('./api/ai-recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt })
    });
  }
  const current = readLocal(LS_SETTINGS, DEFAULT_SETTINGS);
  const baseUrl = String(current.baseUrl || '').trim();
  const model = String(current.model || '').trim();
  const apiKey = String(current.apiKey || '').trim();
  if (!baseUrl || !model || !apiKey) {
    throw new Error('尚未配置大模型 API Key，请前往「模型与数据」页填写，或点击「复制提示词」到外部 AI 使用。');
  }
  const raw = await callBrowserOpenAi(baseUrl, apiKey, model, prompt);
  const recommendations = extractJsonArray(raw);
  return { recommendations, raw };
}

export async function exportAllData() {
  if (backendMode === 'server') {
    return fetchJson('./api/export');
  }
  return {
    books: readLocal(LS_BOOKS, []),
    profile: readLocal(LS_PROFILE, {})
  };
}

export async function importAllData(data) {
  if (backendMode === 'server') {
    return fetchJson('./api/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
  }
  if (Array.isArray(data?.books)) writeLocal(LS_BOOKS, data.books);
  if (data?.profile && typeof data.profile === 'object') writeLocal(LS_PROFILE, data.profile);
  return {
    books: readLocal(LS_BOOKS, []),
    profile: readLocal(LS_PROFILE, {})
  };
}

export async function resetToSeedData() {
  if (backendMode === 'server') {
    return fetchJson('./api/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
  }
  const seed = await loadSeedData();
  writeLocal(LS_BOOKS, seed.books);
  writeLocal(LS_PROFILE, seed.profile);
  return seed;
}
