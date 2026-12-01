// services/firebase.js
// Cấu hình kết nối Firebase (để trống mặc định để chạy chế độ Local/Demo ngay lập tức)
export const FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

export const isFirebaseConfigured = () => Boolean(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);

// Cổng chuẩn hóa dữ liệu chờ tích hợp AI đọc đơn từ Zalo & Đề xuất chuyến (v1.1+)
export function normalizeAiZaloOrder(rawPayload) {
  // Cấu trúc chuẩn đầu vào từ AI OCR/Text parser:
  // { customerName, phone, address, rawText, items: [{ productName, qty, unit }], suggestedTripId }
  return {
    source: 'ai_zalo_screen',
    receivedAt: new Date().toISOString(),
    customerQuery: rawPayload.customerName || rawPayload.phone || '',
    addressHint: rawPayload.address || '',
    items: Array.isArray(rawPayload.items) ? rawPayload.items : [],
    suggestedTripId: rawPayload.suggestedTripId || null,
    status: 'pending_review'
  };
}