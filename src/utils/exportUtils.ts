import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import { Consignment, Company } from '../types';

export interface ExportConsignmentRow {
  id: string;
  waybillCode: string;
  registrationDate: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  quantity: number;
  collectedCount: number;
  remainingCount: number;
  driverName: string;
  driverPhone: string;
  busNumber: string;
  keptLocation: string;
  parcelStatus: string;
  collectionDate: string;
  companyName: string;
  exportDate: string;
}

const EXCEL_HEADERS = [
  'Waybill Code',
  'Registration Date',
  'Sender Name',
  'Sender Phone',
  'Receiver Name',
  'Receiver Phone',
  'Parcel Description',
  'Quantity',
  'Driver Name',
  'Driver Phone',
  'Bus Number',
  'Kept Location',
  'Parcel Status',
  'Collection Date',
  'Company Name',
  'Export Date',
];

function formatDateCell(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatStatusCell(status: string): string {
  const normalized = status === 'dispatched' ? 'in_storage' : status || '';
  return normalized.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Build a cleanly formatted Excel workbook (.xlsx) copy of consignment records.
 * Preserves leading zeros / letters in Waybill Code as explicit string cells ('s').
 */
export function buildFormattedConsignmentExcel(
  rows: ExportConsignmentRow[],
  filename: string
) {
  const sheetRows = rows.map((r) => ({
    'Waybill Code': String(r.waybillCode || ''),
    'Registration Date': formatDateCell(r.registrationDate),
    'Sender Name': r.senderName || '',
    'Sender Phone': r.senderPhone || '',
    'Receiver Name': r.receiverName || '',
    'Receiver Phone': r.receiverPhone || '',
    'Parcel Description': r.description || '',
    'Quantity': Number(r.quantity || 0),
    'Driver Name': r.driverName || '',
    'Driver Phone': r.driverPhone || '',
    'Bus Number': r.busNumber || '',
    'Kept Location': r.keptLocation || '',
    'Parcel Status': formatStatusCell(r.parcelStatus),
    'Collection Date': formatDateCell(r.collectionDate),
    'Company Name': r.companyName || '',
    'Export Date': formatDateCell(r.exportDate),
  }));

  const worksheet = XLSX.utils.json_to_sheet(sheetRows, { header: EXCEL_HEADERS });

  // Force Waybill Code and phone/bus columns as explicit text ('s') so leading zeros are never stripped
  const range = XLSX.utils.decode_range(worksheet['!ref'] || 'A1:P1');
  for (let rowIdx = 1; rowIdx <= range.e.r; rowIdx++) {
    for (const colIdx of [0, 3, 5, 9, 10]) {
      const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
      const cell = worksheet[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
      }
    }
  }

  worksheet['!cols'] = [
    { wch: 15 }, // Waybill Code
    { wch: 22 }, // Registration Date
    { wch: 22 }, // Sender Name
    { wch: 18 }, // Sender Phone
    { wch: 22 }, // Receiver Name
    { wch: 18 }, // Receiver Phone
    { wch: 32 }, // Parcel Description
    { wch: 10 }, // Quantity
    { wch: 20 }, // Driver Name
    { wch: 18 }, // Driver Phone
    { wch: 15 }, // Bus Number
    { wch: 20 }, // Kept Location
    { wch: 18 }, // Parcel Status
    { wch: 22 }, // Collection Date
    { wch: 26 }, // Company Name
    { wch: 22 }, // Export Date
  ];

  worksheet['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: Math.max(1, rows.length), c: EXCEL_HEADERS.length - 1 },
    }),
  };

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Parcel Records');
  XLSX.writeFile(workbook, filename);
}

/**
 * Export Consignments to Excel workbook (.xlsx)
 */
export function exportConsignmentsToExcel(consignments: Consignment[], filename = 'stoqwise_consignments.xlsx') {
  const rows: ExportConsignmentRow[] = consignments.map((c) => ({
    id: c.id,
    waybillCode: c.code,
    registrationDate: c.createdAt || c.receivedAt,
    senderName: c.senderName || '',
    senderPhone: c.senderPhone || '',
    receiverName: c.receiverName || '',
    receiverPhone: c.receiverPhone || '',
    description: c.description || '',
    quantity: c.parcelCount,
    collectedCount: c.collectedCount,
    remainingCount: c.remainingCount,
    driverName: c.driverName || '',
    driverPhone: c.driverPhone || '',
    busNumber: c.vehicleNumber || '',
    keptLocation: c.storageLocation || '',
    parcelStatus: c.status,
    collectionDate: '',
    companyName: '',
    exportDate: new Date().toISOString(),
  }));
  buildFormattedConsignmentExcel(rows, filename);
}

/**
 * Export Daily Operations Summary to Excel
 */
export function exportDailySummaryToExcel(stats: any, consignments: Consignment[], filename = 'stoqwise_daily_summary.xlsx') {
  const summaryRows = [
    { Metric: 'Date of Report', Value: stats.todayDate || new Date().toISOString().split('T')[0] },
    { Metric: 'Consignments Received Today', Value: stats.consignmentsReceivedToday },
    { Metric: 'Parcels Received Today', Value: stats.parcelsReceivedToday },
    { Metric: 'Total Parcels in Storage (Remaining)', Value: stats.totalParcelsInStorage },
    { Metric: 'Total Parcels Collected', Value: stats.totalParcelsCollected },
    { Metric: 'Total Damaged Parcels', Value: stats.damagedParcelsCount },
    { Metric: 'Incomplete Records', Value: stats.incompleteRecordsCount },
  ];

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  const detailsSheet = XLSX.utils.json_to_sheet(
    consignments.map((c) => ({
      Code: String(c.code || ''),
      Receiver: c.receiverName || '',
      Phone: String(c.receiverPhone || ''),
      Driver: c.driverName || '',
      Vehicle: c.vehicleNumber || '',
      Parcels: c.parcelCount,
      Remaining: c.remainingCount,
      Status: formatStatusCell(c.status),
      Location: c.storageLocation || '',
    }))
  );

  // Preserve leading zeros and alphanumeric formatting on Code (col 0) and Phone (col 2)
  const range = XLSX.utils.decode_range(detailsSheet['!ref'] || 'A1:I1');
  for (let r = 1; r <= range.e.r; r++) {
    for (const colIdx of [0, 2]) {
      const addr = XLSX.utils.encode_cell({ r, c: colIdx });
      const cell = detailsSheet[addr];
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Operational Summary');
  XLSX.utils.book_append_sheet(workbook, detailsSheet, 'Consignment List');

  XLSX.writeFile(workbook, filename);
}

/**
 * Generate Printable Consignment Waybill & Official Receipt (PDF)
 */
export function generateConsignmentPDF(consignment: Consignment, company: Company) {
  const doc = new jsPDF();

  // Header banner (Business branding prominent, STOQWISE subtle)
  doc.setFillColor(30, 64, 175); // Royal blue
  doc.rect(0, 0, 210, 38, 'F');

  // Small, subtle STOQWISE brand above the business name
  doc.setTextColor(219, 234, 254);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('POWERED BY STOQWISE LOGISTICS PLATFORM', 14, 12);

  // BUSINESS NAME - Most prominent text on the receipt, bold and large
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  const compName = (company.name || 'TRANSPORT LOGISTICS').toUpperCase();
  doc.text(compName, 14, 22);

  // BUSINESS PHONE NUMBER - Clearly displayed and in bold
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  const compPhone = company.contactPhone ? `Phone: ${company.contactPhone}` : 'Official Station Waybill';
  doc.text(compPhone, 14, 31);

  // Official Consignment Code Badge
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(138, 7, 58, 24, 3, 3, 'F');
  doc.setTextColor(30, 64, 175);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('CONSIGNMENT CODE', 143, 15);
  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(consignment.code, 143, 25);

  // Document Title
  doc.setTextColor(30, 41, 59);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text('OFFICIAL PARCEL WAYBILL & RECEIPT', 14, 48);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`Issue Date: ${new Date(consignment.receivedAt || consignment.createdAt).toLocaleString()}`, 14, 54);
  doc.text(`Terminal / Hub Address: ${company.address || 'Central Terminal Station'}, ${company.state || ''}`, 14, 59);

  // Divider
  doc.setDrawColor(226, 232, 240);
  doc.line(14, 63, 196, 63);

  // Sender & Receiver Grid Box
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 67, 88, 44, 2, 2, 'F');
  doc.roundedRect(108, 67, 88, 44, 2, 2, 'F');

  // Sender section
  doc.setTextColor(30, 64, 175);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('SENDER DETAILS', 20, 75);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Name: ${consignment.senderName || 'Walk-in Sender'}`, 20, 84);
  doc.text(`Phone: ${consignment.senderPhone || 'Not provided'}`, 20, 92);
  if (consignment.fromCity) {
    doc.text(`Origin: ${consignment.fromCity}`, 20, 100);
  }

  // Receiver section
  doc.setTextColor(30, 64, 175);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('RECEIVER DETAILS', 114, 75);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Name: ${consignment.receiverName || 'To be identified upon arrival'}`, 114, 84);
  doc.text(`Phone: ${consignment.receiverPhone || 'Not provided'}`, 114, 92);
  if (consignment.toCity) {
    doc.text(`Destination: ${consignment.toCity}`, 114, 100);
  }

  // Transport & Carrier Information Box
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 116, 182, 34, 2, 2, 'F');

  doc.setTextColor(30, 64, 175);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('TRANSIT & CARRIER INFORMATION', 20, 124);

  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Driver Name: ${consignment.driverName || '—'}`, 20, 133);
  doc.text(`Driver Phone: ${consignment.driverPhone || 'Not provided'}`, 20, 141);
  doc.text(`Bus / Vehicle Plate: ${consignment.vehicleNumber || '—'}`, 114, 133);
  doc.text(`Storage Bay: ${consignment.storageLocation || 'Storehouse Floor'}`, 114, 141);

  // Parcel Quantities Table
  let currentY = 156;
  doc.setFillColor(30, 64, 175);
  doc.rect(14, currentY, 182, 7.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('DESCRIPTION / CONTENTS', 20, currentY + 5);
  doc.text('TOTAL RECEIVED', 105, currentY + 5);
  doc.text('COLLECTED', 140, currentY + 5);
  doc.text('REMAINING', 170, currentY + 5);

  currentY += 7.5;
  doc.setFillColor(255, 255, 255);
  doc.rect(14, currentY, 182, 12, 'F');
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const desc = consignment.description ? consignment.description.slice(0, 50) : 'General Parcel Consignment';
  doc.text(desc, 20, currentY + 7.5);
  doc.text(`${consignment.parcelCount} items`, 108, currentY + 7.5);
  doc.text(`${consignment.collectedCount} items`, 143, currentY + 7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${consignment.remainingCount} items`, 173, currentY + 7.5);

  currentY += 15;

  // Damage notice if applicable
  if (consignment.isDamaged) {
    doc.setFillColor(254, 242, 242);
    doc.roundedRect(14, currentY, 182, 14, 2, 2, 'F');
    doc.setTextColor(220, 38, 38);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('DAMAGED PARCEL NOTICE:', 20, currentY + 5.5);
    doc.setFont('helvetica', 'normal');
    doc.text(consignment.damageNotes || 'Parcel inspected with damage upon arrival.', 20, currentY + 10.5);
    currentY += 18;
  }

  // PAYMENT DETAILS SECTION (Only if at least one payment field was selected)
  const hasWaybillPayment = !!consignment.waybillPaymentStatus;
  const hasStorekeepingPayment = !!consignment.storekeepingPaymentStatus;

  if (hasWaybillPayment || hasStorekeepingPayment) {
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(14, currentY, 182, 22, 2, 2, 'F');

    doc.setTextColor(30, 64, 175);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('PAYMENT DETAILS', 20, currentY + 7);

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(9);

    let colX = 20;

    if (hasWaybillPayment) {
      doc.setFont('helvetica', 'bold');
      doc.text('Waybill Price:', colX, currentY + 15);
      doc.setFont('helvetica', 'normal');

      if (consignment.waybillPaymentStatus === 'paid') {
        doc.setTextColor(22, 101, 52); // green
        doc.setFont('helvetica', 'bold');
        doc.text('Paid', colX + 26, currentY + 15);
        doc.setTextColor(30, 41, 59);
      } else {
        // NOT PAID -> display amount entered only, no "Not Paid" text
        const amt = Number(consignment.waybillPrice) || 0;
        doc.text(`NGN ${amt.toLocaleString()}`, colX + 26, currentY + 15);
      }
      colX = 114;
    }

    if (hasStorekeepingPayment) {
      doc.setFont('helvetica', 'bold');
      doc.text('Storekeeping Price:', colX, currentY + 15);
      doc.setFont('helvetica', 'normal');

      if (consignment.storekeepingPaymentStatus === 'paid') {
        doc.setTextColor(22, 101, 52); // green
        doc.setFont('helvetica', 'bold');
        doc.text('Paid', colX + 36, currentY + 15);
        doc.setTextColor(30, 41, 59);
      } else {
        // NOT PAID -> display amount entered only, no "Not Paid" text
        const amt = Number(consignment.storekeepingPrice) || 0;
        doc.text(`NGN ${amt.toLocaleString()}`, colX + 36, currentY + 15);
      }
    }

    currentY += 26;
  }

  // PARCEL PHOTOGRAPHS SECTION (Replaces the signature sections)
  // If photos are present, display neat photographs. If no photos, do NOT show empty image box or placeholder.
  const parcelPhotos = consignment.photos && consignment.photos.length > 0 ? consignment.photos : [];

  if (parcelPhotos.length > 0) {
    doc.setTextColor(30, 64, 175);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`ATTACHED PARCEL PHOTOGRAPHS (${parcelPhotos.length})`, 20, currentY + 5);

    currentY += 8;

    const maxPhotosToDisplay = Math.min(parcelPhotos.length, 4);
    const photoWidth = 40;
    const photoHeight = 30;
    const startX = 14;
    const spacing = (182 - maxPhotosToDisplay * photoWidth) / (maxPhotosToDisplay > 1 ? maxPhotosToDisplay - 1 : 1);

    for (let i = 0; i < maxPhotosToDisplay; i++) {
      const px = maxPhotosToDisplay === 1 ? 14 : startX + i * (photoWidth + spacing);
      const py = currentY;

      try {
        const photoData = parcelPhotos[i];
        const format = photoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
        doc.addImage(photoData, format, px, py, photoWidth, photoHeight);
        // Border around photo
        doc.setDrawColor(203, 213, 225);
        doc.rect(px, py, photoWidth, photoHeight);

        // Small caption
        doc.setFontSize(7.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(100, 116, 139);
        doc.text(`Parcel Item ${i + 1}`, px + 2, py + photoHeight + 4);
      } catch (e) {
        console.warn(`Could not render photo ${i + 1} on PDF:`, e);
      }
    }
  }

  // Footer (Official Document metadata)
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text('Powered by STOQWISE - Commercial Freight & Parcel Logistics System', 14, 285);
  doc.text(`Waybill ID: ${consignment.id}`, 140, 285);

  doc.save(`Waybill_${consignment.code}.pdf`);
}
