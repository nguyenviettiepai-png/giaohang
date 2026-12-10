// services/firebase.js - Phiên bản 3.1 (Tối ưu AI Gemini 2.5 tốc độ cao & đồng bộ Key)
const LOCAL_PHOTO_CACHE_KEY = 'sgddt_photo_cache_v1';

function cleanDbUrl(url) {
  if (!url) return '';
  const match = url.match(/https:\/\/[a-zA-Z0-9.-]+\.(?:firebasedatabase\.app|firebaseio\.com)/);
  return match ? match[0] : url.trim().replace(/\/+$/, '');
}

export function isCloudSyncEnabled(store) {
  return Boolean(cleanDbUrl(store?.settings?.firebaseDbUrl));
}

function normalizeList(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === 'object') return Object.values(val).filter(Boolean);
  return [];
}

// ==========================================
// QUẢN LÝ KHO ẢNH TÁCH RỜI (/sgddt_photos/{customerId})
// ==========================================
function loadPhotoCacheMap() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_PHOTO_CACHE_KEY) || '{}');
  } catch {
    return {};
  }
}

function savePhotoToLocalCache(customerId, photoDataUrl) {
  if (!customerId) return;
  try {
    const cache = loadPhotoCacheMap();
    if (photoDataUrl) {
      cache[customerId] = photoDataUrl;
    } else {
      delete cache[customerId];
    }
    localStorage.setItem(LOCAL_PHOTO_CACHE_KEY, JSON.stringify(cache));
  } catch (_) {}
}

export function getCachedCustomerPhoto(customerId, fallbackInline = '') {
  if (fallbackInline) return fallbackInline;
  const cache = loadPhotoCacheMap();
  return cache[customerId] || '';
}

export async function saveCustomerPhotoToCloud(store, customerId, photoDataUrl) {
  savePhotoToLocalCache(customerId, photoDataUrl);
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine || !customerId) return false;
  try {
    const res = await fetch(`${baseUrl}/sgddt_photos/${encodeURIComponent(customerId)}.json`, {
      method: photoDataUrl ? 'PUT' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: photoDataUrl ? JSON.stringify({ photo: photoDataUrl, updatedAt: new Date().toISOString() }) : undefined
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchCustomerPhotoFromCloud(store, customerId) {
  const localCached = getCachedCustomerPhoto(customerId);
  if (localCached) return localCached;

  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine || !customerId) return '';
  try {
    const res = await fetch(`${baseUrl}/sgddt_photos/${encodeURIComponent(customerId)}.json`);
    if (!res.ok) return '';
    const data = await res.json();
    const photo = data?.photo || (typeof data === 'string' ? data : '');
    if (photo) savePhotoToLocalCache(customerId, photo);
    return photo;
  } catch {
    return '';
  }
}

// ==========================================
// GHI ĐƠN HÀNG ĐỘC LẬP THEO MÃ ĐƠN (CHỐNG GHI ĐÈ ĐA XE)
// ==========================================
export async function syncSingleOrderToCloud(store, orderObj) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine || !orderObj?.orderId) return false;
  try {
    const res = await fetch(`${baseUrl}/sgddt_live/orders/${encodeURIComponent(orderObj.orderId)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orderObj)
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteSingleOrderFromCloud(store, orderId) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine || !orderId) return false;
  try {
    await fetch(`${baseUrl}/sgddt_live/deletedIds/orders/${encodeURIComponent(orderId)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Date.now())
    });
    const res = await fetch(`${baseUrl}/sgddt_live/orders/${encodeURIComponent(orderId)}.json`, {
      method: 'DELETE'
    });
    return res.ok;
  } catch {
    return false;
  }
}

// ==========================================
// GỘP DỮ LIỆU & ĐỒNG BỘ ĐÁM MÂY
// ==========================================
function mergeDeletedMaps(localDel = {}, remoteDel = {}) {
  const keys = ['customers', 'products', 'users', 'orders', 'trips'];
  const out = {};
  keys.forEach(k => {
    out[k] = { ...(remoteDel[k] || {}), ...(localDel[k] || {}) };
  });
  return out;
}

export function pruneOldSettledTrips(trips = []) {
  const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  return normalizeList(trips).filter(t => {
    if (!t) return false;
    if (t.status !== 'completed') return true;
    const closedTime = Date.parse(t.endAt || t.updatedAt || t.startAt || '') || now;
    return (now - closedTime) <= TWO_DAYS_MS;
  });
}

function mergeByKey(localArr, remoteArr, keyName, deletedMap = {}) {
  const map = new Map();
  normalizeList(localArr).forEach(item => {
    if (item && item[keyName] && !deletedMap[item[keyName]]) {
      map.set(item[keyName], item);
    }
  });
  normalizeList(remoteArr).forEach(item => {
    if (item && item[keyName] && !deletedMap[item[keyName]]) {
      const prev = map.get(item[keyName]);
      if (!prev) {
        map.set(item[keyName], item);
      } else {
        if (keyName === 'tripId' && (prev.status === 'completed' || item.status === 'completed')) {
          const settledOne = prev.status === 'completed' ? prev : item;
          const otherOne = prev.status === 'completed' ? item : prev;
          map.set(settledOne.tripId, {
            ...otherOne,
            ...settledOne,
            status: 'completed',
            settled: true,
            plannedStops: []
          });
          return;
        }
        const prevTime = prev.updatedAt ? Date.parse(prev.updatedAt) : 0;
        const remTime = item.updatedAt ? Date.parse(item.updatedAt) : 0;
        map.set(item[keyName], remTime > prevTime ? { ...prev, ...item } : { ...item, ...prev });
      }
    }
  });
  return Array.from(map.values());
}

export async function pushStateToCloud(store, forceOverwrite = false) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine) return false;
  try {
    const localKeyBeforePull = (store?.settings?.geminiApiKey || '').trim();
    const localBankBeforePull = store?.bankAccount || store?.settings?.bankAccount || null;
    const hasLocalKeyOverride = Boolean(store?._dirtyGeminiKey && localKeyBeforePull);
    const hasLocalBankOverride = Boolean(store?._dirtyBankAccount && localBankBeforePull);

    const remote = forceOverwrite ? null : await pullStateFromCloud(store);
    const mergedDeleted = mergeDeletedMaps(store.deletedIds, remote?.deletedIds);

    const mergedTrips = remote
      ? mergeByKey(store.trips, remote.trips, 'tripId', mergedDeleted.trips)
      : store.trips.filter(t => t && !mergedDeleted.trips[t.tripId]);
    const activeAndRecentTrips = pruneOldSettledTrips(mergedTrips);
    const validTripIds = new Set(activeAndRecentTrips.map(t => t.tripId));

    const rawCustomers = remote
      ? mergeByKey(store.customers, remote.customers, 'customerId', mergedDeleted.customers)
      : store.customers;

    const slimCustomers = [];
    for (const c of rawCustomers) {
      if (c.photo && c.photo.startsWith('data:image')) {
        await saveCustomerPhotoToCloud(store, c.customerId, c.photo);
      }
      const hasPhoto = Boolean(c.hasPhoto || c.photo || getCachedCustomerPhoto(c.customerId));
      const { photo, ...restCustomer } = c;
      slimCustomers.push({ ...restCustomer, hasPhoto });
    }

    const mergedOrdersList = forceOverwrite
      ? store.orders
      : (remote ? mergeByKey(store.orders, remote.orders, 'orderId', mergedDeleted.orders) : store.orders);
    const ordersMap = {};
    mergedOrdersList.forEach(o => {
      if (o && o.orderId && !mergedDeleted.orders[o.orderId]) {
        ordersMap[o.orderId] = o;
      }
    });

    const sharedKey = hasLocalKeyOverride
      ? localKeyBeforePull
      : ((store?.settings?.geminiApiKey || '').trim() || remote?.sharedGeminiKey || '');

    const syncedBank = hasLocalBankOverride
      ? localBankBeforePull
      : (store?.bankAccount || store?.settings?.bankAccount || remote?.bankAccount || null);

    if (store) {
      if (sharedKey && store.settings) store.settings.geminiApiKey = sharedKey;
      if (syncedBank) {
        store.bankAccount = syncedBank;
        store.settings = { ...(store.settings || {}), bankAccount: syncedBank };
      }
    }

    const syncedInactiveAlert = store?.inactiveAlert || store?.settings?.inactiveAlert || remote?.inactiveAlert || null;
    const mergedInactiveReset = { ...(remote?.inactiveResetMap || {}), ...(store?.inactiveResetMap || {}) };

    const payload = {
      bankAccount: syncedBank,
      inactiveAlert: syncedInactiveAlert,
      inactiveResetMap: mergedInactiveReset,
      deletedIds: mergedDeleted,
      sharedGeminiKey: sharedKey,
      users: remote ? mergeByKey(store.users, remote.users, 'userId', mergedDeleted.users) : store.users,
      customers: slimCustomers,
      products: remote ? mergeByKey(store.products, remote.products, 'productId', mergedDeleted.products) : store.products,
      units: store.units,
      customerPrices: store.customerPrices || [],
      vehicles: remote ? mergeByKey(store.vehicles, remote.vehicles, 'vehicleId') : store.vehicles,
      sources: store.sources,
      trips: activeAndRecentTrips,
      orders: forceOverwrite ? (Object.keys(ordersMap).length ? ordersMap : null) : ordersMap,
      resetOrdersAt: store.resetOrdersAt || remote?.resetOrdersAt || null,
      inventoryMovements: (store.inventoryMovements || []).filter(m => !m.tripId || validTripIds.has(m.tripId)),
      driverLocations: { ...(remote?.driverLocations || {}), ...(store.driverLocations || {}) },
      updatedAt: new Date().toISOString()
    };

    const res = await fetch(`${baseUrl}/sgddt_live.json`, {
      method: forceOverwrite ? 'PUT' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (res.ok && store) {
      store._dirtyGeminiKey = false;
      store._dirtyBankAccount = false;
    }
    return res.ok;
  } catch (e) {
    return false;
  }
}

export async function pullStateFromCloud(store) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine) return null;
  try {
    const res = await fetch(`${baseUrl}/sgddt_live.json?t=${Date.now()}`);
    if (!res.ok) return null;
    const remote = await res.json();
    if (!remote || typeof remote !== 'object') return null;

    const currentLocalKey = (store?.settings?.geminiApiKey || '').trim();
    const effectiveKey = store?._dirtyGeminiKey && currentLocalKey
      ? currentLocalKey
      : ((remote.sharedGeminiKey || '').trim() || currentLocalKey);
    if (effectiveKey && store?.settings) {
      store.settings.geminiApiKey = effectiveKey;
    }

    const currentLocalBank = store?.bankAccount || store?.settings?.bankAccount || null;
    const syncedBank = store?._dirtyBankAccount && currentLocalBank
      ? currentLocalBank
      : (remote.bankAccount || currentLocalBank || null);
    if (syncedBank && store) {
      store.bankAccount = syncedBank;
      store.settings = { ...(store.settings || {}), bankAccount: syncedBank };
    }

    const syncedInactiveAlert = remote.inactiveAlert || store?.inactiveAlert || store?.settings?.inactiveAlert || null;
    if (syncedInactiveAlert && store) {
      store.inactiveAlert = syncedInactiveAlert;
      store.settings = { ...(store.settings || {}), inactiveAlert: syncedInactiveAlert };
    }

    const mergedInactiveReset = { ...(store?.inactiveResetMap || {}), ...(remote?.inactiveResetMap || {}) };

    const mergedDeleted = mergeDeletedMaps(store.deletedIds, remote.deletedIds);
    const remoteOrdersRaw = normalizeList(remote.orders);
    const mergedOrders = (remote.orders === undefined || remote.orders === null) && remote.resetOrdersAt
      ? []
      : mergeByKey(store.orders, remoteOrdersRaw, 'orderId', mergedDeleted.orders);

    const mergedTrips = pruneOldSettledTrips(
      mergeByKey(store.trips, remote.trips, 'tripId', mergedDeleted.trips)
    );
    const validTripIds = new Set(mergedTrips.map(t => t.tripId));

    const photoCache = loadPhotoCacheMap();
    const mergedCustomers = mergeByKey(store.customers, remote.customers, 'customerId', mergedDeleted.customers).map(c => {
      if (c.photo && c.photo.startsWith('data:image')) {
        savePhotoToLocalCache(c.customerId, c.photo);
      }
      const cachedImg = photoCache[c.customerId] || c.photo || '';

      return {
        ...c,
        hasPhoto: Boolean(c.hasPhoto || cachedImg),
        photo: cachedImg
      };
    });

    return {
      ...remote,
      sharedGeminiKey: effectiveKey,
      deletedIds: mergedDeleted,
      users: mergeByKey(store.users, remote.users, 'userId', mergedDeleted.users),
      customers: mergedCustomers,
      products: mergeByKey(store.products, remote.products, 'productId', mergedDeleted.products),
      vehicles: mergeByKey(store.vehicles, remote.vehicles, 'vehicleId'),
      trips: mergedTrips,
      orders: mergedOrders,
      inventoryMovements: normalizeList(remote.inventoryMovements).filter(m => !m.tripId || validTripIds.has(m.tripId)),
      customerPrices: normalizeList(remote.customerPrices),
      bankAccount: syncedBank,
      inactiveAlert: syncedInactiveAlert,
      inactiveResetMap: mergedInactiveReset
    };
  } catch (e) {
    return null;
  }
}

export async function pushDriverLocationOnly(store, userId, locationData) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine || !userId) return false;
  try {
    const res = await fetch(`${baseUrl}/sgddt_live/driverLocations/${encodeURIComponent(userId)}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(locationData)
    });
    return res.ok;
  } catch (e) {
    return false;
  }
}

// ==========================================
// AI GEMINI (TỐC ĐỘ CAO + TƯƠNG THÍCH MỌI MODEL MỚI)
// ==========================================
function cleanJsonText(raw) {
  return String(raw || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function parseGeminiKeys(rawKeyInput) {
  const tokens = String(rawKeyInput || '')
    .split(/[\n,;\s]+/)
    .map(k => k.trim())
    .filter(Boolean);
  return Array.from(new Set(tokens));
}

const sleepMs = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function callGeminiFast(apiKeyInput, parts) {
  const keys = parseGeminiKeys(apiKeyInput);
  if (!keys.length) {
    throw new Error('Chưa nhập Gemini API Key. Vào "Danh mục & ĐS -> Cài đặt" để dán Key.');
  }

  const candidates = [
    { name: 'gemini-2.5-flash-lite', disableThinking: true },
    { name: 'gemini-2.5-flash', disableThinking: true },
    { name: 'gemini-flash-latest', disableThinking: false }
  ];

  let lastError = '';
  let hadInvalidKeyError = false;

  for (let kIdx = 0; kIdx < keys.length; kIdx++) {
    const cleanKey = keys[kIdx];
    const keyLabel = `Key #${kIdx + 1} (...${cleanKey.slice(-4)})`;

    for (const model of candidates) {
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 25000);
        try {
          const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model.name + ':generateContent';
          const genConfig = {
            temperature: 0.1,
            responseMimeType: 'application/json'
          };
          if (model.disableThinking) {
            genConfig.thinkingConfig = { thinkingBudget: 0 };
          }

          const response = await fetch(url, {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': cleanKey
            },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: genConfig
            })
          });

          if (response.ok) {
            const data = await response.json();
            const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
            return cleanJsonText(rawText);
          }

          const errText = await response.text();
          lastError = `[${keyLabel} / ${model.name}] Lỗi (${response.status}): ${errText.slice(0, 120)}`;

          if (response.status === 400 && /api key not valid|api_key_invalid/i.test(errText)) {
            hadInvalidKeyError = true;
            break;
          }

          if ([429, 500, 503, 504].includes(response.status)) {
            if (attempt < maxAttempts) {
              await sleepMs(700 * attempt);
              continue;
            }
            break;
          }

          if ([403, 404].includes(response.status)) {
            break;
          }
          break;
        } catch (err) {
          if (err.name === 'AbortError') {
            lastError = `[${keyLabel} / ${model.name}] Hết thời gian chờ 25s.`;
            if (attempt < maxAttempts) {
              await sleepMs(500);
              continue;
            }
            break;
          }
          lastError = `[${keyLabel} / ${model.name}] ${err.message || 'Lỗi mạng'}`;
          break;
        } finally {
          clearTimeout(timeoutId);
        }
      }
    }
  }

  if (hadInvalidKeyError && keys.length === 1) {
    throw new Error(`API Key không hợp lệ (${lastError}). Hãy kiểm tra lại key bắt đầu bằng AIzaSy... trong Cài đặt.`);
  }
  throw new Error(lastError || 'Tất cả Key/model đều đang bận hoặc lỗi. Hãy thử lại sau vài giây.');
}

export async function parseZaloOrdersWithGemini(rawText, store, imageBase64DataUrl = '') {
  const apiKey = (store?.settings?.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Vào "Danh mục & ĐS -> Cài đặt" để dán Key.');
  }

  const customerList = store.customers
    .filter(c => c.active)
    .map(c => `${c.customerId}|${c.displayName}|${c.name}|${c.phone}`)
    .join('\n');

  const productList = store.products
    .filter(p => p.active)
    .map(p => `${p.productId}|${p.sku}|${p.name}|${p.unit}`)
    .join('\n');

  const prompt = `Đọc đơn hàng từ ảnh/chữ và khớp ID.
KHÁCH (ID|Tên|Đầy đủ|SĐT):
${customerList}

HÀNG (ID|Mã|Tên|ĐVT):
${productList}

CHỮ: ${rawText || '(Đọc từ ảnh)'}

Trả JSON mảng: [{"matchedCustomerId":"","customerNameRaw":"","phoneRaw":"","addressRaw":"","note":"","items":[{"productId":"","quantity":1}]}]`;

  const parts = [{ text: prompt }];
  if (imageBase64DataUrl && imageBase64DataUrl.includes(',')) {
    const [meta, b64] = imageBase64DataUrl.split(',');
    const mimeMatch = meta.match(/data:(.*?);base64/);
    parts.push({ inlineData: { mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg', data: b64 } });
  }

  const textOut = await callGeminiFast(apiKey, parts);
  return JSON.parse(textOut);
}

export async function parseWarehouseLoadWithGemini(imageBase64DataUrl, rawText, store) {
  const apiKey = (store?.settings?.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Vào "Danh mục & ĐS -> Cài đặt" để dán Key.');
  }

  const productList = store.products
    .filter(p => p.active)
    .map(p => `${p.productId}|${p.sku}|${p.name}|${p.unit}`)
    .join('\n');

  const prompt = `Đọc số lượng hàng xuất lên xe từ ảnh/ghi chú.
HÀNG KHO (ID|Mã|Tên|ĐVT):
${productList}

GHI CHÚ: ${rawText || '(Đọc từ ảnh)'}

Trả JSON: {"summaryNote":"","items":[{"productId":"","quantity":1}]}`;

  const parts = [{ text: prompt }];
  if (imageBase64DataUrl && imageBase64DataUrl.includes(',')) {
    const [meta, b64] = imageBase64DataUrl.split(',');
    const mimeMatch = meta.match(/data:(.*?);base64/);
    parts.push({ inlineData: { mimeType: mimeMatch ? mimeMatch[1] : 'image/jpeg', data: b64 } });
  }

  const textOut = await callGeminiFast(apiKey, parts);
  return JSON.parse(textOut);
}