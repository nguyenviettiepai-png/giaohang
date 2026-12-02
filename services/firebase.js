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

export async function parseZaloOrdersWithGemini(rawText, store, imageBase64DataUrl = '') {
  const apiKey = (store?.settings?.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy vào mục "Danh mục & ĐS -> Cài đặt" để dán Key.');
  }

  const customerList = store.customers
    .filter(c => c.active)
    .map(c => `- ID: ${c.customerId} | Tên ghim: ${c.displayName} | Tên đầy đủ: ${c.name} | SĐT: ${c.phone} | ĐC: ${c.address}`)
    .join('\n');

  const productList = store.products
    .filter(p => p.active)
    .map(p => `- ID: ${p.productId} | Mã: ${p.sku} | Tên: ${p.name} | ĐVT: ${p.unit} | Giá: ${p.basePrice}`)
    .join('\n');

  const prompt = `Bạn là trợ lý điều phối giao hàng. Hãy đọc nội dung đặt hàng từ văn bản hoặc hình ảnh (ảnh chụp sổ ghi đơn, ảnh chụp màn hình Zalo) dưới đây và đối chiếu với Danh sách Khách hàng và Danh mục Mặt hàng hiện có.

DANH SÁCH KHÁCH HÀNG:
${customerList}

DANH MỤC MẶT HÀNG:
${productList}

NỘI DUNG VĂN BẢN BỔ SUNG:
"""
${rawText || '(Đọc đơn hàng từ hình ảnh đính kèm)'}
"""

Yêu cầu trả về JSON thuần túy (không bọc markdown \`\`\`json) theo đúng cấu trúc mảng các đơn hàng:
[
  {
    "matchedCustomerId": "ID khách hàng khớp nhất hoặc chuỗi rỗng nếu là khách mới",
    "customerNameRaw": "Tên khách hàng đọc được",
    "phoneRaw": "SĐT nếu có",
    "addressRaw": "Địa chỉ nếu có",
    "note": "Ghi chú giao hàng nếu có",
    "items": [
      {
        "productId": "ID mặt hàng khớp nhất trong danh mục",
        "quantity": 5
      }
    ]
  }
]`;

  const parts = [{ text: prompt }];
  if (imageBase64DataUrl && imageBase64DataUrl.includes(',')) {
    const [meta, b64] = imageBase64DataUrl.split(',');
    const mimeMatch = meta.match(/data:(.*?);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    parts.push({ inlineData: { mimeType, data: b64 } });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Lỗi Gemini API (${response.status}): ${errText.slice(0, 150)}`);
  }

  const data = await response.json();
  const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
  return JSON.parse(textOut);
}

// AI đọc ảnh phiếu xuất kho hoặc ảnh hàng hóa bốc lên xe để tự điền số lượng xuất kho
export async function parseWarehouseLoadWithGemini(imageBase64DataUrl, rawText, store) {
  const apiKey = (store?.settings?.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy nhờ Admin dán Key trong mục "Danh mục & ĐS -> Cài đặt".');
  }

  const productList = store.products
    .filter(p => p.active)
    .map(p => `- ID: ${p.productId} | Mã: ${p.sku} | Tên: ${p.name} | ĐVT: ${p.unit}`)
    .join('\n');

  const prompt = `Bạn là thủ kho kiểm đếm hàng hóa xuất lên xe giao hàng. Hãy quan sát hình ảnh (phiếu xuất kho viết tay, bảng kê, hoặc ảnh chụp thực tế các thùng/bình hàng trên xe) và ghi chú kèm theo để trích xuất chính xác số lượng từng mặt hàng.

DANH MỤC MẶT HÀNG CỦA KHO:
${productList}

GHI CHÚ THÊM (NẾU CÓ):
"""
${rawText || '(Đọc trực tiếp từ hình ảnh đính kèm)'}
"""

Yêu cầu trả về JSON thuần túy (không bọc markdown \`\`\`json) theo đúng cấu trúc:
{
  "summaryNote": "Tóm tắt ngắn những gì đọc được từ ảnh",
  "items": [
    {
      "productId": "ID mặt hàng khớp nhất trong danh mục",
      "quantity": 20
    }
  ]
}`;

  const parts = [{ text: prompt }];
  if (imageBase64DataUrl && imageBase64DataUrl.includes(',')) {
    const [meta, b64] = imageBase64DataUrl.split(',');
    const mimeMatch = meta.match(/data:(.*?);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    parts.push({ inlineData: { mimeType, data: b64 } });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Lỗi Gemini API (${response.status}): ${errText.slice(0, 150)}`);
  }

  const data = await response.json();
  const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{"items":[]}';
  return JSON.parse(textOut);
}