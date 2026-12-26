import React, { useState, useMemo } from 'react';
import { useSync } from '../context/SyncContext';
import { useAuth } from '../context/AuthContext';
import { Consignment, Driver, Vehicle } from '../types';
import {
  Phone,
  Package,
  History,
  PlusCircle,
  Search,
  X,
  User,
  Car,
  AlertTriangle,
  Pencil,
  Check,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface DriversFleetViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
}

export const DriversFleetView: React.FC<DriversFleetViewProps> = ({ onSelectConsignment }) => {
  const { drivers, vehicles, consignments, refreshData } = useSync();
  const { user } = useAuth();

  const [activeTab, setActiveTab] = useState<'drivers' | 'vehicles'>('drivers');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);
  const [driverHistorySearch, setDriverHistorySearch] = useState('');

  const [selectedVehicle, setSelectedVehicle] = useState<Vehicle | null>(null);
  const [vehicleHistorySearch, setVehicleHistorySearch] = useState('');

  const [showAddDriverModal, setShowAddDriverModal] = useState(false);
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverPhone, setNewDriverPhone] = useState('');
  const [newDriverMotorNumber, setNewDriverMotorNumber] = useState('');
  const [addingDriver, setAddingDriver] = useState(false);
  const [driverFormError, setDriverFormError] = useState<string | null>(null);

  const [isEditingDriver, setIsEditingDriver] = useState(false);
  const [editDriverName, setEditDriverName] = useState('');
  const [editDriverPhone, setEditDriverPhone] = useState('');
  const [editDriverMotorNumber, setEditDriverMotorNumber] = useState('');
  const [savingDriverEdit, setSavingDriverEdit] = useState(false);
  const [driverEditError, setDriverEditError] = useState<string | null>(null);

  const [showAddVehicleModal, setShowAddVehicleModal] = useState(false);
  const [newVehicleNumber, setNewVehicleNumber] = useState('');
  const [newVehicleType, setNewVehicleType] = useState('Commercial Bus / Van');
  const [newVehicleDriverId, setNewVehicleDriverId] = useState('');
  const [addingVehicle, setAddingVehicle] = useState(false);
  const [vehicleFormError, setVehicleFormError] = useState<string | null>(null);

  const driverStats = useMemo(() => {
    return drivers.map((d) => {
      const dConsignments = consignments.filter(
        (c) => c.driverId === d.id || (c.driverName && c.driverName.toLowerCase() === d.fullName.toLowerCase())
      );
      const totalParcels = dConsignments.reduce((sum, c) => sum + c.parcelCount, 0);
      const damaged = dConsignments.filter((c) => c.isDamaged);
      const associatedVehicles = Array.from(
        new Set(
          [
            d.motorNumber ? d.motorNumber.trim().toUpperCase() : '',
            ...dConsignments.map((c) => (c.vehicleNumber ? c.vehicleNumber.trim().toUpperCase() : '')),
          ].filter(Boolean)
        )
      ) as string[];

      return {
        driver: d,
        totalConsignments: dConsignments.length,
        totalParcels,
        damagedCount: damaged.length,
        damageRate: dConsignments.length > 0 ? Math.round((damaged.length / dConsignments.length) * 100) : 0,
        associatedVehicles,
        consignments: dConsignments,
      };
    });
  }, [drivers, consignments]);

  const vehicleStats = useMemo(() => {
    return vehicles.map((v) => {
      const vConsignments = consignments.filter(
        (c) => c.vehicleNumber && c.vehicleNumber.toUpperCase() === v.vehicleNumber.toUpperCase()
      );
      const totalParcels = vConsignments.reduce((sum, c) => sum + c.parcelCount, 0);
      const damaged = vConsignments.filter((c) => c.isDamaged);
      const associatedDrivers = Array.from(new Set(vConsignments.map((c) => c.driverName).filter(Boolean))) as string[];

      return {
        vehicle: v,
        totalConsignments: vConsignments.length,
        totalParcels,
        damagedCount: damaged.length,
        damageRate: vConsignments.length > 0 ? Math.round((damaged.length / vConsignments.length) * 100) : 0,
        associatedDrivers,
        consignments: vConsignments,
      };
    });
  }, [vehicles, consignments]);

  const filteredDriverStats = useMemo(() => {
    if (!searchQuery.trim()) return driverStats;
    const q = searchQuery.toLowerCase().trim();
    return driverStats.filter(
      (item) =>
        item.driver.fullName.toLowerCase().includes(q) ||
        item.driver.phoneNumber.includes(q) ||
        (item.driver.motorNumber && item.driver.motorNumber.toLowerCase().includes(q)) ||
        item.associatedVehicles.some((v) => v && v.toLowerCase().includes(q))
    );
  }, [driverStats, searchQuery]);

  const filteredVehicleStats = useMemo(() => {
    if (!searchQuery.trim()) return vehicleStats;
    const q = searchQuery.toLowerCase().trim();
    return vehicleStats.filter(
      (item) =>
        item.vehicle.vehicleNumber.toLowerCase().includes(q) ||
        item.vehicle.vehicleType.toLowerCase().includes(q) ||
        item.associatedDrivers.some((d) => d && d.toLowerCase().includes(q))
    );
  }, [vehicleStats, searchQuery]);

  const selectedDriverConsignments = useMemo(() => {
    if (!selectedDriver) return [];
    let list = consignments.filter(
      (c) => c.driverId === selectedDriver.id || (c.driverName && c.driverName.toLowerCase() === selectedDriver.fullName.toLowerCase())
    );
    if (driverHistorySearch.trim()) {
      const q = driverHistorySearch.toLowerCase().trim();
      list = list.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          (c.vehicleNumber && c.vehicleNumber.toLowerCase().includes(q)) ||
          (c.receiverName && c.receiverName.toLowerCase().includes(q)) ||
          (c.senderName && c.senderName.toLowerCase().includes(q)) ||
          (c.storageLocation && c.storageLocation.toLowerCase().includes(q))
      );
    }
    return list;
  }, [selectedDriver, consignments, driverHistorySearch]);

  const selectedVehicleConsignments = useMemo(() => {
    if (!selectedVehicle) return [];
    let list = consignments.filter(
      (c) => c.vehicleNumber && c.vehicleNumber.toUpperCase() === selectedVehicle.vehicleNumber.toUpperCase()
    );
    if (vehicleHistorySearch.trim()) {
      const q = vehicleHistorySearch.toLowerCase().trim();
      list = list.filter(
        (c) =>
          c.code.toLowerCase().includes(q) ||
          (c.driverName && c.driverName.toLowerCase().includes(q)) ||
          (c.receiverName && c.receiverName.toLowerCase().includes(q)) ||
          (c.senderName && c.senderName.toLowerCase().includes(q)) ||
          (c.storageLocation && c.storageLocation.toLowerCase().includes(q))
      );
    }
    return list;
  }, [selectedVehicle, consignments, vehicleHistorySearch]);

  const handleCreateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setDriverFormError(null);
    if (!newDriverName.trim() || !newDriverPhone.trim() || !newDriverMotorNumber.trim()) {
      setDriverFormError("Driver's name, phone number, and motor number are all required.");
      return;
    }
    try {
      setAddingDriver(true);
      const res = await fetch('/api/drivers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
        body: JSON.stringify({
          fullName: newDriverName.trim(),
          phoneNumber: newDriverPhone.trim(),
          motorNumber: newDriverMotorNumber.trim().toUpperCase(),
        }),
      });
      if (res.ok) {
        await refreshData();
        setNewDriverName('');
        setNewDriverPhone('');
        setNewDriverMotorNumber('');
        setDriverFormError(null);
        setShowAddDriverModal(false);
      } else {
        const err = await res.json();
        setDriverFormError(err.error || 'Failed to create driver.');
      }
    } catch (e: any) {
      setDriverFormError(e.message || 'Error creating driver.');
    } finally {
      setAddingDriver(false);
    }
  };

  const openDriverModal = (driver: Driver) => {
    setSelectedDriver(driver);
    setDriverHistorySearch('');
    setIsEditingDriver(false);
    setDriverEditError(null);
    setEditDriverName(driver.fullName);
    setEditDriverPhone(driver.phoneNumber);
    setEditDriverMotorNumber(driver.motorNumber || '');
  };

  const handleUpdateDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDriver) return;
    setDriverEditError(null);
    if (!editDriverName.trim() || !editDriverPhone.trim()) {
      setDriverEditError("Driver's name and phone number are required.");
      return;
    }
    try {
      setSavingDriverEdit(true);
      const res = await fetch(`/api/drivers/${selectedDriver.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
        body: JSON.stringify({
          fullName: editDriverName.trim(),
          phoneNumber: editDriverPhone.trim(),
          motorNumber: editDriverMotorNumber.trim().toUpperCase(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.driver) {
        setSelectedDriver(data.driver);
        setIsEditingDriver(false);
        await refreshData();
      } else {
        setDriverEditError(data.error || 'Failed to update driver.');
      }
    } catch (e: any) {
      setDriverEditError(e.message || 'Error updating driver.');
    } finally {
      setSavingDriverEdit(false);
    }
  };

  const handleCreateVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setVehicleFormError(null);
    if (!newVehicleNumber.trim()) {
      setVehicleFormError('Vehicle number/plate is required.');
      return;
    }
    try {
      setAddingVehicle(true);
      const res = await fetch('/api/vehicles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-id': user?.id || '',
          'x-company-id': user?.companyId || '',
        },
        body: JSON.stringify({
          vehicleNumber: newVehicleNumber.trim().toUpperCase(),
          vehicleType: newVehicleType,
          driverId: newVehicleDriverId || undefined,
        }),
      });
      if (res.ok) {
        await refreshData();
        setNewVehicleNumber('');
        setNewVehicleDriverId('');
        setVehicleFormError(null);
        setShowAddVehicleModal(false);
      } else {
        const err = await res.json();
        setVehicleFormError(err.error || 'Failed to register vehicle.');
      }
    } catch (e: any) {
      setVehicleFormError(e.message || 'Error registering vehicle.');
    } finally {
      setAddingVehicle(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header & Controls */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Fleet &amp; Carrier Network</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Drivers &amp; Fleet Logistics
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Historical delivery logs, parcel volume handled, and transit damage performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="inline-flex p-1 bg-white/10 rounded-xl border border-white/15">
            <button
              type="button"
              onClick={() => setActiveTab('drivers')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                activeTab === 'drivers'
                  ? 'bg-[#2457D6] text-white shadow-sm'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              Drivers ({drivers.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('vehicles')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                activeTab === 'vehicles'
                  ? 'bg-[#2457D6] text-white shadow-sm'
                  : 'text-slate-200 hover:text-white'
              }`}
            >
              Vehicles ({vehicles.length})
            </button>
          </div>

          {user?.permissions.canRegister && (
            <>
              {activeTab === 'drivers' ? (
                <button
                  type="button"
                  onClick={() => {
                    setDriverFormError(null);
                    setShowAddDriverModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 bg-white hover:bg-[#EEF4FF] text-[#101C36] px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  <PlusCircle className="w-4 h-4 text-[#2457D6]" />
                  <span>Add Driver</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setVehicleFormError(null);
                    setShowAddVehicleModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 bg-white hover:bg-[#EEF4FF] text-[#101C36] px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  <PlusCircle className="w-4 h-4 text-[#2457D6]" />
                  <span>Add Vehicle</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Search Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#DCE6FA] shadow-2xs">
        <div className="relative">
          <Search className="w-4 h-4 text-[#2457D6] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={
              activeTab === 'drivers'
                ? 'Search drivers by name, phone, or vehicle number...'
                : 'Search fleet vehicles by plate number or driver...'
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-8 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#101C36] text-xs cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* DRIVERS VIEW */}
      {activeTab === 'drivers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredDriverStats.length === 0 ? (
            <div className="col-span-full py-12 text-center text-slate-500 bg-white rounded-3xl border border-[#DCE6FA]">
              <User className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
              <p className="font-bold text-sm text-[#101C36]">No drivers found matching your search</p>
              <p className="text-xs text-slate-500 mt-1">Try a different name or phone number.</p>
            </div>
          ) : (
            filteredDriverStats.map((item) => {
              const rateDot =
                item.damageRate === 0
                  ? 'bg-emerald-600'
                  : item.damageRate < 10
                  ? 'bg-[#FF922E]'
                  : 'bg-rose-600';
              const rateText =
                item.damageRate === 0
                  ? 'text-emerald-700'
                  : item.damageRate < 10
                  ? 'text-[#B85908]'
                  : 'text-rose-700';

              return (
                <div
                  key={item.driver.id}
                  onClick={() => openDriverModal(item.driver)}
                  className="bg-white rounded-2xl border border-[#DCE6FA] p-5 hover:border-[#2457D6]/40 hover:shadow-md transition-all flex flex-col justify-between gap-4 cursor-pointer group"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-base text-[#101C36] group-hover:text-[#2457D6] transition-colors">
                          {item.driver.fullName}
                        </h3>
                        <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 tabular-nums flex-wrap">
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3 h-3 text-[#2457D6]" />
                            <span>{item.driver.phoneNumber}</span>
                          </span>
                          {item.driver.motorNumber && (
                            <span className="font-mono font-bold text-[11px] px-2 py-0.5 rounded-md bg-[#EEF4FF] text-[#2457D6] border border-[#C5D6F5]">
                              Motor: {item.driver.motorNumber}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold tabular-nums shrink-0 ${rateText}`}>
                        <span className={`w-2 h-2 rounded-full ${rateDot}`} />
                        <span>{item.damageRate}% Damage</span>
                      </span>
                    </div>

                    {/* Unified Hairline KPI Row */}
                    <div className="grid grid-cols-3 divide-x divide-[#C5D6F5] text-center bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl py-2.5 text-xs">
                      <div>
                        <span className="text-[11px] text-slate-500 block">Deliveries</span>
                        <span className="font-bold text-[#101C36] tabular-nums">{item.totalConsignments}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Parcels</span>
                        <span className="font-bold text-[#2457D6] tabular-nums">{item.totalParcels}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Damaged</span>
                        <span className="font-bold text-rose-600 tabular-nums">{item.damagedCount}</span>
                      </div>
                    </div>

                    <div>
                      <span className="text-xs font-semibold text-slate-500 block mb-1.5">
                        Motor / Fleet Vehicles
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {item.associatedVehicles.length > 0 ? (
                          item.associatedVehicles.map((v) => (
                            <span
                              key={v}
                              className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-[#EEF4FF] text-[#101C36] border border-[#C5D6F5]"
                            >
                              {v}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs text-slate-400">No motor number logged</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#DCE6FA]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDriverModal(item.driver);
                      }}
                      className="w-full py-2 min-h-[40px] bg-[#EEF4FF] hover:bg-[#2457D6] text-[#101C36] hover:text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer group-hover:bg-[#EEF4FF] group-hover:text-[#2457D6]"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Open Driver Manifest</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* FLEET VEHICLES VIEW */}
      {activeTab === 'vehicles' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredVehicleStats.length === 0 ? (
            <div className="col-span-full py-12 text-center text-slate-500 bg-white rounded-3xl border border-[#DCE6FA]">
              <Car className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
              <p className="font-bold text-sm text-[#101C36]">No vehicles found matching your search</p>
              <p className="text-xs text-slate-500 mt-1">Check the plate number or add a new vehicle.</p>
            </div>
          ) : (
            filteredVehicleStats.map((item) => {
              const rateDot = item.damageRate === 0 ? 'bg-emerald-600' : 'bg-[#FF922E]';
              const rateText = item.damageRate === 0 ? 'text-emerald-700' : 'text-[#B85908]';

              return (
                <div
                  key={item.vehicle.id}
                  onClick={() => {
                    setSelectedVehicle(item.vehicle);
                    setVehicleHistorySearch('');
                  }}
                  className="bg-white rounded-2xl border border-[#DCE6FA] p-5 hover:border-[#2457D6]/40 hover:shadow-md transition-all flex flex-col justify-between gap-4 cursor-pointer group"
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold text-base text-[#2457D6] block">
                          {item.vehicle.vehicleNumber}
                        </span>
                        <span className="text-xs text-slate-500 mt-0.5 block">
                          {item.vehicle.vehicleType}
                        </span>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 text-xs font-bold tabular-nums shrink-0 ${rateText}`}>
                        <span className={`w-2 h-2 rounded-full ${rateDot}`} />
                        <span>{item.damageRate}% Damage</span>
                      </span>
                    </div>

                    <div className="grid grid-cols-3 divide-x divide-[#C5D6F5] text-center bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl py-2.5 text-xs">
                      <div>
                        <span className="text-[11px] text-slate-500 block">Trips</span>
                        <span className="font-bold text-[#101C36] tabular-nums">{item.totalConsignments}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Parcels</span>
                        <span className="font-bold text-[#2457D6] tabular-nums">{item.totalParcels}</span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-500 block">Damaged</span>
                        <span className="font-bold text-rose-600 tabular-nums">{item.damagedCount}</span>
                      </div>
                    </div>

                    <div>
                      <span className="text-xs font-semibold text-slate-500 block mb-1.5">
                        Drivers Logged
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {item.associatedDrivers.length > 0 ? (
                          item.associatedDrivers.map((d) => (
                            <span
                              key={d}
                              className="text-xs font-semibold px-2.5 py-0.5 rounded-lg bg-[#EEF4FF] text-[#101C36] border border-[#C5D6F5]"
                            >
                              {d}
                            </span>
                          ))
                        ) : (
                          <span className="text-xs text-slate-400">No driver logged</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#DCE6FA]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVehicle(item.vehicle);
                        setVehicleHistorySearch('');
                      }}
                      className="w-full py-2 min-h-[40px] bg-[#EEF4FF] hover:bg-[#DCE6FA] text-[#101C36] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <History className="w-3.5 h-3.5 text-[#2457D6]" />
                      <span>View Delivery Manifest</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* DRIVER PROFILE & MANIFEST MODAL */}
      {selectedDriver && (
        <ModalPortal onClose={() => setSelectedDriver(null)}>
          <div
            onClick={() => setSelectedDriver(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#DCE6FA] overflow-hidden animate-stoq-modal"
            >
            <div className="bg-[#101C36] text-white px-6 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 text-[#FF922E] flex items-center justify-center shrink-0">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex flex-wrap items-center gap-2">
                    <span>Driver Profile: {selectedDriver.fullName}</span>
                    {selectedDriver.motorNumber && (
                      <span className="font-mono text-xs text-[#FF922E] bg-white/10 px-2 py-0.5 rounded-lg">
                        Motor {selectedDriver.motorNumber}
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-slate-300 tabular-nums mt-0.5">
                    {selectedDriver.phoneNumber} · ID {selectedDriver.id}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(user?.permissions.canRegister || user?.permissions.canEdit || user?.role === 'admin') && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditingDriver((prev) => !prev);
                      setDriverEditError(null);
                      setEditDriverName(selectedDriver.fullName);
                      setEditDriverPhone(selectedDriver.phoneNumber);
                      setEditDriverMotorNumber(selectedDriver.motorNumber || '');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#FF922E]" />
                    <span>{isEditingDriver ? 'Cancel Edit' : 'Edit Driver'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedDriver(null)}
                  className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {isEditingDriver && (
              <form onSubmit={handleUpdateDriver} className="px-6 py-4 bg-white border-b border-[#DCE6FA] space-y-3">
                {driverEditError && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{driverEditError}</span>
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#101C36] mb-1">Driver Full Name *</label>
                    <input
                      type="text"
                      required
                      value={editDriverName}
                      onChange={(e) => setEditDriverName(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#101C36] mb-1">Phone Number *</label>
                    <input
                      type="tel"
                      required
                      value={editDriverPhone}
                      onChange={(e) => setEditDriverPhone(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#101C36] mb-1">Motor Number</label>
                    <input
                      type="text"
                      placeholder="e.g. 049 or KJA-821XA"
                      value={editDriverMotorNumber}
                      onChange={(e) => setEditDriverMotorNumber(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 text-xs bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl font-mono text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingDriver(false)}
                    className="px-3.5 py-1.5 text-xs font-bold bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] rounded-xl hover:bg-[#DCE6FA] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingDriverEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold bg-[#2457D6] hover:bg-[#1D46B8] text-white rounded-xl disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{savingDriverEdit ? 'Saving...' : 'Save Changes'}</span>
                  </button>
                </div>
              </form>
            )}

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-b border-[#DCE6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-bold text-[#101C36] tabular-nums">
                Total Deliveries: {selectedDriverConsignments.length}
              </span>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-[#2457D6] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter driver consignments..."
                  value={driverHistorySearch}
                  onChange={(e) => setDriverHistorySearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:border-[#2457D6] focus:outline-none"
                />
              </div>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {selectedDriverConsignments.length === 0 ? (
                <div className="text-center py-10 text-slate-500">
                  <Package className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
                  <p className="text-sm font-bold text-[#101C36]">No consignment records for this driver.</p>
                </div>
              ) : (
                <div className="divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl overflow-hidden">
                  {selectedDriverConsignments.map((c) => (
                    <div
                      key={c.id}
                      onClick={() => {
                        setSelectedDriver(null);
                        onSelectConsignment(c);
                      }}
                      className="p-4 bg-white hover:bg-[#EEF4FF]/65 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors"
                    >
                      <div>
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-bold text-[#2457D6] text-xs">
                            {c.code}
                          </span>
                          <span className="font-bold text-[#101C36] text-xs">
                            Receiver: {c.receiverName || 'Unspecified'}
                          </span>
                          <span className="text-xs text-slate-500 capitalize">
                            · {(c.status === 'dispatched' ? 'in_storage' : c.status).replace('_', ' ')}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                          <span>
                            Vehicle: <strong className="font-mono text-[#101C36]">{c.vehicleNumber}</strong>
                          </span>
                          <span>·</span>
                          <span className="tabular-nums">{new Date(c.receivedAt).toLocaleDateString()}</span>
                          {c.storageLocation && (
                            <>
                              <span>·</span>
                              <span>Shelf: {c.storageLocation}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-right shrink-0">
                        <div className="tabular-nums">
                          <span className="font-bold text-[#101C36] text-xs block">
                            {c.parcelCount} parcels
                          </span>
                          <span className="text-xs text-[#2457D6]">
                            {c.remainingCount} in store
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#2457D6]">Inspect</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-t border-[#DCE6FA] flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedDriver(null)}
                className="px-4 py-2 bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* VEHICLE MANIFEST MODAL */}
      {selectedVehicle && (
        <ModalPortal onClose={() => setSelectedVehicle(null)}>
          <div
            onClick={() => setSelectedVehicle(null)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[100] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#DCE6FA] overflow-hidden animate-stoq-modal"
            >
            <div className="bg-[#101C36] text-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 text-[#FF922E] flex items-center justify-center">
                  <Car className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <span>Vehicle Manifest</span>
                    <span className="font-mono text-sm text-[#FF922E] bg-white/10 px-2 py-0.5 rounded-lg">
                      {selectedVehicle.vehicleNumber}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-300 mt-0.5">{selectedVehicle.vehicleType}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedVehicle(null)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-b border-[#DCE6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span className="text-xs font-bold text-[#101C36] tabular-nums">
                Deliveries Logged: {selectedVehicleConsignments.length}
              </span>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-[#2457D6] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Filter vehicle manifest..."
                  value={vehicleHistorySearch}
                  onChange={(e) => setVehicleHistorySearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:border-[#2457D6] focus:outline-none"
                />
              </div>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {selectedVehicleConsignments.length === 0 ? (
                <div className="text-center py-10 text-slate-500">
                  <Package className="w-10 h-10 mx-auto text-[#C5D6F5] mb-2" />
                  <p className="text-sm font-bold text-[#101C36]">No consignment records for this vehicle.</p>
                </div>
              ) : (
                <div className="divide-y divide-[#EEF4FF] border border-[#DCE6FA] rounded-2xl overflow-hidden">
                  {selectedVehicleConsignments.map((c) => (
                    <div
                      key={c.id}
                      onClick={() => {
                        setSelectedVehicle(null);
                        onSelectConsignment(c);
                      }}
                      className="p-4 bg-white hover:bg-[#EEF4FF]/65 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 transition-colors"
                    >
                      <div>
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono font-bold text-[#2457D6] text-xs">{c.code}</span>
                          <span className="font-bold text-[#101C36] text-xs">
                            Driver: {c.driverName}
                          </span>
                          <span className="text-xs text-slate-500 capitalize">
                            · {(c.status === 'dispatched' ? 'in_storage' : c.status).replace('_', ' ')}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-1 flex flex-wrap gap-2">
                          <span>Receiver: {c.receiverName || 'Unspecified'}</span>
                          <span>·</span>
                          <span className="tabular-nums">{new Date(c.receivedAt).toLocaleDateString()}</span>
                          {c.storageLocation && (
                            <>
                              <span>·</span>
                              <span>Shelf: {c.storageLocation}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 text-right shrink-0">
                        <div className="tabular-nums">
                          <span className="font-bold text-[#101C36] text-xs block">
                            {c.parcelCount} parcels
                          </span>
                          <span className="text-xs text-[#2457D6]">
                            {c.remainingCount} in store
                          </span>
                        </div>
                        <span className="text-xs font-bold text-[#2457D6]">Inspect</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 bg-[#EEF4FF] border-t border-[#DCE6FA] flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedVehicle(null)}
                className="px-4 py-2 bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] font-bold rounded-xl text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* ADD DRIVER MODAL */}
      {showAddDriverModal && (
        <ModalPortal onClose={() => setShowAddDriverModal(false)}>
          <div
            onClick={() => setShowAddDriverModal(false)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[110] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto overscroll-contain shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
            <div className="px-6 py-4 bg-[#101C36] text-white flex justify-between items-center">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <User className="w-4 h-4 text-[#FF922E]" />
                <span>Register Carrier Driver</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAddDriverModal(false)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDriver} className="p-6 space-y-4">
              {driverFormError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{driverFormError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">Driver Full Name *</label>
                <input
                  type="text"
                  required
                  placeholder="Driver full name"
                  value={newDriverName}
                  onChange={(e) => setNewDriverName(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">Phone Number *</label>
                <input
                  type="tel"
                  required
                  placeholder="e.g. +234 803 123 4567"
                  value={newDriverPhone}
                  onChange={(e) => setNewDriverPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Driver&apos;s Motor Number *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 049, BUS-402, KJA-821XA"
                  value={newDriverMotorNumber}
                  onChange={(e) => setNewDriverMotorNumber(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl font-mono text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Used to automatically recognize this driver when recording consignments.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE6FA]">
                <button
                  type="button"
                  onClick={() => setShowAddDriverModal(false)}
                  className="px-4 py-2 min-h-[42px] text-xs font-bold bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] rounded-xl hover:bg-[#DCE6FA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingDriver}
                  className="px-5 py-2 min-h-[42px] text-xs font-bold bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white rounded-xl hover:from-[#1D46B8] hover:to-[#16389A] disabled:opacity-50 cursor-pointer shadow-sm"
                >
                  {addingDriver ? 'Registering...' : 'Register Driver'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* ADD VEHICLE MODAL */}
      {showAddVehicleModal && (
        <ModalPortal onClose={() => setShowAddVehicleModal(false)}>
          <div
            onClick={() => setShowAddVehicleModal(false)}
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[110] bg-[#101C36]/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto overscroll-contain shadow-2xl border border-[#DCE6FA] animate-stoq-modal"
            >
            <div className="px-6 py-4 bg-[#101C36] text-white flex justify-between items-center">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <Car className="w-4 h-4 text-[#FF922E]" />
                <span>Add Fleet Vehicle</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAddVehicleModal(false)}
                className="text-slate-300 hover:text-white p-1.5 rounded-xl hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateVehicle} className="p-6 space-y-4">
              {vehicleFormError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{vehicleFormError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
                  Vehicle Number / Plate *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 049, BUS-402, KJA-821XA"
                  value={newVehicleNumber}
                  onChange={(e) => setNewVehicleNumber(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl font-mono text-[#101C36] placeholder:text-slate-500 focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">Vehicle Type</label>
                <select
                  value={newVehicleType}
                  onChange={(e) => setNewVehicleType(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                >
                  <option value="Commercial Bus / Van">Commercial Bus / Van</option>
                  <option value="Heavy Express Haulage Truck">Heavy Express Haulage Truck</option>
                  <option value="Dispatch Minivan">Dispatch Minivan</option>
                  <option value="Station Pickup Wagon">Station Pickup Wagon</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#101C36] mb-1.5">Assigned Driver (Optional)</label>
                <select
                  value={newVehicleDriverId}
                  onChange={(e) => setNewVehicleDriverId(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] text-sm bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-[#101C36] focus:bg-white focus:border-[#2457D6] focus:outline-none"
                >
                  <option value="">No driver assigned</option>
                  {drivers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} ({d.phoneNumber})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#DCE6FA]">
                <button
                  type="button"
                  onClick={() => setShowAddVehicleModal(false)}
                  className="px-4 py-2 min-h-[42px] text-xs font-bold bg-[#EEF4FF] border border-[#C5D6F5] text-[#101C36] rounded-xl hover:bg-[#DCE6FA] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingVehicle}
                  className="px-5 py-2 min-h-[42px] text-xs font-bold bg-gradient-to-r from-[#2457D6] to-[#1D46B8] text-white rounded-xl hover:from-[#1D46B8] hover:to-[#16389A] disabled:opacity-50 cursor-pointer shadow-sm"
                >
                  {addingVehicle ? 'Adding...' : 'Add Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
};
