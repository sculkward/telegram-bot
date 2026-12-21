const DEFAULT_CONFIG = {
  "apiBaseUrl": "https://sculkward.com",
  "action": "delete_warn",
  "checkHarm": true,
  "useServerFlags": true,
  "harmThreshold": 0.6,
  "checkAds": true,
  "adThreshold": 0.7,
  "muteDurationSec": 3600,
  "warnAutoDeleteSec": 15,
  "ignoreAdmins": true,
  "moderateEdited": true,
  "moderateCaptions": true,
  "moderateChannelComments": true,
  "adminLogChatId": "",
  "lang": "ru",
  "minTextLength": 2
};

const WORKER_VERSION = '1.1.0';
const WEBHOOK_DERIVATION_PREFIX = 'sculkward-tg-webhook-v1:';
const CHANNEL_BOT_USER_ID = 136817688;
const GROUP_ANON_BOT_USER_ID = 1087968824;
const ADMIN_CACHE_TTL_MS = 5 * 60 * 1000;
const ADMIN_CACHE_MAX_SIZE = 500;
const CHAT_INFO_CACHE_TTL_MS = 10 * 60 * 1000;
const CHAT_INFO_CACHE_MAX_SIZE = 200;
const BOT_ME_CACHE_TTL_MS = 5 * 60 * 1000;
const BOT_ME_CACHE_MAX_SIZE = 20;
const VERDICT_CACHE_TTL_MS = 60 * 1000;
const VERDICT_CACHE_MAX_SIZE = 200;
const EDITED_CACHE_TTL_MS = 10 * 60 * 1000;
const EDITED_CACHE_MAX_SIZE = 300;
const SEEN_UPDATES_MAX_SIZE = 500;
const MODERATE_TIMEOUT_MS = 8000;
const HEALTH_TIMEOUT_MS = 5000;
const MAX_INPUT_CHARS = 4096;
const MAX_EXCERPT_CHARS = 300;
const MAX_WEBHOOK_BODY_BYTES = 262144;
const MAX_SETUP_BODY_BYTES = 16384;
const VALID_ACTIONS = new Set(['delete_warn', 'delete', 'delete_mute', 'log_only']);
const KNOWN_PRIVATE_COMMANDS = new Set(['/start', '/sw_status', '/sw_test', '/sw_id', '/sw_help']);
const KNOWN_GROUP_COMMANDS = new Set(['/sw_status', '/sw_test', '/sw_id', '/sw_help']);
const BARE_COMMAND_RE = /^\/[a-zA-Z0-9_@]{1,64}$/;
const BOT_TOKEN_PATH_RE = /bot\d+:[A-Za-z0-9_-]+/g;
const HTML_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

const CATEGORY_KEYS = [
  'harassment',
  'harassment_threatening',
  'hate',
  'hate_threatening',
  'sexual',
  'sexual_minors',
  'violence',
  'violence_graphic',
  'self_harm',
  'self_harm_intent',
  'self_harm_instructions',
  'illicit',
  'illicit_violent',
];

const CATEGORY_LABELS = {
  ru: {
    harassment: 'оскорбления',
    harassment_threatening: 'угрозы и травля',
    hate: 'разжигание ненависти',
    hate_threatening: 'угрозы на почве ненависти',
    sexual: 'контент 18+',
    sexual_minors: 'неприемлемый контент с несовершеннолетними',
    violence: 'насилие',
    violence_graphic: 'жестокое насилие',
    self_harm: 'самоповреждение',
    self_harm_intent: 'намерение самоповреждения',
    self_harm_instructions: 'инструкции по самоповреждению',
    illicit: 'противоправный контент',
    illicit_violent: 'насильственный противоправный контент',
    ad: 'реклама / спам',
  },
  en: {
    harassment: 'harassment',
    harassment_threatening: 'threats & harassment',
    hate: 'hate speech',
    hate_threatening: 'hateful threats',
    sexual: 'sexual content',
    sexual_minors: 'sexual content involving minors',
    violence: 'violence',
    violence_graphic: 'graphic violence',
    self_harm: 'self-harm',
    self_harm_intent: 'self-harm intent',
    self_harm_instructions: 'self-harm instructions',
    illicit: 'illicit content',
    illicit_violent: 'violent illicit content',
    ad: 'advertising / spam',
  },
};

const ACTION_LABELS = {
  ru: {
    delete_warn: 'удаление и предупреждение',
    delete: 'тихое удаление',
    delete_mute: 'удаление и мут',
    log_only: 'только лог в админ-чат',
  },
  en: {
    delete_warn: 'delete & warn',
    delete: 'silent delete',
    delete_mute: 'delete & mute',
    log_only: 'admin log only',
  },
};

const adminCache = new Map();
const chatInfoCache = new Map();
const botMeCache = new Map();
const verdictCache = new Map();
const editedTextCache = new Map();
const seenUpdates = new Set();
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function lruGet(map, key) {
  const entry = map.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return undefined;
  }
  map.delete(key);
  map.set(key, entry);
  return entry.value;
}

function lruSet(map, key, value, ttlMs, maxSize) {
  if (map.has(key)) {
    map.delete(key);
  }
  while (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function markUpdateSeen(updateId) {
  if (typeof updateId !== 'number' || !Number.isFinite(updateId)) return false;
  if (seenUpdates.has(updateId)) return true;
  while (seenUpdates.size >= SEEN_UPDATES_MAX_SIZE) {
    const oldest = seenUpdates.values().next().value;
    if (oldest === undefined) break;
    seenUpdates.delete(oldest);
  }
  seenUpdates.add(updateId);
  return false;
}

function parseBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') return false;
  return fallback;
}

function parseClampedFloat(value, min, max, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.min(max, Math.max(min, num)) * 100) / 100;
}

function parseClampedInt(value, min, max, fallback, allowZero) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (allowZero && rounded === 0) return 0;
  return Math.min(max, Math.max(min, rounded));
}

function normalizeBaseUrl(raw, fallback) {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return fallback;
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function parseAllowedChatIds(raw) {
  if (typeof raw !== 'string') return null;
  const items = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return items.length > 0 ? new Set(items) : null;
}

function resolveConfig(env) {
  const source = env || {};
  const rawAction = typeof source.MODERATION_ACTION === 'string' ? source.MODERATION_ACTION.trim() : '';
  const rawLang = typeof source.BOT_LANG === 'string' ? source.BOT_LANG.trim().toLowerCase() : '';
  const rawLogChat =
    source.ADMIN_LOG_CHAT_ID !== undefined && source.ADMIN_LOG_CHAT_ID !== null
      ? String(source.ADMIN_LOG_CHAT_ID).trim()
      : DEFAULT_CONFIG.adminLogChatId;

  return {
    apiBaseUrl: normalizeBaseUrl(source.SCULKWARD_API_URL, DEFAULT_CONFIG.apiBaseUrl),
    action: VALID_ACTIONS.has(rawAction) ? rawAction : DEFAULT_CONFIG.action,
    checkHarm: parseBool(source.CHECK_HARM, DEFAULT_CONFIG.checkHarm),
    useServerFlags: parseBool(source.USE_SERVER_FLAGS, DEFAULT_CONFIG.useServerFlags),
    harmThreshold: parseClampedFloat(source.HARM_THRESHOLD, 0.1, 0.99, DEFAULT_CONFIG.harmThreshold),
    checkAds: parseBool(source.CHECK_ADS, DEFAULT_CONFIG.checkAds),
    adThreshold: parseClampedFloat(source.AD_THRESHOLD, 0.1, 0.99, DEFAULT_CONFIG.adThreshold),
    muteDurationSec: parseClampedInt(source.MUTE_DURATION_SEC, 60, 31536000, DEFAULT_CONFIG.muteDurationSec, true),
    warnAutoDeleteSec: parseClampedInt(
      source.WARN_AUTO_DELETE_SEC,
      5,
      25,
      DEFAULT_CONFIG.warnAutoDeleteSec,
      true,
    ),
    ignoreAdmins: parseBool(source.IGNORE_ADMINS, DEFAULT_CONFIG.ignoreAdmins),
    moderateEdited: parseBool(source.MODERATE_EDITED, DEFAULT_CONFIG.moderateEdited),
    moderateCaptions: parseBool(source.MODERATE_CAPTIONS, DEFAULT_CONFIG.moderateCaptions),
    moderateChannelComments: parseBool(source.MODERATE_CHANNEL_COMMENTS, DEFAULT_CONFIG.moderateChannelComments),
    adminLogChatId: rawLogChat,
    allowedChatIds: parseAllowedChatIds(source.ALLOWED_CHAT_IDS),
    lang: rawLang === 'en' ? 'en' : rawLang === 'ru' ? 'ru' : DEFAULT_CONFIG.lang,
    minTextLength: parseClampedInt(source.MIN_TEXT_LENGTH, 1, 100, DEFAULT_CONFIG.minTextLength, false),
  };
}

function collectSecrets(env) {
  return [env?.TELEGRAM_BOT_TOKEN, env?.SCULKWARD_API_KEY, env?.WEBHOOK_SECRET].filter(
    (value) => typeof value === 'string' && value.trim().length > 0,
  );
}

function sanitizeError(err, env) {
  let message = String(err?.message || err || 'Unknown error');
  const secrets = collectSecrets(env);
  for (const secret of secrets) {
    message = message.split(secret).join('[REDACTED]');
    const trimmed = secret.trim();
    if (trimmed && trimmed !== secret) {
      message = message.split(trimmed).join('[REDACTED]');
    }
  }
  message = message.replace(BOT_TOKEN_PATH_RE, 'bot[REDACTED]');
  return message.slice(0, 240);
}

async function sha256Bytes(input) {
  const buffer = await crypto.subtle.digest('SHA-256', textEncoder.encode(String(input)));
  return new Uint8Array(buffer);
}

async function sha256Hex(input) {
  const bytes = await sha256Bytes(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const hashA = await sha256Bytes(a);
  const hashB = await sha256Bytes(b);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

async function resolveWebhookSecret(env) {
  const explicit = typeof env?.WEBHOOK_SECRET === 'string' ? env.WEBHOOK_SECRET.trim() : '';
  if (explicit) return explicit;
  return sha256Hex(WEBHOOK_DERIVATION_PREFIX + String(env?.TELEGRAM_BOT_TOKEN || ''));
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': HTML_CSP,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    },
  });
}

async function readBoundedBytes(request, maxBytes) {
  const clHeader = request.headers.get('content-length');
  if (clHeader !== null && clHeader.trim() !== '') {
    const declared = Number(clHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, tooLarge: true };
    }
  }
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return { ok: false, tooLarge: true };
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: merged };
  }
  const buffer = new Uint8Array(await request.arrayBuffer());
  if (buffer.byteLength > maxBytes) {
    return { ok: false, tooLarge: true };
  }
  return { ok: true, bytes: buffer };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runInBackground(ctx, promise) {
  const safe = Promise.resolve(promise).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(safe);
  }
}

async function telegramCall(token, method, payload, env, attempt = 0) {
  const res = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload || {}),
    signal: AbortSignal.timeout(MODERATE_TIMEOUT_MS),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = { ok: false, description: 'Invalid JSON response from Telegram' };
  }
  if (res.status === 429 && attempt === 0) {
    const retryAfter = Number(data?.parameters?.retry_after ?? 0);
    if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 2) {
      await sleep(retryAfter * 1000);
      return telegramCall(token, method, payload, env, attempt + 1);
    }
  }
  if (!res.ok || !data?.ok) {
    const err = new Error(sanitizeError(data?.description || 'Telegram API error (' + res.status + ')', env));
    err.status = res.status;
    throw err;
  }
  return data.result;
}

async function getBotMe(token, env) {
  const cached = lruGet(botMeCache, token);
  if (cached !== undefined) return cached;
  const me = await telegramCall(token, 'getMe', {}, env);
  lruSet(botMeCache, token, me, BOT_ME_CACHE_TTL_MS, BOT_ME_CACHE_MAX_SIZE);
  return me;
}

async function getLinkedChannelId(token, chatId, env) {
  const key = String(chatId);
  const cached = lruGet(chatInfoCache, key);
  if (cached !== undefined) return cached.linkedChatId;
  try {
    const chat = await telegramCall(token, 'getChat', { chat_id: chatId }, env);
    const linkedChatId = typeof chat?.linked_chat_id === 'number' ? chat.linked_chat_id : null;
    lruSet(chatInfoCache, key, { linkedChatId }, CHAT_INFO_CACHE_TTL_MS, CHAT_INFO_CACHE_MAX_SIZE);
    return linkedChatId;
  } catch (err) {
    console.error('getChat failed:', sanitizeError(err, env));
    return null;
  }
}

async function checkSculkwardHealth(apiBaseUrl, env) {
  try {
    const res = await fetch(apiBaseUrl + '/v1/health', {
      method: 'GET',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: sanitizeError(err, env) };
  }
}

async function callModerate(apiBaseUrl, apiKey, input, env, attempt = 0) {
  const res = await fetch(apiBaseUrl + '/v1/moderate', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ input }),
    signal: AbortSignal.timeout(MODERATE_TIMEOUT_MS),
  });
  if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
    await sleep(250);
    return callModerate(apiBaseUrl, apiKey, input, env, attempt + 1);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(
      sanitizeError('SculkWard API HTTP ' + res.status + (text ? ': ' + text.slice(0, 180) : ''), env),
    );
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const headerReqId = res.headers.get('x-request-id') || '';
  return { verdict: data, requestId: String(data?.request_id || headerReqId || '') };
}

function getCacheKey(chatId, userId) {
  return String(chatId) + ':' + String(userId);
}

async function isChatAdmin(token, chatId, userId, env) {
  if (!userId) return false;
  const key = getCacheKey(chatId, userId);
  const cached = lruGet(adminCache, key);
  if (cached !== undefined) return cached;
  try {
    const member = await telegramCall(
      token,
      'getChatMember',
      { chat_id: chatId, user_id: userId },
      env,
    );
    const isAdmin = member?.status === 'creator' || member?.status === 'administrator';
    lruSet(adminCache, key, isAdmin, ADMIN_CACHE_TTL_MS, ADMIN_CACHE_MAX_SIZE);
    return isAdmin;
  } catch (err) {
    console.error('getChatMember failed:', sanitizeError(err, env));
    return false;
  }
}

function appendUniqueExtra(base, extras, seen, raw) {
  if (typeof raw !== 'string') return;
  const value = raw.trim();
  if (!value || base.includes(value) || seen.has(value)) return;
  seen.add(value);
  extras.push(value);
}

function extractModeratedText(msg, cfg) {
  let base = '';
  let entities = [];
  if (typeof msg?.text === 'string') {
    base = msg.text;
    if (Array.isArray(msg.entities)) entities = msg.entities;
  } else if (cfg.moderateCaptions && typeof msg?.caption === 'string') {
    base = msg.caption;
    if (Array.isArray(msg.caption_entities)) entities = msg.caption_entities;
  }

  const extras = [];
  const seen = new Set();
  for (const entity of entities) {
    if (entity?.type === 'text_link') {
      appendUniqueExtra(base, extras, seen, entity.url);
    }
  }
  appendUniqueExtra(base, extras, seen, msg?.link_preview_options?.url);
  appendUniqueExtra(base, extras, seen, msg?.quote?.text);
  if (msg?.poll && typeof msg.poll === 'object') {
    appendUniqueExtra(base, extras, seen, msg.poll.question);
    if (Array.isArray(msg.poll.options)) {
      for (const option of msg.poll.options) {
        appendUniqueExtra(base, extras, seen, option?.text);
      }
    }
  }

  if (!base && extras.length === 0) return '';
  const combined = base
    ? extras.length > 0
      ? base + '\n' + extras.join(' ')
      : base
    : extras.join('\n');
  return combined.trim().slice(0, MAX_INPUT_CHARS);
}

function evaluateVerdict(verdict, cfg) {
  const labels = CATEGORY_LABELS[cfg.lang] || CATEGORY_LABELS.ru;
  const categories = verdict?.categories && typeof verdict.categories === 'object' ? verdict.categories : {};
  const scores =
    verdict?.category_scores && typeof verdict.category_scores === 'object' ? verdict.category_scores : {};
  const adScoreRaw = Number(verdict?.ad?.score ?? 0);
  const adScore = Number.isFinite(adScoreRaw) ? adScoreRaw : 0;

  const anyServerCategoryFlag = CATEGORY_KEYS.some((key) => categories[key] === true);
  const triggeredCategories = [];
  let harmTriggered = false;

  if (cfg.checkHarm) {
    for (const key of CATEGORY_KEYS) {
      const score = Number(scores[key] ?? 0);
      const flaggedByServer = cfg.useServerFlags && categories[key] === true;
      const flaggedByThreshold = Number.isFinite(score) && score >= cfg.harmThreshold;
      if (flaggedByServer || flaggedByThreshold) {
        harmTriggered = true;
        triggeredCategories.push({
          key,
          label: labels[key] || key,
          score: Number.isFinite(score) ? score : 0,
        });
      }
    }
  }

  let adTriggered = false;
  if (cfg.checkAds) {
    const adByScore = adScore >= cfg.adThreshold;
    const adByFlag = cfg.useServerFlags && verdict?.flagged === true && !anyServerCategoryFlag;
    if (adByScore || adByFlag) {
      adTriggered = true;
    }
  }

  const triggered = harmTriggered || adTriggered;
  const reasons = triggeredCategories.map((item) => item.label);
  if (adTriggered) reasons.push(labels.ad);

  return {
    triggered,
    harmTriggered,
    adTriggered,
    adScore,
    triggeredCategories,
    reasons,
  };
}

function formatUserDisplay(msg, lang) {
  if (msg?.sender_chat && (!msg.from || msg.from.id === CHANNEL_BOT_USER_ID)) {
    const title = String(msg.sender_chat.title || msg.sender_chat.username || msg.sender_chat.id || '');
    const label = msg.sender_chat.username ? title + ' (@' + msg.sender_chat.username + ')' : title;
    const safeTitle = escapeHtml(title || (lang === 'en' ? 'Channel' : 'Канал'));
    return {
      mentionHtml: safeTitle,
      plainLabel: label || (lang === 'en' ? 'Channel' : 'Канал'),
    };
  }
  if (msg?.from) {
    const full = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ').trim();
    const label = full || (msg.from.username ? '@' + msg.from.username : 'id ' + msg.from.id);
    const safeLabel = escapeHtml(label);
    return {
      mentionHtml: msg.from.id ? '<a href="tg://user?id=' + escapeHtml(msg.from.id) + '">' + safeLabel + '</a>' : safeLabel,
      plainLabel: msg.from.username ? label + ' (@' + msg.from.username + ')' : label,
    };
  }
  const fallback = lang === 'en' ? 'Member' : 'Участник';
  return { mentionHtml: fallback, plainLabel: fallback };
}

function formatDuration(seconds, lang) {
  if (seconds === 0) return lang === 'en' ? 'permanently' : 'навсегда';
  if (seconds % 86400 === 0) {
    const d = seconds / 86400;
    return lang === 'en' ? d + ' d.' : d + ' дн.';
  }
  if (seconds % 3600 === 0) {
    const h = seconds / 3600;
    return lang === 'en' ? h + ' h.' : h + ' ч.';
  }
  const m = Math.max(1, Math.round(seconds / 60));
  return lang === 'en' ? m + ' min.' : m + ' мин.';
}

function buildThreadTarget(msg) {
  if (msg?.is_topic_message && msg?.message_thread_id) {
    return { message_thread_id: msg.message_thread_id };
  }
  if (!msg?.is_topic_message && (msg?.message_thread_id || msg?.reply_to_message?.is_automatic_forward)) {
    const targetId = msg.message_thread_id || msg.reply_to_message?.message_id;
    if (targetId) {
      return {
        reply_parameters: {
          message_id: targetId,
          allow_sending_without_reply: true,
        },
      };
    }
  }
  return {};
}

function buildCommandReplyParams(msg) {
  const params = {};
  if (msg?.message_id) {
    params.reply_parameters = {
      message_id: msg.message_id,
      allow_sending_without_reply: true,
    };
  }
  if (msg?.is_topic_message && msg?.message_thread_id) {
    params.message_thread_id = msg.message_thread_id;
  }
  return params;
}

async function sendChatMessage(token, chatId, payload, threadTarget, env) {
  const hasThread = threadTarget && Object.keys(threadTarget).length > 0;
  try {
    return await telegramCall(
      token,
      'sendMessage',
      { chat_id: chatId, ...(hasThread ? threadTarget : {}), ...payload },
      env,
    );
  } catch (err) {
    const isThreadError =
      hasThread &&
      (err?.status === 400 || /thread|topic|reply|not found/i.test(String(err?.message || '')));
    if (isThreadError) {
      return telegramCall(token, 'sendMessage', { chat_id: chatId, ...payload }, env);
    }
    throw err;
  }
}

async function sendAdminLog(token, cfg, msg, evaluation, text, requestId, actionTaken, env) {
  if (!cfg.adminLogChatId) return;
  const user = formatUserDisplay(msg, cfg.lang);
  const chatTitle = msg?.chat?.title || String(msg?.chat?.id || '');
  const excerptRaw = text.length > MAX_EXCERPT_CHARS ? text.slice(0, MAX_EXCERPT_CHARS) + '…' : text;
  const reasonText = evaluation.reasons.join(', ') || '—';
  const adPct = Math.round(evaluation.adScore * 100);
  const isEn = cfg.lang === 'en';
  const lines = [
    '<b>SculkWard · ' + escapeHtml(actionTaken) + '</b>',
    (isEn ? 'Chat: ' : 'Чат: ') + escapeHtml(chatTitle) + ' (<code>' + escapeHtml(msg?.chat?.id) + '</code>)',
    (isEn ? 'User: ' : 'Автор: ') + escapeHtml(user.plainLabel),
    (isEn ? 'Reasons: ' : 'Причины: ') + escapeHtml(reasonText) + ' (ad: ' + adPct + '%)',
    (isEn ? 'Text: ' : 'Текст: ') + '<blockquote>' + escapeHtml(excerptRaw) + '</blockquote>',
  ];
  if (requestId) {
    lines.push('Request ID: <code>' + escapeHtml(requestId) + '</code>');
  }
  try {
    await telegramCall(
      token,
      'sendMessage',
      {
        chat_id: cfg.adminLogChatId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      },
      env,
    );
  } catch (err) {
    console.error('sendAdminLog failed:', sanitizeError(err, env));
  }
}

function scheduleAutoDelete(ctx, token, chatId, messageId, seconds, env) {
  if (!seconds || seconds <= 0 || !messageId) return;
  runInBackground(
    ctx,
    sleep(seconds * 1000).then(() =>
      telegramCall(token, 'deleteMessage', { chat_id: chatId, message_id: messageId }, env),
    ),
  );
}

async function applyModerationAction(
  ctx,
  token,
  cfg,
  msg,
  evaluation,
  text,
  requestId,
  isForeignChannelSender,
  env,
) {
  const chatId = msg.chat.id;
  const messageId = msg.message_id;
  const isEn = cfg.lang === 'en';
  const user = formatUserDisplay(msg, cfg.lang);
  const reasonsHtml = escapeHtml(evaluation.reasons.join(', '));
  const threadTarget = buildThreadTarget(msg);
  let actionTaken = cfg.action;
  let muted = false;
  let channelBanned = false;

  const phase1 = [];
  if (cfg.action === 'delete' || cfg.action === 'delete_warn' || cfg.action === 'delete_mute') {
    phase1.push(
      telegramCall(token, 'deleteMessage', { chat_id: chatId, message_id: messageId }, env).catch(
        (err) => {
          console.error('deleteMessage failed:', sanitizeError(err, env));
        },
      ),
    );
  }

  if (cfg.action === 'delete_mute') {
    if (isForeignChannelSender && msg.sender_chat?.id !== undefined) {
      phase1.push(
        telegramCall(
          token,
          'banChatSenderChat',
          { chat_id: chatId, sender_chat_id: msg.sender_chat.id },
          env,
        )
          .then(() => {
            channelBanned = true;
          })
          .catch((err) => {
            console.error('banChatSenderChat failed:', sanitizeError(err, env));
          }),
      );
    } else if (msg.from?.id) {
      const payload = {
        chat_id: chatId,
        user_id: msg.from.id,
        permissions: { can_send_messages: false },
      };
      if (cfg.muteDurationSec > 0) {
        payload.until_date = Math.floor(Date.now() / 1000) + cfg.muteDurationSec;
      }
      phase1.push(
        telegramCall(token, 'restrictChatMember', payload, env)
          .then(() => {
            muted = true;
          })
          .catch((err) => {
            console.error('restrictChatMember failed:', sanitizeError(err, env));
          }),
      );
    }
  }

  if (phase1.length > 0) {
    await Promise.all(phase1);
  }

  let noticeText = null;
  if (cfg.action === 'delete_warn') {
    noticeText = isEn
      ? user.mentionHtml + ', your message was removed (' + reasonsHtml + ').'
      : user.mentionHtml + ', сообщение удалено (' + reasonsHtml + ').';
    actionTaken = isEn ? 'deleted + warned' : 'удалено + предупреждение';
  } else if (cfg.action === 'delete_mute') {
    const dur = formatDuration(cfg.muteDurationSec, cfg.lang);
    if (channelBanned) {
      noticeText = isEn
        ? user.mentionHtml + ' banned from posting — ' + reasonsHtml + '.'
        : 'Канал ' + user.mentionHtml + ' заблокирован — ' + reasonsHtml + '.';
      actionTaken = isEn ? 'deleted + channel banned' : 'удалено + канал заблокирован';
    } else if (muted) {
      noticeText = isEn
        ? user.mentionHtml + ' muted (' + dur + ') — ' + reasonsHtml + '.'
        : user.mentionHtml + ' ограничен в отправке сообщений (' + dur + ') — ' + reasonsHtml + '.';
      actionTaken = isEn ? 'deleted + muted (' + dur + ')' : 'удалено + мут (' + dur + ')';
    } else {
      noticeText = isEn
        ? user.mentionHtml + ', your message was removed (' + reasonsHtml + ').'
        : user.mentionHtml + ', сообщение удалено (' + reasonsHtml + ').';
      actionTaken = isEn ? 'deleted (mute unavailable)' : 'удалено (мут недоступен)';
    }
  } else if (cfg.action === 'delete') {
    actionTaken = isEn ? 'deleted' : 'удалено';
  } else {
    actionTaken = isEn ? 'logged only' : 'только лог';
  }

  const phase2 = [];
  if (noticeText) {
    phase2.push(
      sendChatMessage(
        token,
        chatId,
        {
          text: noticeText,
          parse_mode: 'HTML',
          disable_notification: true,
        },
        threadTarget,
        env,
      )
        .then((sent) => {
          scheduleAutoDelete(ctx, token, chatId, sent?.message_id, cfg.warnAutoDeleteSec, env);
        })
        .catch((err) => {
          console.error('sendMessage notice failed:', sanitizeError(err, env));
        }),
    );
  }
  if (cfg.adminLogChatId) {
    phase2.push(sendAdminLog(token, cfg, msg, evaluation, text, requestId, actionTaken, env));
  }
  if (phase2.length > 0) {
    await Promise.all(phase2);
  }
}

function parseCommand(text) {
  if (typeof text !== 'string' || !text.startsWith('/')) return null;
  const trimmed = text.trim();
  const spaceIdx = trimmed.search(/\s/);
  const head = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
  const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
  const atIdx = head.indexOf('@');
  const cmd = (atIdx === -1 ? head : head.slice(0, atIdx)).toLowerCase();
  const targetBot = atIdx === -1 ? '' : head.slice(atIdx + 1).toLowerCase();
  return { cmd, targetBot, args };
}

function buildCommandsList(lang) {
  if (lang === 'en') {
    return [
      { command: 'sw_status', description: 'Check API status and bot permissions' },
      { command: 'sw_test', description: 'Test text moderation without deleting' },
      { command: 'sw_id', description: 'Show current chat ID' },
      { command: 'sw_help', description: 'Show available commands' },
    ];
  }
  return [
    { command: 'sw_status', description: 'Проверить статус API и права бота' },
    { command: 'sw_test', description: 'Проверить текст без удаления' },
    { command: 'sw_id', description: 'Показать ID текущего чата' },
    { command: 'sw_help', description: 'Список команд бота' },
  ];
}

function buildAddToGroupUrl(username) {
  return (
    'https://t.me/' +
    encodeURIComponent(username) +
    '?startgroup=true&admin=delete_messages+restrict_members'
  );
}

async function handleCommand(env, cfg, msg, parsed) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const apiKey = env.SCULKWARD_API_KEY;
  const chatId = msg.chat.id;
  const isPrivate = msg.chat.type === 'private';
  const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  const isEn = cfg.lang === 'en';
  const { cmd, args } = parsed;
  const replyParams = buildCommandReplyParams(msg);

  if (!isPrivate && !isGroup) return;

  if (cmd === '/start' && isPrivate) {
    let replyMarkup;
    try {
      const me = await getBotMe(token, env);
      if (me?.username) {
        replyMarkup = {
          inline_keyboard: [
            [
              {
                text: isEn ? 'Add bot to a group' : 'Добавить бота в группу',
                url: buildAddToGroupUrl(me.username),
              },
            ],
          ],
        };
      }
    } catch (err) {
      console.error('getMe in /start failed:', sanitizeError(err, env));
    }
    const text = isEn
      ? [
          '<b>SculkWard Moderation Bot</b>',
          'Add this bot to a group or channel discussion chat and grant <b>Delete messages</b> (and <b>Restrict members</b> if mute mode is enabled).',
          '',
          'Commands:',
          '/sw_status — API & permission check',
          '/sw_test &lt;text&gt; — test a message',
          '/sw_id — show chat ID for ADMIN_LOG_CHAT_ID',
          '/sw_help — help',
        ].join('\n')
      : [
          '<b>Бот модерации SculkWard</b>',
          'Добавьте бота в группу или чат комментариев канала и выдайте право <b>Удаление сообщений</b> (и <b>Блокировка участников</b> для режима мута).',
          '',
          'Команды:',
          '/sw_status — проверка API и прав бота',
          '/sw_test &lt;текст&gt; — тест проверки сообщения',
          '/sw_id — показать ID чата для ADMIN_LOG_CHAT_ID',
          '/sw_help — справка',
        ].join('\n');
    await telegramCall(
      token,
      'sendMessage',
      { chat_id: chatId, text, parse_mode: 'HTML', reply_markup: replyMarkup },
      env,
    );
    return;
  }

  if (cmd === '/sw_help') {
    const text = isEn
      ? [
          '<b>SculkWard commands</b>',
          '/sw_status — check SculkWard API and bot permissions',
          '/sw_test &lt;text&gt; — test moderation verdict without actions',
          '/sw_id — show current chat ID',
          '/sw_help — show this message',
        ].join('\n')
      : [
          '<b>Команды SculkWard</b>',
          '/sw_status — проверка API SculkWard и прав бота',
          '/sw_test &lt;текст&gt; — проверить текст без удаления',
          '/sw_id — показать ID текущего чата',
          '/sw_help — показать эту справку',
        ].join('\n');
    await sendChatMessage(token, chatId, { text, parse_mode: 'HTML' }, replyParams, env);
    return;
  }

  if (cmd === '/sw_id') {
    await sendChatMessage(
      token,
      chatId,
      {
        text: (isEn ? 'Chat ID: ' : 'ID чата: ') + '<code>' + escapeHtml(chatId) + '</code>',
        parse_mode: 'HTML',
      },
      replyParams,
      env,
    );
    return;
  }

  if (cmd === '/sw_status') {
    const [apiHealth, me] = await Promise.all([
      checkSculkwardHealth(cfg.apiBaseUrl, env),
      isGroup ? getBotMe(token, env).catch(() => null) : Promise.resolve(null),
    ]);
    const lines = [
      '<b>SculkWard Bot v' + WORKER_VERSION + '</b>',
      (isEn ? 'Mode: ' : 'Режим: ') + escapeHtml((ACTION_LABELS[cfg.lang] || ACTION_LABELS.ru)[cfg.action]),
      'API: ' + (apiHealth.ok ? 'OK' : 'ERROR (' + apiHealth.status + ')'),
      'SCULKWARD_API_KEY: ' + (apiKey ? (isEn ? 'configured' : 'задан') : isEn ? 'missing' : 'не задан'),
    ];
    if (isGroup && me?.id) {
      try {
        const member = await telegramCall(
          token,
          'getChatMember',
          { chat_id: chatId, user_id: me.id },
          env,
        );
        const isAdm = member?.status === 'administrator' || member?.status === 'creator';
        const canDel = Boolean(member?.can_delete_messages);
        const canRestrict = Boolean(member?.can_restrict_members);
        lines.push(
          (isEn ? 'Admin: ' : 'Админ: ') + (isAdm ? 'OK' : 'NO'),
          'can_delete_messages: ' + (canDel ? 'OK' : 'NO'),
          'can_restrict_members: ' + (canRestrict ? 'OK' : 'NO'),
        );
      } catch (err) {
        console.error('status permission check failed:', sanitizeError(err, env));
        lines.push(isEn ? 'Permissions: unavailable' : 'Права: не удалось проверить');
      }
    }
    await sendChatMessage(token, chatId, { text: lines.join('\n'), parse_mode: 'HTML' }, replyParams, env);
    return;
  }

  if (cmd === '/sw_test') {
    if (!apiKey) {
      await sendChatMessage(
        token,
        chatId,
        {
          text: isEn ? 'SCULKWARD_API_KEY secret is not configured.' : 'Секрет SCULKWARD_API_KEY не задан.',
        },
        replyParams,
        env,
      );
      return;
    }
    if (!args) {
      await sendChatMessage(
        token,
        chatId,
        {
          text: isEn ? 'Usage: /sw_test text to check' : 'Использование: /sw_test текст для проверки',
        },
        replyParams,
        env,
      );
      return;
    }
    try {
      const { verdict } = await callModerate(cfg.apiBaseUrl, apiKey, args.slice(0, MAX_INPUT_CHARS), env);
      const evalRes = evaluateVerdict(verdict, cfg);
      const adPct = Math.round(evalRes.adScore * 100);
      const actionLabel = (ACTION_LABELS[cfg.lang] || ACTION_LABELS.ru)[cfg.action];
      const lines = [
        'flagged: <code>' + Boolean(verdict?.flagged) + '</code>',
        'ad.score: <code>' + evalRes.adScore.toFixed(2) + '</code> (' + adPct + '%)',
        (isEn ? 'Triggered: ' : 'Срабатывание: ') +
          (evalRes.triggered ? '<b>' + escapeHtml(evalRes.reasons.join(', ')) + '</b>' : isEn ? 'no' : 'нет'),
        (isEn ? 'Action: ' : 'Действие: ') + (evalRes.triggered ? escapeHtml(actionLabel) : isEn ? 'allow' : 'пропустить'),
      ];
      await sendChatMessage(token, chatId, { text: lines.join('\n'), parse_mode: 'HTML' }, replyParams, env);
    } catch (err) {
      console.error('/sw_test failed:', sanitizeError(err, env));
      await sendChatMessage(
        token,
        chatId,
        {
          text: (isEn ? 'Check failed: ' : 'Ошибка проверки: ') + sanitizeError(err, env).slice(0, 200),
        },
        replyParams,
        env,
      );
    }
  }
}

async function handleMessage(env, ctx, cfg, msg, isEdited) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const apiKey = env.SCULKWARD_API_KEY;
  if (!msg || !msg.chat) return;

  const isPrivate = msg.chat.type === 'private';
  const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  if (!isPrivate && !isGroup) return;

  if (isGroup && cfg.allowedChatIds && !cfg.allowedChatIds.has(String(msg.chat.id))) {
    return;
  }

  const isAnonGroupAdmin =
    isGroup &&
    (msg.sender_chat?.id === msg.chat.id || msg.from?.id === GROUP_ANON_BOT_USER_ID);

  const parsedCommand = parseCommand(msg.text);
  if (parsedCommand) {
    if (isPrivate && KNOWN_PRIVATE_COMMANDS.has(parsedCommand.cmd)) {
      try {
        await handleCommand(env, cfg, msg, parsedCommand);
      } catch (err) {
        console.error('command handler failed:', sanitizeError(err, env));
      }
      return;
    }
    if (isGroup && KNOWN_GROUP_COMMANDS.has(parsedCommand.cmd)) {
      let targetMatches = true;
      if (parsedCommand.targetBot) {
        try {
          const me = await getBotMe(token, env);
          targetMatches = Boolean(me?.username) && parsedCommand.targetBot === me.username.toLowerCase();
        } catch (err) {
          console.error('getMe for command target failed:', sanitizeError(err, env));
          targetMatches = false;
        }
      }
      if (targetMatches) {
        const isAdmin =
          isAnonGroupAdmin || (msg.from?.id ? await isChatAdmin(token, msg.chat.id, msg.from.id, env) : false);
        if (isAdmin) {
          try {
            await handleCommand(env, cfg, msg, parsedCommand);
          } catch (err) {
            console.error('command handler failed:', sanitizeError(err, env));
          }
          return;
        }
      }
    }
  }

  if (!isGroup) return;
  if (msg.is_automatic_forward === true) return;
  if (isAnonGroupAdmin) return;
  if (!cfg.moderateChannelComments && msg.reply_to_message?.is_automatic_forward === true) return;

  const text = extractModeratedText(msg, cfg);
  if (!text || BARE_COMMAND_RE.test(text) || text.length < cfg.minTextLength) return;

  const textHash = await sha256Hex(text);
  const editKey = String(msg.chat.id) + ':' + String(msg.message_id);
  if (isEdited && lruGet(editedTextCache, editKey) === textHash) {
    return;
  }
  lruSet(editedTextCache, editKey, textHash, EDITED_CACHE_TTL_MS, EDITED_CACHE_MAX_SIZE);

  const hasSenderChat = Boolean(msg.sender_chat && msg.sender_chat.id !== undefined);
  const needsLinkedCheck =
    hasSenderChat ||
    (!cfg.moderateChannelComments && !msg.is_topic_message && Boolean(msg.message_thread_id));
  const linkedChannelId = needsLinkedCheck ? await getLinkedChannelId(token, msg.chat.id, env) : null;

  if (!cfg.moderateChannelComments && !msg.is_topic_message && msg.message_thread_id && linkedChannelId !== null) {
    return;
  }

  let isForeignChannelSender = false;
  if (hasSenderChat) {
    if (linkedChannelId !== null && msg.sender_chat.id === linkedChannelId) {
      return;
    }
    isForeignChannelSender = true;
  }

  if (!isForeignChannelSender && msg.from?.is_bot === true) return;

  if (!isForeignChannelSender && cfg.ignoreAdmins && msg.from?.id) {
    const admin = await isChatAdmin(token, msg.chat.id, msg.from.id, env);
    if (admin) return;
  }

  if (!apiKey) {
    console.error('SCULKWARD_API_KEY is not configured; skipping moderation (fail-open)');
    return;
  }

  const verdictKey = cfg.apiBaseUrl + ':' + textHash;
  let outcome = lruGet(verdictCache, verdictKey);
  if (!outcome) {
    try {
      outcome = await callModerate(cfg.apiBaseUrl, apiKey, text, env);
      lruSet(verdictCache, verdictKey, outcome, VERDICT_CACHE_TTL_MS, VERDICT_CACHE_MAX_SIZE);
    } catch (err) {
      console.error('SculkWard moderation failed (fail-open):', sanitizeError(err, env));
      return;
    }
  }

  const evaluation = evaluateVerdict(outcome.verdict, cfg);
  if (!evaluation.triggered) return;

  await applyModerationAction(
    ctx,
    token,
    cfg,
    msg,
    evaluation,
    text,
    outcome.requestId,
    isForeignChannelSender,
    env,
  );
}

function renderSetupPage(env, cfg, notice) {
  const isEn = cfg.lang === 'en';
  const hasToken = Boolean(env?.TELEGRAM_BOT_TOKEN);
  const hasApiKey = Boolean(env?.SCULKWARD_API_KEY);
  const actionLabel = (ACTION_LABELS[cfg.lang] || ACTION_LABELS.ru)[cfg.action];
  const title = isEn ? 'SculkWard Telegram Bot — Setup' : 'SculkWard Telegram Bot — Настройка';
  const subtitle = isEn
    ? 'Connect your Telegram webhook and bot commands in one click.'
    : 'Подключите вебхук Telegram и команды бота в один клик.';

  const noticeBlock = notice
    ? '<div class="notice ' +
      (notice.ok ? 'ok' : 'err') +
      '">' +
      notice.html +
      '</div>'
    : '';

  const okWord = isEn ? 'Configured' : 'Задан';
  const missWord = isEn ? 'Missing' : 'Не задан';

  return (
    '<!doctype html><html lang="' +
    cfg.lang +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' +
    escapeHtml(title) +
    '</title><style>' +
    ':root{color-scheme:light dark;--bg:#fffaf5;--card:#ffffff;--ink:#261b32;--muted:#665a6d;--line:#e3d6ce;--accent:#523586;--ok:#255c3d;--ok-bg:#e7f5ec;--err:#8f252c;--err-bg:#fbecec;}' +
    '@media(prefers-color-scheme:dark){:root{--bg:#21182a;--card:#2e2339;--ink:#f9f0f5;--muted:#c7b8ce;--line:#4d3c59;--accent:#e0ceff;--ok:#a2cfac;--ok-bg:#213a2c;--err:#ff9ea6;--err-bg:#47242a;}}' +
    '*{box-sizing:border-box}body{margin:0;padding:24px 16px;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.5}' +
    'main{max-width:560px;margin:24px auto;padding:28px;background:var(--card);border:1px solid var(--line);border-radius:12px}' +
    'h1{margin:0 0 8px;font-size:1.5rem;letter-spacing:-0.02em}p{margin:0 0 18px;color:var(--muted)}' +
    '.grid{display:grid;gap:8px;padding:14px;margin-bottom:18px;border:1px solid var(--line);border-radius:8px;font-size:.9rem}' +
    '.row{display:flex;justify-content:space-between;gap:12px}.row strong{font-family:ui-monospace,monospace;font-size:.84rem}' +
    '.badge-ok{color:var(--ok);font-weight:600}.badge-miss{color:var(--err);font-weight:600}' +
    'label{display:block;margin-bottom:6px;font-weight:600;font-size:.9rem}' +
    'input[type=password]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:inherit}' +
    '.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}' +
    'button,.btn{display:inline-flex;align-items:center;justify-content:center;padding:11px 16px;border-radius:8px;border:1px solid transparent;font:600 .9rem/1.2 system-ui,sans-serif;cursor:pointer;text-decoration:none}' +
    '.primary{background:var(--accent);color:var(--bg)}.secondary{background:transparent;color:var(--ink);border-color:var(--line)}' +
    '.notice{margin-bottom:18px;padding:12px 14px;border-radius:8px;font-size:.92rem}.notice.ok{background:var(--ok-bg);color:var(--ok)}.notice.err{background:var(--err-bg);color:var(--err)}' +
    '.notice .btn{margin-top:10px;background:var(--accent);color:var(--bg)}' +
    'small{display:block;margin-top:14px;color:var(--muted);font-size:.8rem}' +
    '</style></head><body><main>' +
    '<h1>' +
    escapeHtml(title) +
    '</h1><p>' +
    escapeHtml(subtitle) +
    '</p>' +
    noticeBlock +
    '<div class="grid">' +
    '<div class="row"><strong>TELEGRAM_BOT_TOKEN</strong><span class="' +
    (hasToken ? 'badge-ok' : 'badge-miss') +
    '">' +
    (hasToken ? okWord : missWord) +
    '</span></div>' +
    '<div class="row"><strong>SCULKWARD_API_KEY</strong><span class="' +
    (hasApiKey ? 'badge-ok' : 'badge-miss') +
    '">' +
    (hasApiKey ? okWord : missWord) +
    '</span></div>' +
    '<div class="row"><span>' +
    (isEn ? 'Action' : 'Режим') +
    '</span><span>' +
    escapeHtml(actionLabel) +
    '</span></div>' +
    '<div class="row"><span>' +
    (isEn ? 'Harm / Ad thresholds' : 'Пороги (угрозы / реклама)') +
    '</span><span>' +
    cfg.harmThreshold.toFixed(2) +
    ' / ' +
    cfg.adThreshold.toFixed(2) +
    '</span></div>' +
    '<div class="row"><span>' +
    (isEn ? 'Version' : 'Версия') +
    '</span><span>v' +
    WORKER_VERSION +
    '</span></div>' +
    '</div>' +
    '<form method="POST" action="/setup">' +
    '<label for="token">' +
    (isEn ? 'Confirm TELEGRAM_BOT_TOKEN' : 'Подтвердите TELEGRAM_BOT_TOKEN') +
    '</label>' +
    '<input id="token" name="token" type="password" required autocomplete="off" placeholder="123456789:AA...">' +
    '<div class="actions">' +
    '<button class="primary" type="submit" name="action" value="connect">' +
    (isEn ? 'Connect webhook & commands' : 'Подключить вебхук и команды') +
    '</button>' +
    '<button class="secondary" type="submit" name="action" value="disconnect">' +
    (isEn ? 'Disconnect webhook' : 'Отключить вебхук') +
    '</button>' +
    '</div></form>' +
    '<small>' +
    (isEn
      ? 'The token is verified against your environment secret in constant time and is never stored by this page.'
      : 'Токен сверяется с секретом окружения в постоянное время и нигде не сохраняется.') +
    '</small>' +
    '</main></body></html>'
  );
}

async function parseSetupBody(request) {
  const read = await readBoundedBytes(request, MAX_SETUP_BODY_BYTES);
  if (!read.ok) {
    return { tooLarge: true, token: '', action: '' };
  }
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('application/json')) {
    let body = {};
    try {
      body = JSON.parse(textDecoder.decode(read.bytes));
    } catch {
      body = {};
    }
    return {
      tooLarge: false,
      token: typeof body?.token === 'string' ? body.token.trim() : '',
      action: typeof body?.action === 'string' ? body.action.trim() : 'connect',
    };
  }
  if (ct.includes('multipart/form-data')) {
    const form = await new Response(read.bytes, { headers: { 'content-type': ct } }).formData();
    return {
      tooLarge: false,
      token: String(form.get('token') || '').trim(),
      action: String(form.get('action') || 'connect').trim(),
    };
  }
  const params = new URLSearchParams(textDecoder.decode(read.bytes));
  return {
    tooLarge: false,
    token: String(params.get('token') || '').trim(),
    action: String(params.get('action') || 'connect').trim(),
  };
}

async function handleSetup(request, env, cfg) {
  const wantsJson = (request.headers.get('accept') || '').includes('application/json');
  const isEn = cfg.lang === 'en';
  const expectedToken = typeof env?.TELEGRAM_BOT_TOKEN === 'string' ? env.TELEGRAM_BOT_TOKEN.trim() : '';

  if (!expectedToken) {
    const msg = isEn
      ? 'TELEGRAM_BOT_TOKEN secret is not configured in environment variables.'
      : 'Секрет TELEGRAM_BOT_TOKEN не добавлен в настройках переменных окружения.';
    return wantsJson
      ? jsonResponse({ ok: false, error: msg }, 500)
      : htmlResponse(renderSetupPage(env, cfg, { ok: false, html: escapeHtml(msg) }), 500);
  }

  const { tooLarge, token, action } = await parseSetupBody(request);
  if (tooLarge) {
    const msg = isEn ? 'Request payload is too large.' : 'Слишком большой размер запроса.';
    return wantsJson
      ? jsonResponse({ ok: false, error: msg }, 413)
      : htmlResponse(renderSetupPage(env, cfg, { ok: false, html: escapeHtml(msg) }), 413);
  }

  const authorized = token.length > 0 && (await timingSafeEqual(token, expectedToken));
  if (!authorized) {
    const msg = isEn ? 'Token does not match TELEGRAM_BOT_TOKEN secret.' : 'Токен не совпадает с секретом TELEGRAM_BOT_TOKEN.';
    return wantsJson
      ? jsonResponse({ ok: false, error: msg }, 403)
      : htmlResponse(renderSetupPage(env, cfg, { ok: false, html: escapeHtml(msg) }), 403);
  }

  if (action === 'disconnect') {
    try {
      await telegramCall(expectedToken, 'deleteWebhook', {}, env);
      const msg = isEn ? 'Webhook disconnected.' : 'Вебхук отключён.';
      return wantsJson
        ? jsonResponse({ ok: true, disconnected: true })
        : htmlResponse(renderSetupPage(env, cfg, { ok: true, html: escapeHtml(msg) }), 200);
    } catch (err) {
      const msg = sanitizeError(err, env);
      return wantsJson
        ? jsonResponse({ ok: false, error: msg }, 502)
        : htmlResponse(renderSetupPage(env, cfg, { ok: false, html: escapeHtml(msg) }), 502);
    }
  }

  try {
    const url = new URL(request.url);
    const webhookUrl = url.origin + '/webhook';
    const secretToken = await resolveWebhookSecret(env);
    const [me, apiHealth] = await Promise.all([
      getBotMe(expectedToken, env),
      checkSculkwardHealth(cfg.apiBaseUrl, env),
    ]);
    await Promise.all([
      telegramCall(
        expectedToken,
        'setWebhook',
        {
          url: webhookUrl,
          secret_token: secretToken,
          allowed_updates: ['message', 'edited_message'],
          drop_pending_updates: true,
        },
        env,
      ),
      telegramCall(
        expectedToken,
        'setMyCommands',
        { commands: buildCommandsList(cfg.lang) },
        env,
      ),
    ]);
    const addUrl = me?.username ? buildAddToGroupUrl(me.username) : '';

    if (wantsJson) {
      return jsonResponse({
        ok: true,
        bot_username: me?.username || null,
        webhook_url: webhookUrl,
        api_health: apiHealth,
        add_to_group_url: addUrl || null,
      });
    }

    const parts = [
      '<strong>' + (isEn ? 'Webhook connected!' : 'Вебхук подключён!') + '</strong>',
      '<br>' + (isEn ? 'Bot: ' : 'Бот: ') + '<code>@' + escapeHtml(me?.username || '') + '</code>',
      '<br>' + (isEn ? 'SculkWard API: ' : 'API SculkWard: ') + (apiHealth.ok ? 'OK' : 'HTTP ' + apiHealth.status),
    ];
    if (addUrl) {
      parts.push(
        '<br><a class="btn" href="' +
          escapeHtml(addUrl) +
          '" target="_blank" rel="noopener noreferrer">' +
          (isEn ? 'Add bot to a group' : 'Добавить бота в группу') +
          '</a>',
      );
    }
    return htmlResponse(renderSetupPage(env, cfg, { ok: true, html: parts.join('') }), 200);
  } catch (err) {
    const msg = sanitizeError(err, env);
    return wantsJson
      ? jsonResponse({ ok: false, error: msg }, 502)
      : htmlResponse(renderSetupPage(env, cfg, { ok: false, html: escapeHtml(msg) }), 502);
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cfg = resolveConfig(env);

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/health') {
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        });
      }
      return jsonResponse({
        ok: true,
        service: 'sculkward-telegram-worker',
        version: WORKER_VERSION,
        configured: {
          telegram: Boolean(env?.TELEGRAM_BOT_TOKEN),
          sculkward: Boolean(env?.SCULKWARD_API_KEY),
        },
        action: cfg.action,
      });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return htmlResponse(renderSetupPage(env, cfg, null), 200);
    }

    if (request.method === 'POST' && url.pathname === '/setup') {
      return handleSetup(request, env, cfg);
    }

    if (request.method === 'POST' && url.pathname === '/webhook') {
      if (!env?.TELEGRAM_BOT_TOKEN) {
        return jsonResponse({ ok: false, error: 'TELEGRAM_BOT_TOKEN is not configured' }, 503);
      }
      const providedSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
      const expectedSecret = await resolveWebhookSecret(env);
      const valid = providedSecret.length > 0 && (await timingSafeEqual(providedSecret, expectedSecret));
      if (!valid) {
        return jsonResponse({ ok: false, error: 'invalid secret token' }, 403);
      }
      const read = await readBoundedBytes(request, MAX_WEBHOOK_BODY_BYTES);
      if (!read.ok) {
        return jsonResponse({ ok: false, error: 'Payload too large' }, 413);
      }
      let update = null;
      try {
        update = JSON.parse(textDecoder.decode(read.bytes));
      } catch {
        return jsonResponse({ ok: true, ignored: true }, 200);
      }
      if (!update || typeof update !== 'object') {
        return jsonResponse({ ok: true, ignored: true }, 200);
      }
      if (markUpdateSeen(update.update_id)) {
        return jsonResponse({ ok: true, deduplicated: true }, 200);
      }
      try {
        if (update.message) {
          await handleMessage(env, ctx, cfg, update.message, false);
        } else if (cfg.moderateEdited && update.edited_message) {
          await handleMessage(env, ctx, cfg, update.edited_message, true);
        }
      } catch (err) {
        console.error('webhook processing error:', sanitizeError(err, env));
      }
      return jsonResponse({ ok: true }, 200);
    }

    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  },
};
