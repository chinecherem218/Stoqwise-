import React, { useState } from 'react';
import { Consignment } from '../types';
import { useSync } from '../context/SyncContext';
import { X, AlertTriangle, Upload, Trash2, ShieldAlert } from 'lucide-react';
import { ModalPortal } from './ModalPortal';

interface DamageReportModalProps {
  consignment: Consignment | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const DamageReportModal: React.FC<DamageReportModalProps> = ({
  consignment,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { recordDamage } = useSync();

  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState<'minor' | 'moderate' | 'severe'>('moderate');
  const [photos, setPhotos] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !consignment) return null;

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    Array.from(files).forEach((file) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (typeof reader.result === 'string') {
          setPhotos((prev) => [...prev, reader.result as string]);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const removePhoto = (index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!description.trim()) {
      setError('Please provide a specific description of the damage.');
      return;
    }

    setLoading(true);

    try {
      const result = await recordDamage(consignment.id, {
        description: description.trim(),
        severity,
        photos,
      });

      if (!result.success) {
        setError(result.error || 'Failed to submit damage report');
        setLoading(false);
        return;
      }

      if (onSuccess) onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Error occurred while filing damage report');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalPortal onClose={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[110] overflow-hidden bg-[#0B152A]/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      >
        <div className="bg-white rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden border border-[#C5D6F5] animate-stoq-modal">
        {/* Deep Navy Modal Header */}
        <div className="bg-stoq-navy-mesh text-white px-6 py-5 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-400/30 text-rose-300 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white leading-tight">
                File Damage Inspection Report
              </h3>
              <p className="text-xs text-[#C5D6F5] mt-0.5">
                Waybill <span className="font-mono font-bold text-[#FF922E]">{consignment.code}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#C5D6F5] hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 bg-white overflow-y-auto flex-1 overscroll-contain">
          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 px-4 py-2.5 rounded-xl text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Hairline-separated Metadata */}
          <div className="pb-4 border-b border-[#DCE6FA] grid grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-[#5C6F91] block font-medium">Receiver</span>
              <span className="font-semibold text-[#101C36] mt-0.5 block">
                {consignment.receiverName || 'Unspecified'}
              </span>
            </div>
            <div>
              <span className="text-[#5C6F91] block font-medium">Driver &amp; Bus</span>
              <span className="font-semibold text-[#101C36] mt-0.5 block">
                {consignment.driverName} ({consignment.vehicleNumber})
              </span>
            </div>
          </div>

          {/* Severity Segmented Control */}
          <div>
            <label className="block text-xs font-semibold text-[#101C36] mb-2">
              Damage Severity Level *
            </label>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#EEF4FF] rounded-xl border border-[#C5D6F5]">
              {(['minor', 'moderate', 'severe'] as const).map((lvl) => (
                <button
                  type="button"
                  key={lvl}
                  onClick={() => setSeverity(lvl)}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold capitalize transition-all cursor-pointer ${
                    severity === lvl
                      ? lvl === 'severe'
                        ? 'bg-rose-600 text-white shadow-2xs'
                        : lvl === 'moderate'
                        ? 'bg-amber-600 text-white shadow-2xs'
                        : 'bg-[#101C36] text-white shadow-2xs'
                      : 'text-[#5C6F91] hover:text-[#101C36]'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          {/* Damage Description */}
          <div>
            <label className="block text-xs font-semibold text-[#101C36] mb-1.5">
              Damage Description &amp; Condition Details *
            </label>
            <textarea
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide exact details (e.g. Outer cardboard torn, moisture ingress, cracked casing)"
              className="w-full px-3.5 py-2.5 bg-[#EEF4FF] border border-[#C5D6F5] rounded-xl text-sm text-[#101C36] placeholder:text-[#5C6F91] focus:bg-white focus:border-rose-600 focus:outline-none focus:ring-2 focus:ring-rose-500/20 transition-all"
            />
          </div>

          {/* Photo Evidence */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-[#101C36]">
                Photographic Evidence
              </label>
              <label className="cursor-pointer bg-[#EEF4FF] border border-[#C5D6F5] hover:bg-[#DCE6FA] text-[#101C36] px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors">
                <Upload className="w-3.5 h-3.5 text-[#2457D6]" />
                <span>Upload from Gallery</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
            </div>

            {photos.length > 0 && (
              <div className="grid grid-cols-4 gap-2 pt-1">
                {photos.map((p, idx) => (
                  <div key={idx} className="relative rounded-xl overflow-hidden border border-rose-200 aspect-square">
                    <img src={p} alt="Evidence" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removePhoto(idx)}
                      className="absolute top-1 right-1 bg-rose-600 text-white p-1 rounded-md cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-[#DCE6FA]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[42px] bg-[#EEF4FF] hover:bg-[#DCE6FA] border border-[#C5D6F5] rounded-xl text-[#101C36] font-semibold text-sm cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2 min-h-[42px] bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-semibold text-sm transition-colors disabled:opacity-50 cursor-pointer shadow-xs"
            >
              {loading ? 'Submitting...' : 'Log Damage Report'}
            </button>
          </div>
        </form>
      </div>
    </div>
    </ModalPortal>
  );
};
