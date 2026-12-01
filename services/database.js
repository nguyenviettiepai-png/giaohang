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
  units: ['Thùng', 'Bình', 'Két', 'Lốc', 'Túi', 'Chai', 'Bao', 'Hộp', 'Cái'],
  products: [
    { productId: 'p-01', sku: 'NC20', name: 'Nước tinh khiết 20L', unit: 'Bình', basePrice: 25000, active: true },
    { productId: 'p-02', sku: 'NS500', name: 'Nước suối chai 500ml (24c)', unit: 'Thùng', basePrice: 85000, active: true },
    { productId: 'p-03', sku: 'DA01', name: 'Đá sạch tinh khiết', unit: 'Túi', basePrice: 15000, active: true }
  ],
  customerPrices: [],
  customers: [
    { customerId: 'c-01', displayName: 'Cô Lan', name: 'Tạp hóa Cô Lan', phone: '0912345678', address: 'Tổ 5, Thị trấn Chợ Đồn', latitude: 22.1568, longitude: 105.5912, note: 'Nhận hàng buổi sáng', createdBy: 'admin', active: true },
    { customerId: 'c-02', displayName: 'Bình Minh', name: 'Quán ăn Bình Minh', phone: '0987654321', address: 'Ngã ba Bằng Lũng, Chợ Đồn', latitude: 22.1595, longitude: 105.5945, note: 'Thường lấy 10 bình/lần', createdBy: 'admin', active: true }
  ],
  trips: [],
  tripStops: [],
  orders: [],
  inventoryMovements: [],
  cashTransactions: [],
  reconciliations: [],
  aiDraftOrders: [],
  auditLogs: []
};

export function loadStore() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      saveStore(DEFAULT_DATA);
      return structuredClone(DEFAULT_DATA);
    }
    const parsed = JSON.parse(raw);
    const customers = Array.isArray(parsed.customers)
      ? parsed.customers.map(c => ({ ...c, displayName: c.displayName || c.name }))
      : DEFAULT_DATA.customers;

    return {
      ...structuredClone(DEFAULT_DATA),
      ...parsed,
      customers,
      units: Array.isArray(parsed.units) && parsed.units.length ? parsed.units : DEFAULT_DATA.units,
      customerPrices: Array.isArray(parsed.customerPrices) ? parsed.customerPrices : []
    };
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

export function getEffectivePrice(store, customerId, productId) {
  const custom = (store.customerPrices || []).find(
    cp => cp.customerId === customerId && cp.productId === productId
  );
  if (custom && Number(custom.customPrice) >= 0) {
    return { price: Number(custom.customPrice), isCustom: true };
  }
  const prod = store.products.find(p => p.productId === productId);
  return { price: Number(prod?.basePrice || 0), isCustom: false };
}

export function generateTripCode(trips, dateStr) {
  const ymd = dateStr.replace(/-/g, '');
  const count = trips.filter(t => t.tripDate === dateStr).length + 1;
  return `CG-${ymd}-${String(count).padStart(3, '0')}`;
}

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

  store.orders
    .filter(o => o.tripId === tripId && o.status !== 'cancelled')
    .forEach(o => {
      (o.items || []).forEach(it => {
        const row = stockMap[it.productId];
        if (row) row.delivered += Number(it.quantityDelivered) || 0;
      });
    });

  Object.values(stockMap).forEach(r => {
    r.expectedOnTruck = r.loaded + r.restocked - r.delivered + r.customerReturned - r.warehouseReturned - r.damaged - r.lost;
  });

  return Object.values(stockMap);
}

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