export const MISSING_ADDRESS_PLACEHOLDERS = new Set([
  'central terminal',
  'main station',
  'station office',
  'main station office',
  'central station terminal',
  'headquarters',
  'hq',
  'n/a',
  'na',
  'none',
  'nil',
  'null',
  'tbd',
  'pending',
  'address',
  'unspecified',
  'not provided',
  'not specified',
]);

export const MISSING_RECEIVER_PLACEHOLDERS = new Set([
  'unspecified receiver',
  'unspecified',
  'to be collected',
  'receiver',
  'customer',
  'not specified',
  'not provided',
  'none',
  'nil',
  'null',
  'n/a',
  'na',
  'unknown',
  '-',
  '--',
  'nill',
]);

export function normalizeReceiverName(rawName?: string | null): string {
  const cleaned = (rawName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (MISSING_RECEIVER_PLACEHOLDERS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

export function isPlaceholderAddress(raw?: string | null): boolean {
  const trimmed = (raw || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return true;
  if (trimmed.length < 5) return true;
  if (!/[a-zA-Z0-9]/.test(trimmed)) return true;
  if (MISSING_ADDRESS_PLACEHOLDERS.has(trimmed.toLowerCase())) return true;
  return false;
}

export function isValidPhoneNumberInput(raw?: string | null): boolean {
  const cleaned = (raw || '').trim();
  if (!cleaned) return false;
  const digits = cleaned.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

export function isHeadquartersBranch(
  branch?: { isHeadquarters?: boolean | null; code?: string | null } | null,
): boolean {
  if (!branch) return false;
  if (branch.isHeadquarters === true) return true;
  if (branch.isHeadquarters === false) return false;
  return String(branch.code || '').trim().toUpperCase() === 'MAIN-01';
}

export interface CollectionAddressBranchInput {
  id: string;
  name?: string | null;
  code?: string | null;
  address?: string | null;
  phone?: string | null;
  isHeadquarters?: boolean | null;
}

export interface CollectionAddressResolution {
  targetType: 'headquarters' | 'branch';
  targetLabel: string;
  branch: CollectionAddressBranchInput | null;
  branchName: string;
  branchPhone: string;
  address: string;
  isMissing: boolean;
  missingReason: string;
  settingsTargetTab: 'company' | 'branches';
}

export function resolveParcelCollectionAddress(params: {
  company?: { name?: string | null; address?: string | null; contactPhone?: string | null } | null;
  branches: CollectionAddressBranchInput[];
  consignment?: { branchId?: string | null; destinationBranchId?: string | null } | null;
  overrideBranchId?: string | null;
}): CollectionAddressResolution {
  const targetBranchId = (
    params.overrideBranchId ||
    params.consignment?.destinationBranchId ||
    params.consignment?.branchId ||
    ''
  ).trim();

  const branch =
    (targetBranchId ? params.branches.find((b) => b.id === targetBranchId) : undefined) || null;

  const targetType: 'headquarters' | 'branch' =
    !branch || isHeadquartersBranch(branch) ? 'headquarters' : 'branch';

  const companyName = (params.company?.name || '').trim();
  const branchName =
    targetType === 'headquarters'
      ? (branch?.name || '').trim() || (companyName ? `${companyName} Headquarters` : 'Headquarters')
      : (branch?.name || '').trim() || 'Branch';

  const branchPhone =
    targetType === 'headquarters'
      ? (params.company?.contactPhone || branch?.phone || '').trim()
      : (branch?.phone || params.company?.contactPhone || '').trim();

  const rawAddress =
    targetType === 'headquarters'
      ? (params.company?.address || '').trim()
      : (branch?.address || '').trim();

  const isMissing = isPlaceholderAddress(rawAddress);
  const address = isMissing ? '' : rawAddress;

  const missingReason = isMissing
    ? targetType === 'headquarters'
      ? 'Headquarters Address is missing in Company Profile. Complete Headquarters Address under Administration -> Company Profile before sending HQ arrival notices.'
      : `Branch address for ${branch?.name || 'the destination branch'} is missing. Complete this branch's address under Administration -> Branches before sending arrival notices.`
    : '';

  return {
    targetType,
    targetLabel: targetType === 'headquarters' ? 'Headquarters' : branchName,
    branch,
    branchName,
    branchPhone,
    address,
    isMissing,
    missingReason,
    settingsTargetTab: targetType === 'headquarters' ? 'company' : 'branches',
  };
}

export function formatCollectionArrivalMessage(params: {
  companyName?: string | null;
  waybillNumber?: string | null;
  receiverName?: string | null;
  collectionAddress: string;
}): string {
  const cleanReceiver = normalizeReceiverName(params.receiverName);
  const greeting = cleanReceiver ? `Hello ${cleanReceiver},` : 'Hello,';
  const cleanCompany = (params.companyName || '').trim() || 'STOQWISE Partner';
  const cleanWaybill = (params.waybillNumber || '').trim() || 'WAYBILL';
  const cleanAddress = (params.collectionAddress || '').trim();

  return [
    greeting,
    '',
    `Your parcel has arrived at ${cleanCompany}.`,
    '',
    `Your waybill number is ${cleanWaybill}.`,
    '',
    'Please collect your parcel at our branch:',
    '',
    `Branch Address: ${cleanAddress}`,
    '',
    'Please present your waybill number when collecting your parcel.',
    '',
    'Thank you for choosing us.',
  ].join('\n');
}
