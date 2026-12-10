// services/database.js
const DB_KEY = 'sgddt_v1_store';

const DEFAULT_DATA = {
  settings: {
    geminiApiKey: '',
    firebaseDbUrl: 'https://giaohang-1fe6a-default-rtdb.asia-southeast1.firebasedatabase.app'
  },
  deletedIds: {
    customers: {},
    products: {},
    users: {},
    orders: {},
    trips: {}
  },
  users: [
    { userId: 'u-admin', fullName: 'Nguyễn Viết Tiệp', username: 'admin', password: 'Tiep@123', role: 'admin', phone: '0988000111', plateNumber: '20C-999.99', vehicleName: 'Xe điều phối', routeColor: '#7c3aed', active: true },
    { userId: 'u-drv1', fullName: 'Kiểm', username: 'Kiểm', password: '123', role: 'driver', phone: '0988000222', plateNumber: '20C-123.45', vehicleName: 'Xe tải 1.5 tấn', routeColor: '#dc2626', active: true },
    { userId: 'u-wh1', fullName: 'Thu', username: 'Thu', password: '123', role: 'warehouse', phone: '0988000333', plateNumber: '', vehicleName: '', routeColor: '#0891b2', active: true }
  ],
  vehicles: [
    { vehicleId: 'v-01', plateNumber: '20C-123.45', vehicleName: 'Xe tải 1.5 tấn', maxWeightKg: 1500, active: true, note: 'Tuyến trung tâm' },
    { vehicleId: 'v-02', plateNumber: '20C-678.90', vehicleName: 'Xe bán tải', maxWeightKg: 850, active: true, note: 'Tuyến xã vùng cao' }
  ],
  sources: [
    { sourceId: 'src-main', name: 'Kho chính / Xưởng' },
    { sourceId: 'src-sub1', name: 'Cửa hàng vệ tinh 1' },
    { sourceId: 'src-sub2', name: 'Cửa hàng vệ tinh 2' }
  ],
  units: ['Thùng', 'Bình', 'Két', 'Lốc', 'Túi', 'Chai', 'Bao', 'Hộp', 'Cái'],
  products: [
    { productId: 'p-01', sku: 'NC20', name: 'Nước tinh khiết 20L', unit: 'Bình', weightKg: 20, basePrice: 25000, active: true },
    { productId: 'p-02', sku: 'NS500', name: 'Nước suối chai 500ml (24c)', unit: 'Thùng', weightKg: 12, basePrice: 85000, active: true },
    { productId: 'p-03', sku: 'DA01', name: 'Đá sạch tinh khiết', unit: 'Túi', weightKg: 5, basePrice: 15000, active: true }
  ],
  customerPrices: [],
  customers: [
    { customerId: 'c-01', displayName: 'Cô Lan', name: 'Tạp hóa Cô Lan', phone: '0912345678', address: 'Tổ 5, Thị trấn Chợ Đồn', latitude: 22.1568, longitude: 105.5912, photo: '', pinColor: '', note: 'Nhận hàng buổi sáng', createdBy: 'admin', active: true },
    { customerId: 'c-02', displayName: 'Bình Minh', name: 'Quán ăn Bình Minh', phone: '0987654321', address: 'Ngã ba Bằng Lũng, Chợ Đồn', latitude: 22.1595, longitude: 105.5945, photo: '', pinColor: '', note: 'Thường lấy 10 bình/lần', createdBy: 'admin', active: true }
  ],
  trips: [],
  orders: [],
  inventoryMovements: [],
  auditLogs: [],
  driverLocations: {}
};

export function loadStore() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) {
      saveStore(DEFAULT_DATA);
      return structuredClone(DEFAULT_DATA);
    }
    const parsed = JSON.parse(raw);
    const del = parsed.deletedIds || {};
    const deletedIds = {
      customers: del.customers || {},
      products: del.products || {},
      users: del.users || {},
      orders: del.orders || {},
      trips: del.trips || {}
    };

    const customers = Array.isArray(parsed.customers)
      ? parsed.customers
          .filter(c => c && !deletedIds.customers[c.customerId])
          .map(c => ({
            ...c,
            displayName: c.displayName || c.name,
            photo: c.photo || '',
            pinColor: c.pinColor || '',
            openingDebt: Math.max(0, Number(c.openingDebt || 0))
          }))
      : DEFAULT_DATA.customers;

    const users = Array.isArray(parsed.users) && parsed.users.length
      ? parsed.users
          .filter(u => u && !deletedIds.users[u.userId])
          .map((u, idx) => ({
            ...u,
            plateNumber: u.plateNumber || '',
            vehicleName: u.vehicleName || '',
            routeColor: u.routeColor || ['#7c3aed', '#dc2626', '#0891b2', '#d97706', '#2563eb'][idx % 5]
          }))
      : DEFAULT_DATA.users;

    return {
      ...structuredClone(DEFAULT_DATA),
      ...parsed,
      settings: { ...DEFAULT_DATA.settings, ...(parsed.settings || {}) },
      deletedIds,
      users,
      sources: Array.isArray(parsed.sources) && parsed.sources.length ? parsed.sources : DEFAULT_DATA.sources,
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

export function calcVehicleStock(store, tripId, excludeOrderId = null) {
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
      expectedOnTruck: 0
    };
  });

  store.inventoryMovements
    .filter(m => m.tripId === tripId)
    .forEach(m => {
      const row = stockMap[m.productId];
      if (!row) return;
      const q = Number(m.quantity) || 0;
      if (m.type === 'load') row.loaded += q;
      if (m.type === 'restock') row.restocked += q;
      if (m.type === 'customer_return') row.customerReturned += q;
      if (m.type === 'warehouse_return') row.warehouseReturned += q;
    });

  store.orders
    .filter(o => o.tripId === tripId && o.status === 'delivered' && o.orderId !== excludeOrderId)
    .forEach(o => {
      (o.items || []).forEach(it => {
        const row = stockMap[it.productId];
        if (!row) return;
        // quantityDelivered trên đơn đã được trừ đi khi khách hoàn trả hàng
        const netDeliveredQty = Math.max(0, Number(it.quantityDelivered) || 0);
        row.delivered += netDeliveredQty;
      });
    });

  Object.values(stockMap).forEach(r => {
    // Tồn trên xe = Xuất + Bổ sung - Thực giao ròng (đã trừ khách trả) - Đã trả về kho
    r.expectedOnTruck = r.loaded + r.restocked - r.delivered - r.warehouseReturned;
  });

  return Object.values(stockMap);
}

// ==========================================
// BỔ SUNG LỖI 3: TÍNH CÔNG NỢ CÓ TRỪ THU NỢ CŨ
// ==========================================
export function getOrderOldDebtPaid(order) {
  if (!order) return 0;
  const splitPaid = Number(order.oldDebtCash || 0) + Number(order.oldDebtBank || 0);
  const directPaid = Number(order.oldDebtCollected || 0);
  return Math.max(splitPaid, directPaid, 0);
}

// Tiền đã thu không bị sửa khi hoàn hàng. Tiền hoàn thực tế được lưu riêng.
export function getOrderPaymentSummary(order = {}) {
  const money = v => Math.max(0, Number.isFinite(Number(v)) ? Number(v) : 0);
  const cash = money(order.cashPaid), bank = money(order.transferPaid);
  const refundCash = money(order.refundCash), refundBank = money(order.refundBank);
  const total = money(order.deliveredTotal);
  const netCash = cash - refundCash, netBank = bank - refundBank;
  const netPaid = netCash + netBank;
  return { cash, bank, refundCash, refundBank, netCash, netBank, netPaid,
    total, appliedToOrder: Math.min(total, Math.max(0, netPaid)),
    debt: Math.max(0, total - netPaid), excess: Math.max(0, netPaid - total) };
}

export function calcCustomersDebtReport(store) {
  const customers = Array.isArray(store?.customers) ? store.customers : [];
  const orders = Array.isArray(store?.orders) ? store.orders : [];

  const map = new Map();
  customers.forEach(c => {
    if (!c?.customerId) return;
    map.set(c.customerId, {
      customerId: c.customerId,
      displayName: c.displayName || c.name || '',
      name: c.name || c.displayName || '',
      phone: c.phone || '',
      address: c.address || '',
      openingDebt: Math.max(0, Number(c.openingDebt || 0)),
      orderCount: 0,
      totalPurchased: 0,
      totalPaid: 0,
      oldDebtCollectedTotal: 0,
      grossOrderDebt: 0,
      excessPaidTotal: 0,
      refundCashTotal: 0,
      refundBankTotal: 0,
      currentDebt: 0,
      lastOrderDate: ''
    });
  });

  orders.forEach(o => {
    if (!o || o.status !== 'delivered' || !o.customerId) return;
    let rec = map.get(o.customerId);
    if (!rec) {
      rec = {
        customerId: o.customerId,
        displayName: 'Khách lẻ',
        name: 'Khách lẻ',
        phone: '',
        address: '',
        openingDebt: 0,
        orderCount: 0,
        totalPurchased: 0,
        totalPaid: 0,
        oldDebtCollectedTotal: 0,
        grossOrderDebt: 0,
      excessPaidTotal: 0,
      refundCashTotal: 0,
      refundBankTotal: 0,
        currentDebt: 0,
        lastOrderDate: ''
      };
      map.set(o.customerId, rec);
    }
    rec.orderCount += 1;
    rec.totalPurchased += Number(o.deliveredTotal || 0);
    const p = getOrderPaymentSummary(o);
    rec.totalPaid += p.netPaid;
    // Giữ số nợ lịch sử đối với đơn cũ không có trường thanh toán đầy đủ.
    rec.grossOrderDebt += o.cashPaid == null && o.transferPaid == null
      ? Math.max(0, Number(o.debtAmount || 0)) : p.debt;
    rec.excessPaidTotal += p.excess;
    rec.refundCashTotal += p.refundCash;
    rec.refundBankTotal += p.refundBank;
    rec.oldDebtCollectedTotal += getOrderOldDebtPaid(o);
    const dStr = (o.createdAt || '').slice(0, 10);
    if (dStr && dStr > rec.lastOrderDate) rec.lastOrderDate = dStr;
  });

  const rows = Array.from(map.values())
    .map(r => {
      // Tiền dư giữ lại cấn trừ công nợ chung; nếu không còn nợ thì là số dư có của khách.
      const balance = (r.openingDebt || 0) + r.grossOrderDebt - r.oldDebtCollectedTotal - r.excessPaidTotal;
      return {...r, currentDebt: Math.max(0,balance), customerCredit: Math.max(0,-balance)};
    })
    .filter(r => r.orderCount > 0 || (r.openingDebt || 0) > 0 || r.grossOrderDebt > 0 || r.oldDebtCollectedTotal > 0)
    .sort((a, b) => b.currentDebt - a.currentDebt || b.totalPurchased - a.totalPurchased);

  const totalAllDebt = rows.reduce((s, r) => s + r.currentDebt, 0);
  const debtorCount = rows.filter(r => r.currentDebt > 0).length;
  const totalCustomerCredit = rows.reduce((s,r)=>s+r.customerCredit,0);
  return { rows, totalAllDebt, debtorCount, totalCustomerCredit };
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function optimizeRouteSequence(startCoord, stops) {
  if (!stops || stops.length <= 1) return stops || [];
  const remaining = [...stops];
  const ordered = [];
  let curr = startCoord || { lat: remaining[0].latitude, lng: remaining[0].longitude };

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(curr.lat, curr.lng, remaining[i].latitude, remaining[i].longitude);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const nextStop = remaining.splice(bestIdx, 1)[0];
    ordered.push({ ...nextStop, distFromPrevKm: Number(bestDist.toFixed(2)) });
    curr = { lat: nextStop.latitude, lng: nextStop.longitude };
  }
  return ordered;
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

// ==========================================
// HỢP NHẤT ĐƠN HÀNG THEO orderId (TRÁNH GHI ĐÈ MẤT ĐƠN MÁY KHÁC)
// ==========================================
export function mergeOrdersById(localOrders = [], cloudOrders = [], deletedOrdersMap = {}) {
  const toTime = (val) => {
    if (!val) return 0;
    const t = typeof val === 'number' ? val : Date.parse(val);
    return Number.isFinite(t) ? t : 0;
  };

  const mergedMap = new Map();

  const putOrder = (o) => {
    if (!o || !o.orderId) return;
    const deletedAt = toTime(deletedOrdersMap?.[o.orderId]);
    const orderTime = toTime(o.updatedAt || o.deliveredAt || o.createdAt);

    if (deletedAt > 0 && orderTime <= deletedAt) return;

    const existing = mergedMap.get(o.orderId);
    if (!existing) {
      mergedMap.set(o.orderId, o);
      return;
    }

    const existingTime = toTime(existing.updatedAt || existing.deliveredAt || existing.createdAt);
    if (orderTime >= existingTime) {
      mergedMap.set(o.orderId, { ...existing, ...o });
    }
  };

  (Array.isArray(cloudOrders) ? cloudOrders : []).forEach(putOrder);
  (Array.isArray(localOrders) ? localOrders : []).forEach(putOrder);

  return Array.from(mergedMap.values());
}