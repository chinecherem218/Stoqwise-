/**
 * STOQWISE ScanCore — Next-Generation Waybill Scanning Engine Types
 *
 * Self-contained contracts shared by the browser image/upload pipeline,
 * the server-side Gemini 3.5 Flash-Lite + online Tesseract OCR engine,
 * and the STOQWISE parcel registration form.
 */

export type ScanPaymentState = 'paid' | 'not_paid' | 'unmarked';
export type ScanFormPaymentStatus = 'paid' | 'not_paid' | '';
export type ScanConfidence = 'high' | 'medium' | 'low';
export type ScanImageCondition = 'clear' | 'dim' | 'shadowed' | 'blurry' | 'low_contrast' | 'noisy';

export interface ScanWaybillFields {
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  fromCity: string;
  toCity: string;
  description: string;
  parcelCount: number;
  driverName: string;
  driverPhone: string;
  vehicleNumber: string;
  waybillPaymentStatus: ScanFormPaymentStatus;
  waybillPrice: string;
  storekeepingPaymentStatus: ScanFormPaymentStatus;
  storekeepingPrice: string;
}

export interface ScanCompanyContext {
  companyName?: string;
  companyPhones?: string[];
  branchCities?: string[];
}

export interface ScanStampObservation {
  label: string;
  color: string;
  appliesTo: 'waybill' | 'storekeeping' | 'other';
}

export interface ScanRawAiExtraction {
  documentType?: string;
  orientationDegreesCW?: 0 | 90 | 180 | 270;
  confidence?: ScanConfidence;
  detectedCompanyName?: string;
  detectedHeaderPhones?: string[];
  senderName?: string;
  senderPhone?: string;
  receiverName?: string;
  receiverPhone?: string;
  originLocation?: string;
  destinationLocation?: string;
  parcelDescription?: string;
  outerPackageCount?: number;
  driverName?: string;
  driverPhone?: string;
  vehicleNumber?: string;
  paymentStamps?: ScanStampObservation[];
  waybillPaymentStatus?: ScanPaymentState;
  waybillAmount?: string;
  storekeepingPaymentStatus?: ScanPaymentState;
  storekeepingAmount?: string;
  uncertainFields?: string[];
}

export interface ScanOcrSignal {
  ok: boolean;
  text: string;
  confidence: number;
  elapsedMs: number;
  phoneCandidates: string[];
  hasPaidMark: boolean;
  hasUnpaidMark: boolean;
  hasStorekeepingLabel: boolean;
  error?: string;
}

export interface ScanConflict {
  field: keyof ScanWaybillFields;
  geminiValue: string;
  ocrValue: string;
  reason: string;
}

export interface ScanProgressEvent {
  stage: 'analyzing' | 'preparing' | 'uploading' | 'scanning' | 'verifying' | 'rotating' | 'retrying' | 'done' | 'error';
  message: string;
  percent: number;
}

export interface ScanCoreResult {
  success: true;
  model: string;
  verified: boolean;
  ocrUsed: boolean;
  ocrConfidence?: number;
  passesCompleted: number;
  confidence: ScanConfidence;
  preservedOriginal: boolean;
  autoEnhanced: boolean;
  autoCropped: boolean;
  perspectiveCorrected: boolean;
  deskewDegrees?: number;
  rotatedDegrees?: number;
  suggestedRotationCW?: 90 | 180 | 270;
  imageCondition: ScanImageCondition;
  extracted: ScanWaybillFields;
  populatedCount: number;
  uncertainFields: string[];
  warnings: string[];
  conflictsCount: number;
  contaminationRepaired: boolean;
  elapsedMs: number;
  cached: boolean;
  serverAiMs?: number;
  serverOcrMs?: number;
  validationMs?: number;
  uploadMs?: number;
  serverTotalMs?: number;
}

export interface ScanServerResponse {
  success: true;
  model: string;
  verified: boolean;
  ocrUsed: boolean;
  ocrConfidence?: number;
  passesCompleted: number;
  confidence: ScanConfidence;
  suggestedRotationCW?: 90 | 180 | 270;
  extracted: ScanWaybillFields;
  populatedCount: number;
  uncertainFields: string[];
  warnings: string[];
  conflictsCount: number;
  contaminationRepaired: boolean;
  cached: boolean;
  aiMs: number;
  ocrMs?: number;
  validationMs?: number;
  serverTotalMs?: number;
}

export const SCAN_FIELD_LABELS: Record<string, string> = {
  senderName: 'Sender Name',
  senderPhone: 'Sender Phone',
  receiverName: 'Receiver Name',
  receiverPhone: 'Receiver Phone',
  fromCity: 'Origin',
  toCity: 'Destination',
  description: 'Description',
  parcelCount: 'Quantity',
  driverName: 'Driver Name',
  driverPhone: 'Driver Phone',
  vehicleNumber: 'Vehicle No.',
  waybillPaymentStatus: 'Waybill Status',
  waybillPrice: 'Waybill Price',
  storekeepingPaymentStatus: 'Storekeeping Status',
  storekeepingPrice: 'Storekeeping Price',
};

export function createEmptyScanFields(): ScanWaybillFields {
  return {
    senderName: '',
    senderPhone: '',
    receiverName: '',
    receiverPhone: '',
    fromCity: '',
    toCity: '',
    description: '',
    parcelCount: 1,
    driverName: '',
    driverPhone: '',
    vehicleNumber: '',
    waybillPaymentStatus: '',
    waybillPrice: '',
    storekeepingPaymentStatus: '',
    storekeepingPrice: '',
  };
}

export function countFilledScanFields(fields: Partial<ScanWaybillFields>): number {
  let n = 0;
  if (fields.senderName?.trim()) n++;
  if (fields.senderPhone?.trim()) n++;
  if (fields.receiverName?.trim()) n++;
  if (fields.receiverPhone?.trim()) n++;
  if (fields.fromCity?.trim()) n++;
  if (fields.toCity?.trim()) n++;
  if (fields.description?.trim()) n++;
  if (typeof fields.parcelCount === 'number' && fields.parcelCount > 1) n++;
  if (fields.driverName?.trim()) n++;
  if (fields.driverPhone?.trim()) n++;
  if (fields.vehicleNumber?.trim()) n++;
  if (fields.waybillPaymentStatus === 'paid' || fields.waybillPaymentStatus === 'not_paid') n++;
  if (fields.waybillPrice?.trim()) n++;
  if (fields.storekeepingPaymentStatus === 'paid' || fields.storekeepingPaymentStatus === 'not_paid') n++;
  if (fields.storekeepingPrice?.trim()) n++;
  return n;
}
