import nodemailer from 'nodemailer';

export type EmailProviderMode = 'resend' | 'sendgrid' | 'smtp';

export interface EmailDeliveryStatus {
  configured: boolean;
  provider: EmailProviderMode | null;
  hasSenderAddress: boolean;
  missingEnvVars: string[];
}

export interface EmailSendResult {
  delivered: boolean;
  deliveryMode: EmailProviderMode | 'unconfigured';
  errorCode?: 'NOT_CONFIGURED' | 'DELIVERY_FAILED';
  message: string;
}

function resolveResendSenderAddress(): string {
  return process.env.RESEND_FROM_EMAIL?.trim() || process.env.EMAIL_FROM?.trim() || '';
}

function resolveSenderAddress(): string {
  const explicitFrom =
    process.env.RESEND_FROM_EMAIL?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    process.env.SENDGRID_FROM_EMAIL?.trim() ||
    process.env.SMTP_FROM?.trim();

  if (explicitFrom) {
    return explicitFrom;
  }

  const smtpUser = process.env.SMTP_USER?.trim();
  if (smtpUser && smtpUser.includes('@')) {
    return `STOQWISE <${smtpUser}>`;
  }

  return '';
}

function formatFromHeader(address: string): string {
  const trimmed = address.trim();
  if (!trimmed) return '';
  return trimmed.includes('<') && trimmed.includes('>') ? trimmed : `STOQWISE <${trimmed}>`;
}

export function getEmailDeliveryStatus(): EmailDeliveryStatus {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || '';
  const resendFrom = resolveResendSenderAddress();

  if (resendApiKey) {
    return {
      configured: Boolean(resendFrom),
      provider: 'resend',
      hasSenderAddress: Boolean(resendFrom),
      missingEnvVars: resendFrom ? [] : ['RESEND_FROM_EMAIL'],
    };
  }

  const sendgridApiKey = process.env.SENDGRID_API_KEY?.trim() || '';
  const sendgridFrom = process.env.SENDGRID_FROM_EMAIL?.trim() || process.env.EMAIL_FROM?.trim() || '';
  if (sendgridApiKey) {
    return {
      configured: Boolean(sendgridFrom),
      provider: 'sendgrid',
      hasSenderAddress: Boolean(sendgridFrom),
      missingEnvVars: sendgridFrom ? [] : ['SENDGRID_FROM_EMAIL'],
    };
  }

  const smtpHost = process.env.SMTP_HOST?.trim() || '';
  const smtpUser = process.env.SMTP_USER?.trim() || '';
  const smtpPass = process.env.SMTP_PASS?.trim() || '';
  if (smtpHost && smtpUser && smtpPass) {
    const smtpFrom = resolveSenderAddress();
    return {
      configured: Boolean(smtpFrom),
      provider: 'smtp',
      hasSenderAddress: Boolean(smtpFrom),
      missingEnvVars: smtpFrom ? [] : ['SMTP_FROM'],
    };
  }

  const missing: string[] = ['RESEND_API_KEY'];
  if (!resendFrom) {
    missing.push('RESEND_FROM_EMAIL');
  }

  return {
    configured: false,
    provider: null,
    hasSenderAddress: Boolean(resendFrom),
    missingEnvVars: missing,
  };
}

export async function sendVerificationEmail(params: {
  to: string;
  code: string;
  purpose: string;
  expiresMinutes: number;
}): Promise<EmailSendResult> {
  const status = getEmailDeliveryStatus();
  if (!status.configured) {
    const missingList = status.missingEnvVars.join(' and ');
    const missingHint = `Server email delivery is missing required secret(s): ${missingList}. Add ${status.missingEnvVars.length === 1 ? 'this secret' : 'these secrets'} in server secrets settings.`;

    return {
      delivered: false,
      deliveryMode: 'unconfigured',
      errorCode: 'NOT_CONFIGURED',
      message: missingHint,
    };
  }

  const purposeLabel =
    params.purpose === 'change_email'
      ? 'Confirm Email Address Change'
      : params.purpose === 'employee_registration'
      ? 'Verify Staff Account Email'
      : 'Verify Your STOQWISE Registration';

  const subject = `${params.code} is your STOQWISE verification code`;
  const textBody = [
    `STOQWISE — ${purposeLabel}`,
    '',
    `Your verification code is: ${params.code}`,
    '',
    `This code expires in ${params.expiresMinutes} minutes and can only be used once.`,
    'If you did not request this verification code, please ignore this email.',
  ].join('\n');

  const htmlBody = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; border: 1px solid #DCE6FA; border-radius: 16px; overflow: hidden; background: #ffffff;">
      <div style="background: #101C36; color: #ffffff; padding: 24px 28px;">
        <div style="font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: #FF922E; font-weight: bold;">STOQWISE Platform</div>
        <h2 style="margin: 6px 0 0; font-size: 20px;">${purposeLabel}</h2>
      </div>
      <div style="padding: 28px; color: #101C36;">
        <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5;">
          Enter the verification code below to confirm your email address on STOQWISE:
        </p>
        <div style="background: #EEF4FF; border: 1px solid #C5D6F5; border-radius: 12px; padding: 18px; text-align: center; margin-bottom: 18px;">
          <span style="font-family: monospace; font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #2457D6;">${params.code}</span>
        </div>
        <p style="margin: 0; font-size: 12px; color: #475569;">
          This code expires in <strong>${params.expiresMinutes} minutes</strong> and can only be used once. Do not share this code with anyone.
        </p>
      </div>
    </div>
  `;

  const fromAddress = formatFromHeader(resolveSenderAddress());
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const sendgridApiKey = process.env.SENDGRID_API_KEY?.trim();

  if (resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: formatFromHeader(resolveResendSenderAddress()),
          to: [params.to],
          subject,
          text: textBody,
          html: htmlBody,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (response.ok) {
        return {
          delivered: true,
          deliveryMode: 'resend',
          message: `Verification code sent to ${params.to}. Please check your inbox and spam folder.`,
        };
      }
      const errText = await response.text();
      let providerDetail = '';
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.message && typeof parsed.message === 'string') {
          providerDetail = parsed.message;
        }
      } catch {
        // ignore JSON parse error
      }
      console.error('Resend email delivery failed:', response.status, providerDetail || 'Request rejected');

      const needsVerifiedDomainHint = /domain is not verified|verify a domain|onboarding@resend\.dev/i.test(providerDetail);
      const formattedMessage = providerDetail
        ? needsVerifiedDomainHint
          ? `Resend rejected the sender address: ${providerDetail} Note: public webmail domains like gmail.com cannot be verified in Resend; set RESEND_FROM_EMAIL to onboarding@resend.dev (for owner testing) or an address on a domain verified in Resend.`
          : `Email delivery failed: ${providerDetail}`
        : 'Resend rejected the verification email request. Please check RESEND_FROM_EMAIL and recipient email address.';

      return {
        delivered: false,
        deliveryMode: 'resend',
        errorCode: 'DELIVERY_FAILED',
        message: formattedMessage,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Network failure';
      console.error('Resend email delivery error:', reason);
      return {
        delivered: false,
        deliveryMode: 'resend',
        errorCode: 'DELIVERY_FAILED',
        message: 'Unable to reach Resend email delivery service. Please retry shortly.',
      };
    }
  }

  if (sendgridApiKey) {
    try {
      const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to }] }],
          from: { email: fromAddress.includes('<') ? fromAddress.replace(/.*<([^>]+)>.*/, '$1') : fromAddress, name: 'STOQWISE' },
          subject,
          content: [
            { type: 'text/plain', value: textBody },
            { type: 'text/html', value: htmlBody },
          ],
        }),
      });
      if (response.ok) {
        return {
          delivered: true,
          deliveryMode: 'sendgrid',
          message: `Verification code sent to ${params.to}. Please check your inbox and spam folder.`,
        };
      }
      const errText = await response.text();
      console.error('SendGrid email delivery failed:', response.status, errText);
      return {
        delivered: false,
        deliveryMode: 'sendgrid',
        errorCode: 'DELIVERY_FAILED',
        message: 'SendGrid rejected the verification email request. Verify your sender email and recipient address, then retry.',
      };
    } catch (err) {
      console.error('SendGrid email delivery error:', err);
      return {
        delivered: false,
        deliveryMode: 'sendgrid',
        errorCode: 'DELIVERY_FAILED',
        message: 'Unable to reach SendGrid email delivery service. Please retry shortly.',
      };
    }
  }

  const smtpHost = process.env.SMTP_HOST?.trim() || '';
  const smtpUser = process.env.SMTP_USER?.trim() || '';
  const smtpPass = process.env.SMTP_PASS?.trim() || '';
  const smtpPort = Number(process.env.SMTP_PORT || 587);

  try {
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
    await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return {
      delivered: true,
      deliveryMode: 'smtp',
      message: `Verification code sent to ${params.to}. Please check your inbox and spam folder.`,
    };
  } catch (err) {
    console.error('SMTP email delivery error:', err);
    return {
      delivered: false,
      deliveryMode: 'smtp',
      errorCode: 'DELIVERY_FAILED',
      message: 'SMTP email delivery failed. Please verify mail server settings and retry.',
    };
  }
}
