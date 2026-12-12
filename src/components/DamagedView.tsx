import React from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { Package } from 'lucide-react';

interface DamagedViewProps {
  onSelectConsignment: (consignment: Consignment) => void;
  onOpenDamageModal: (consignment: Consignment) => void;
}

export const DamagedView: React.FC<DamagedViewProps> = ({
  onSelectConsignment,
  onOpenDamageModal,
}) => {
  const { consignments } = useSync();
  const damagedConsignments = consignments.filter((c) => c.isDamaged || c.status === 'damaged');

  return (
    <div className="space-y-6">
      {/* Deep Navy Architectural Header */}
      <div className="rounded-3xl bg-stoq-navy-mesh text-white p-6 sm:p-7 shadow-lg shadow-[#101C36]/15 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#FF922E] flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF922E]" />
            <span>Incident Resolution</span>
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-1">
            Damaged Parcels &amp; Claims
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 mt-1">
            Independent damage tracking: parcels remain in custody until formally resolved.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FF922E] shrink-0 tabular-nums">
          <span className="w-2 h-2 rounded-full bg-[#FF922E]" />
          <span>{damagedConsignments.length} Flagged Consignments</span>
        </span>
      </div>

      {damagedConsignments.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#DCE6FA] p-12 text-center text-slate-500">
          <Package className="w-10 h-10 mx-auto text-emerald-500 mb-2" />
          <p className="text-sm font-bold text-[#101C36]">Clean Manifest — No Damaged Parcels</p>
          <p className="text-xs text-slate-500 mt-1">
            All stored and in-transit parcels are marked in good condition.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {damagedConsignments.map((c) => (
            <div
              key={c.id}
              onClick={() => onSelectConsignment(c)}
              className="bg-white rounded-2xl border border-[#DCE6FA] border-l-4 border-l-rose-500 p-5 hover:shadow-md transition-all cursor-pointer space-y-4"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-lg font-bold text-rose-700">
                  {c.code}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700">
                  <span className="w-2 h-2 rounded-full bg-rose-600" />
                  <span>Transit Damage</span>
                </span>
              </div>

              {/* Damage Notes */}
              <div className="p-3.5 rounded-xl bg-rose-50/70 border border-rose-200/70 text-xs">
                <span className="font-bold text-rose-700 block mb-1">Reported Damage Description</span>
                <p className="text-[#101C36] leading-relaxed">
                  {c.damageNotes || 'Physical damage recorded on intake inspection.'}
                </p>
              </div>

              {/* Photos preview if present */}
              {c.damagePhotos && c.damagePhotos.length > 0 && (
                <div className="pt-1">
                  <span className="text-xs font-semibold text-slate-500 block mb-1.5">
                    Photographic Evidence ({c.damagePhotos.length})
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {c.damagePhotos.map((photo, idx) => (
                      <img
                        key={idx}
                        src={photo}
                        alt="Damage evidence"
                        className="w-14 h-14 object-cover rounded-xl border border-rose-200"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Cargo & Carrier Details */}
              <div className="grid grid-cols-2 gap-4 text-xs pt-3 border-t border-[#EEF4FF]">
                <div>
                  <span className="text-slate-500 block">Receiver</span>
                  <p className="font-bold text-[#101C36] mt-0.5">{c.receiverName || 'Unspecified'}</p>
                  {c.receiverPhone && <p className="text-slate-500 tabular-nums">{c.receiverPhone}</p>}
                </div>
                <div>
                  <span className="text-slate-500 block">Driver &amp; Vehicle</span>
                  <p className="font-bold text-[#101C36] mt-0.5">{c.driverName || '—'}</p>
                  <p className="font-mono text-[#2457D6] font-bold">{c.vehicleNumber || '—'}</p>
                </div>
              </div>

              {/* Footer */}
              <div className="pt-3 border-t border-[#DCE6FA] flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  Bay: <strong className="text-[#101C36] font-semibold">{c.storageLocation}</strong>
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDamageModal(c);
                  }}
                  className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl transition-colors cursor-pointer"
                >
                  Update Report
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
