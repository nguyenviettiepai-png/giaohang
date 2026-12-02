// services/firebase.js
function cleanDbUrl(url) {
  if (!url) return '';
  return url.trim().replace(/\/+$/, '');
}

export function isCloudSyncEnabled(store) {
  return Boolean(cleanDbUrl(store?.settings?.firebaseDbUrl));
}

// Chuyển đổi dữ liệu Firebase (kể cả dạng Object {0:..., 1:...}) về Array chuẩn
function normalizeList(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === 'object') return Object.values(val).filter(Boolean);
  return [];
}

// Gộp danh sách theo khóa chính (không bao giờ làm mất dữ liệu từ máy khác)
function mergeByKey(localArr, remoteArr, keyName) {
  const map = new Map();
  normalizeList(localArr).forEach(item => {
    if (item && item[keyName]) map.set(item[keyName], item);
  });
  normalizeList(remoteArr).forEach(item => {
    if (item && item[keyName]) {
      const prev = map.get(item[keyName]);
      map.set(item[keyName], prev ? { ...prev, ...item } : item);
    }
  });
  return Array.from(map.values());
}

export async function pushStateToCloud(store) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine) return false;
  try {
    // Tải bản mới nhất trên Cloud về gộp trước rồi mới đẩy lên để tránh ghi đè
    const remote = await pullStateFromCloud(store);
    const mergedCustomers = remote ? mergeByKey(store.customers, remote.customers, 'customerId') : store.customers;
    const mergedProducts = remote ? mergeByKey(store.products, remote.products, 'productId') : store.products;
    const mergedTrips = remote ? mergeByKey(store.trips, remote.trips, 'tripId') : store.trips;
    const mergedOrders = remote ? mergeByKey(store.orders, remote.orders, 'orderId') : store.orders;

    const payload = {
      customers: mergedCustomers,
      products: mergedProducts,
      units: store.units,
      customerPrices: store.customerPrices || [],
      vehicles: store.vehicles,
      sources: store.sources,
      trips: mergedTrips,
      orders: mergedOrders,
      inventoryMovements: store.inventoryMovements || [],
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

    return {
      ...remote,
      customers: mergeByKey(store.customers, remote.customers, 'customerId'),
      products: mergeByKey(store.products, remote.products, 'productId'),
      trips: mergeByKey(store.trips, remote.trips, 'tripId'),
      orders: mergeByKey(store.orders, remote.orders, 'orderId'),
      inventoryMovements: normalizeList(remote.inventoryMovements),
      customerPrices: normalizeList(remote.customerPrices)
    };
  } catch (e) {
    return null;
  }
}

export async function parseZaloOrdersWithGemini(rawText, store) {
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

  const prompt = `Bạn là trợ lý điều phối giao hàng. Hãy phân tích đoạn tin nhắn đặt hàng từ Zalo dưới đây và đối chiếu với Danh sách Khách hàng và Danh mục Mặt hàng hiện có.

DANH SÁCH KHÁCH HÀNG:
${customerList}

DANH MỤC MẶT HÀNG:
${productList}

TIN NHẮN ZALO CẦN BÓC TÁCH:
"""
${rawText}
"""

Yêu cầu trả về JSON thuần túy (không bọc markdown \`\`\`json) theo đúng cấu trúc mảng các đơn hàng:
[
  {
    "matchedCustomerId": "ID khách hàng khớp nhất hoặc chuỗi rỗng nếu là khách mới",
    "customerNameRaw": "Tên khách hàng trong tin nhắn",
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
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