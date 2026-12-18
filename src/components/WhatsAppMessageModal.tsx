import React, { useState, useEffect } from 'react';
import {
  X,
  MessageCircle,
  Copy,
  Check,
  ExternalLink,
  AlertTriangle,
  RotateCcw,
  Building2,
  Phone,
  User,
  Hash,
} from 'lucide-react';
import { Consignment, Company } from '../types';
import { useAuth } from '../context/AuthContext';
import { useSync } from '../context/SyncContext';
import { ModalPortal } from './ModalPortal';
import {
  buildConsignmentArrivalWhatsAppMessage,
  formatPhoneForWhatsApp,
  buildWhatsAppDirectUrl,
  normalizeReceiverNameForWhatsApp,
  hasReceiverPhoneNumber,
} from '../utils/whatsappUtils';
import { resolveParcelCollectionAddress } from '../utils/collectionAddressUtils';

interface WhatsAppMessageModalProps {
  consignment: Consignment | null;
  companyOverride?: Company | null;
  isOpen: boolean;
  onClose: () => void;
  onNavigateToSettings?: (tab: 'company' | 'branches') => void;
}

export const WhatsAppMessageModal: React.FC<WhatsAppMessageModalProps> = ({
  consignment,
  companyOverride,
  isOpen,
  onClose,
  onNavigateToSettings,
}) => {
  const { company } = useAuth();
  const { branches } = useSync();
  const [messageText, setMessageText] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  // Enforce strict company isolation: only use company record belonging to consignment.companyId
  const activeCompany =
    companyOverride && companyOverride.id === consignment?.companyId
      ? companyOverride
      : company && company.id === consignment?.companyId
      ? company
      : null;

  const companyName = activeCompany?.name?.trim() || '';
  const collectionResolution = consignment
    ? resolveParcelCollectionAddress({
        company: activeCompany,
        branches,
        consignment,
      })
    : null;
  const resolvedCollectionAddress = collectionResolution?.address || '';

  const defaultMessage = consignment
    ? buildConsignmentArrivalWhatsAppMessage({
        companyName,
        waybillCode: consignment.code,
        receiverName: consignment.receiverName,
        collectionAddress: resolvedCollectionAddress,
      })
    : '';

  useEffect(() => {
    if (isOpen && consignment) {
      setMessageText(
        buildConsignmentArrivalWhatsAppMessage({
          companyName,
          waybillCode: consignment.code,
          receiverName: consignment.receiverName,
          collectionAddress: resolvedCollectionAddress,
        })
      );
      setCopied(false);
      setCopyError(null);
    }
  }, [
    isOpen,
    consignment?.id,
    consignment?.code,
    consignment?.receiverName,
    companyName,
    resolvedCollectionAddress,
  ]);

  if (!isOpen || !consignment || !hasReceiverPhoneNumber(consignment.receiverPhone)) return null;

  // Strict cross-company safeguard + required HQ/Branch address check
  const isSameCompany = !!company && consignment.companyId === company.id;
  const collectionAddressMissing = !!collectionResolution?.isMissing;
  const phoneCheck = formatPhoneForWhatsApp(consignment.receiverPhone);
  const canLaunchWhatsApp =
    isSameCompany &&
    !!companyName &&
    !collectionAddressMissing &&
    phoneCheck.isValid &&
    messageText.trim().length > 0;
  const whatsAppUrl = canLaunchWhatsApp
    ? buildWhatsAppDirectUrl(phoneCheck.waDigits, messageText)
    : '#';

  const handleCopyMessage = async () => {
    setCopyError(null);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(messageText);
      } else {
        const helper = document.createElement('textarea');
        helper.value = messageText;
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.focus();
        helper.select();
        document.execCommand('copy');
        document.body.removeChild(helper);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setCopyError('Could not access clipboard. You can select and copy the message text manually.');
    }
  };

  return (
    <ModalPortal onClose={onClose}>
      <div
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[115] overflow-hidden bg-[#0B152A]/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col overflow-hidden border border-[#C5D6F5] animate-stoq-modal"
        >
          {/* Header */}
          <div className="bg-stoq-navy-mesh text-white px-6 py-4.5 flex items-center justify-between border-b border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-white leading-tight">
                  WhatsApp Arrival Notice
                </h3>
                <p className="text-xs text-[#C5D6F5] mt-0.5">
                  Single-recipient message for waybill{' '}
                  <span className="font-mono font-bold text-[#FF922E]">{consignment.code}</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-[#C5D6F5] hover:text-white p-2 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Close WhatsApp notice modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 overscroll-contain">
            {/* Automatic Consignment Details Summary */}
            <div className="bg-[#EEF4FF] border border-[#C5D6F5] rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex items-start gap-2">
                <Building2 className="w-3.5 h-3.5 text-[#2457D6] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="text-[11px] text-[#5C6F91] block">Company Name</span>
                  <span className="font-bold text-[#101C36] truncate block">
                    {companyName || 'Unavailable'}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <Hash className="w-3.5 h-3.5 text-[#2457D6] shrink-0 mt-0.5" />
                <div>
                  <span className="text-[11px] text-[#5C6F91] block">Waybill Number</span>
                  <span className="font-mono font-bold text-[#2457D6]">{consignment.code}</span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <User className="w-3.5 h-3.5 text-[#2457D6] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="text-[11px] text-[#5C6F91] block">Receiver Name</span>
                  <span className="font-bold text-[#101C36] truncate block">
                    {normalizeReceiverNameForWhatsApp(consignment.receiverName) || 'Not provided'}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <Phone className="w-3.5 h-3.5 text-[#2457D6] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <span className="text-[11px] text-[#5C6F91] block">Receiver Phone</span>
                  <span
                    className={`font-bold tabular-nums block ${
                      phoneCheck.isValid ? 'text-[#101C36]' : 'text-rose-700'
                    }`}
                  >
                    {consignment.receiverPhone?.trim() || 'Missing'}
                  </span>
                </div>
              </div>

              {collectionResolution && (
                <div className="sm:col-span-2 pt-2 border-t border-[#C5D6F5]/70 flex items-start gap-2">
                  <Building2 className="w-3.5 h-3.5 text-[#2457D6] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="text-[11px] text-[#5C6F91] block">
                      Collection Point ({collectionResolution.targetType === 'headquarters' ? 'Headquarters' : collectionResolution.branchName})
                    </span>
                    <span
                      className={`font-bold block ${
                        collectionAddressMissing ? 'text-rose-700' : 'text-[#101C36]'
                      }`}
                    >
                      {collectionResolution.address || 'Address missing — configure in Settings'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {!isSameCompany && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>
                  This consignment does not belong to your active company account. WhatsApp messaging is blocked.
                </span>
              </div>
            )}

            {isSameCompany && collectionResolution && collectionAddressMissing && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start justify-between gap-3 font-medium">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{collectionResolution.missingReason}</span>
                </div>
                {onNavigateToSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateToSettings(collectionResolution.settingsTargetTab);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Open Settings
                  </button>
                )}
              </div>
            )}

            {isSameCompany && !phoneCheck.isValid && (
              <div className="p-3.5 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] text-xs text-[#9A3412] flex items-start gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 text-[#EA7C17] shrink-0 mt-0.5" />
                <span>
                  {phoneCheck.reason} Direct WhatsApp launch is disabled, but you can still copy the message below.
                </span>
              </div>
            )}

            {/* Editable Preview */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="whatsapp-message-preview"
                  className="text-xs font-bold text-[#101C36]"
                >
                  Message Preview (Editable before sending)
                </label>
                {messageText !== defaultMessage && (
                  <button
                    type="button"
                    onClick={() => setMessageText(defaultMessage)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2457D6] hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset text</span>
                  </button>
                )}
              </div>

              <textarea
                id="whatsapp-message-preview"
                rows={9}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                className="w-full p-3.5 bg-[#EEF4FF]/60 border border-[#C5D6F5] rounded-2xl text-sm text-[#101C36] leading-relaxed focus:bg-white focus:border-[#2457D6] focus:outline-none focus:ring-3 focus:ring-[#2457D6]/15 resize-y"
              />
              <p className="text-[11px] text-[#5C6F91]">
                Uses WhatsApp Click to Chat so your device can open WhatsApp or WhatsApp Business with this message prefilled. Review and tap Send manually to deliver.
              </p>
            </div>

            {copied && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-bold flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Message copied to clipboard</span>
              </div>
            )}

            {copyError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{copyError}</span>
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="bg-[#EEF4FF] px-5 sm:px-6 py-4 border-t border-[#DCE6FA] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={handleCopyMessage}
              disabled={collectionAddressMissing || !messageText.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] bg-white hover:bg-[#DCE6FA] border border-[#C5D6F5] text-[#101C36] rounded-xl text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-[#2457D6]" />}
              <span>{copied ? 'Copied!' : 'Copy Message'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 min-h-[42px] bg-white hover:bg-slate-100 border border-[#C5D6F5] text-[#101C36] rounded-xl text-xs font-semibold transition-colors cursor-pointer"
              >
                Close
              </button>

              {canLaunchWhatsApp ? (
                <a
                  href={whatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Send via WhatsApp</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-85" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] bg-slate-200 text-slate-500 rounded-xl text-xs font-bold cursor-not-allowed"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Send via WhatsApp</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
