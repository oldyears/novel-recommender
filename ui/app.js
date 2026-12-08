import { recommendBooks, buildAiPrompt } from '../core/recommender.js';
import {
  getBackendMode,
  loadInitialState,
  saveBook,
  rateBook as persistRateBook,
  deleteBook,
  saveProfile,
  saveSettings,
  testAiConnection,
  runAiRecommend,
  exportAllData,
  importAllData,
  resetToSeedData
} from './storage.js';

const ROMANCE_OPTIONS = ['单女主', '双女主', '精简多女主(3-5)', '大后宫(6+)', '无女主'];
const WARNING_OPTIONS = [
  '死女/发刀',
  '原女主掉线',
  '后期崩盘',
  'NTR/擦边',
  '油腻文抄',
  '谜语人/文青病',
  '太监断更',
  '系统流'
];

const RATING_LABELS = {
  liked: '喜欢',
  wishlist: '待看',
  read: '已读',
  disliked: '踩雷',
  unread: '未读'
};

const state = {
  books: [],
  profile: {},
  settings: {},
  positiveIds: new Set(),
  negativeIds: new Set(),
  selectedRomances: new Set(),
  selectedWarnings: new Set(),
  libraryFilter: 'all',
  librarySearch: '',
  aiRecommendations: []
};

function $(id) {
  return document.getElementById(id);
}

function showToast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitTags(text = '') {
  return text
    .split(/[，,、\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function syncFiltersFromProfile() {
  $('filter-completed').checked = Boolean(state.profile.requireCompleted);
  state.selectedWarnings = new Set(state.profile.avoidWarnings || []);
  // Pre-seed default negative anchor from disliked books on initial load if none picked yet.
  if (state.positiveIds.size === 0 && state.negativeIds.size === 0) {
    state.books
      .filter((b) => b.userRating === 'liked')
      .slice(0, 2)
      .forEach((b) => state.positiveIds.add(b.id));
    state.books
      .filter((b) => b.userRating === 'disliked')
      .slice(0, 2)
      .forEach((b) => state.negativeIds.add(b.id));
  }
}

function renderAnchorPickers() {
  const posEl = $('positive-anchors');
  const negEl = $('negative-anchors');
  posEl.innerHTML = '';
  negEl.innerHTML = '';

  for (const book of state.books) {
    const shortTitle = book.title.split('（')[0];

    const posBtn = document.createElement('button');
    posBtn.type = 'button';
    posBtn.className = `toggle-chip ${state.positiveIds.has(book.id) ? 'active-pos' : ''}`;
    posBtn.textContent = shortTitle;
    posBtn.onclick = () => {
      if (state.positiveIds.has(book.id)) state.positiveIds.delete(book.id);
      else {
        state.positiveIds.add(book.id);
        state.negativeIds.delete(book.id);
      }
      renderAnchorPickers();
      runLocalMatch();
    };
    posEl.appendChild(posBtn);

    const negBtn = document.createElement('button');
    negBtn.type = 'button';
    negBtn.className = `toggle-chip ${state.negativeIds.has(book.id) ? 'active-neg' : ''}`;
    negBtn.textContent = shortTitle;
    negBtn.onclick = () => {
      if (state.negativeIds.has(book.id)) state.negativeIds.delete(book.id);
      else {
        state.negativeIds.add(book.id);
        state.positiveIds.delete(book.id);
      }
      renderAnchorPickers();
      runLocalMatch();
    };
    negEl.appendChild(negBtn);
  }
}

function renderFilterChips() {
  const romanceEl = $('romance-filters');
  romanceEl.innerHTML = '';
  for (const r of ROMANCE_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `toggle-chip ${state.selectedRomances.has(r) ? 'active-pos' : ''}`;
    btn.textContent = r;
    btn.onclick = () => {
      if (state.selectedRomances.has(r)) state.selectedRomances.delete(r);
      else state.selectedRomances.add(r);
      renderFilterChips();
      runLocalMatch();
    };
    romanceEl.appendChild(btn);
  }

  const warnEl = $('warning-filters');
  warnEl.innerHTML = '';
  for (const w of WARNING_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `toggle-chip ${state.selectedWarnings.has(w) ? 'active-neg' : ''}`;
    btn.textContent = w;
    btn.onclick = () => {
      if (state.selectedWarnings.has(w)) state.selectedWarnings.delete(w);
      else state.selectedWarnings.add(w);
      renderFilterChips();
      runLocalMatch();
    };
    warnEl.appendChild(btn);
  }
}

function getQueryOptions() {
  return {
    query: $('query-input').value.trim(),
    positiveIds: [...state.positiveIds],
    negativeIds: [...state.negativeIds],
    profile: state.profile,
    requireCompleted: $('filter-completed').checked,
    includeRead: $('filter-include-read').checked,
    romanceTypes: [...state.selectedRomances],
    avoidWarnings: [...state.selectedWarnings]
  };
}

function qualityCurveHtml(qc = {}) {
  const early = qc.early ?? '-';
  const mid = qc.mid ?? '-';
  const late = qc.late ? qc.late : '-';
  const ending = qc.ending || '未知';
  return `<div class="curve-bar">
    <span>前 <strong>${escapeHtml(early)}</strong></span>
    <span>中 <strong>${escapeHtml(mid)}</strong></span>
    <span>后 <strong>${escapeHtml(late)}</strong></span>
    <span>结局 <strong>${escapeHtml(ending)}</strong></span>
  </div>`;
}

function renderBookCard(item, { isAi = false } = {}) {
  const book = isAi ? item : item.book;
  const score = isAi ? null : item.score;
  const reasons = isAi ? (item.matchReason ? [item.matchReason] : []) : item.reasons;

  const statusClass =
    book.status === '已完结' ? 'status-end' : book.status === '太监/断更' ? 'status-drop' : '';

  const card = document.createElement('article');
  card.className = 'book-card';

  const genresHtml = (book.genres || []).map((g) => `<span class="badge">${escapeHtml(g)}</span>`).join('');
  const tagsHtml = (book.tags || []).map((t) => `<span class="badge">${escapeHtml(t)}</span>`).join('');
  const warningsHtml = (book.warnings || []).map((w) => `<span class="badge warn">雷点: ${escapeHtml(w)}</span>`).join('');

  card.innerHTML = `
    <div class="book-card-head">
      <div>
        <h4 class="book-title">${escapeHtml(book.title)}</h4>
        <p class="book-sub">${escapeHtml(book.author)} · ${escapeHtml(book.platform || '网文')} · ${book.wordCountWan || '?'}万字</p>
      </div>
      ${
        isAi
          ? '<span class="score-pill ai-pill">AI 推荐</span>'
          : `<span class="score-pill">${score}% 契合</span>`
      }
    </div>
    <div class="badges-row">
      <span class="badge ${statusClass}">${escapeHtml(book.status || '未知')}</span>
      <span class="badge">${escapeHtml(book.romanceType || '未标注')}</span>
      ${genresHtml}
      ${tagsHtml}
      ${warningsHtml}
    </div>
    ${qualityCurveHtml(book.qualityCurve)}
    <p class="card-block"><strong>简介：</strong>${escapeHtml(book.summary || '')}</p>
    ${
      reasons.length
        ? `<div class="reason-box"><strong>匹配点：</strong>${escapeHtml(reasons.join('；'))}</div>`
        : ''
    }
    ${
      book.pullHighlight
        ? `<p class="card-block"><strong>女主与拉扯看点：</strong>${escapeHtml(book.pullHighlight)}</p>`
        : ''
    }
    ${
      book.caveats
        ? `<div class="caveat-box"><strong>提前排雷：</strong>${escapeHtml(book.caveats)}</div>`
        : ''
    }
    <div class="card-actions"></div>
  `;

  const actionsEl = card.querySelector('.card-actions');
  if (isAi) {
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn-primary btn-sm';
    saveBtn.textContent = '+ 收入本地书库';
    saveBtn.onclick = async () => {
      try {
        const res = await saveBook({
          ...book,
          userRating: 'wishlist',
          userNote: book.matchReason || ''
        });
        state.books = res.books;
        renderAnchorPickers();
        renderLibrary();
        saveBtn.textContent = '已收入书库 ✓';
        saveBtn.disabled = true;
        showToast(`已将《${book.title}》收入待看书库`);
      } catch (err) {
        showToast(err.message);
      }
    };
    actionsEl.appendChild(saveBtn);
  } else {
    for (const [key, label] of [
      ['liked', '喜欢'],
      ['wishlist', '待看'],
      ['read', '已读'],
      ['disliked', '踩雷']
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const activeClass =
        book.userRating === key ? (key === 'disliked' ? 'active-dislike' : 'active') : '';
      btn.className = `mini-rate ${activeClass}`;
      btn.textContent = label;
      btn.onclick = () => rateBook(book.id, book.userRating === key ? 'unread' : key);
      actionsEl.appendChild(btn);
    }

    const useAnchorBtn = document.createElement('button');
    useAnchorBtn.type = 'button';
    useAnchorBtn.className = 'mini-rate';
    useAnchorBtn.textContent = '设为相似参照';
    useAnchorBtn.onclick = () => {
      state.positiveIds.add(book.id);
      state.negativeIds.delete(book.id);
      renderAnchorPickers();
      runLocalMatch();
    };
    actionsEl.appendChild(useAnchorBtn);
  }

  return card;
}

function runLocalMatch() {
  const options = getQueryOptions();
  const output = recommendBooks(state.books, options);

  const intentEl = $('intent-summary');
  const parts = [];
  if (output.positiveAnchors.length) parts.push(`正向参照：${output.positiveAnchors.map((t) => `《${t.split('（')[0]}》`).join('、')}`);
  if (output.negativeAnchors.length) parts.push(`负向避开：${output.negativeAnchors.map((t) => `《${t.split('（')[0]}》`).join('、')}`);
  if (output.parsedIntent.genres.length) parts.push(`识别题材：${output.parsedIntent.genres.join('、')}`);
  if (output.parsedIntent.tags.length) parts.push(`识别看点：${output.parsedIntent.tags.join('、')}`);
  if (output.parsedIntent.avoidWarnings.length) parts.push(`识别避雷：${output.parsedIntent.avoidWarnings.join('、')}`);

  if (parts.length) {
    intentEl.textContent = parts.join(' ｜ ');
    intentEl.classList.remove('hidden');
  } else {
    intentEl.classList.add('hidden');
  }

  const listEl = $('local-results-list');
  listEl.innerHTML = '';
  $('local-results-meta').textContent = `共匹配 ${output.results.length} 本`;

  if (output.results.length === 0) {
    listEl.innerHTML = '<div class="panel"><p class="hint-text">当前筛选过严，本地库中暂无匹配书籍。可以放宽女主模式/避雷条件，或点击「AI 扩展寻书」在全网范围发掘。</p></div>';
  } else {
    for (const item of output.results) {
      listEl.appendChild(renderBookCard(item));
    }
  }

  const filteredBox = $('filtered-out-box');
  const filteredList = $('filtered-out-list');
  filteredList.innerHTML = '';
  if (output.filteredOut.length > 0) {
    filteredBox.classList.remove('hidden');
    $('filtered-out-summary').textContent = `已自动过滤 ${output.filteredOut.length} 本触发条件/雷点的书籍（点击查看原因）`;
    for (const f of output.filteredOut) {
      const row = document.createElement('div');
      row.className = 'filtered-item';
      row.innerHTML = `<strong>《${escapeHtml(f.book.title)}》</strong><span>${escapeHtml(f.reason)}</span>`;
      filteredList.appendChild(row);
    }
  } else {
    filteredBox.classList.add('hidden');
  }
}

async function rateBook(bookId, rating) {
  try {
    const res = await persistRateBook(bookId, rating);
    state.books = res.books;
    renderAnchorPickers();
    runLocalMatch();
    renderLibrary();
    showToast(`已标记为「${RATING_LABELS[rating] || rating}」`);
  } catch (err) {
    showToast(err.message);
  }
}

function renderProfile() {
  $('profile-genres').value = (state.profile.preferredGenres || []).join('，');
  $('profile-tags').value = (state.profile.preferredTags || []).join('，');
  $('profile-notes').value = state.profile.notes || '';

  const warnBox = $('profile-warnings');
  warnBox.innerHTML = '';
  const selected = new Set(state.profile.avoidWarnings || []);
  for (const w of WARNING_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `toggle-chip ${selected.has(w) ? 'active-neg' : ''}`;
    btn.textContent = w;
    btn.onclick = () => {
      if (selected.has(w)) selected.delete(w);
      else selected.add(w);
      state.profile.avoidWarnings = [...selected];
      renderProfile();
    };
    warnBox.appendChild(btn);
  }
}

function renderLibrary() {
  const listEl = $('library-list');
  listEl.innerHTML = '';
  const q = state.librarySearch.trim().toLowerCase();

  const filtered = state.books.filter((book) => {
    if (state.libraryFilter !== 'all' && book.userRating !== state.libraryFilter) return false;
    if (!q) return true;
    const hay = `${book.title} ${book.author} ${(book.genres || []).join(' ')} ${(book.tags || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = '<p class="hint-text">当前筛选条件下暂无书籍。</p>';
    return;
  }

  for (const book of filtered) {
    const card = document.createElement('article');
    card.className = 'book-card';
    const ratingLabel = RATING_LABELS[book.userRating] || '未读';
    card.innerHTML = `
      <div class="book-card-head">
        <div>
          <h4 class="book-title">${escapeHtml(book.title)}</h4>
          <p class="book-sub">${escapeHtml(book.author)} · ${escapeHtml(book.status)} · ${escapeHtml(book.romanceType)}</p>
        </div>
        <span class="badge">${escapeHtml(ratingLabel)}</span>
      </div>
      <div class="badges-row">
        ${(book.genres || []).map((g) => `<span class="badge">${escapeHtml(g)}</span>`).join('')}
        ${(book.warnings || []).map((w) => `<span class="badge warn">${escapeHtml(w)}</span>`).join('')}
      </div>
      ${qualityCurveHtml(book.qualityCurve)}
      <p class="card-block">${escapeHtml(book.userNote || book.pullHighlight || book.summary || '')}</p>
      <div class="card-actions">
        <button type="button" class="mini-rate" data-edit>编辑 / 笔记</button>
      </div>
    `;
    card.querySelector('[data-edit]').onclick = () => openBookModal(book);
    listEl.appendChild(card);
  }
}

function renderSettings() {
  const modeLabel = getBackendMode() === 'server' ? '本地服务模式 (data/)' : '纯静态网页模式 (浏览器 localStorage)';
  $('setting-baseurl').value = state.settings.baseUrl || '';
  $('setting-model').value = state.settings.model || '';
  $('setting-apikey').value = '';
  $('setting-key-status').textContent = state.settings.hasApiKey
    ? `当前已保存 Key：${state.settings.maskedApiKey} · 运行模式：${modeLabel}`
    : `当前未配置 API Key（本地匹配依然完整可用）· 运行模式：${modeLabel}`;
  $('ai-status-hint').textContent = state.settings.hasApiKey
    ? `已连接模型：${state.settings.model}`
    : '未配置模型 Key：可使用本地匹配或点击「复制提示词」到外部 AI。';
}

function openBookModal(book = null) {
  $('book-modal').classList.remove('hidden');
  $('modal-title').textContent = book ? `编辑《${book.title}》` : '收录新书';
  $('book-id').value = book?.id || '';
  $('book-title').value = book?.title || '';
  $('book-author').value = book?.author || '';
  $('book-platform').value = book?.platform || '起点中文网';
  $('book-status').value = book?.status || '已完结';
  $('book-words').value = book?.wordCountWan ?? 150;
  $('book-romance').value = book?.romanceType || '精简多女主(3-5)';
  $('book-early').value = book?.qualityCurve?.early ?? 4;
  $('book-mid').value = book?.qualityCurve?.mid ?? 4;
  $('book-late').value = book?.qualityCurve?.late ?? 4;
  $('book-ending').value = book?.qualityCurve?.ending || 'HE';
  $('book-rating').value = book?.userRating || 'unread';
  $('book-genres').value = (book?.genres || []).join(', ');
  $('book-tags').value = (book?.tags || []).join(', ');
  $('book-warnings').value = (book?.warnings || []).join(', ');
  $('book-summary').value = book?.summary || '';
  $('book-pull').value = book?.pullHighlight || '';
  $('book-caveats').value = book?.caveats || '';
  $('book-note').value = book?.userNote || '';
  $('btn-delete-book').classList.toggle('hidden', !book);
}

function closeBookModal() {
  $('book-modal').classList.add('hidden');
}

function bindEvents() {
  document.querySelectorAll('.nav-tab').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.nav-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      $(`tab-${tab.dataset.tab}`).classList.add('active');
    };
  });

  $('query-presets').querySelectorAll('.chip-btn').forEach((btn) => {
    btn.onclick = () => {
      $('query-input').value = btn.dataset.preset;
      runLocalMatch();
    };
  });

  $('btn-clear-query').onclick = () => {
    $('query-input').value = '';
    state.positiveIds.clear();
    state.negativeIds.clear();
    state.selectedRomances.clear();
    renderAnchorPickers();
    renderFilterChips();
    runLocalMatch();
  };

  $('filter-completed').onchange = runLocalMatch;
  $('filter-include-read').onchange = runLocalMatch;
  $('btn-local-match').onclick = runLocalMatch;

  $('btn-copy-prompt').onclick = async () => {
    const prompt = buildAiPrompt(state.books, getQueryOptions());
    try {
      await navigator.clipboard.writeText(prompt);
      showToast('已复制个性化寻书提示词到剪贴板');
    } catch {
      showToast('剪贴板写入受限，请检查浏览器权限');
    }
  };

  $('btn-ai-match').onclick = async () => {
    const btn = $('btn-ai-match');
    const prompt = buildAiPrompt(state.books, getQueryOptions());
    btn.disabled = true;
    btn.textContent = 'AI 检索中...';
    try {
      const res = await runAiRecommend(prompt);
      const items = res.recommendations || [];
      const sec = $('ai-results-section');
      const list = $('ai-results-list');
      list.innerHTML = '';
      sec.classList.remove('hidden');
      $('ai-results-meta').textContent = `模型返回 ${items.length} 本新书`;
      for (const item of items) {
        list.appendChild(renderBookCard(item, { isAi: true }));
      }
      showToast(`AI 推荐了 ${items.length} 本库外新书`);
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'AI 扩展寻书';
    }
  };

  $('btn-save-profile').onclick = async () => {
    try {
      const payload = {
        preferredGenres: splitTags($('profile-genres').value),
        preferredTags: splitTags($('profile-tags').value),
        notes: $('profile-notes').value.trim(),
        avoidWarnings: state.profile.avoidWarnings || []
      };
      const res = await saveProfile(payload);
      state.profile = res.profile;
      syncFiltersFromProfile();
      renderFilterChips();
      runLocalMatch();
      showToast('口味档案已保存');
    } catch (err) {
      showToast(err.message);
    }
  };

  document.querySelectorAll('.filter-pill').forEach((pill) => {
    pill.onclick = () => {
      document.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      state.libraryFilter = pill.dataset.rating;
      renderLibrary();
    };
  });

  $('library-search').oninput = (e) => {
    state.librarySearch = e.target.value;
    renderLibrary();
  };

  $('btn-add-book').onclick = () => openBookModal();
  $('btn-close-modal').onclick = closeBookModal;
  $('btn-cancel-modal').onclick = closeBookModal;
  document.querySelector('.modal-backdrop').onclick = closeBookModal;

  $('book-form').onsubmit = async (e) => {
    e.preventDefault();
    const payload = {
      id: $('book-id').value || undefined,
      title: $('book-title').value.trim(),
      author: $('book-author').value.trim(),
      platform: $('book-platform').value.trim(),
      status: $('book-status').value,
      wordCountWan: Number($('book-words').value) || 0,
      romanceType: $('book-romance').value,
      qualityCurve: {
        early: Number($('book-early').value) || 0,
        mid: Number($('book-mid').value) || 0,
        late: Number($('book-late').value) || 0,
        ending: $('book-ending').value.trim()
      },
      userRating: $('book-rating').value,
      genres: splitTags($('book-genres').value),
      tags: splitTags($('book-tags').value),
      warnings: splitTags($('book-warnings').value),
      summary: $('book-summary').value.trim(),
      pullHighlight: $('book-pull').value.trim(),
      caveats: $('book-caveats').value.trim(),
      userNote: $('book-note').value.trim()
    };
    try {
      const res = await saveBook(payload);
      state.books = res.books;
      closeBookModal();
      renderAnchorPickers();
      renderLibrary();
      runLocalMatch();
      showToast(`已保存《${payload.title}》`);
    } catch (err) {
      showToast(err.message);
    }
  };

  $('btn-delete-book').onclick = async () => {
    const id = $('book-id').value;
    if (!id) return;
    try {
      const res = await deleteBook(id);
      state.books = res.books;
      state.positiveIds.delete(id);
      state.negativeIds.delete(id);
      closeBookModal();
      renderAnchorPickers();
      renderLibrary();
      runLocalMatch();
      showToast('已删除该书籍');
    } catch (err) {
      showToast(err.message);
    }
  };

  $('ai-presets').querySelectorAll('.chip-btn').forEach((btn) => {
    btn.onclick = () => {
      $('setting-baseurl').value = btn.dataset.url;
      $('setting-model').value = btn.dataset.model;
    };
  });

  $('btn-save-settings').onclick = async () => {
    try {
      const res = await saveSettings({
        baseUrl: $('setting-baseurl').value.trim(),
        model: $('setting-model').value.trim(),
        apiKey: $('setting-apikey').value.trim()
      });
      state.settings = res.settings;
      renderSettings();
      showToast('模型设置已保存到本地');
    } catch (err) {
      showToast(err.message);
    }
  };

  $('btn-clear-key').onclick = async () => {
    try {
      const res = await saveSettings({ clearApiKey: true });
      state.settings = res.settings;
      renderSettings();
      showToast('已清除本地 API Key');
    } catch (err) {
      showToast(err.message);
    }
  };

  $('btn-test-ai').onclick = async () => {
    const btn = $('btn-test-ai');
    btn.disabled = true;
    btn.textContent = '测试中...';
    try {
      await testAiConnection({
        baseUrl: $('setting-baseurl').value.trim(),
        model: $('setting-model').value.trim(),
        apiKey: $('setting-apikey').value.trim()
      });
      showToast('连接测试成功，模型可正常返回内容');
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '测试连接';
    }
  };

  $('btn-export-data').onclick = async () => {
    try {
      const data = await exportAllData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `novel-recommender-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showToast(err.message);
    }
  };

  $('input-import-data').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const res = await importAllData(data);
      state.books = res.books;
      state.profile = res.profile;
      syncFiltersFromProfile();
      renderAnchorPickers();
      renderFilterChips();
      renderProfile();
      renderLibrary();
      runLocalMatch();
      showToast('备份已成功导入');
    } catch (err) {
      showToast(`导入失败：${err.message}`);
    } finally {
      e.target.value = '';
    }
  };

  $('btn-reset-data').onclick = async () => {
    if (!confirm('确认恢复为初始精选书库吗？当前自定义修改会被覆盖。')) return;
    try {
      const res = await resetToSeedData();
      state.books = res.books;
      state.profile = res.profile;
      state.positiveIds.clear();
      state.negativeIds.clear();
      syncFiltersFromProfile();
      renderAnchorPickers();
      renderFilterChips();
      renderProfile();
      renderLibrary();
      runLocalMatch();
      showToast('已恢复初始书库与口味档案');
    } catch (err) {
      showToast(err.message);
    }
  };
}

async function init() {
  bindEvents();
  try {
    const data = await loadInitialState();
    state.books = data.books || [];
    state.profile = data.profile || {};
    state.settings = data.settings || {};
    syncFiltersFromProfile();
    renderAnchorPickers();
    renderFilterChips();
    renderProfile();
    renderLibrary();
    renderSettings();
    runLocalMatch();
  } catch (err) {
    showToast(`初始化失败：${err.message}`);
  }
}

init();
