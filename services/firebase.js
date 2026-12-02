// services/firebase.js
// Đồng bộ Online miễn phí 100% qua Firebase Realtime Database REST API + AI Gemini đọc đơn Zalo

function cleanDbUrl(url) {
  if (!url) return '';
  return url.trim().replace(/\/+$/, '');
}

export function isCloudSyncEnabled(store) {
  return Boolean(cleanDbUrl(store?.settings?.firebaseDbUrl));
}

export async function pushStateToCloud(store) {
  const baseUrl = cleanDbUrl(store?.settings?.firebaseDbUrl);
  if (!baseUrl || !navigator.onLine) return false;
  try {
    // Tách settings nhạy cảm (API Key) không đẩy lên public node
    const payload = {
      customers: store.customers,
      products: store.products,
      units: store.units,
      customerPrices: store.customerPrices,
      vehicles: store.vehicles,
      sources: store.sources,
      trips: store.trips,
      orders: store.orders,
      inventoryMovements: store.inventoryMovements,
      driverLocations: store.driverLocations || {},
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
    const res = await fetch(`${baseUrl}/sgddt_live.json`);
    if (!res.ok) return null;
    const remote = await res.json();
    if (!remote || typeof remote !== 'object') return null;
    return remote;
  } catch (e) {
    return null;
  }
}

// Gọi Gemini API bóc tách tin nhắn đặt hàng từ Zalo
export async function parseZaloOrdersWithGemini(rawText, store) {
  const apiKey = (store?.settings?.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Chưa nhập Gemini API Key. Hãy vào mục "Danh mục & ĐS -> Cài đặt AI & Đồng bộ" để dán Key.');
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