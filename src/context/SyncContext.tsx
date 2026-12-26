import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Consignment, Branch, Driver, Vehicle, SyncOperation } from '../types';
import { useAuth } from './AuthContext';
import {
  deleteCachedConsignment,
  getCachedConsignments,
  getMetaDataset,
  getOfflineQueue,
  setCachedConsignments,
  setMetaDataset,
  setOfflineQueue,
  upsertCachedConsignment,
} from '../utils/offlineDb';

interface SyncContextType {
  isOnline: boolean;
  syncStatus: 'synced' | 'pending' | 'syncing' | 'failed' | 'conflict';
  pendingCount: number;
  consignments: Consignment[];
  hasMoreConsignments: boolean;
  loadingMoreConsignments: boolean;
  loadMoreConsignments: () => Promise<void>;
  branches: Branch[];
  drivers: Driver[];
  vehicles: Vehicle[];
  refreshData: () => Promise<void>;
  triggerSync: () => Promise<void>;
  registerConsignment: (payload: any) => Promise<{ success: boolean; consignment?: Consignment; error?: string; offlineQueued?: boolean }>;
  recordCollection: (consignmentId: string, payload: any) => Promise<{ success: boolean; error?: string }>;
  recordDamage: (consignmentId: string, payload: any) => Promise<{ success: boolean; error?: string }>;
  updateConsignment: (id: string, updates: any) => Promise<{ success: boolean; error?: string }>;
  deleteConsignment: (id: string) => Promise<{ success: boolean; error?: string }>;
  lookupDriverByMotor: (motorNumber: string) => Promise<{ matched: boolean; driver: Driver | null; error?: string }>;
  lastSyncTime: string | null;
  isUsingCache: boolean;
  lastSyncedCodeUpdates: Array<{ tempCode: string; permanentCode: string; consignmentId: string }>;
  dismissSyncedCodeUpdates: () => void;
}

const SyncContext = createContext<SyncContextType | undefined>(undefined);
const INITIAL_CONSIGNMENT_PAGE_SIZE = 150;
const NETWORK_TIMEOUT_MS = 8000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = NETWORK_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export const SyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'pending' | 'syncing' | 'failed' | 'conflict'>('synced');
  const [offlineQueue, setOfflineQueueState] = useState<SyncOperation[]>([]);
  const [consignments, setConsignments] = useState<Consignment[]>([]);
  const [hasMoreConsignments, setHasMoreConsignments] = useState<boolean>(false);
  const [loadingMoreConsignments, setLoadingMoreConsignments] = useState<boolean>(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [isUsingCache, setIsUsingCache] = useState<boolean>(!navigator.onLine);
  const [lastSyncedCodeUpdates, setLastSyncedCodeUpdates] = useState<
    Array<{ tempCode: string; permanentCode: string; consignmentId: string }>
  >([]);
  const triggerSyncRef = useRef<() => Promise<void>>(async () => {});
  const offlineQueueRef = useRef<SyncOperation[]>([]);
  const syncInFlightRef = useRef<boolean>(false);
  const resyncRequestedRef = useRef<boolean>(false);
  const retryTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef<boolean>(false);

  const dismissSyncedCodeUpdates = useCallback(() => {
    setLastSyncedCodeUpdates([]);
  }, []);

  useEffect(() => {
    offlineQueueRef.current = offlineQueue;
  }, [offlineQueue]);

  // Monitor network status
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      triggerSyncRef.current();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setIsUsingCache(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Load cached queue and datasets from IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    async function hydrateFromIndexedDb() {
      try {
        const [q, c, b, d, v, savedSyncTime] = await Promise.all([
          getOfflineQueue(),
          getCachedConsignments(),
          getMetaDataset<Branch[]>('branches'),
          getMetaDataset<Driver[]>('drivers'),
          getMetaDataset<Vehicle[]>('vehicles'),
          getMetaDataset<string>('lastSyncTime'),
        ]);
        if (cancelled) return;
        hydratedRef.current = true;
        setOfflineQueueState(q);
        offlineQueueRef.current = q;
        if (q.length > 0) setSyncStatus('pending');
        if (c.length > 0) setConsignments(c);
        if (Array.isArray(b)) setBranches(b);
        if (Array.isArray(d)) setDrivers(d);
        if (Array.isArray(v)) setVehicles(v);
        if (typeof savedSyncTime === 'string' && savedSyncTime) {
          setLastSyncTime(savedSyncTime);
        }
        if (!navigator.onLine && c.length > 0) {
          setIsUsingCache(true);
        }
        if (navigator.onLine && q.length > 0) {
          void triggerSyncRef.current();
        }
      } catch (err) {
        console.error('Error loading IndexedDB offline cache:', err);
      }
    }
    hydrateFromIndexedDb();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveQueue = useCallback((queue: SyncOperation[]) => {
    setOfflineQueueState(queue);
    offlineQueueRef.current = queue;
    setSyncStatus(queue.length > 0 ? 'pending' : 'synced');
    void setOfflineQueue(queue);
  }, []);

  // Fetch fresh server data (paginated initial slice for fast startup)
  const refreshData = useCallback(async () => {
    if (!user) return;
    if (!navigator.onLine) {
      setIsUsingCache(true);
      return;
    }

    try {
      const headers = {
        'x-user-id': user.id,
        'x-company-id': user.companyId,
      };

      const [cRes, bRes, dRes, vRes] = await Promise.all([
        fetchWithTimeout(`/api/consignments?limit=${INITIAL_CONSIGNMENT_PAGE_SIZE}&offset=0`, { headers }),
        fetchWithTimeout('/api/branches', { headers }),
        fetchWithTimeout('/api/drivers', { headers }),
        fetchWithTimeout('/api/vehicles', { headers }),
      ]);

      let anySucceeded = false;

      if (cRes.ok) {
        anySucceeded = true;
        const data = await cRes.json();
        const serverRows: Consignment[] = data.consignments || [];
        // Read live IndexedDB queue so startup refresh never drops unsynced local_ records
        const liveQueue = await getOfflineQueue();
        const pendingLocalIds = new Set(
          liveQueue
            .filter((op) => op.opType === 'create_consignment' && op.payload?.localId)
            .map((op) => op.payload.localId as string)
        );
        setConsignments((prev) => {
          const unsyncedLocals = prev.filter((item) => item.id.startsWith('local_') && pendingLocalIds.has(item.id));
          const merged = [...unsyncedLocals, ...serverRows];
          void setCachedConsignments(merged);
          return merged;
        });
        setHasMoreConsignments(Boolean(data.hasMore));
      }

      if (bRes.ok) {
        anySucceeded = true;
        const data = await bRes.json();
        const list = data.branches || [];
        setBranches(list);
        void setMetaDataset('branches', list);
      }

      if (dRes.ok) {
        anySucceeded = true;
        const data = await dRes.json();
        const list = data.drivers || [];
        setDrivers(list);
        void setMetaDataset('drivers', list);
      }

      if (vRes.ok) {
        anySucceeded = true;
        const data = await vRes.json();
        const list = data.vehicles || [];
        setVehicles(list);
        void setMetaDataset('vehicles', list);
      }

      if (anySucceeded) {
        const syncedAt = new Date().toLocaleTimeString();
        setLastSyncTime(syncedAt);
        setIsUsingCache(false);
        void setMetaDataset('lastSyncTime', syncedAt);
      } else {
        setIsUsingCache(true);
      }
    } catch (err) {
      setIsUsingCache(true);
      console.warn('Could not refresh server data (using cached records):', err);
    }
  }, [user]);

  const loadMoreConsignments = useCallback(async () => {
    if (!user || !navigator.onLine || loadingMoreConsignments || !hasMoreConsignments) return;
    setLoadingMoreConsignments(true);
    try {
      const serverCount = consignments.filter((c) => !c.id.startsWith('local_')).length;
      const res = await fetch(
        `/api/consignments?limit=${INITIAL_CONSIGNMENT_PAGE_SIZE}&offset=${serverCount}`,
        {
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        }
      );
      if (res.ok) {
        const data = await res.json();
        const nextRows: Consignment[] = data.consignments || [];
        setConsignments((prev) => {
          const existingIds = new Set(prev.map((p) => p.id));
          const merged = [...prev, ...nextRows.filter((r) => !existingIds.has(r.id))];
          void setCachedConsignments(merged);
          return merged;
        });
        setHasMoreConsignments(Boolean(data.hasMore));
      }
    } catch (err) {
      console.warn('Could not load more consignments:', err);
    } finally {
      setLoadingMoreConsignments(false);
    }
  }, [user, loadingMoreConsignments, hasMoreConsignments, consignments]);

  // Initial data load & automatic sync of any pending offline TEMP- waybills when user logs in online
  useEffect(() => {
    if (!user) return;
    if (navigator.onLine) {
      void triggerSyncRef.current();
    } else {
      setIsUsingCache(true);
    }
  }, [user]);

  // Periodically retry pending offline sync when online (handles flaky networks that never fire 'online')
  useEffect(() => {
    if (!user) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && navigator.onLine && offlineQueueRef.current.length > 0) {
        void triggerSyncRef.current();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const intervalId = window.setInterval(() => {
      if (navigator.onLine && offlineQueueRef.current.length > 0) {
        void triggerSyncRef.current();
      }
    }, 20000);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(intervalId);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [user]);

  // Synchronize queued operations with server (using server resolvedIdMap for temporary local_ IDs)
  const triggerSync = useCallback(async () => {
    if (!user || !navigator.onLine) return;
    if (syncInFlightRef.current) {
      resyncRequestedRef.current = true;
      return;
    }

    const currentQueue = await getOfflineQueue();
    if (currentQueue.length === 0) {
      setSyncStatus('synced');
      await refreshData();
      return;
    }

    syncInFlightRef.current = true;
    resyncRequestedRef.current = false;

    setSyncStatus('syncing');

    try {
      const res = await fetchWithTimeout(
        '/api/sync/batch',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          body: JSON.stringify({ operations: currentQueue }),
        },
        12000
      );

      const data = await res.json();
      if (res.ok && data.success) {
        const resolvedIdMap: Record<string, string> = data.resolvedIdMap || {};
        const resolvedCodeMap: Record<string, string> = data.resolvedCodeMap || {};
        const syncedCodeUpdates: Array<{ tempCode: string; permanentCode: string; consignmentId: string }> = [];

        if (Array.isArray(data.results)) {
          for (const r of data.results) {
            if (
              (r.status === 'synced' || r.success === true) &&
              r.localTempCode &&
              r.resolvedCode &&
              r.localTempCode !== r.resolvedCode
            ) {
              syncedCodeUpdates.push({
                tempCode: String(r.localTempCode),
                permanentCode: String(r.resolvedCode),
                consignmentId: String(r.resolvedId || r.consignment?.id || ''),
              });
            }
          }
        }
        if (syncedCodeUpdates.length === 0 && Object.keys(resolvedCodeMap).length > 0) {
          for (const [tempCode, permanentCode] of Object.entries(resolvedCodeMap)) {
            if (tempCode !== permanentCode) {
              syncedCodeUpdates.push({ tempCode, permanentCode, consignmentId: '' });
            }
          }
        }

        const failedClientOpIds = new Set<string>(
          Array.isArray(data.results)
            ? data.results
                .filter((r: any) => r.status !== 'synced' && r.success !== true && r.clientOpId)
                .map((r: any) => r.clientOpId)
            : []
        );

        const syncedClientOpIds = new Set<string>(
          Array.isArray(data.results)
            ? data.results
                .filter((r: any) => r.status === 'synced' || r.success === true)
                .map((r: any) => r.clientOpId)
            : []
        );

        // Preserve any ops added while this sync was in flight, plus failed ops with resolved IDs rewritten
        const latestQueue = await getOfflineQueue();
        const remaining = latestQueue
          .filter((op) => !syncedClientOpIds.has(op.clientOpId) || failedClientOpIds.has(op.clientOpId))
          .map((op) => {
            const p = { ...(op.payload || {}) };
            if (p.consignmentId && resolvedIdMap[p.consignmentId]) {
              p.consignmentId = resolvedIdMap[p.consignmentId];
            }
            if (p.id && resolvedIdMap[p.id]) {
              p.id = resolvedIdMap[p.id];
            }
            return { ...op, payload: p };
          });

        if (remaining.length > 0) {
          saveQueue(remaining);
          setSyncStatus(failedClientOpIds.size > 0 ? 'failed' : 'pending');
        } else {
          saveQueue([]);
          setSyncStatus('synced');
        }

        if (syncedCodeUpdates.length > 0) {
          setLastSyncedCodeUpdates((prev) => {
            const existingKeys = new Set(prev.map((u) => `${u.tempCode}:${u.permanentCode}`));
            const fresh = syncedCodeUpdates.filter((u) => !existingKeys.has(`${u.tempCode}:${u.permanentCode}`));
            return [...fresh, ...prev].slice(0, 10);
          });
        }

        const syncedAt = new Date().toLocaleTimeString();
        setLastSyncTime(syncedAt);
        setIsUsingCache(false);
        void setMetaDataset('lastSyncTime', syncedAt);

        if (Array.isArray(data.freshConsignments)) {
          const pendingLocalIds = new Set(
            remaining
              .filter((op) => op.opType === 'create_consignment' && op.payload?.localId)
              .map((op) => op.payload.localId as string)
          );
          const paged = data.freshConsignments.slice(0, INITIAL_CONSIGNMENT_PAGE_SIZE);
          setConsignments((prev) => {
            const stillUnsynced = prev.filter(
              (item) => item.id.startsWith('local_') && pendingLocalIds.has(item.id)
            );
            const merged = [...stillUnsynced, ...paged];
            void setCachedConsignments(merged);
            return merged;
          });
          setHasMoreConsignments(data.freshConsignments.length > INITIAL_CONSIGNMENT_PAGE_SIZE);
        } else {
          await refreshData();
        }
      } else {
        setSyncStatus('failed');
      }
    } catch (err) {
      console.error('Batch sync failed:', err);
      setSyncStatus('failed');
    } finally {
      syncInFlightRef.current = false;
      if (resyncRequestedRef.current && navigator.onLine) {
        resyncRequestedRef.current = false;
        void triggerSyncRef.current();
      }
    }
  }, [user, refreshData, saveQueue]);

  useEffect(() => {
    triggerSyncRef.current = triggerSync;
  }, [triggerSync]);

  // Register consignment (Online or Offline with duplicate-safe idempotency key)
  const registerConsignment = async (payload: any) => {
    if (!user) return { success: false, error: 'Not authenticated' };

    const clientOpId =
      typeof payload?.clientOpId === 'string' && payload.clientOpId.trim()
        ? payload.clientOpId.trim()
        : `op_cng_${Date.now()}_${Math.floor(Math.random() * 10000)}`;

    if (navigator.onLine) {
      let serverSucceeded = false;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 8500);
      try {
        const res = await fetch('/api/consignments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          signal: controller.signal,
          body: JSON.stringify({ ...payload, clientOpId }),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          serverSucceeded = true;
          setConsignments((prev) => {
            const exists = prev.some((c) => c.id === data.consignment.id);
            const next = exists
              ? prev.map((c) => (c.id === data.consignment.id ? data.consignment : c))
              : [data.consignment, ...prev];
            void upsertCachedConsignment(data.consignment);
            return next;
          });
          if (data.driver) {
            setDrivers((prev) => {
              const exists = prev.some((d) => d.id === data.driver.id);
              const next = exists
                ? prev.map((d) => (d.id === data.driver.id ? data.driver : d))
                : [data.driver, ...prev];
              void setMetaDataset('drivers', next);
              return next;
            });
          }
          if (data.vehicle) {
            setVehicles((prev) => {
              const exists = prev.some((v) => v.id === data.vehicle.id);
              const next = exists
                ? prev.map((v) => (v.id === data.vehicle.id ? data.vehicle : v))
                : [data.vehicle, ...prev];
              void setMetaDataset('vehicles', next);
              return next;
            });
          }
          setLastSyncTime(new Date().toLocaleTimeString());
          return { success: true, consignment: data.consignment, offlineQueued: false };
        } else if (res.status < 500) {
          return { success: false, error: data.error || 'Registration failed' };
        }
      } catch {
        if (serverSucceeded) {
          return { success: true, offlineQueued: false };
        }
      } finally {
        window.clearTimeout(timeoutId);
      }
    }

    // OFFLINE MODE:
    const tempRef = `TEMP-${Math.floor(1000 + Math.random() * 9000)}`;
    const localId = `local_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const parcelCount = Math.max(1, parseInt(payload.parcelCount, 10) || 1);

    const localConsignment: Consignment = {
      id: localId,
      companyId: user.companyId,
      code: tempRef,
      senderName: payload.senderName || 'Walk-in Consignor',
      senderPhone: payload.senderPhone || '',
      receiverName: payload.receiverName || 'Unspecified Receiver',
      receiverPhone: payload.receiverPhone || '',
      fromCity: payload.fromCity || '',
      toCity: payload.toCity || '',
      driverName: (payload.driverName || '').trim(),
      driverPhone: (payload.driverPhone || '').trim(),
      vehicleNumber: (payload.vehicleNumber || '').trim().toUpperCase(),
      branchId: payload.branchId || user.branchId || '',
      registeredByUserId: user.id,
      registeredByName: user.fullName,
      parcelCount,
      collectedCount: 0,
      remainingCount: parcelCount,
      status: payload.isDamaged ? 'damaged' : 'in_storage',
      storageLocation: payload.storageLocation || 'Storehouse',
      description: payload.description || '',
      photos: payload.photos || [],
      isDamaged: !!payload.isDamaged,
      damageNotes: payload.damageNotes || '',
      damagePhotos: payload.damagePhotos || [],
      waybillPaymentStatus: payload.waybillPaymentStatus,
      waybillPrice: payload.waybillPrice,
      storekeepingPaymentStatus: payload.storekeepingPaymentStatus,
      storekeepingPrice: payload.storekeepingPrice,
      receivedAt: payload.receivedAt || new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const existingQueuedOp = offlineQueueRef.current.find(
      (op) => op.opType === 'create_consignment' && op.clientOpId === clientOpId
    );
    if (existingQueuedOp) {
      const existingLocal = consignments.find((c) => c.id === existingQueuedOp.payload?.localId);
      return { success: true, consignment: existingLocal, offlineQueued: true };
    }

    const newOp: SyncOperation = {
      id: clientOpId,
      clientOpId,
      opType: 'create_consignment',
      payload: { ...payload, localId, localTempCode: tempRef },
      timestamp: new Date().toISOString(),
      status: 'pending',
    };

    saveQueue([...offlineQueueRef.current, newOp]);

    setConsignments((prev) => {
      if (prev.some((c) => c.id === localId)) return prev;
      return [localConsignment, ...prev];
    });
    void upsertCachedConsignment(localConsignment);

    // If the browser still reports online (e.g. flaky 3G timeout), schedule an automatic background retry
    if (navigator.onLine) {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        if (navigator.onLine && offlineQueueRef.current.length > 0) {
          void triggerSyncRef.current();
        }
      }, 8000);
    }

    return { success: true, consignment: localConsignment, offlineQueued: true };
  };

  // Record Collection (Online or Offline)
  const recordCollection = async (consignmentId: string, payload: any) => {
    if (!user) return { success: false, error: 'Not authenticated' };

    const clientOpId = `op_col_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    if (navigator.onLine && !consignmentId.startsWith('local_')) {
      try {
        const res = await fetch(`/api/consignments/${consignmentId}/collect`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          await refreshData();
          return { success: true };
        } else {
          return { success: false, error: data.error || 'Collection recording failed' };
        }
      } catch {
        // Fallback to offline
      }
    }

    const target = consignments.find((c) => c.id === consignmentId);
    if (!target) return { success: false, error: 'Consignment not found in local cache' };

    const qty = parseInt(payload.quantity, 10);
    if (qty > target.remainingCount) {
      return { success: false, error: `Cannot collect ${qty}. Only ${target.remainingCount} remaining.` };
    }

    const updatedConsignments = consignments.map((c) => {
      if (c.id === consignmentId) {
        const nextCol = c.collectedCount + qty;
        const nextRem = c.parcelCount - nextCol;
        const updated: Consignment = {
          ...c,
          collectedCount: nextCol,
          remainingCount: nextRem,
          status: (nextRem === 0 ? 'collected' : 'partially_collected') as any,
          waybillPaymentStatus: payload.markWaybillPaid ? 'paid' : c.waybillPaymentStatus,
          waybillPrice:
            payload.markWaybillPaid && payload.waybillAmountPaid !== undefined
              ? Number(payload.waybillAmountPaid)
              : c.waybillPrice,
          storekeepingPaymentStatus: payload.markStorekeepingPaid ? 'paid' : c.storekeepingPaymentStatus,
          storekeepingPrice:
            payload.markStorekeepingPaid && payload.storekeepingAmountPaid !== undefined
              ? Number(payload.storekeepingAmountPaid)
              : c.storekeepingPrice,
          updatedAt: new Date().toISOString(),
        };
        void upsertCachedConsignment(updated);
        return updated;
      }
      return c;
    });

    setConsignments(updatedConsignments);

    const newOp: SyncOperation = {
      id: clientOpId,
      clientOpId,
      opType: 'record_collection',
      payload: { ...payload, consignmentId },
      timestamp: new Date().toISOString(),
      status: 'pending',
    };

    saveQueue([...offlineQueueRef.current, newOp]);
    return { success: true };
  };

  // Record Damage (Online or Offline)
  const recordDamage = async (consignmentId: string, payload: any) => {
    if (!user) return { success: false, error: 'Not authenticated' };

    const clientOpId = `op_dmg_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    if (navigator.onLine && !consignmentId.startsWith('local_')) {
      try {
        const res = await fetch(`/api/consignments/${consignmentId}/damage`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          body: JSON.stringify(payload),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          await refreshData();
          return { success: true };
        } else {
          return { success: false, error: data.error || 'Damage recording failed' };
        }
      } catch {
        // Fallback to offline
      }
    }

    const updatedConsignments = consignments.map((c) => {
      if (c.id === consignmentId) {
        const updated: Consignment = {
          ...c,
          isDamaged: true,
          damageNotes: `${c.damageNotes ? c.damageNotes + ' | ' : ''}${payload.description}`,
          damagePhotos: [...(c.damagePhotos || []), ...(payload.photos || [])],
          status: (c.remainingCount > 0 ? 'damaged' : c.status) as any,
          updatedAt: new Date().toISOString(),
        };
        void upsertCachedConsignment(updated);
        return updated;
      }
      return c;
    });

    setConsignments(updatedConsignments);

    const newOp: SyncOperation = {
      id: clientOpId,
      clientOpId,
      opType: 'record_damage',
      payload: { ...payload, consignmentId },
      timestamp: new Date().toISOString(),
      status: 'pending',
    };

    saveQueue([...offlineQueueRef.current, newOp]);
    return { success: true };
  };

  // Update Consignment (Online or Offline)
  const updateConsignment = async (id: string, updates: any) => {
    if (!user) return { success: false, error: 'Not authenticated' };

    if (navigator.onLine && !id.startsWith('local_')) {
      try {
        const res = await fetch(`/api/consignments/${id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
          body: JSON.stringify(updates),
        });

        const data = await res.json();
        if (res.ok && data.success) {
          await refreshData();
          return { success: true };
        } else {
          return { success: false, error: data.error || 'Update failed' };
        }
      } catch {
        // Fallback to offline queue
      }
    }

    const updatedConsignments = consignments.map((c) => {
      if (c.id === id) {
        const updated = { ...c, ...updates, updatedAt: new Date().toISOString() };
        void upsertCachedConsignment(updated);
        return updated;
      }
      return c;
    });

    setConsignments(updatedConsignments);

    const clientOpId = `op_upd_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    saveQueue([
      ...offlineQueueRef.current,
      {
        id: clientOpId,
        clientOpId,
        opType: 'update_consignment',
        payload: { id, updates },
        timestamp: new Date().toISOString(),
        status: 'pending',
      },
    ]);

    return { success: true };
  };

  // Delete Consignment (Online or Offline)
  const deleteConsignment = async (id: string) => {
    if (!user) return { success: false, error: 'Not authenticated' };

    const updated = consignments.filter((c) => c.id !== id);
    setConsignments(updated);
    void deleteCachedConsignment(id);

    if (navigator.onLine && !id.startsWith('local_')) {
      try {
        const res = await fetch(`/api/consignments/${id}`, {
          method: 'DELETE',
          headers: {
            'x-user-id': user.id,
            'x-company-id': user.companyId,
          },
        });
        if (res.ok) {
          await refreshData();
          return { success: true };
        } else {
          const data = await res.json();
          return { success: false, error: data.error || 'Failed to delete consignment' };
        }
      } catch {
        // Fall back to offline queue
      }
    }

    // If deleting an unsynced local_ record that hasn't hit the server yet, prune its pending create ops too
    if (id.startsWith('local_')) {
      const pruned = offlineQueueRef.current.filter(
        (op) => op.payload?.localId !== id && op.payload?.consignmentId !== id && op.payload?.id !== id
      );
      saveQueue(pruned);
      return { success: true };
    }

    const clientOpId = `op_del_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    saveQueue([
      ...offlineQueueRef.current,
      {
        id: clientOpId,
        clientOpId,
        opType: 'delete_consignment',
        payload: { id },
        timestamp: new Date().toISOString(),
        status: 'pending',
      },
    ]);

    return { success: true };
  };

  const lookupDriverByMotor = async (
    motorNumber: string
  ): Promise<{ matched: boolean; driver: Driver | null; error?: string }> => {
    const cleanMotor = motorNumber.trim().toUpperCase();
    if (!cleanMotor) {
      return { matched: false, driver: null, error: 'Please enter a motor number.' };
    }

    if (navigator.onLine && user) {
      try {
        const res = await fetch(
          `/api/drivers/lookup?motorNumber=${encodeURIComponent(cleanMotor)}`,
          {
            headers: {
              'x-user-id': user.id,
              'x-company-id': user.companyId,
            },
          }
        );
        const data = await res.json();
        if (res.ok) {
          return {
            matched: Boolean(data.matched && data.driver),
            driver: data.driver || null,
          };
        }
        return {
          matched: false,
          driver: null,
          error: data.error || 'Unable to verify motor number.',
        };
      } catch {
        // Fallback to local cached company records below if fetch fails
      }
    }

    const byDriver = drivers.find(
      (d) => (d.motorNumber || '').trim().toUpperCase() === cleanMotor
    );
    if (byDriver) {
      return { matched: true, driver: byDriver };
    }

    const matchedVehicle = vehicles.find(
      (v) => v.vehicleNumber.trim().toUpperCase() === cleanMotor && v.driverId
    );
    if (matchedVehicle?.driverId) {
      const linkedDriver = drivers.find((d) => d.id === matchedVehicle.driverId);
      if (linkedDriver) {
        return { matched: true, driver: linkedDriver };
      }
    }

    return { matched: false, driver: null };
  };

  return (
    <SyncContext.Provider
      value={{
        isOnline,
        syncStatus,
        pendingCount: offlineQueue.length,
        consignments,
        hasMoreConsignments,
        loadingMoreConsignments,
        loadMoreConsignments,
        branches,
        drivers,
        vehicles,
        refreshData,
        triggerSync,
        registerConsignment,
        recordCollection,
        recordDamage,
        updateConsignment,
        deleteConsignment,
        lookupDriverByMotor,
        lastSyncTime,
        isUsingCache,
        lastSyncedCodeUpdates,
        dismissSyncedCodeUpdates,
      }}
    >
      {children}
    </SyncContext.Provider>
  );
};

export const useSync = () => {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSync must be used within a SyncProvider');
  }
  return context;
};
