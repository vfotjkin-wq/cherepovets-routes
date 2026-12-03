/**
 * Бесплатный сетевой бэкенд для сайта «Не просто прогулка»
 * Работает на Google Apps Script + Google Таблицы (бесплатно, без VPN, без карты).
 *
 * Инструкция по установке / обновлению:
 * 1. Откройте вашу Google Таблицу → Расширения → Apps Script.
 * 2. Замените весь код этим файлом и сохраните.
 * 3. Если разворачиваете впервые:
 *    «Начать развертывание» → «Новое развертывание» → «Веб-приложение» →
 *    Запуск от имени: «От моего имени», Доступ: «Все».
 *    Если уже разворачивали раньше (чтобы сохранить тот же URL):
 *    «Начать развертывание» → «Управление развертываниями» → значок карандаша →
 *    Версия: «Новая версия» → «Развернуть».
 */

const STATS_SHEET = 'Stats';
const REVIEWS_SHEET = 'Reviews';
const MAX_REVIEWS_RETURNED = 80;

const ALLOWED_ROUTES = {
  '': true,
  razvlekatelniy: true,
  zarechenskiy: true,
  sportivniy: true,
  muzeyniy: true,
  naberezhnaya: true
};

function getOrCreateSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let stats = ss.getSheetByName(STATS_SHEET);
  if (!stats) {
    stats = ss.insertSheet(STATS_SHEET);
    stats.getRange('A1:B2').setValues([
      ['Metric', 'Value'],
      ['visits', 0]
    ]);
  }

  let reviews = ss.getSheetByName(REVIEWS_SHEET);
  if (!reviews) {
    reviews = ss.insertSheet(REVIEWS_SHEET);
    reviews.appendRow(['id', 'author', 'rating', 'text', 'createdAt', 'routeId']);
  } else if (!reviews.getRange('F1').getValue()) {
    // Мягкое обновление существующей таблицы: добавляем заголовок 6-й колонки routeId
    reviews.getRange('F1').setValue('routeId');
  }

  return { stats, reviews };
}

function sanitizeRouteId(raw) {
  const val = String(raw || '').trim();
  return ALLOWED_ROUTES[val] ? val : '';
}

function readState(incrementHit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const { stats, reviews } = getOrCreateSheets();
    let visits = Number(stats.getRange('B2').getValue()) || 0;
    if (incrementHit) {
      visits += 1;
      stats.getRange('B2').setValue(visits);
    }

    const lastRow = reviews.getLastRow();
    const list = [];
    if (lastRow > 1) {
      const startRow = Math.max(2, lastRow - MAX_REVIEWS_RETURNED + 1);
      const values = reviews.getRange(startRow, 1, lastRow - startRow + 1, 6).getValues();
      for (let i = values.length - 1; i >= 0; i--) {
        const row = values[i];
        if (!row[3]) continue;
        list.push({
          id: String(row[0] || ''),
          author: String(row[1] || 'Гость'),
          rating: Math.min(5, Math.max(1, Number(row[2]) || 5)),
          text: String(row[3] || ''),
          createdAt: String(row[4] || ''),
          routeId: sanitizeRouteId(row[5])
        });
      }
    }

    return { ok: true, visits: visits, reviews: list };
  } finally {
    lock.releaseLock();
  }
}

function appendReview(payload) {
  const author = String(payload.author || 'Гость').trim().slice(0, 40) || 'Гость';
  const text = String(payload.text || '').trim().slice(0, 320);
  const rating = Math.min(5, Math.max(1, Math.round(Number(payload.rating) || 5)));
  const routeId = sanitizeRouteId(payload.routeId);

  if (text.length < 2) {
    return { ok: false, error: 'Слишком короткий отзыв' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const { reviews } = getOrCreateSheets();
    const id = 'rev_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    const createdAt = new Date().toISOString();
    reviews.appendRow([id, author, rating, text, createdAt, routeId]);
    return {
      ok: true,
      review: { id: id, author: author, rating: rating, text: text, createdAt: createdAt, routeId: routeId }
    };
  } finally {
    lock.releaseLock();
  }
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || 'init';

    if (action === 'addReview') {
      const added = appendReview(params);
      if (!added.ok) return jsonOut(added);
      const fresh = readState(false);
      return jsonOut({ ok: true, review: added.review, visits: fresh.visits, reviews: fresh.reviews });
    }

    const hit = params.hit === '1';
    return jsonOut(readState(hit));
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);

    if (payload.action === 'addReview') {
      const added = appendReview(payload);
      if (!added.ok) return jsonOut(added);
      const fresh = readState(false);
      return jsonOut({ ok: true, review: added.review, visits: fresh.visits, reviews: fresh.reviews });
    }

    return jsonOut(readState(Boolean(payload.hit)));
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}
