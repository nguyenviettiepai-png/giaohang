// services/firebase.js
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

function mergeDeletedMaps(localDel = {}, remoteDel = {}) {
  const keys = ['customers', 'products', 'users', 'orders', 'trips'];
  const out = {};
  keys.forEach(k => {
    out[k] = { ...(remoteDel[k] || {}), ...(localDel[k] || {}) };
  });
  return out;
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
        const prevTime = prev.updatedAt ? Date.parse(prev.updatedAt) : 0;
        const remTime = item.updatedAt ? Date.parse(item.updatedAt) : 0;
        map.set(item[keyName], remTime >= prevTime ? { ...prev, ...item } : { ...item, ...prev });
      }
    }
  });
  return Array.from(map.values());
}

export async function pushStateToCloud(store, forceOverwrite = false) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine) return false;
  try {
    const remote = forceOverwrite ? null : await pullStateFromCloud(store);
    const mergedDeleted = mergeDeletedMaps(store.deletedIds, remote?.deletedIds);

    const payload = {
      deletedIds: mergedDeleted,
      users: remote ? mergeByKey(store.users, remote.users, 'userId', mergedDeleted.users) : store.users,
      customers: remote ? mergeByKey(store.customers, remote.customers, 'customerId', mergedDeleted.customers) : store.customers,
      products: remote ? mergeByKey(store.products, remote.products, 'productId', mergedDeleted.products) : store.products,
      units: store.units,
      customerPrices: store.customerPrices || [],
      vehicles: remote ? mergeByKey(store.vehicles, remote.vehicles, 'vehicleId') : store.vehicles,
      sources: store.sources,
      trips: remote ? mergeByKey(store.trips, remote.trips, 'tripId', mergedDeleted.trips) : store.trips,
      orders: forceOverwrite ? store.orders : (remote ? mergeByKey(store.orders, remote.orders, 'orderId', mergedDeleted.orders) : store.orders),
      inventoryMovements: forceOverwrite ? store.inventoryMovements : (store.inventoryMovements || []),
      driverLocations: { ...(remote?.driverLocations || {}), ...(store.driverLocations || {}) },
      updatedAt: new Date().toISOString()
    };

    const res = await fetch(`${baseUrl}/sgddt_live.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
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

    const mergedDeleted = mergeDeletedMaps(store.deletedIds, remote.deletedIds);
    const remoteOrdersRaw = normalizeList(remote.orders);
    const mergedOrders = (remote.orders === undefined || remote.orders === null) && remote.resetOrdersAt
      ? []
      : mergeByKey(store.orders, remoteOrdersRaw, 'orderId', mergedDeleted.orders);

    return {
      ...remote,
      deletedIds: mergedDeleted,
      users: mergeByKey(store.users, remote.users, 'userId', mergedDeleted.users),
      customers: mergeByKey(store.customers, remote.customers, 'customerId', mergedDeleted.customers),
      products: mergeByKey(store.products, remote.products, 'productId', mergedDeleted.products),
      vehicles: mergeByKey(store.vehicles, remote.vehicles, 'vehicleId'),
      trips: mergeByKey(store.trips, remote.trips, 'tripId', mergedDeleted.trips),
      orders: mergedOrders,
      inventoryMovements: normalizeList(remote.inventoryMovements),
      customerPrices: normalizeList(remote.customerPrices)
    };
  } catch (e) {
    return null;
  }
}

// Gọi trực tiếp model tốc độ cao nhất + tắt thinkingBudget để phản hồi trong 2-3 giây
async function callGeminiFast(apiKey, parts) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 18000); // Giới hạn tối đa 18s tránh treo

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 }
        }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Lỗi Gemini (${response.status}): ${errText.slice(0, 140)}`);
    }

    const data = await response.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Mạng phản hồi quá chậm (quá 18 giây). Vui lòng bấm thử lại!');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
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
    throw new Error('Chưa nhập Gemini API Key.');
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