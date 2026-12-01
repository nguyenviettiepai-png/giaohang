// services/database.js
const DB_KEY = 'sgddt_v1_store';

const DEFAULT_DATA = {
  users: [
    { userId: 'u-admin', fullName: 'Nguyễn Viết Tiệp', username: 'admin', password: '123', role: 'admin', phone: '0988000111', active: true },
    { userId: 'u-drv1', fullName: 'Lái xe Hùng', username: 'hung', password: '123', role: 'driver', phone: '0988000222', active: true },
    { userId: 'u-wh1', fullName: 'Thủ kho Mai', username: 'mai', password: '123', role: 'warehouse', phone: '0988000333', active: true }
  ],
  vehicles: [
    { vehicleId: 'v-01', plateNumber: '20C-123.45', vehicleName: 'Xe tải 1.5 tấn', active: true, note: 'Tuyến trung tâm' },
    { vehicleId: 'v-02', plateNumber: '20C-678.90', vehicleName: 'Xe bán tải', active: true, note: 'Tuyến xã vùng cao' }
  ],
  products: [
    { productId: 'p-01', name: 'Nước tinh khiết 20L', unit: 'Bình', basePrice: 25000, active: true },
    { productId: 'p-02', name: 'Nước suối chai 500ml (Thùng 24)', unit: 'Thùng', basePrice: 85000, active: true },
    { productId: 'p-03', name: 'Đá sạch tinh khiết', unit: 'Túi', basePrice: 15000, active: true }
  ],
  customers: [
    { customerId: 'c-01', name: 'Tạp hóa Cô Lan', phone: '0912345678', address: 'Tổ 5, Thị trấn Chợ Đồn', latitude: 22.1568, longitude: 105.5912, note: 'Nhận hàng buổi sáng', createdBy: 'admin', active: true },
    { customerId: 'c-02', name: 'Quán ăn Bình Minh', phone: '0987654321', address: 'Ngã ba Bằng Lũng, Chợ Đồn', latitude: 22.1595, longitude: 105.5945, note: 'Thường lấy 10 bình/lần', createdBy: 'admin', active: true }
  ],
  trips: [],
  tripStops: [],
  orders: [],
  inventoryMovements: [],
  cashTransactions: [],
  reconciliations: [],
  aiDraftOrders: [], // Hàng đợi đơn do AI bóc tách từ Zalo
  auditLogs: []
};

export function loadStore() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      saveStore(DEFAULT_DATA);
      return structuredClone(DEFAULT_DATA);
    }
    return { ...structuredClone(DEFAULT_DATA), ...JSON.parse(raw) };
  } catch (e) {
    return structuredClone(DEFAULT_DATA);
  }
}

export function saveStore(data) {
  localStorage.setItem(DB_KEY, JSON.stringify(data));
}

export function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

// Tạo mã chuyến chuẩn CG-YYYYMMDD-XXX
export function generateTripCode(trips, dateStr) {
  const ymd = dateStr.replace(/-/g, '');
  const count = trips.filter(t => t.tripDate === dateStr).length + 1;
  return `CG-${ymd}-${String(count).padStart(3, '0')}`;
}

// Tính tồn kho trên xe theo thời gian thực (tự động cập nhật khi sửa đơn đã giao)
export function calcVehicleStock(store, tripId) {
  const stockMap = {};
  store.products.forEach(p => {
    stockMap[p.productId] = {
      productId: p.productId,
      name: p.name,
      unit: p.unit,
      loaded: 0,
      restocked: 0,
      delivered: 0,
      customerReturned: 0,
      warehouseReturned: 0,
      damaged: 0,
      lost: 0,
      expectedOnTruck: 0
    };
  });

  // 1. Cộng các biến động kho trực tiếp của chuyến (nhập đầu chuyến, bổ sung, trả kho, hỏng, mất)
  store.inventoryMovements
    .filter(m => m.tripId === tripId && m.type !== 'delivery')
    .forEach(m => {
      const row = stockMap[m.productId];
      if (!row) return;
      const q = Number(m.quantity) || 0;
      if (m.type === 'load') row.loaded += q;
      if (m.type === 'restock') row.restocked += q;
      if (m.type === 'customer_return') row.customerReturned += q;
      if (m.type === 'warehouse_return') row.warehouseReturned += q;
      if (m.type === 'damage') row.damaged += q;
      if (m.type === 'loss') row.lost += q;
    });

  // 2. Tính tổng thực giao trực tiếp từ danh sách đơn hợp lệ (cho phép sửa đơn thoải mái mà kho luôn khớp)
  store.orders
    .filter(o => o.tripId === tripId && o.status !== 'cancelled')
    .forEach(o => {
      (o.items || []).forEach(it => {
        const row = stockMap[it.productId];
        if (row) row.delivered += Number(it.quantityDelivered) || 0;
      });
    });

  // 3. Tính tồn sổ sách còn trên xe
  Object.values(stockMap).forEach(r => {
    r.expectedOnTruck = r.loaded + r.restocked - r.delivered + r.customerReturned - r.warehouseReturned - r.damaged - r.lost;
  });

  return Object.values(stockMap);
}

// Ghi nhật ký hoạt động (Audit Log)
export function appendAudit(store, userId, action, objectType, objectId, oldVal, newVal) {
  store.auditLogs.unshift({
    logId: uid('log'),
    userId,
    action,
    objectType,
    objectId,
    oldValueMap: oldVal,
    newValueMap: newVal,
    createdAt: new Date().toISOString()
  });
  if (store.auditLogs.length > 500) store.auditLogs.length = 500;
}