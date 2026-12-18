import { ALLOWED_SMS_TEMPLATE_VARIABLES, SmsEventType } from '../types.ts';
import { normalizeReceiverName } from './collectionAddressUtils.ts';

export const PREVIOUS_DEFAULT_ARRIVAL_TEMPLATE = `Hello {{customer_name}},

Your parcel has arrived at {{company_name}}.

Your waybill number is {{waybill_number}}.

Please collect your parcel at our branch:

Branch Address: {{branch_address}}

Please present your waybill number when collecting your parcel.

Thank you for choosing us.`;

export const DEFAULT_SMS_TEMPLATES: Record<SmsEventType, string> = {
  registration:
    'Hello {{customer_name}}, your parcel ({{parcel_description}}) with Waybill {{waybill_number}} to {{destination}} has been registered at {{company_name}} ({{branch_name}}). Transport: {{transportation_price}}. Storekeeping: {{storekeeping_price}}. Support: {{branch_phone}}.',
  dispatch:
    'Hello {{customer_name}}, your parcel with Waybill {{waybill_number}} from {{company_name}} ({{branch_name}}) has been dispatched to {{destination}}. Total charges: {{total_amount}}. Enquiries: {{branch_phone}}.',
  arrival: `Hello {{customer_name}},

Your parcel has arrived at {{company_name}}.

Your waybill number is {{waybill_number}}.

Please collect your parcel at our branch:

Branch Address: {{branch_address}}
{{conditional_price_info}}

Please present your waybill number when collecting your parcel.

Thank you for choosing us.`,
  collection:
    'Hello {{customer_name}}, your parcel with Waybill {{waybill_number}} has been collected at {{company_name}} ({{branch_name}}). Thank you for using {{company_name}}.',
};

export interface SmsTemplateValidationResult {
  valid: boolean;
  invalidVariables: string[];
  usedVariables: string[];
  error?: string;
}

export function validateSmsTemplateVariables(
  templateBody: string,
  options: { requireWaybill?: boolean } = { requireWaybill: true }
): SmsTemplateValidationResult {
  const body = String(templateBody || '').trim();
  if (!body) {
    return {
      valid: false,
      invalidVariables: [],
      usedVariables: [],
      error: 'Template message content cannot be empty.',
    };
  }
  if (body.length > 900) {
    return {
      valid: false,
      invalidVariables: [],
      usedVariables: [],
      error: 'Template message cannot exceed 900 characters.',
    };
  }

  // Reject unbalanced template braces (single unclosed '{' or '}')
  const withoutValidTokens = body.replace(/\{\{[^{}]*\}\}/g, '');
  if (withoutValidTokens.includes('{{') || withoutValidTokens.includes('}}')) {
    return {
      valid: false,
      invalidVariables: [],
      usedVariables: [],
      error: 'Template contains malformed variable braces. Use {{variable_name}} syntax.',
    };
  }

  const allowedSet = new Set<string>(ALLOWED_SMS_TEMPLATE_VARIABLES);
  const matches = Array.from(body.matchAll(/\{\{([^}]+)\}\}/g));
  const usedVariables: string[] = [];
  const invalidVariables: string[] = [];

  for (const match of matches) {
    const rawVar = match[1].trim();
    if (!rawVar || !/^[a-z0-9_]+$/.test(rawVar) || !allowedSet.has(rawVar)) {
      if (!invalidVariables.includes(rawVar || '(empty)')) {
        invalidVariables.push(rawVar || '(empty)');
      }
    } else if (!usedVariables.includes(rawVar)) {
      usedVariables.push(rawVar);
    }
  }

  if (invalidVariables.length > 0) {
    return {
      valid: false,
      invalidVariables,
      usedVariables,
      error: `Unsupported template variable(s): ${invalidVariables
        .map((v) => `{{${v}}}`)
        .join(', ')}. Allowed variables: ${ALLOWED_SMS_TEMPLATE_VARIABLES.map((v) => `{{${v}}}`).join(', ')}.`,
    };
  }

  if (options.requireWaybill !== false && !usedVariables.includes('waybill_number')) {
    return {
      valid: false,
      invalidVariables: [],
      usedVariables,
      error: 'Essential information required: templates must keep {{waybill_number}} so customers can identify their parcel.',
    };
  }

  return {
    valid: true,
    invalidVariables: [],
    usedVariables,
  };
}

export function normalizeReceiverNameForSms(rawName?: string | null): string {
  return normalizeReceiverName(rawName);
}

export interface SmsTemplateContext {
  customer_name: string;
  company_name: string;
  branch_name: string;
  waybill_number: string;
  parcel_description: string;
  destination: string;
  branch_address: string;
  branch_phone: string;
  conditional_price_info?: string;
  transportation_price: string;
  storekeeping_price: string;
  total_amount: string;
}

/**
 * Formats Waybill Price and Store-Keeping Price for SMS notifications.
 * Only prices strictly > 0 are rendered; missing, null, undefined, NaN, or 0 values
 * are completely omitted (never renders "Not set" or "₦0").
 */
export function buildConditionalPriceInfo(params: {
  waybillPrice?: number | null;
  storekeepingPrice?: number | null;
}): string {
  const lines: string[] = [];
  if (
    typeof params.waybillPrice === 'number' &&
    Number.isFinite(params.waybillPrice) &&
    params.waybillPrice > 0
  ) {
    lines.push(`Waybill Price: ₦${Number(params.waybillPrice).toLocaleString('en-NG')}`);
  }
  if (
    typeof params.storekeepingPrice === 'number' &&
    Number.isFinite(params.storekeepingPrice) &&
    params.storekeepingPrice > 0
  ) {
    lines.push(`Store-Keeping Price: ₦${Number(params.storekeepingPrice).toLocaleString('en-NG')}`);
  }
  return lines.join('\n');
}

export function formatConsignmentPricesForSms(params: {
  waybillPaymentStatus?: string | null;
  waybillPrice?: number | null;
  storekeepingPaymentStatus?: string | null;
  storekeepingPrice?: number | null;
}): {
  transportation_price: string;
  storekeeping_price: string;
  total_amount: string;
} {
  const formatPart = (price?: number | null, status?: string | null): string => {
    if (typeof price === 'number' && !isNaN(price) && price > 0) {
      return `NGN ${Number(price).toLocaleString('en-NG')}`;
    }
    if (status === 'paid') {
      return 'Paid';
    }
    return '';
  };

  const hasWaybillNumeric =
    typeof params.waybillPrice === 'number' && !isNaN(params.waybillPrice) && params.waybillPrice > 0;
  const hasStoreNumeric =
    typeof params.storekeepingPrice === 'number' &&
    !isNaN(params.storekeepingPrice) &&
    params.storekeepingPrice > 0;

  let totalAmount = '';
  if (hasWaybillNumeric || hasStoreNumeric) {
    const sum =
      (hasWaybillNumeric ? Number(params.waybillPrice) : 0) +
      (hasStoreNumeric ? Number(params.storekeepingPrice) : 0);
    totalAmount = `NGN ${sum.toLocaleString('en-NG')}`;
  } else if (params.waybillPaymentStatus === 'paid' || params.storekeepingPaymentStatus === 'paid') {
    totalAmount = 'Paid';
  }

  return {
    transportation_price: formatPart(params.waybillPrice, params.waybillPaymentStatus),
    storekeeping_price: formatPart(params.storekeepingPrice, params.storekeepingPaymentStatus),
    total_amount: totalAmount,
  };
}

export function renderSmsTemplate(templateBody: string, context: SmsTemplateContext): string {
  const cleanCustomer = normalizeReceiverNameForSms(context.customer_name);
  const safeContext: Record<string, string> = {
    customer_name: cleanCustomer,
    company_name: (context.company_name || '').trim() || 'Transport Office',
    branch_name: (context.branch_name || '').trim() || 'Main Station',
    waybill_number: (context.waybill_number || '').trim(),
    parcel_description: (context.parcel_description || '').trim() || 'Parcel',
    destination: (context.destination || '').trim() || 'Destination Station',
    branch_address: (context.branch_address || '').trim() || 'Station Office',
    branch_phone: (context.branch_phone || '').trim() || 'Station Desk',
    conditional_price_info: (context.conditional_price_info || '').trim(),
    transportation_price: (context.transportation_price || '').trim(),
    storekeeping_price: (context.storekeeping_price || '').trim(),
    total_amount: (context.total_amount || '').trim(),
  };

  let rendered = String(templateBody || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_full, key: string) => {
    return Object.prototype.hasOwnProperty.call(safeContext, key) ? safeContext[key] : '';
  });

  // Collapse excess blank lines created when {{conditional_price_info}} is empty while keeping clean paragraph spacing
  rendered = rendered.replace(/\n(?:[ \t]*\n){2,}/g, '\n\n');

  if (!cleanCustomer) {
    // Normalize greetings cleanly when receiver name is absent (never "Hello ,") while preserving paragraph newlines
    rendered = rendered
      .replace(/\b(Hello|Hi)[ \t]+,/gi, '$1,')
      .replace(/\bDear[ \t]+,/gi, 'Dear Customer,')
      .replace(/[ \t]+,/g, ',')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  } else {
    rendered = rendered.replace(/[ \t]{2,}/g, ' ').trim();
  }

  return rendered;
}

const GSM7_BASIC_AND_EXT = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\x1bÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà^{}\\[~]|€".split(
    ''
  )
);

export function estimateSmsSegments(message: string): {
  segments: number;
  encoding: 'GSM-7' | 'UCS-2';
  charCount: number;
} {
  const text = String(message || '');
  const charCount = text.length;
  if (charCount === 0) {
    return { segments: 1, encoding: 'GSM-7', charCount: 0 };
  }

  let isGsm7 = true;
  let septets = 0;
  const extChars = new Set(['^', '{', '}', '\\', '[', '~', ']', '|', '€']);

  for (const ch of text) {
    if (!GSM7_BASIC_AND_EXT.has(ch)) {
      isGsm7 = false;
      break;
    }
    septets += extChars.has(ch) ? 2 : 1;
  }

  if (isGsm7) {
    const segments = septets <= 160 ? 1 : Math.ceil(septets / 153);
    return { segments, encoding: 'GSM-7', charCount: septets };
  }

  const segments = charCount <= 70 ? 1 : Math.ceil(charCount / 67);
  return { segments, encoding: 'UCS-2', charCount };
}
