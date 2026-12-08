/**
 * Pure recommendation & query-intent engine for Chinese webnovels.
 * Runs identically in the browser UI and Node.js unit tests.
 */

const INTENT_RULES = [
  { keywords: ['仙侠', '修仙', '仙子', '修真', '剑仙'], genres: ['仙侠', '古典仙侠', '幻想修仙'] },
  { keywords: ['武侠', '江湖', '庙堂', '朝堂', '侠女', '剑客'], genres: ['武侠玄幻', '江湖庙堂', '武侠', '高武玄幻'] },
  { keywords: ['历史', '架空', '三国', '大明', '皇朝', '权谋'], genres: ['架空历史', '权谋智斗', '江湖庙堂'] },
  { keywords: ['轻小说', '日轻', '搞笑', '日常', '甜'], genres: ['轻小说'], tags: ['日常互动', '反差萌'] },
  { keywords: ['穿书', '游戏', '反派', '穿进'], genres: ['穿书反派'], tags: ['穿书求生', '游戏异界', '反派家族'] },
  { keywords: ['探案', '破案', '悬疑', '查案'], genres: ['探案', '悬疑'], tags: ['悬疑探案', '智斗破案'] },
  { keywords: ['科幻', '末日'], genres: ['科幻', '末日'] },
  { keywords: ['拉扯', '推拉', '试探', '暧昧', '张力', '互动'], tags: ['情感拉扯', '心理博弈', '日常互动'] },
  { keywords: ['相爱相杀', '宿敌', '互坑'], tags: ['相爱相杀', '强强联合'] },
  { keywords: ['修罗场', '吃醋', '扯头花'], tags: ['修罗场', '欢喜冤家'] },
  { keywords: ['不死女', '不发刀', '不虐', '甜', 'he', '大团圆', '圆满'], tags: ['不发刀', '大团圆'] },
  { keywords: ['最初女主', '原女主', '不掉线', '从头到尾', '不神隐'], tags: ['原女主稳'] },
  { keywords: ['智斗', '算计', '先知', '布局', '不降智'], genres: ['智斗', '权谋智斗'], tags: ['智商在线', '先知布局'] },
  { keywords: ['打斗', '打戏', '动作'], tags: ['打斗流畅'] },
  { keywords: ['群像', '家族'], tags: ['反派家族', '群像出彩', '家族群像'] },
  { keywords: ['短', '体量适中', '不水'], tags: ['体量适中'] }
];

const ROMANCE_HINTS = [
  { keywords: ['单女主', '纯爱', '1v1', '一对一'], value: '单女主' },
  { keywords: ['双女主', '两个女主'], value: '双女主' },
  { keywords: ['少女主', '精简多女主', '两三个', '三四个'], value: '精简多女主(3-5)' },
  { keywords: ['后宫', '全收', '多女主'], value: '大后宫(6+)' }
];

const NEGATIVE_WARNING_HINTS = [
  { keywords: ['死女', '发刀', '刀子', '虐主'], warning: '死女/发刀' },
  { keywords: ['掉线', '神隐', '没戏份', '工具人'], warning: '原女主掉线' },
  { keywords: ['烂尾', '崩盘', '高开低走'], warning: '后期崩盘' },
  { keywords: ['ntr', '绿帽', '苦主', '擦边', '曹贼', '人妻'], warning: 'NTR/擦边' },
  { keywords: ['油腻', '文抄', '段子'], warning: '油腻文抄' },
  { keywords: ['谜语人', '文青'], warning: '谜语人/文青病' },
  { keywords: ['太监', '断更'], warning: '太监断更' },
  { keywords: ['系统'], warning: '系统流' }
];

const NEGATIVE_MARKERS = ['不要', '别', '讨厌', '避雷', '不看', '拒绝', '不想', '不喜欢', '别有', '无'];

/**
 * Parse a Chinese natural-language search query into structured positive & negative intents.
 * @param {string} rawQuery
 */
export function parseQueryIntent(rawQuery = '') {
  const query = rawQuery.trim();
  const lower = query.toLowerCase();

  const genres = new Set();
  const tags = new Set();
  const avoidWarnings = new Set();
  const romancePreferences = new Set();

  if (!query) {
    return {
      rawQuery: '',
      genres: [],
      tags: [],
      avoidWarnings: [],
      romancePreferences: [],
      requireCompleted: null,
      keywords: []
    };
  }

  // Split into clauses to detect negated warnings accurately.
  const clauses = lower.split(/[，,。.;；\n]+/).map((s) => s.trim()).filter(Boolean);

  for (const clause of clauses) {
    const hasNegation = NEGATIVE_MARKERS.some((m) => clause.includes(m));
    if (hasNegation) {
      for (const rule of NEGATIVE_WARNING_HINTS) {
        if (rule.keywords.some((kw) => clause.includes(kw))) {
          avoidWarnings.add(rule.warning);
        }
      }
      if (clause.includes('大后宫') || clause.includes('太多女主') || clause.includes('后宫')) {
        romancePreferences.add('单女主');
        romancePreferences.add('双女主');
        romancePreferences.add('精简多女主(3-5)');
      }
      continue;
    }

    for (const rule of INTENT_RULES) {
      if (rule.keywords.some((kw) => clause.includes(kw))) {
        (rule.genres || []).forEach((g) => genres.add(g));
        (rule.tags || []).forEach((t) => tags.add(t));
      }
    }
    for (const hint of ROMANCE_HINTS) {
      if (hint.keywords.some((kw) => clause.includes(kw))) {
        romancePreferences.add(hint.value);
      }
    }
  }

  let requireCompleted = null;
  if (lower.includes('完结') || lower.includes('完本')) {
    requireCompleted = true;
  }

  // Extract fallback free-text tokens (2+ chars Chinese/word chunks) for summary/highlight matching.
  const keywords = lower
    .replace(/[《》“”"'，,。.;；！？!?()（）]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !NEGATIVE_MARKERS.includes(w));

  return {
    rawQuery: query,
    genres: [...genres],
    tags: [...tags],
    avoidWarnings: [...avoidWarnings],
    romancePreferences: [...romancePreferences],
    requireCompleted,
    keywords
  };
}

/**
 * Extract normalized feature sets from a book for similarity scoring.
 */
function bookFeatureSet(book) {
  return {
    genres: new Set(book.genres || []),
    tags: new Set(book.tags || []),
    warnings: new Set(book.warnings || []),
    romanceType: book.romanceType || ''
  };
}

function jaccardOverlap(setA, setB) {
  if (!setA.size || !setB.size) return { count: 0, ratio: 0, shared: [] };
  const shared = [];
  for (const item of setA) {
    if (setB.has(item)) shared.push(item);
  }
  const unionSize = setA.size + setB.size - shared.length;
  return { count: shared.length, ratio: unionSize ? shared.length / unionSize : 0, shared };
}

/**
 * Recommend books from the local library based on query, anchors, and user taste profile.
 *
 * @param {Array} books
 * @param {Object} options
 * @param {string} [options.query]
 * @param {Array<string>} [options.positiveIds]
 * @param {Array<string>} [options.negativeIds]
 * @param {Object} [options.profile]
 * @param {boolean} [options.requireCompleted]
 * @param {Array<string>} [options.romanceTypes]
 * @param {Array<string>} [options.avoidWarnings]
 * @param {boolean} [options.includeRead]
 */
export function recommendBooks(books, options = {}) {
  const {
    query = '',
    positiveIds = [],
    negativeIds = [],
    profile = {},
    requireCompleted = profile.requireCompleted ?? false,
    romanceTypes = [],
    avoidWarnings = profile.avoidWarnings || [],
    includeRead = false
  } = options;

  const intent = parseQueryIntent(query);
  const effectiveCompleted = requireCompleted || intent.requireCompleted === true;
  const effectiveAvoid = new Set([...(avoidWarnings || []), ...intent.avoidWarnings]);
  const effectiveRomance = new Set(
    romanceTypes.length
      ? romanceTypes
      : intent.romancePreferences.length
        ? intent.romancePreferences
        : []
  );

  const positiveSet = new Set(positiveIds);
  const negativeSet = new Set(negativeIds);

  // Also resolve book titles mentioned directly in the query (e.g., "类似《女侠且慢》").
  for (const b of books) {
    const cleanTitle = b.title.split('（')[0].trim();
    if (query && (query.includes(cleanTitle) || query.includes(b.title))) {
      const idx = query.indexOf(cleanTitle);
      const prefix = query.slice(Math.max(0, idx - 6), idx);
      if (NEGATIVE_MARKERS.some((m) => prefix.includes(m))) {
        negativeSet.add(b.id);
      } else {
        positiveSet.add(b.id);
      }
    }
  }

  const positiveAnchors = books.filter((b) => positiveSet.has(b.id));
  const negativeAnchors = books.filter((b) => negativeSet.has(b.id));

  // Background liked/disliked books from taste profile when explicit anchors are sparse.
  const likedBackground = books.filter(
    (b) => b.userRating === 'liked' && !positiveSet.has(b.id) && !negativeSet.has(b.id)
  );
  const dislikedBackground = books.filter(
    (b) => b.userRating === 'disliked' && !positiveSet.has(b.id) && !negativeSet.has(b.id)
  );

  const results = [];
  const filteredOut = [];

  for (const book of books) {
    // Skip anchor books themselves and disliked books.
    if (positiveSet.has(book.id) || negativeSet.has(book.id) || book.userRating === 'disliked') {
      continue;
    }
    if (!includeRead && (book.userRating === 'read' || book.userRating === 'liked')) {
      continue;
    }

    const hitWarnings = (book.warnings || []).filter((w) => effectiveAvoid.has(w));
    if (effectiveCompleted && book.status !== '已完结') {
      filteredOut.push({ book, reason: `状态为「${book.status}」，未满足仅看已完结要求` });
      continue;
    }
    if (hitWarnings.length > 0) {
      filteredOut.push({ book, reason: `命中避雷标签：${hitWarnings.join('、')}` });
      continue;
    }
    if (effectiveRomance.size > 0 && !effectiveRomance.has(book.romanceType)) {
      filteredOut.push({ book, reason: `女主模式为「${book.romanceType}」，不在当前筛选范围` });
      continue;
    }

    const bf = bookFeatureSet(book);
    let score = 40; // Base score for clean books passing all hard gates.
    const reasons = [];

    // 1. Positive anchor similarity (strongest signal when anchors are provided)
    for (const anchor of positiveAnchors) {
      const af = bookFeatureSet(anchor);
      const gOverlap = jaccardOverlap(bf.genres, af.genres);
      const tOverlap = jaccardOverlap(bf.tags, af.tags);
      let sim = gOverlap.ratio * 22 + tOverlap.ratio * 26;
      if (anchor.author === book.author) {
        sim += 12;
        reasons.push(`同作者「${book.author}」`);
      }
      if (anchor.romanceType === book.romanceType) {
        sim += 5;
      }
      score += sim;
      const sharedHighlights = [...new Set([...gOverlap.shared, ...tOverlap.shared])];
      if (sharedHighlights.length > 0) {
        reasons.push(`与《${anchor.title.split('（')[0]}》同含「${sharedHighlights.slice(0, 3).join(' / ')}」`);
      }
    }

    // 2. Natural-language query intent match
    if (intent.genres.length) {
      const matchedG = intent.genres.filter((g) => bf.genres.has(g));
      if (matchedG.length) {
        score += matchedG.length * 9;
        reasons.push(`契合题材：${matchedG.join('、')}`);
      }
    }
    if (intent.tags.length) {
      const matchedT = intent.tags.filter((t) => bf.tags.has(t));
      if (matchedT.length) {
        score += matchedT.length * 10;
        reasons.push(`契合看点：${matchedT.join('、')}`);
      }
    }
    if (intent.keywords.length) {
      const haystack = `${book.title} ${book.author} ${book.summary} ${book.pullHighlight} ${(book.genres || []).join(' ')} ${(book.tags || []).join(' ')}`.toLowerCase();
      let textHits = 0;
      for (const kw of intent.keywords) {
        if (haystack.includes(kw)) textHits += 1;
      }
      if (textHits > 0) {
        score += Math.min(18, textHits * 5);
      }
    }

    // 3. Background taste profile signal (gentler weight)
    const prefGenres = new Set(profile.preferredGenres || []);
    const prefTags = new Set(profile.preferredTags || []);
    const gPref = jaccardOverlap(bf.genres, prefGenres);
    const tPref = jaccardOverlap(bf.tags, prefTags);
    score += gPref.count * 3 + tPref.count * 4;

    if (!positiveAnchors.length && likedBackground.length) {
      for (const liked of likedBackground) {
        const lf = bookFeatureSet(liked);
        const tOverlap = jaccardOverlap(bf.tags, lf.tags);
        score += tOverlap.ratio * 10;
      }
    }

    // 4. Negative anchor & disliked book penalty
    for (const neg of [...negativeAnchors, ...dislikedBackground]) {
      const nf = bookFeatureSet(neg);
      const wOverlap = jaccardOverlap(bf.warnings, nf.warnings);
      const gOverlap = jaccardOverlap(bf.genres, nf.genres);
      // Penalize shared warnings heavily, and identical genre+tag flavor lightly if negative anchor.
      if (wOverlap.count > 0) {
        score -= wOverlap.count * 14;
      }
      if (negativeSet.has(neg.id) && gOverlap.count > 0 && bf.warnings.size > 0) {
        score -= 6;
      }
    }

    // 5. Late-stage quality & ending bonus (directly respects user's pain point!)
    const qc = book.qualityCurve || {};
    if (qc.late >= 4) {
      score += 8;
      reasons.push('后期口碑稳健');
    } else if (qc.late > 0 && qc.late <= 2) {
      score -= 8;
    }
    if (qc.ending === 'HE') {
      score += 5;
    }

    // Normalize score cleanly to 1..99
    const normalizedScore = Math.max(1, Math.min(99, Math.round(score)));
    if (!reasons.length && (gPref.shared.length || tPref.shared.length)) {
      reasons.push(`符合常看偏好：${[...gPref.shared, ...tPref.shared].slice(0, 3).join('、')}`);
    }

    results.push({
      book,
      score: normalizedScore,
      reasons: [...new Set(reasons)].slice(0, 4)
    });
  }

  results.sort((a, b) => b.score - a.score || (b.book.qualityCurve?.late || 0) - (a.book.qualityCurve?.late || 0));

  return {
    results,
    filteredOut,
    parsedIntent: intent,
    positiveAnchors: positiveAnchors.map((b) => b.title),
    negativeAnchors: negativeAnchors.map((b) => b.title)
  };
}

/**
 * Build a structured prompt for OpenAI-compatible LLMs (or copy-paste into any AI chat).
 */
export function buildAiPrompt(books, options = {}) {
  const {
    query = '',
    positiveIds = [],
    negativeIds = [],
    profile = {},
    requireCompleted = profile.requireCompleted ?? true,
    romanceTypes = [],
    avoidWarnings = profile.avoidWarnings || []
  } = options;

  const likedBooks = books.filter((b) => b.userRating === 'liked');
  const dislikedBooks = books.filter((b) => b.userRating === 'disliked');
  const positiveAnchors = books.filter((b) => positiveIds.includes(b.id));
  const negativeAnchors = books.filter((b) => negativeIds.includes(b.id));
  const existingTitles = books.map((b) => b.title);

  return `你是一个极其严谨的资深中文网文选书顾问，严禁幻觉、严禁编造书名或作者，不确定的后期雷点必须如实说明。

【读者长期口味档案】
- 偏爱题材：${(profile.preferredGenres || []).join('、') || '不限'}
- 偏爱看点：${(profile.preferredTags || []).join('、') || '不限'}
- 绝对避雷（命中请勿推荐或明确警告）：${avoidWarnings.join('、') || '无'}
- 完结要求：${requireCompleted ? '只推荐已完结作品' : '已完结优先，连载需说明状态'}
- 女主模式偏好：${romanceTypes.length ? romanceTypes.join('、') : (profile.preferredRomanceTypes || []).join('、') || '不限'}
- 历史喜欢书单：${likedBooks.map((b) => `《${b.title}》（${b.author}）：${b.userNote || b.pullHighlight}`).join('；') || '暂无'}
- 历史踩雷/不喜欢书单：${dislikedBooks.map((b) => `《${b.title}》（${b.author}）：${b.userNote || b.caveats}`).join('；') || '暂无'}
- 补充说明：${profile.notes || '无'}

【本次找书需求】
- 自然语言描述：${query || '寻找符合以上长期口味且女主塑造立体的同类好书'}
- 希望类似这些书：${positiveAnchors.map((b) => `《${b.title}》`).join('、') || '参考历史喜欢书单'}
- 明确避开这类风格：${negativeAnchors.map((b) => `《${b.title}》`).join('、') || '参考历史踩雷书单'}
- 请优先推荐【尚未在以下本地书库中出现】的新书（避免重复）：${existingTitles.join('、')}

请推荐 4～6 本真实存在、口碑有据可查的中文网络小说，严格以 JSON 数组返回（不要输出额外 markdown 解释），每个元素格式如下：
[
  {
    "title": "书名（不要带书名号）",
    "author": "作者名",
    "platform": "平台（如起点中文网）",
    "status": "已完结 或 连载中",
    "wordCountWan": 200,
    "genres": ["题材1", "题材2"],
    "romanceType": "单女主 | 双女主 | 精简多女主(3-5) | 大后宫(6+) | 无女主",
    "tags": ["看点1", "看点2", "看点3"],
    "warnings": ["潜在雷点1（若无则空数组）"],
    "qualityCurve": { "early": 5, "mid": 4, "late": 4, "ending": "HE" },
    "summary": "一句话核心剧情简介",
    "pullHighlight": "女主塑造、情感拉扯与初始女主戏份表现说明",
    "caveats": "诚实排雷（如后期节奏/文风门槛/女主数量等）",
    "matchReason": "为什么精准契合本次需求与喜欢书单"
  }
]`;
}
